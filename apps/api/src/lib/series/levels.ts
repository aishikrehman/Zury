// Series and editions: who runs them, their editions with numbers, and the numbers themselves.
import type { FastifyRequest } from 'fastify';
import { prisma, Prisma } from '@zury/db';
import { organizers, audit, eventContext } from '@zury/core';
import { COUNTED_SQL } from '../event-org/tracking';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const CARD_SELECT = {
  id: true, slug: true, title: true, type: true, status: true, visibility: true, primaryWiki: true, language: true, timezone: true,
  startDate: true, endDate: true, submissionDeadline: true, reviewDeadline: true, appealDeadline: true, path: true, logoUrl: true,
  description: true, organizingCommunity: true, seriesId: true, editionId: true, featured: true, sortOrder: true,
  series: { select: { slug: true, title: true, logoUrl: true, bannerUrl: true, shortDescription: true, organizingCommunity: true } },
  editionOf: { select: { featherCode: true, title: true, slug: true, logoUrl: true, bannerUrl: true, description: true, organizingCommunity: true, series: { select: { slug: true, title: true, logoUrl: true, bannerUrl: true, shortDescription: true, organizingCommunity: true } } } },
  wikis: { where: { status: { not: 'pending' } }, select: { wiki: true, code: true, fountainCode: true, fountainAuto: true, fountainTrackOnly: true, featherCode: true, featherAuto: true, featherTrackOnly: true }, orderBy: { code: 'asc' as const } },
} as const;

// Names that can't be a series.
export const RESERVED = eventContext.RESERVED;

// ── Who runs a series or an edition ─────────────────────────────────────────────────────────────

export const ROLES = ['organizer', 'member'];
export class LevelError extends Error {
  constructor(message: string, public field?: string) { super(message); }
}

const platformRuns = (req: FastifyRequest) => !!req.user && req.permissions.has('manageAnyEvent');

async function byGroup(userId: number, { seriesId, edition }: { seriesId?: number; edition?: Loose }) {
  const names = await organizers.adminNames(userId);
  if (!names.size || (!seriesId && !edition)) return false;
  const sr = await prisma.eventSeries.findUnique({ where: { id: seriesId || edition!.seriesId }, select: { organizingCommunity: true } });
  return organizers.organizedBy(names, sr && sr.organizingCommunity, edition && edition.organizingCommunity);
}
const groupsOf = async (edition: Loose) => (edition.organizingCommunity !== undefined && edition.seriesId ? edition : prisma.edition.findUnique({ where: { id: edition.id }, select: { id: true, seriesId: true, organizingCommunity: true } }));

export async function canRunSeries(req: FastifyRequest, seriesId: number): Promise<boolean> {
  if (!req.user) return false;
  if (platformRuns(req)) return true;
  if (await prisma.scopeRole.findFirst({ where: { userId: req.user.id, role: 'organizer', seriesId } })) return true;
  return byGroup(req.user.id, { seriesId });
}

export async function canRunEdition(req: FastifyRequest, edition: Loose): Promise<boolean> {
  if (!req.user) return false;
  if (platformRuns(req)) return true;
  if (await prisma.scopeRole.findFirst({ where: { userId: req.user.id, role: 'organizer', OR: [{ editionId: edition.id }, { seriesId: edition.seriesId, appliesToChildren: true }] } })) return true;
  return byGroup(req.user.id, { edition: (await groupsOf(edition)) as Loose });
}

export async function canSeeEdition(req: FastifyRequest, edition: Loose): Promise<boolean> {
  if (!req.user) return false;
  if (platformRuns(req)) return true;
  if (await prisma.scopeRole.findFirst({ where: { userId: req.user.id, OR: [{ editionId: edition.id }, { seriesId: edition.seriesId, appliesToChildren: true }] } })) return true;
  return byGroup(req.user.id, { edition: (await groupsOf(edition)) as Loose });
}

// ── Editions ────────────────────────────────────────────────────────────────────────────────────

/** The status an edition shows: with one event, that event's; with several, from theirs. Archived stays archived. */
export function editionStatus(e: Loose, events: Loose[] | null | undefined): string {
  if (e.status === 'archived' || !events || !events.length) return e.status;
  if (events.length === 1) return events[0].status;
  const all = events.map((x) => x.status as string);
  const st = all.some((x) => x !== 'draft') ? all.filter((x) => x !== 'draft') : all;
  if (st.includes('active')) return 'active';
  const coming = st.find((x) => ['upcoming', 'published'].includes(x));
  if (coming) return coming;
  if (st.every((x) => ['completed', 'archived', 'cancelled'].includes(x))) return st.includes('completed') ? 'completed' : st[0];
  return e.status;
}

