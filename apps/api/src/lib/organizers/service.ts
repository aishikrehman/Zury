// Organizers' pages: every group named by a public event, one group with its events, its numbers,
// its team, and saving its profile.
import { prisma, Prisma } from '@zury/db';
import { organizers as O, userDirectory } from '@zury/core';
import type { Loose } from '@zury/core';

const { KINDS, PUBLIC, entriesOf, namesOf, slugOf, slugsOf, groupNames, forgetAdmins, newAddress } = O;
export { KINDS };

// Events naming a group themselves or through their edition or series (whose groups are theirs too).
const NAMED: Loose[] = [{ organizingCommunity: { not: '' } }, { editionOf: { organizingCommunity: { not: '' } } }, { editionOf: { series: { organizingCommunity: { not: '' } } } }, { series: { organizingCommunity: { not: '' } } }];
const levelText = (r: Loose) => [r.organizingCommunity, r.editionOf && r.editionOf.organizingCommunity, r.editionOf && r.editionOf.series && r.editionOf.series.organizingCommunity, r.series && r.series.organizingCommunity].filter(Boolean).join('\n');

// Public series and editions that name groups themselves (even before they have an event).
async function namedLevels() {
  const where: Loose = { deletedAt: null, approval: 'approved', visibility: { not: 'private' }, status: { not: 'draft' }, organizingCommunity: { not: '' } };
  const [srs, eds] = await Promise.all([
    prisma.eventSeries.findMany({ where, select: { id: true, slug: true, title: true, organizingCommunity: true } }),
    prisma.edition.findMany({ where: { ...where, series: { deletedAt: null, approval: 'approved', visibility: { not: 'private' } } }, select: { id: true, slug: true, title: true, organizingCommunity: true, series: { select: { slug: true } } } }),
  ]);
  return [...srs.map((r) => ({ key: 's' + r.id, id: -r.id, title: r.title, href: '/' + r.slug, text: r.organizingCommunity })),
    ...eds.map((r) => ({ key: 'e' + r.id, id: r.id, title: r.title, href: '/' + r.series.slug + '/' + r.slug, text: r.organizingCommunity }))];
}

// Every organizer named by a public event, with its number of events and its profile.
export async function all() {
  const [rows, profiles, levels] = await Promise.all([
    prisma.contest.findMany({ where: { ...PUBLIC, OR: NAMED } as Loose, select: { id: true, title: true, path: true, status: true, organizingCommunity: true, editionOf: { select: { id: true, slug: true, title: true, organizingCommunity: true, series: { select: { slug: true, organizingCommunity: true } } } }, series: { select: { id: true, slug: true, title: true, organizingCommunity: true } } } }),
    prisma.organizer.findMany(),
    namedLevels(),
  ]);
  const alias = new Map<string, string>();
  for (const p of profiles) for (const l of slugsOf(p)) if (l !== p.slug) alias.set(l, p.slug);
  const by = new Map<string, Loose>();
  const of = (slug: string, name: string) => { if (!by.has(slug)) by.set(slug, { slug, name, ids: new Set<number>(), running: 0, levels: new Map() }); return by.get(slug)!; };
  for (const l of levels) for (const name of namesOf(l.text)) { const k = slugOf(name); if (k) of(alias.get(k) || k, name).levels.set(l.key, l); }
  for (const r of rows) {
    for (const name of namesOf(levelText(r))) {
      let slug = slugOf(name);
      if (!slug) continue;
      slug = alias.get(slug) || slug;
      const x = of(slug, name);
      if (!x.ids.has(r.id)) { x.ids.add(r.id); if (r.status === 'active') x.running += 1; }
    }
  }
  for (const p of profiles) { const x = of(p.slug, p.name); x.name = p.name || x.name; x.profile = p; }
  const allIds = [...new Set(rows.map((r) => r.id))];
  const [per, pairs] = allIds.length ? await Promise.all([
    prisma.submission.groupBy({ by: ['contestId'], where: { contestId: { in: allIds } }, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['contestId', 'participantId'], where: { contestId: { in: allIds } } }),
  ]) : [[], []];
  const entriesOfId = new Map((per as Loose[]).map((g) => [g.contestId, g._count._all]));
  const peopleOf = new Map<number, number[]>();
  for (const p of pairs as Loose[]) { if (!peopleOf.has(p.contestId)) peopleOf.set(p.contestId, []); peopleOf.get(p.contestId)!.push(p.participantId); }
  const byId = new Map(rows.map((r) => [r.id, r]));
  const placesOf = (ids: number[], own: Map<string, Loose>) => {
    const m = new Map(own);
    for (const id of ids) {
      const r = byId.get(id) as Loose; if (!r) continue;
      if (r.editionOf) m.set('e' + r.editionOf.id, { id: r.editionOf.id, title: r.editionOf.title, href: '/' + r.editionOf.series.slug + '/' + r.editionOf.slug });
      else if (r.series) m.set('s' + r.series.id, { id: -r.series.id, title: r.series.title, href: '/' + r.series.slug });
      else m.set('c' + r.id, { id: -1e9 - r.id, title: r.title, href: r.path ? (r.path.startsWith('/') ? r.path : '/' + r.path) : '/contest/' + r.id });
    }
    return [...m.values()].sort((x, y) => y.id - x.id).map(({ title, href }) => ({ title, href }));
  };
  return [...by.values()].map((x) => {
    const ids = [...x.ids] as number[]; const places = placesOf(ids, x.levels);
    return {
      slug: x.slug, name: x.name, profile: x.profile || null, events: ids.length, running: x.running,
      entries: ids.reduce((n, id) => n + (entriesOfId.get(id) || 0), 0),
      people: new Set(ids.flatMap((id) => peopleOf.get(id) || [])).size,
      places: places.slice(0, 4), morePlaces: Math.max(0, places.length - 4),
    };
  }).sort((a, b) => b.events - a.events || a.name.localeCompare(b.name));
}

