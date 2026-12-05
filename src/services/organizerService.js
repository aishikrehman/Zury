// Organizers: the groups that run events (affiliates, chapters, user groups, teams). An event names
// them in organizingCommunity, one per line; each name has a page at /organizers/<slug>, with a
// profile (logo, kind, links, about) kept in Organizer once someone fills it in.
const prisma = require('../config/prisma');
const { Prisma } = require('@prisma/client');

const KINDS = ['chapter', 'usergroup', 'affiliate', 'team', 'other'];
const PUBLIC = { deletedAt: null, visibility: 'public', approval: 'approved', status: { not: 'draft' } };

// Roles a group can have in an event; a line "sponsor|Name" (no role: organizer).
const ROLES = ['organizer', 'partner', 'sponsor', 'supporter'];
const entriesOf = (text) => {
  const seen = new Set(); const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^(organizer|partner|sponsor|supporter)\|(.+)$/);
    const role = m ? m[1] : 'organizer'; const name = (m ? m[2] : line).trim();
    if (!name || seen.has(role + name)) continue;
    seen.add(role + name); out.push({ role, name });
  }
  return out;
};
const textOf = (byRole) => ROLES.flatMap((r) => (byRole[r] || []).map((n) => String(n).trim().slice(0, 200)).filter(Boolean).map((n) => (r === 'organizer' ? n : `${r}|${n}`))).join('\n');
const namesOf = (text) => [...new Set(entriesOf(text).map((e) => e.name))];
// From a form's pickers (org_organizer, org_partner…): the lines to keep; undefined when the form has none.
const textFromForm = (body) => {
  if (!ROLES.some((r) => `org_${r}` in body)) return undefined;
  const listOf = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? [v] : []).map((x) => String(x).trim()).filter(Boolean);
  return textOf(Object.fromEntries(ROLES.map((r) => [r, listOf(body[`org_${r}`])]))).slice(0, 4000);
};
// An event's groups with those of its edition and series (theirs too): [{ role, name, from: '' | 'edition' | 'series' }].
const withLevels = (own, edition, series) => {
  const seen = new Set(); const out = [];
  for (const [text, from] of [[own, ''], [edition, 'edition'], [series, 'series']]) for (const e of entriesOf(text)) { const k = e.role + slugOf(e.name); if (seen.has(k)) continue; seen.add(k); out.push({ ...e, from }); }
  return out;
};
// The page address of a name: letters (any script) and digits, joined by dashes, lower case.
const slugOf = (name) => String(name).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 120);

// A short address from an English name: its words' initials ("Bangla Wikimedians" → "bw"); one word stays whole.
const shortOf = (name) => {
  const words = String(name).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const init = words.map((w) => (/^\d+$/.test(w) ? w : w[0])).join('');
  return (words.length > 1 && init.length > 1 ? init : words.join('-')).slice(0, 40);
};

// Every group name used by an event, a series or an edition (as slugs).
async function usedNames() {
  const where = { organizingCommunity: { not: '' } }; const select = { organizingCommunity: true };
  const lists = await Promise.all([prisma.contest.findMany({ where, select }), prisma.eventSeries.findMany({ where, select }), prisma.edition.findMany({ where, select })]);
  return new Set(lists.flat().flatMap((r) => namesOf(r.organizingCommunity).map(slugOf)));
}
// A new profile's address, fixed from then on: the English name's initials, a digit added when taken. It is not
// another profile's address or name, nor a name another group goes by (the group's own names are fine).
async function newAddress(name, found, others, ownNames) {
  const mine = new Set([found.slug, slugOf(found.name || ''), ...ownNames].filter(Boolean));
  const used = await usedNames();
  const taken = (s) => others.some((x) => slugsOf(x).includes(s)) || (used.has(s) && !mine.has(s));
  const base = shortOf(name) || found.slug;
  let slug = base;
  for (let i = 2; taken(slug); i += 1) slug = `${base}${i}`;
  return slug;
}

// Every name an organizer goes by: English, local and former ones (as page addresses).
const slugsOf = (p) => [...new Set([p.slug, slugOf(p.name || ''), slugOf(p.localName || ''), ...String(p.aliases || '').split('\n').map((x) => slugOf(x.trim()))].filter(Boolean))];