export const when = (e: Loose): number => (e.startDate ? new Date(e.startDate).getTime() : 0) || (e.year ? Date.UTC(e.year, 0, 1) : 0) || Number.parseInt(e.slug, 10) || 0;

/** A series' editions (its order, else newest first) with their events and, unless totals is false, their numbers. */
export async function summary(seriesId: number, { drafts = false, totals = true } = {}): Promise<Loose[]> {
  const shown = drafts ? {} : { status: { not: 'draft' }, visibility: 'public' };
  const editions = await prisma.edition.findMany({
    where: { seriesId, deletedAt: null, ...(drafts ? {} : { visibility: 'public' }) },
    orderBy: [{ sortOrder: 'asc' }, { year: 'desc' }, { slug: 'desc' }],
    select: {
      id: true, slug: true, title: true, status: true, startDate: true, endDate: true, identifier: true, cycleType: true, year: true, featured: true, visibility: true, sortOrder: true, logoUrl: true, description: true, featherCode: true, featherAuto: true, featherSyncedAt: true,
      events: { where: { deletedAt: null, ...shown }, select: { id: true, slug: true, title: true, status: true, path: true, type: true, startDate: true, endDate: true, wikis: { where: { status: { not: 'pending' } }, select: { code: true, wiki: true, fountainCode: true, fountainAuto: true, fountainTrackOnly: true, featherCode: true, featherAuto: true, featherTrackOnly: true } } } },
    },
  });
  const statusOf = (e: Loose) => editionStatus(e, e.events);
  const listed = editions.filter((e) => drafts || statusOf(e) !== 'draft');
  const sums = totals ? await rollupGroups(listed.map((e) => ({ key: e.id, ids: e.events.map((ev) => ev.id) }))) : new Map();
  return listed.map((e) => ({ ...e, status: statusOf(e), edition: e.slug, ...(sums.get(e.id) || {}) }));
}

/** The edition to open now: the featured one, else a running one, else the next coming, else the newest. */
export function currentOf(editions: Loose[]): Loose | null {
  const chrono = [...editions].sort((a, b) => when(b) - when(a));
  return editions.find((e) => e.featured)
    || chrono.find((e) => e.status === 'active')
    || [...chrono].reverse().find((e) => ['upcoming', 'published'].includes(e.status))
    || chrono[0] || null;
}

/** The type of a series' events (its first live event's), or null when it has none yet. */
export async function seriesType(seriesId: number): Promise<string | null> {
  const c = await prisma.contest.findFirst({ where: { deletedAt: null, OR: [{ seriesId }, { editionOf: { seriesId } }] }, orderBy: { id: 'asc' }, select: { type: true } });
  return c ? c.type : null;
}