// One organizer: its name, profile and the ids of its public events; { moved } for a local or former name.
export async function find(slug: string): Promise<Loose | null> {
  const profile = await prisma.organizer.findUnique({ where: { slug } });
  if (!profile) {
    const p = (await prisma.organizer.findMany()).find((x) => slugsOf(x).includes(slug));
    if (p) return { moved: p.slug };
  }
  const names = new Set(profile ? groupNames(profile) : [slug]);
  const loose = await prisma.contest.findMany({ where: { deletedAt: null, OR: NAMED } as Loose, select: { id: true, organizingCommunity: true, visibility: true, approval: true, status: true, editionOf: { select: { organizingCommunity: true, series: { select: { organizingCommunity: true } } } }, series: { select: { organizingCommunity: true } } } });
  let name: string | null = profile ? profile.name : null;
  const places: Loose[] = [];
  for (const l of await namedLevels()) { const hit = entriesOf(l.text).find((e) => names.has(slugOf(e.name))); if (!hit) continue; name = name || hit.name; places.push(l); }
  places.sort((x, y) => y.id - x.id);
  const ids: number[] = []; const roles: Record<number, string[]> = {};
  for (const r of loose) {
    const hits = entriesOf(levelText(r)).filter((e) => names.has(slugOf(e.name)));
    if (!hits.length) continue;
    name = name || hits[0].name;
    if (r.visibility === 'public' && r.approval === 'approved' && r.status !== 'draft') { ids.push(r.id); roles[r.id] = hits.map((e) => e.role); }
  }
  if (!name) return null;
  return { slug, name, profile, ids, roles, places: places.map(({ title, href }) => ({ title, href })) };
}

// Who may change the profile: Zury's administrators, the group's administrators, and organizers of its events.
export async function canEdit(user: Loose | null, found: Loose, isAdmin: boolean): Promise<boolean> {
  if (!user) return false;
  if (isAdmin) return true;
  if (found.profile && await prisma.organizerMember.findFirst({ where: { organizerId: found.profile.id, userId: user.id, role: 'admin' }, select: { id: true } })) return true;
  if (!found.ids.length) return false;
  return Boolean(await prisma.contestMembership.findFirst({ where: { userId: user.id, role: 'organizer', status: 'active', contestId: { in: found.ids } }, select: { id: true } }));
}
// Who may change the team: Zury's administrators and the group's own administrators only.
export async function canManageTeam(user: Loose | null, found: Loose, isAdmin: boolean): Promise<boolean> {
  if (!user) return false;
  if (isAdmin) return true;
  return Boolean(found.profile && await prisma.organizerMember.findFirst({ where: { organizerId: found.profile.id, userId: user.id, role: 'admin' }, select: { id: true } }));
}