// The names a group goes by in events, series and editions: its names, former names and its short address (an
// event writing "BW" means the group at /organizers/bw; a new address never takes another group's name).
const groupNames = (p) => {
  const own = [p.slug, p.name, p.localName, ...String(p.aliases || '').split('\n')].map((n) => slugOf(String(n || '').trim())).filter(Boolean);
  return [...new Set(own)];
};
// The groups someone is an administrator of, as the names they go by. An administrator runs whatever names the
// group as its organizer: the series, its editions and events, an edition and its events, an event.
// Kept a minute per person (asked on every event page); any team or name change clears it.
const adminCache = new Map();
const forgetAdmins = () => adminCache.clear();
async function adminNames(userId) {
  if (!userId) return new Set();
  const hit = adminCache.get(userId);
  if (hit && Date.now() - hit.at < 60000) return hit.names;
  const rows = await prisma.organizerMember.findMany({ where: { userId, role: 'admin' }, include: { organizer: true } });
  const names = new Set(rows.flatMap((r) => groupNames(r.organizer)));
  if (adminCache.size > 5000) adminCache.clear();
  adminCache.set(userId, { at: Date.now(), names });
  return names;
}
// Does any of these "role|Name" texts name one of these groups as its organizer?
const organizedBy = (names, ...texts) => names.size > 0 && texts.some((t) => entriesOf(t).some((e) => e.role === 'organizer' && names.has(slugOf(e.name))));

// Events naming a group themselves or through their edition or series (whose groups are theirs too).
const NAMED = [{ organizingCommunity: { not: '' } }, { editionOf: { organizingCommunity: { not: '' } } }, { editionOf: { series: { organizingCommunity: { not: '' } } } }, { series: { organizingCommunity: { not: '' } } }];
const levelText = (r) => [r.organizingCommunity, r.editionOf && r.editionOf.organizingCommunity, r.editionOf && r.editionOf.series && r.editionOf.series.organizingCommunity, r.series && r.series.organizingCommunity].filter(Boolean).join(String.fromCharCode(10));

// Public series and editions that name groups themselves (even before they have an event): badges on its pages.
async function namedLevels() {
  const where = { deletedAt: null, approval: 'approved', visibility: { not: 'private' }, status: { not: 'draft' }, organizingCommunity: { not: '' } };
  const [srs, eds] = await Promise.all([
    prisma.eventSeries.findMany({ where, select: { id: true, slug: true, title: true, organizingCommunity: true } }),
    prisma.edition.findMany({ where: { ...where, series: { deletedAt: null, approval: 'approved', visibility: { not: 'private' } } }, select: { id: true, slug: true, title: true, organizingCommunity: true, series: { select: { slug: true } } } }),
  ]);
  return [...srs.map((r) => ({ key: 's' + r.id, id: -r.id, title: r.title, href: '/' + r.slug, text: r.organizingCommunity })),
    ...eds.map((r) => ({ key: 'e' + r.id, id: r.id, title: r.title, href: '/' + r.series.slug + '/' + r.slug, text: r.organizingCommunity }))];
}

// Every organizer named by a public event, with its number of events and its profile.
async function all() {
  const [rows, profiles, levels] = await Promise.all([
    prisma.contest.findMany({ where: { ...PUBLIC, OR: NAMED }, select: { id: true, title: true, path: true, status: true, organizingCommunity: true, editionOf: { select: { id: true, slug: true, title: true, organizingCommunity: true, series: { select: { slug: true, organizingCommunity: true } } } }, series: { select: { id: true, slug: true, title: true, organizingCommunity: true } } } }),
    prisma.organizer.findMany(),
    namedLevels(),
  ]);
  // A name written in the local language leads to the same organizer.
  const alias = new Map();
  for (const p of profiles) for (const l of slugsOf(p)) if (l !== p.slug) alias.set(l, p.slug);
  const by = new Map();
  const of = (slug, name) => { if (!by.has(slug)) by.set(slug, { slug, name, ids: new Set(), running: 0, levels: new Map() }); return by.get(slug); };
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
  // Entries per event, and who took part in each (people counted once per organizer).
  const allIds = [...new Set(rows.map((r) => r.id))];
  const [per, pairs] = allIds.length ? await Promise.all([
    prisma.submission.groupBy({ by: ['contestId'], where: { contestId: { in: allIds } }, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['contestId', 'participantId'], where: { contestId: { in: allIds } } }),
  ]) : [[], []];
  const entriesOf = new Map(per.map((g) => [g.contestId, g._count._all]));
  const peopleOf = new Map(); for (const p of pairs) { if (!peopleOf.has(p.contestId)) peopleOf.set(p.contestId, []); peopleOf.get(p.contestId).push(p.participantId); }
  const byId = new Map(rows.map((r) => [r.id, r]));
  // The editions (or series) its events are in, newest first: shown as badges.
  const placesOf = (ids, own) => {
    const m = new Map(own);
    for (const id of ids) { const r = byId.get(id); if (!r) continue;
      if (r.editionOf) m.set('e' + r.editionOf.id, { id: r.editionOf.id, title: r.editionOf.title, href: '/' + r.editionOf.series.slug + '/' + r.editionOf.slug });
      else if (r.series) m.set('s' + r.series.id, { id: -r.series.id, title: r.series.title, href: '/' + r.series.slug });
      else m.set('c' + r.id, { id: -1e9 - r.id, title: r.title, href: r.path ? (r.path.startsWith('/') ? r.path : '/' + r.path) : '/contest/' + r.id }); }
    return [...m.values()].sort((x, y) => y.id - x.id);
  };
  return [...by.values()].map((x) => { const ids = [...x.ids]; const places = placesOf(ids, x.levels); return {
    slug: x.slug, name: x.name, profile: x.profile, events: ids.length, running: x.running,
    entries: ids.reduce((n, id) => n + (entriesOf.get(id) || 0), 0),
    people: new Set(ids.flatMap((id) => peopleOf.get(id) || [])).size,
    places: places.slice(0, 4), morePlaces: Math.max(0, places.length - 4),
  }; }).sort((a, b) => b.events - a.events || a.name.localeCompare(b.name));
}