const FINISHED = ['completed', 'archived', 'under_review', 'submission_closed'];
/** Across a series' editions: who was new and who came back, everyone's totals, each finished edition's top three. */
export async function insights(editions: Loose[], { leaders = 50 } = {}) {
  const chrono = [...editions].sort((a, b) => when(a) - when(b));
  const edOf = new Map<number, number>();
  chrono.forEach((e) => e.events.forEach((ev: Loose) => edOf.set(ev.id, e.id)));
  const empty = { trend: [] as Loose[], leaders: [] as Loose[], fame: [] as Loose[], chrono: [] as Loose[], people: 0, repeaters: 0 };
  if (!edOf.size) return empty;
  const rules = await figureRules([...edOf.keys()]);
  const rows = await prisma.$queryRaw<Loose[]>`
    SELECT s.participantId AS uid, s.contestId AS cid, COUNT(DISTINCT s.pageKey) AS entries,
           COUNT(DISTINCT CASE WHEN s.status = 'approved'${notHidden(rules.hidden, 's.contestId')} THEN s.pageKey END) AS accepted,
           COALESCE(SUM(CASE WHEN s.status = 'approved'${notHidden(rules.hidden, 's.contestId')} THEN s.wordCount ELSE 0 END), 0) AS words
    FROM Submission s WHERE s.contestId IN (${Prisma.join([...edOf.keys()])}) AND s.status <> 'withdrawn'
    GROUP BY s.participantId, s.contestId`;
  const per = new Map<number, Map<number, { entries: number; accepted: number; words: number }>>();
  const named = new Map<number, Map<number, { entries: number; accepted: number; words: number }>>();
  for (const r of rows) {
    const uid = Number(r.uid);
    const ed = edOf.get(Number(r.cid))!;
    if (!per.has(uid)) per.set(uid, new Map());
    const m = per.get(uid)!;
    const t = m.get(ed) || { entries: 0, accepted: 0, words: 0 };
    t.entries += Number(r.entries); t.accepted += Number(r.accepted); t.words += Number(r.words);
    m.set(ed, t);
    // The lists of names count only events whose entrants may be named.
    if (rules.unnamed.has(Number(r.cid))) continue;
    if (!named.has(uid)) named.set(uid, new Map());
    const nm = named.get(uid)!;
    const nt = nm.get(ed) || { entries: 0, accepted: 0, words: 0 };
    nt.entries += Number(r.entries); nt.accepted += Number(r.accepted); nt.words += Number(r.words);
    nm.set(ed, nt);
  }
  const seen = new Set<number>();
  const trend = chrono.map((e, i) => {
    let total = 0; let fresh = 0; let retained = 0; let before = 0;
    const prevId = i ? chrono[i - 1].id : null;
    for (const [uid, m] of per) {
      if (prevId && m.has(prevId)) { before += 1; if (m.has(e.id)) retained += 1; }
      if (m.has(e.id)) { total += 1; if (!seen.has(uid)) fresh += 1; }
    }
    for (const [uid, m] of per) if (m.has(e.id)) seen.add(uid);
    return { id: e.id, label: e.identifier || e.slug, total, fresh, returning: total - fresh, retained, before, words: e.approvedWords || 0, entries: e.entries || 0 };
  });
  const names = new Map((await prisma.user.findMany({ where: { id: { in: [...named.keys()] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  const people = per.size;
  const repeaters = [...per.values()].filter((m) => m.size > 1).length;
  const all = [...named].map(([uid, m]) => {
    const sum = { username: names.get(uid) || '?', editions: m.size, entries: 0, accepted: 0, words: 0, per: chrono.map((e) => (m.has(e.id) ? m.get(e.id)!.accepted : null)) };
    for (const t of m.values()) { sum.entries += t.entries; sum.accepted += t.accepted; sum.words += t.words; }
    return sum;
  });
  const byWords = all.some((p) => p.words) ? (a: Loose, b: Loose) => b.words - a.words || b.accepted - a.accepted : (a: Loose, b: Loose) => b.accepted - a.accepted || b.entries - a.entries;
  const fame = chrono.filter((e) => FINISHED.includes(e.status)).reverse().map((e) => {
    const top = [...named].filter(([, m]) => m.has(e.id)).map(([uid, m]) => ({ username: names.get(uid) || '?', ...m.get(e.id)! }))
      .filter((p) => p.accepted > 0).sort(byWords).slice(0, 3);
    return { id: e.id, label: e.identifier || e.slug, title: e.title, slug: e.slug, top };
  }).filter((f) => f.top.length);
  return { trend, people, repeaters, leaders: all.sort(byWords).slice(0, leaders), fame, chrono: chrono.map((e) => ({ id: e.id, label: e.identifier || e.slug, slug: e.slug })) };
}

/** Every series with its editions (newest first) and direct events. */
export async function listAll() {
  const series = await prisma.eventSeries.findMany({
    where: { deletedAt: null },
    orderBy: { title: 'asc' },
    include: {
      editionRecords: { where: { deletedAt: null }, orderBy: [{ year: 'desc' }, { slug: 'desc' }], select: { id: true, slug: true, title: true, identifier: true, year: true, status: true, visibility: true, startDate: true, _count: { select: { events: { where: { deletedAt: null } } } } } },
      editions: { where: { deletedAt: null }, select: { id: true, slug: true, title: true, status: true, path: true } },
    },
  });
  return series.map(({ editionRecords, editions, ...sr }) => ({ ...sr, editions: editionRecords.map((e) => ({ ...e, edition: e.slug, events: e._count.events })), directEvents: editions }));
}

// ── Numbers ─────────────────────────────────────────────────────────────────────────────────────

const ints = (list: unknown[]) => [...new Set(list)].map(Number).filter(Number.isInteger);
const num = (v: unknown) => Number(v || 0);
// Hidden until results: an event's decisions stay out of every number until its results are published.
// Anonymous or blind (before the results are open): its entrants stay out of every list of names.
export async function figureRules(contestIds: number[]): Promise<{ hidden: number[]; unnamed: Set<number> }> {
  const ids = ints(contestIds);
  if (!ids.length) return { hidden: [], unnamed: new Set() };
  const rows = await prisma.contest.findMany({ where: { id: { in: ids } }, select: { id: true, type: true, status: true, resultsPublishedAt: true, settings: { select: { participation: true, anonymousParticipants: true } } } });
  const hidden = rows.filter((c) => !c.resultsPublishedAt && eventContext.hiddenMode(c.settings)).map((c) => c.id);
  const unnamed = new Set(rows.filter((c) => hidden.includes(c.id) || (!eventContext.resultsOpen(c, c.settings) && (!!(c.settings && c.settings.anonymousParticipants) || eventContext.blindOn(c, c.settings)))).map((c) => c.id));
  return { hidden, unnamed };
}
const notHidden = (hidden: number[], col = 'contestId') => (hidden.length ? Prisma.sql` AND ${Prisma.raw(col)} NOT IN (${Prisma.join(hidden)})` : Prisma.empty);

const blank = () => ({ eventCount: 0, entries: 0, words: 0, approved: 0, approvedWords: 0, participants: 0, wikis: [] as Loose[] });

/** Tracked contributions of groups of events: group index → { edits, added (bytes), newPages, contributors (each person
 *  once across the group's events) }. A group is left out when none of its events tracks contributions or has any. */
export async function contributionGroups(groupOf: Map<number, number>): Promise<Map<number, Loose>> {
  const out = new Map<number, Loose>();
  const ids = [...groupOf.keys()];
  if (!ids.length) return out;
  const inIds = Prisma.join(ids);
  const grp = Prisma.raw(`CASE contestId ${ids.map((id) => `WHEN ${Number(id)} THEN ${Number(groupOf.get(id))}`).join(' ')} END`);
  const [sums, on] = await Promise.all([
    prisma.$queryRaw<Loose[]>`
      SELECT ${grp} AS g, COUNT(*) AS edits, COALESCE(SUM(GREATEST(sizeDiff, 0)), 0) AS added, COALESCE(SUM(isNew), 0) AS newPages,
             COUNT(DISTINCT NULLIF(username, '')) AS contributors
      FROM Contribution WHERE contestId IN (${inIds})${COUNTED_SQL} GROUP BY g`,
    prisma.$queryRaw<Loose[]>`
      SELECT DISTINCT ${grp} AS g FROM ContestSettings WHERE contestId IN (${inIds})
        AND (contributionDiscoveryEnabled = 1 OR trackHashtags NOT IN ('', '[]') OR trackCategories NOT IN ('', '[]'))`,
  ]);
  for (const r of on) out.set(Number(r.g), { edits: 0, added: 0, newPages: 0, contributors: 0 });
  for (const r of sums) out.set(Number(r.g), { edits: num(r.edits), added: num(r.added), newPages: num(r.newPages), contributors: num(r.contributors) });
  return out;
}
const contributions = async (ids: number[]) => (await contributionGroups(new Map(ids.map((id) => [id, 0])))).get(0) || null;

export async function survival(contestIds: number[], wiki: string | null = null) {
  const ids = ints(contestIds);
  if (!ids.length) return { accepted: 0, checked: 0, deleted: 0, redirect: 0, stand: 0 };
  const { hidden } = await figureRules(ids);
  const [r] = await prisma.$queryRaw<Loose[]>`
    SELECT COUNT(*) AS accepted,
           COALESCE(SUM(metadata LIKE '%"watch"%checkedAt%'), 0) AS checked,
           COALESCE(SUM(metadata LIKE '%"state":"deleted"%'), 0) AS deleted,
           COALESCE(SUM(metadata LIKE '%"state":"redirect"%'), 0) AS redirect
    FROM Submission WHERE contestId IN (${Prisma.join(ids)}) AND status = 'approved'${notHidden(hidden)} AND entryType = 'article' ${wiki ? Prisma.sql`AND wiki = ${wiki}` : Prisma.empty}`;
  const out = { accepted: num(r.accepted), checked: num(r.checked), deleted: num(r.deleted), redirect: num(r.redirect), stand: 0 };
  out.stand = Math.max(0, out.checked - out.deleted - out.redirect);
  return out;
}

/** The events' numbers together: each page and each person once. */
export async function rollup(contestIds: number[]) {
  const ids = ints(contestIds);
  if (!ids.length) return { ...blank(), survival: await survival([]), contributions: null };
  const inIds = Prisma.join(ids);
  const { hidden } = await figureRules(ids);
  const [[totals], [people], wikis] = await Promise.all([
    prisma.$queryRaw<Loose[]>`
      SELECT COUNT(*) AS entries, COALESCE(SUM(w), 0) AS words, COALESCE(SUM(a), 0) AS approved, COALESCE(SUM(CASE WHEN a = 1 THEN w ELSE 0 END), 0) AS approvedWords
      FROM (SELECT MAX(COALESCE(wordCount, 0)) AS w, MAX(status = 'approved'${notHidden(hidden)}) AS a FROM Submission
            WHERE contestId IN (${inIds}) AND status <> 'withdrawn' GROUP BY pageKey) AS pages`,
    prisma.$queryRaw<Loose[]>`
      SELECT COUNT(*) AS n FROM (
        SELECT participantId AS u FROM Submission WHERE contestId IN (${inIds}) AND status <> 'withdrawn'
        UNION SELECT userId FROM ContestMembership WHERE contestId IN (${inIds}) AND role = 'participant' AND status = 'active') AS people`,
    prisma.contestWiki.findMany({ where: { contestId: { in: ids }, status: { not: 'pending' } }, select: { wiki: true, code: true } }),
  ]);
  return {
    eventCount: ids.length, entries: num(totals.entries), words: num(totals.words), approved: num(totals.approved), approvedWords: num(totals.approvedWords),
    participants: num(people.n), wikis: [...new Map(wikis.map((w) => [w.wiki, w])).values()], survival: await survival(ids), contributions: await contributions(ids),
  };
}

/** Each event's numbers on its own: contestId → numbers. */
export async function rollupEach(contestIds: number[]) {
  const ids = ints(contestIds);
  const out = new Map<number, Loose>(ids.map((id) => [id, { entries: 0, words: 0, approved: 0, approvedWords: 0, participants: 0, wikis: [] }]));
  if (!ids.length) return out;
  const inIds = Prisma.join(ids);
  const { hidden } = await figureRules(ids);
  const [totals, people, wikis] = await Promise.all([
    prisma.$queryRaw<Loose[]>`
      SELECT c, COUNT(*) AS entries, COALESCE(SUM(w), 0) AS words, COALESCE(SUM(a), 0) AS approved, COALESCE(SUM(CASE WHEN a = 1 THEN w ELSE 0 END), 0) AS approvedWords
      FROM (SELECT contestId AS c, MAX(COALESCE(wordCount, 0)) AS w, MAX(status = 'approved'${notHidden(hidden)}) AS a FROM Submission
            WHERE contestId IN (${inIds}) AND status <> 'withdrawn' GROUP BY contestId, pageKey) AS pages
      GROUP BY c`,
    prisma.$queryRaw<Loose[]>`
      SELECT c, COUNT(*) AS n FROM (
        SELECT contestId AS c, participantId AS u FROM Submission WHERE contestId IN (${inIds}) AND status <> 'withdrawn'
        UNION SELECT contestId, userId FROM ContestMembership WHERE contestId IN (${inIds}) AND role = 'participant' AND status = 'active') AS people
      GROUP BY c`,
    prisma.contestWiki.findMany({ where: { contestId: { in: ids }, status: { not: 'pending' } }, select: { contestId: true, wiki: true, code: true } }),
  ]);
  totals.forEach((r) => Object.assign(out.get(Number(r.c)) || {}, { entries: num(r.entries), words: num(r.words), approved: num(r.approved), approvedWords: num(r.approvedWords) }));
  people.forEach((r) => { const o = out.get(Number(r.c)); if (o) o.participants = num(r.n); });
  wikis.forEach((w) => { const o = out.get(w.contestId); if (o && !o.wikis.some((x: Loose) => x.wiki === w.wiki)) o.wikis.push({ wiki: w.wiki, code: w.code }); });
  return out;
}

/** Groups of events (an edition each) counted without doubles: key → numbers. */
export async function rollupGroups(groups: { key: number; ids: number[] }[]) {
  const out = new Map<number, Loose>(groups.map((g) => [g.key, { ...blank(), eventCount: g.ids.length }]));
  const keyOf = new Map<number, number>();
  groups.forEach((g, i) => ints(g.ids).forEach((id) => { if (!keyOf.has(id)) keyOf.set(id, i); }));
  if (!keyOf.size) return out;
  const ids = [...keyOf.keys()];
  const inIds = Prisma.join(ids);
  const { hidden } = await figureRules(ids);
  const grp = (col: string) => Prisma.raw(`CASE ${col} ${ids.map((id) => `WHEN ${Number(id)} THEN ${Number(keyOf.get(id))}`).join(' ')} END`);
  const [totals, people, wikis] = await Promise.all([
    prisma.$queryRaw<Loose[]>`
      SELECT g, COUNT(*) AS entries, COALESCE(SUM(w), 0) AS words, COALESCE(SUM(a), 0) AS approved, COALESCE(SUM(CASE WHEN a = 1 THEN w ELSE 0 END), 0) AS approvedWords
      FROM (SELECT ${grp('contestId')} AS g, MAX(COALESCE(wordCount, 0)) AS w, MAX(status = 'approved'${notHidden(hidden)}) AS a FROM Submission
            WHERE contestId IN (${inIds}) AND status <> 'withdrawn' GROUP BY g, pageKey) AS pages
      GROUP BY g`,
    prisma.$queryRaw<Loose[]>`
      SELECT g, COUNT(*) AS n FROM (
        SELECT ${grp('contestId')} AS g, participantId AS u FROM Submission WHERE contestId IN (${inIds}) AND status <> 'withdrawn'
        UNION SELECT ${grp('contestId')}, userId FROM ContestMembership WHERE contestId IN (${inIds}) AND role = 'participant' AND status = 'active') AS people
      GROUP BY g`,
    prisma.contestWiki.findMany({ where: { contestId: { in: ids }, status: { not: 'pending' } }, select: { contestId: true, wiki: true, code: true } }),
  ]);
  const at = (g: unknown) => { const x = groups[Number(g)]; return x ? out.get(x.key) : null; };
  totals.forEach((r) => { const o = at(r.g); if (o) Object.assign(o, { entries: num(r.entries), words: num(r.words), approved: num(r.approved), approvedWords: num(r.approvedWords) }); });
  people.forEach((r) => { const o = at(r.g); if (o) o.participants = num(r.n); });
  wikis.forEach((w) => { const o = at(keyOf.get(w.contestId)); if (o && !o.wikis.some((x: Loose) => x.wiki === w.wiki)) o.wikis.push({ wiki: w.wiki, code: w.code }); });
  // Tracked contributions, when any of the group's events tracks them.
  (await contributionGroups(new Map(ids.map((id) => [id, keyOf.get(id) as number])))).forEach((v, g) => { const o = at(g); if (o) o.contributions = v; });
  return out;
}

export async function byWiki(contestIds: number[]) {
  const ids = ints(contestIds);
  if (!ids.length) return [];
  const { hidden } = await figureRules(ids);
  const rows = await prisma.$queryRaw<Loose[]>`
    SELECT wiki, COUNT(DISTINCT pageKey) AS entries, COUNT(DISTINCT CASE WHEN status = 'approved'${notHidden(hidden)} THEN pageKey END) AS approved,
           COUNT(DISTINCT participantId) AS participants
    FROM Submission WHERE contestId IN (${Prisma.join(ids)}) AND status <> 'withdrawn' GROUP BY wiki ORDER BY entries DESC`;
  return rows.map((r) => ({ wiki: r.wiki as string, entries: num(r.entries), approved: num(r.approved), participants: num(r.participants) }));
}

export async function byWikiEach(contestIds: number[]) {
  const ids = ints(contestIds);
  if (!ids.length) return [];
  const { hidden } = await figureRules(ids);
  const rows = await prisma.$queryRaw<Loose[]>`
    SELECT contestId AS c, wiki, COUNT(DISTINCT pageKey) AS entries, COUNT(DISTINCT CASE WHEN status = 'approved'${notHidden(hidden)} THEN pageKey END) AS approved,
           COUNT(DISTINCT participantId) AS participants
    FROM Submission WHERE contestId IN (${Prisma.join(ids)}) AND status <> 'withdrawn' GROUP BY contestId, wiki`;
  return rows.map((r) => ({ contestId: num(r.c), wiki: r.wiki as string, entries: num(r.entries), approved: num(r.approved), participants: num(r.participants) }));
}

export async function topPeople(contestIds: number[], take = 25) {
  const rules = await figureRules(contestIds);
  const ids = ints(contestIds).filter((id) => !rules.unnamed.has(id));
  if (!ids.length) return [];
  const rows = await prisma.$queryRaw<Loose[]>`
    SELECT s.participantId AS id, u.username AS username, COUNT(DISTINCT s.pageKey) AS entries,
           COUNT(DISTINCT CASE WHEN s.status = 'approved'${notHidden(rules.hidden, 's.contestId')} THEN s.pageKey END) AS accepted,
           COALESCE(SUM(CASE WHEN s.status = 'approved'${notHidden(rules.hidden, 's.contestId')} THEN s.wordCount ELSE 0 END), 0) AS words,
           COUNT(DISTINCT s.wiki) AS wikis
    FROM Submission s JOIN User u ON u.id = s.participantId
    WHERE s.contestId IN (${Prisma.join(ids)}) AND s.status <> 'withdrawn'
    GROUP BY s.participantId, u.username ORDER BY accepted DESC, entries DESC LIMIT ${take}`;
  return rows.map((r) => ({ username: r.username as string, entries: num(r.entries), accepted: num(r.accepted), words: num(r.words), wikis: num(r.wikis) }));
}

// ── Changes ─────────────────────────────────────────────────────────────────────────────────────

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export async function createSeries({ actorId, slug, title, description = '' }: { actorId: number; slug: unknown; title: unknown; description?: unknown }) {
  const s = String(slug || '').trim().toLowerCase();
  const name = String(title || '').trim();
  if (!name) throw new LevelError('Give the series a name.', 'title');
  if (!SLUG.test(s) || s.length > 40) throw new LevelError('Use lowercase letters, numbers and single hyphens (max 40).', 'slug');
  if (RESERVED.has(s)) throw new LevelError('That address is reserved.', 'slug');
  if ((await prisma.eventSeries.findUnique({ where: { slug: s } })) || (await prisma.contest.findFirst({ where: { path: `/${s}` }, select: { id: true } }))) throw new LevelError(`/${s} is already taken.`, 'slug');
  const series = await prisma.eventSeries.create({ data: { slug: s, title: name, description: String(description || '').trim().slice(0, 2000), createdById: actorId || null } });
  if (actorId) await prisma.scopeRole.create({ data: { userId: actorId, role: 'organizer', seriesId: series.id, assignedById: actorId } });
  await audit.record({ actorId, action: 'series.created', entityType: 'EventSeries', entityId: series.id, details: { slug: s, title: name } });
  return series;
}

const imageUrl = (v: unknown) => {
  const s = String(v || '').trim();
  if (!s) return null;
  if (!/^https:\/\/(upload|commons)\.wikimedia\.org\//.test(s)) throw new LevelError('Images must come from Wikimedia Commons (https://upload.wikimedia.org/…).', 'logoUrl');
  return s.slice(0, 1000);
};
function parseLinks(text: unknown) {
  const out: { label: string; url: string }[] = [];
  for (const line of String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const [a, b] = line.includes('|') ? line.split('|').map((x) => x.trim()) : [line, line];
    const url = b || a;
    if (!/^https?:\/\/\S+$/.test(url)) throw new LevelError(`Not a web address: ${url}`, 'externalLinks');
    out.push({ label: (a || url).slice(0, 100), url: url.slice(0, 500) });
  }
  if (out.length > 20) throw new LevelError('At most 20 links.', 'externalLinks');
  return out;
}
// Prizes, one per line: "place | prize" or the prize alone.
export const parsePrizes = (text: unknown) => String(text || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean).slice(0, 30).map((l) => { const [place, ...rest] = l.split('|'); return rest.length ? { place: place.trim().slice(0, 60), prize: rest.join('|').trim().slice(0, 300) } : { place: '', prize: place.trim().slice(0, 300) }; });

/** The series' details; fields not sent stay as they were. */
export async function updateSeries({ actorId, series, body }: { actorId: number; series: Loose; body: Loose }) {
  const title = String(body.title || '').trim();
  if (!title) throw new LevelError('Give the series a name.', 'title');
  const data: Loose = { title: title.slice(0, 120), description: String(body.description || '').trim().slice(0, 2000) };
  if (body.shortDescription !== undefined) data.shortDescription = String(body.shortDescription).trim().slice(0, 300);
  if (body.logoUrl !== undefined) data.logoUrl = imageUrl(body.logoUrl);
  if (body.bannerUrl !== undefined) data.bannerUrl = imageUrl(body.bannerUrl);
  if (body.defaultLanguage !== undefined) data.defaultLanguage = String(body.defaultLanguage).trim().toLowerCase().slice(0, 20);
  if (body.supportedLanguages !== undefined) data.supportedLanguages = JSON.stringify([...new Set(String(body.supportedLanguages).split(/[\s,]+/).map((l) => l.trim().toLowerCase()).filter((l) => /^[a-z]{2,3}(-[a-z0-9]+)*$/.test(l)))].slice(0, 50));
  if (body.communities !== undefined) data.communities = String(body.communities).split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 100).join('\n');
  const groups = organizers.textFromForm(body);
  if (groups !== undefined) data.organizingCommunity = groups;
  if (body.prizes !== undefined) data.prizes = JSON.stringify(parsePrizes(body.prizes));
  if (body.externalLinks !== undefined) data.externalLinks = JSON.stringify(parseLinks(body.externalLinks));
  if (body.visibility !== undefined) data.visibility = ['public', 'unlisted', 'private'].includes(body.visibility) ? body.visibility : 'public';
  if (body.status !== undefined && ['draft', 'active', 'paused'].includes(body.status) && series.status !== 'archived') data.status = body.status;
  const updated = await prisma.eventSeries.update({ where: { id: series.id }, data });
  await audit.record({ actorId, action: 'series.updated', entityType: 'EventSeries', entityId: series.id, details: { slug: series.slug, title } });
  return updated;
}

/** An empty edition of a series (events are added to it afterwards). */
export async function createEdition({ actorId, series, slug, title = '', startDate = null, endDate = null }: { actorId: number; series: Loose; slug: unknown; title?: unknown; startDate?: Date | null; endDate?: Date | null }) {
  const s = String(slug || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,19}$/.test(s)) throw new LevelError('Give the edition a short name, such as 2026.', 'edition');
  if (eventContext.SERIES_RESERVED.has(s)) throw new LevelError('That address is reserved.', 'edition');
  if (await prisma.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId: series.id, slug: s } } })) throw new LevelError(`/${series.slug}/${s} already exists.`, 'edition');
  if (startDate && endDate && endDate < startDate) throw new LevelError('The end date must be after the start date.', 'endDate');
  // A deleted edition still holding the name gives it up (it keeps it for a restore).
  const found = await prisma.edition.findUnique({ where: { seriesId_slug: { seriesId: series.id, slug: s } } });
  if (found) await prisma.edition.update({ where: { id: found.id }, data: { originalSlug: found.originalSlug || found.slug, slug: `~${found.id}-${found.slug}`.slice(0, 190) } });
  const edition = await prisma.edition.create({ data: { seriesId: series.id, slug: s, identifier: s, title: String(title || '').trim() || `${series.title} ${s}`, year: /^\d{4}$/.test(s) ? Number(s) : null, startDate, endDate, createdById: actorId || null } });
  await prisma.seriesSlug.create({ data: { seriesId: series.id, slug: s, editionId: edition.id } });
  if (actorId) await prisma.scopeRole.create({ data: { userId: actorId, role: 'organizer', editionId: edition.id, assignedById: actorId } });
  await audit.record({ actorId, action: 'edition.created', entityType: 'Edition', entityId: edition.id, details: { series: series.slug, edition: s } });
  return edition;
}

/** YYYY-MM-DD as the start (00:00) or end (23:59:59) of that day in UTC; anything else is no date. */
export const day = (v: unknown, end = false) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? new Date(`${v}T${end ? '23:59:59' : '00:00:00'}Z`) : null);