const url = (v: unknown) => { const s = String(v || '').trim().slice(0, 500); return /^https:\/\/\S+$/.test(s) ? s : ''; };
const logoOf = (v: unknown) => {
  let s = String(v || '').trim();
  const page = s.match(/^https:\/\/commons\.wikimedia\.org\/wiki\/(?:File|ফাইল):(.+)$/i);
  if (page) s = decodeURIComponent(page[1]);
  else if (/^https:/.test(s)) return url(s);
  s = s.replace(/^(File|ফাইল|Image):/i, '').replace(/ /g, '_');
  return /^[^/?#<>|]+\.(svg|png|jpe?g|gif|webp)$/i.test(s) ? url('https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(s) + '?width=160') : '';
};
export class OrganizerError extends Error {}
const isEnglish = (s: string) => /\p{Script=Latin}/u.test(s) && /^[\p{Script=Latin}\p{N}\s\p{P}\p{S}]+$/u.test(s);

// One event's organizer lines with renamed names (the role in front kept; a name twice kept once).
function renameIn(text: string, map: Map<string, string>) {
  const out: string[] = []; const seen = new Set<string>();
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^(organizer|partner|sponsor|supporter)\|(.+)$/);
    const name = (m ? m[2] : line).trim();
    const to = map.get(slugOf(name));
    const next = to ? (m ? m[1] + '|' + to : to) : line;
    if (seen.has(next)) continue;
    seen.add(next); out.push(next);
  }
  return out.join('\n');
}

export async function save(found: Loose, body: Loose, actorId: number) {
  const name = String(body.name || '').trim().slice(0, 200);
  if (!isEnglish(name)) throw new OrganizerError('Write the name in English.');
  let localName = String(body.localName || '').trim().slice(0, 200);
  if (!localName && found.name !== name && !isEnglish(found.name)) localName = found.name;
  if (!slugOf(name)) throw new OrganizerError('Write the name in English.');
  const others = (await prisma.organizer.findMany()).filter((x) => !found.profile || x.id !== found.profile.id);
  if (others.some((x) => slugsOf(x).includes(slugOf(name)) || (localName && slugsOf(x).includes(slugOf(localName))))) throw new OrganizerError('Another organizer has this name.');
  const slug = found.profile ? found.profile.slug : await newAddress(name, found, others, [slugOf(name), slugOf(localName)]);
  const before = found.profile ? [found.profile.slug, found.profile.name, found.profile.localName, ...String(found.profile.aliases || '').split('\n')] : [found.slug, found.name];
  const now = new Set([slug, slugOf(name), slugOf(localName)].filter(Boolean));
  const seen = new Set<string>(); const aliases: string[] = [];
  for (const n of before.map((x) => String(x || '').trim()).filter(Boolean)) { const k = slugOf(n); if (!k || now.has(k) || seen.has(k)) continue; seen.add(k); aliases.push(n); }
  const data = {
    slug, name, localName, aliases: aliases.join('\n').slice(0, 2000),
    kind: KINDS.includes(body.kind) ? body.kind : '',
    logoUrl: logoOf(body.logoUrl), website: url(body.website), wikiPage: url(body.wikiPage),
    description: String(body.description || '').trim().slice(0, 5000),
    updatedById: actorId,
  };
  const renames: [string, string][] = [];
  const oldName = found.profile ? found.profile.name : found.name;
  if (slugOf(oldName) !== slugOf(name)) renames.push([slugOf(oldName), name]);
  const oldLocal = found.profile ? found.profile.localName : '';
  if (oldLocal && localName && slugOf(oldLocal) !== slugOf(localName)) renames.push([slugOf(oldLocal), localName]);
  forgetAdmins();
  return prisma.$transaction(async (tx) => {
    const saved = found.profile ? await tx.organizer.update({ where: { id: found.profile.id }, data: data as Loose }) : await tx.organizer.create({ data: data as Prisma.OrganizerUncheckedCreateInput });
    if (renames.length) {
      const map = new Map(renames);
      for (const model of [tx.contest, tx.eventSeries, tx.edition] as Loose[]) {
        const rows: Loose[] = await model.findMany({ where: { organizingCommunity: { not: '' } }, select: { id: true, organizingCommunity: true } });
        for (const r of rows) {
          const text = renameIn(r.organizingCommunity, map);
          if (text !== r.organizingCommunity) await model.update({ where: { id: r.id }, data: { organizingCommunity: text } });
        }
      }
    }
    return saved;
  });
}