// One organizer: its name, profile and the ids of its public events (drafts and private ones are left out).
async function find(slug) {
  let profile = await prisma.organizer.findUnique({ where: { slug } });
  if (!profile) {
    // A local or former name: its page is the organizer's own.
    const p = (await prisma.organizer.findMany()).find((x) => slugsOf(x).includes(slug));
    if (p) return { moved: p.slug };
  }
  // The names events use (its short address is not one of them, unless a name is that short).
  const names = new Set(profile ? groupNames(profile) : [slug]);
  // Every event naming someone (a short list: names are matched by their slug here).
  const loose = await prisma.contest.findMany({ where: { deletedAt: null, OR: NAMED }, select: { id: true, organizingCommunity: true, visibility: true, approval: true, status: true, editionOf: { select: { organizingCommunity: true, series: { select: { organizingCommunity: true } } } }, series: { select: { organizingCommunity: true } } } });
  let name = profile ? profile.name : null;
  // The series and editions naming it themselves (badges on its page).
  const places = [];
  for (const l of await namedLevels()) { const hit = entriesOf(l.text).find((e) => names.has(slugOf(e.name))); if (!hit) continue; name = name || hit.name; places.push(l); }
  places.sort((x, y) => y.id - x.id);
  const ids = []; const roles = {};
  for (const r of loose) {
    const hits = entriesOf(levelText(r)).filter((e) => names.has(slugOf(e.name)));
    if (!hits.length) continue;
    name = name || hits[0].name;
    if (r.visibility === 'public' && r.approval === 'approved' && r.status !== 'draft') { ids.push(r.id); roles[r.id] = hits.map((e) => e.role); }
  }
  if (!name) return null;
  return { slug, name, profile, ids, roles, places };
}

// Who may change the profile: Zury's administrators, and anyone who organizes one of its events.
async function canEdit(user, found, isAdmin) {
  if (!user) return false;
  if (isAdmin) return true;
  if (found.profile && await prisma.organizerMember.findFirst({ where: { organizerId: found.profile.id, userId: user.id, role: 'admin' }, select: { id: true } })) return true;
  if (!found.ids.length) return false;
  return Boolean(await prisma.contestMembership.findFirst({ where: { userId: user.id, role: 'organizer', status: 'active', contestId: { in: found.ids } }, select: { id: true } }));
}

// Who may change the team (and so who gets a group's powers): Zury's administrators and the group's own
// administrators only. An event naming the group gives its organizers the details, never the team.
async function canManageTeam(user, found, isAdmin) {
  if (!user) return false;
  if (isAdmin) return true;
  return Boolean(found.profile && await prisma.organizerMember.findFirst({ where: { organizerId: found.profile.id, userId: user.id, role: 'admin' }, select: { id: true } }));
}