// Each event's numbers, and the years' (people counted once a year).
export async function breakdown(ids: number[]) {
  if (!ids.length) return { events: [] as Loose[], years: [] as Loose[] };
  const n = (v: unknown) => Number(v || 0);
  const [per, yrs, evs] = await Promise.all([
    prisma.$queryRaw<Loose[]>`SELECT contestId, COUNT(*) AS entries, SUM(status = 'approved') AS approved, COALESCE(SUM(CASE WHEN status = 'approved' THEN wordCount END), 0) AS words, COUNT(DISTINCT participantId) AS people
      FROM Submission WHERE contestId IN (${Prisma.join(ids)}) GROUP BY contestId`,
    prisma.$queryRaw<Loose[]>`SELECT YEAR(c.startDate) AS y, COUNT(*) AS entries, SUM(s.status = 'approved') AS approved, COALESCE(SUM(CASE WHEN s.status = 'approved' THEN s.wordCount END), 0) AS words, COUNT(DISTINCT s.participantId) AS people
      FROM Submission s JOIN Contest c ON c.id = s.contestId WHERE s.contestId IN (${Prisma.join(ids)}) GROUP BY y`,
    prisma.contest.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, path: true, startDate: true, primaryWiki: true }, orderBy: { startDate: 'desc' } }),
  ]);
  const by = new Map(per.map((r) => [n(r.contestId), r]));
  const events = evs.map((e) => { const r = by.get(e.id) || {}; return { ...e, entries: n(r.entries), approved: n(r.approved), words: n(r.words), people: n(r.people) }; });
  const yOf = new Map(yrs.map((r) => [r.y == null ? null : n(r.y), r]));
  const yearOf = (e: Loose) => (e.startDate ? new Date(e.startDate).getUTCFullYear() : null);
  const ys = [...new Set(evs.map(yearOf))].sort((a, b) => (a || 0) - (b || 0));
  const years = ys.map((y) => { const r = yOf.get(y) || {}; return { y, events: evs.filter((e) => yearOf(e) === y).length, entries: n(r.entries), approved: n(r.approved), words: n(r.words), people: n(r.people) }; });
  return { events, years };
}

const TEAM_ROLES = ['admin', 'member'];
const USER = { id: true, username: true, avatarUrl: true, lastLoginAt: true, homeWiki: true };
export async function team(found: Loose) {
  if (!found.profile) return [];
  return prisma.organizerMember.findMany({ where: { organizerId: found.profile.id }, include: { user: { select: USER } }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] });
}
export async function addMember(found: Loose, username: unknown, role: unknown) {
  const user = await userDirectory.findOrImport(username);
  if (!user) throw new OrganizerError('No Wikimedia user has that name.');
  const r = TEAM_ROLES.includes(String(role)) ? String(role) : 'member';
  const profile = found.profile || await prisma.organizer.create({ data: { slug: await newAddress(found.name, found, await prisma.organizer.findMany(), []), name: found.name, description: '' } as Prisma.OrganizerUncheckedCreateInput });
  forgetAdmins();
  return prisma.organizerMember.upsert({ where: { organizerId_userId: { organizerId: profile.id, userId: user.id } }, update: { role: r }, create: { organizerId: profile.id, userId: user.id, role: r } });
}
export async function removeMember(found: Loose, id: unknown) {
  if (!found.profile) return;
  await prisma.organizerMember.deleteMany({ where: { id: Number(id) || 0, organizerId: found.profile.id } });
  forgetAdmins();
}

// Who runs its events: the events' organizers, most events first.
export async function people(ids: number[]) {
  if (!ids.length) return [];
  const rows = await prisma.contestMembership.findMany({ where: { contestId: { in: ids }, role: 'organizer', status: 'active' }, select: { contestId: true, user: { select: USER } } });
  const by = new Map<number, Loose>();
  for (const r of rows as Loose[]) { if (!r.user) continue; const x = by.get(r.user.id) || { ...r.user, events: new Set<number>() }; x.events.add(r.contestId); by.set(r.user.id, x); }
  return [...by.values()].map(({ events, ...u }): Loose => ({ ...u, events: events.size })).sort((a, b) => b.events - a.events || a.username.localeCompare(b.username)).slice(0, 40);
}

// The events' numbers together (one pass).
export async function totals(ids: number[]) {
  if (!ids.length) return { events: 0, participants: 0, entries: 0, approved: 0, words: 0, wikis: 0 };
  const [row] = await prisma.$queryRaw<Loose[]>`
    SELECT COUNT(*) AS entries, SUM(status = 'approved') AS approved, COALESCE(SUM(CASE WHEN status = 'approved' THEN wordCount END), 0) AS words,
           COUNT(DISTINCT participantId) AS participants, COUNT(DISTINCT wiki) AS wikis
    FROM Submission WHERE contestId IN (${Prisma.join(ids)})`;
  const n = (v: unknown) => Number(v || 0);
  return { events: ids.length, participants: n(row.participants), entries: n(row.entries), approved: n(row.approved), words: n(row.words), wikis: n(row.wikis) };
}