const url = (v) => { const s = String(v || '').trim().slice(0, 500); return /^https:\/\/\S+$/.test(s) ? s : ''; };
// A logo: an image link, a Commons file page, or just "File:Name.svg".
const logoOf = (v) => {
  let s = String(v || '').trim();
  const page = s.match(/^https:\/\/commons\.wikimedia\.org\/wiki\/(?:File|ফাইল):(.+)$/i);
  if (page) s = decodeURIComponent(page[1]);
  else if (/^https:/.test(s)) return url(s);
  s = s.replace(/^(File|ফাইল|Image):/i, '').replace(/ /g, '_');
  return /^[^/?#<>|]+\.(svg|png|jpe?g|gif|webp)$/i.test(s) ? url('https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(s) + '?width=160') : '';
};
class OrganizerError extends Error {}
// The name is in English (Latin letters), so the page's address is too: /organizers/wikimedia-bangladesh.
const isEnglish = (s) => /\p{Script=Latin}/u.test(s) && /^[\p{Script=Latin}\p{N}\s\p{P}\p{S}]+$/u.test(s);
async function save(found, body, actorId) {
  const name = String(body.name || '').trim().slice(0, 200);
  if (!isEnglish(name)) throw new OrganizerError('Write the name in English.');
  // The name the events use, when it is not the English one, is kept as the local name (events still find it).
  let localName = String(body.localName || '').trim().slice(0, 200);
  if (!localName && found.name !== name && !isEnglish(found.name)) localName = found.name;
  if (!slugOf(name)) throw new OrganizerError('Write the name in English.');
  const others = (await prisma.organizer.findMany()).filter((x) => !found.profile || x.id !== found.profile.id);
  if (others.some((x) => slugsOf(x).includes(slugOf(name)) || (localName && slugsOf(x).includes(slugOf(localName))))) throw new OrganizerError('Another organizer has this name.');
  // The address is set once, when the profile is made, and never changes.
  const slug = found.profile ? found.profile.slug : await newAddress(name, found, others, [slugOf(name), slugOf(localName)]);
  // Its names until now stay as former names, so old addresses and events that use them still lead here.
  const before = found.profile ? [found.profile.slug, found.profile.name, found.profile.localName, ...String(found.profile.aliases || '').split('\n')] : [found.slug, found.name];
  const now = new Set([slug, slugOf(name), slugOf(localName)].filter(Boolean));
  const seen = new Set(); const aliases = [];
  for (const n of before.map((x) => String(x || '').trim()).filter(Boolean)) { const k = slugOf(n); if (!k || now.has(k) || seen.has(k)) continue; seen.add(k); aliases.push(n); }
  const data = {
    slug, name, localName, aliases: aliases.join('\n').slice(0, 2000),
    kind: KINDS.includes(body.kind) ? body.kind : '',
    logoUrl: logoOf(body.logoUrl), website: url(body.website), wikiPage: url(body.wikiPage),
    description: String(body.description || '').trim().slice(0, 5000),
    updatedById: actorId,
  };
  // A renamed organizer: the events that named it by its old English or local name now use the new one.
  const renames = [];
  const oldName = found.profile ? found.profile.name : found.name;
  if (slugOf(oldName) !== slugOf(name)) renames.push([slugOf(oldName), name]);
  const oldLocal = found.profile ? found.profile.localName : '';
  if (oldLocal && localName && slugOf(oldLocal) !== slugOf(localName)) renames.push([slugOf(oldLocal), localName]);
  forgetAdmins();
  return prisma.$transaction(async (tx) => {
    const saved = found.profile ? await tx.organizer.update({ where: { id: found.profile.id }, data }) : await tx.organizer.create({ data });
    if (renames.length) {
      const map = new Map(renames);
      // Events, series and editions alike.
      for (const model of [tx.contest, tx.eventSeries, tx.edition]) {
        const rows = await model.findMany({ where: { organizingCommunity: { not: '' } }, select: { id: true, organizingCommunity: true } });
        for (const r of rows) {
          const text = renameIn(r.organizingCommunity, map);
          if (text !== r.organizingCommunity) await model.update({ where: { id: r.id }, data: { organizingCommunity: text } });
        }
      }
    }
    return saved;
  });
}
// One event's organizer lines with renamed names (the role in front kept; a name twice kept once).
function renameIn(text, map) {
  const out = []; const seen = new Set();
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

// Each event's numbers, and the years' (people counted once a year).
async function breakdown(ids) {
  if (!ids.length) return { events: [], years: [] };
  const n = (v) => Number(v || 0);
  const [per, yrs, evs] = await Promise.all([
    prisma.$queryRaw`SELECT contestId, COUNT(*) AS entries, SUM(status = 'approved') AS approved, COALESCE(SUM(CASE WHEN status = 'approved' THEN wordCount END), 0) AS words, COUNT(DISTINCT participantId) AS people
      FROM Submission WHERE contestId IN (${Prisma.join(ids)}) GROUP BY contestId`,
    prisma.$queryRaw`SELECT YEAR(c.startDate) AS y, COUNT(*) AS entries, SUM(s.status = 'approved') AS approved, COALESCE(SUM(CASE WHEN s.status = 'approved' THEN s.wordCount END), 0) AS words, COUNT(DISTINCT s.participantId) AS people
      FROM Submission s JOIN Contest c ON c.id = s.contestId WHERE s.contestId IN (${Prisma.join(ids)}) GROUP BY y`,
    prisma.contest.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, path: true, startDate: true, primaryWiki: true }, orderBy: { startDate: 'desc' } }),
  ]);
  const by = new Map(per.map((r) => [n(r.contestId), r]));
  const events = evs.map((e) => { const r = by.get(e.id) || {}; return { ...e, entries: n(r.entries), approved: n(r.approved), words: n(r.words), people: n(r.people) }; });
  const yOf = new Map(yrs.map((r) => [r.y == null ? null : n(r.y), r]));
  const ys = [...new Set(evs.map((e) => (e.startDate ? new Date(e.startDate).getUTCFullYear() : null)))].sort((a, b) => (a || 0) - (b || 0));
  const years = ys.map((y) => { const r = yOf.get(y) || {}; return { y, events: evs.filter((e) => (e.startDate ? new Date(e.startDate).getUTCFullYear() : null) === y).length, entries: n(r.entries), approved: n(r.approved), words: n(r.words), people: n(r.people) }; });
  return { events, years };
}

// Its team, admins first.
const TEAM_ROLES = ['admin', 'member'];
const USER = { id: true, username: true, avatarUrl: true, lastLoginAt: true, homeWiki: true };
async function team(found) {
  if (!found.profile) return [];
  return prisma.organizerMember.findMany({ where: { organizerId: found.profile.id }, include: { user: { select: USER } }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] });
}
// Adding someone (any Wikimedia user) makes the profile when there is none yet (named as the events name it).
async function addMember(found, username, role) {
  const user = await require('./userDirectoryService').findOrImport(username);
  if (!user) throw new OrganizerError('No Wikimedia user has that name.');
  const r = TEAM_ROLES.includes(role) ? role : 'member';
  const profile = found.profile || await prisma.organizer.create({ data: { slug: await newAddress(found.name, found, await prisma.organizer.findMany(), []), name: found.name, description: '' } });
  forgetAdmins();
  return prisma.organizerMember.upsert({ where: { organizerId_userId: { organizerId: profile.id, userId: user.id } }, update: { role: r }, create: { organizerId: profile.id, userId: user.id, role: r } });
}
async function removeMember(found, id) {
  if (!found.profile) return;
  await prisma.organizerMember.deleteMany({ where: { id: Number(id) || 0, organizerId: found.profile.id } });
  forgetAdmins();
}

// Who runs its events: the events' organizers, most events first.
async function people(ids) {
  if (!ids.length) return [];
  const rows = await prisma.contestMembership.findMany({ where: { contestId: { in: ids }, role: 'organizer', status: 'active' }, select: { contestId: true, user: { select: USER } } });
  const by = new Map();
  for (const r of rows) { if (!r.user) continue; const x = by.get(r.user.id) || { ...r.user, events: new Set() }; x.events.add(r.contestId); by.set(r.user.id, x); }
  return [...by.values()].map(({ events, ...u }) => ({ ...u, events: events.size })).sort((a, b) => b.events - a.events || a.username.localeCompare(b.username)).slice(0, 40);
}

// The events' numbers together (one pass).
async function totals(ids) {
  if (!ids.length) return { events: 0, participants: 0, entries: 0, approved: 0, words: 0, wikis: 0 };
  const [row] = await prisma.$queryRaw`
    SELECT COUNT(*) AS entries, SUM(status = 'approved') AS approved, COALESCE(SUM(CASE WHEN status = 'approved' THEN wordCount END), 0) AS words,
           COUNT(DISTINCT participantId) AS participants, COUNT(DISTINCT wiki) AS wikis
    FROM Submission WHERE contestId IN (${Prisma.join(ids)})`;
  const n = (v) => Number(v || 0);
  return { events: ids.length, participants: n(row.participants), entries: n(row.entries), approved: n(row.approved), words: n(row.words), wikis: n(row.wikis) };
}

module.exports = { canManageTeam, KINDS, ROLES, OrganizerError, renameIn, slugsOf, groupNames, adminNames, organizedBy, entriesOf, textOf, textFromForm, withLevels, namesOf, slugOf, all, find, canEdit, save, totals, people, breakdown, TEAM_ROLES, team, addMember, removeMember };
