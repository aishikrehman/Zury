// Finds contributions for an event straight from the wikis:
// - participants: every edit by registered participants during the event,
// - hashtags: edits whose summary contains one of the event's hashtags (recent changes reach back ~30 days),
// - categories: pages added to one of the event's categories during the event.
import { prisma, Prisma } from '@zury/db';
import { wikiApi, effective, participation, userDirectory, membership } from '@zury/core';
import type { Loose } from '@zury/core';

export const SOURCES: Record<string, string> = { participant: 'Participants', hashtag: 'Hashtag', category: 'Category' };
// Requests per source and wiki in one read (500 records each). Reaching it is reported, never silent.
const MAX_PAGES = 100;
// A read from the last check starts this much earlier, so edits saved while it ran are not missed.
const OVERLAP = 30 * 60 * 1000;
// How far back the wikis' recent changes (used for hashtags) reach.
const RC_DAYS = 30;

export const jsonList = (v: unknown): string[] => {
  try {
    const list = JSON.parse(String(v || '[]'));
    return Array.isArray(list) ? list.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
};

// Follows the API's "continue" until done or MAX_PAGES requests.
class TooMany extends Error {}
// Put among the errors when a read was cut short (or failed): the last check then stays where it was, so the gap is
// read again next time. Not shown (refresh leaves it out of what it returns).
const CUT = '~cut~';
async function* pages(wiki: string, params: Loose): AsyncGenerator<Loose> {
  let cont: Loose = {};
  for (let i = 0; i < MAX_PAGES; i++) {
    const data: Loose = await wikiApi.get(wiki, { ...params, ...cont });
    yield data;
    if (!data.continue) return;
    cont = data.continue;
  }
  throw new TooMany(`more than ${MAX_PAGES * 500} records; only the newest were read`);
}

// Too many records: what was read is kept and the limit reported; other errors go up as before.
async function keep(wiki: string, what: string, errors: string[], fn: () => Promise<void>) {
  try { await fn(); } catch (e) { if (e instanceof TooMany) errors.push(`${wiki}: ${what}: ${e.message}`, CUT); else throw e; }
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
type Found = { wiki: string; key: string; source: string; username: string; pageTitle: string; ns: number; revId: number | null; isNew: boolean; sizeDiff: number; comment: string; timestamp: Date; excluded: boolean; excludedWhy: string };

// Whether an edit as a wiki lists it still counts: not when it was reverted (MediaWiki tags reverted edits
// "mw-reverted") or its text was deleted (revision deletion or suppression).
function notCounted(r: Loose): string {
  if (r.texthidden || r.sha1hidden || r.suppressed) return 'hidden';
  if (Array.isArray(r.tags) && r.tags.includes('mw-reverted')) return 'reverted';
  return '';
}

function rev(wiki: string, source: string, r: Loose, username?: string): Found {
  const why = notCounted(r);
  return {
    excluded: !!why,
    excludedWhy: why,
    wiki,
    key: `${wiki}:rev:${r.revid}`,
    source,
    username: username || r.user || '',
    pageTitle: r.title,
    ns: r.ns ?? 0,
    revId: r.revid,
    isNew: !!r.new || r.type === 'new',
    sizeDiff: r.sizediff ?? (r.newlen != null && r.oldlen != null ? r.newlen - r.oldlen : 0),
    comment: String(r.comment || '').slice(0, 500),
    timestamp: new Date(r.timestamp),
  };
}

async function participantEdits(wiki: string, usernames: string[], from: Date, until: Date, errors: string[]): Promise<Found[]> {
  const out: Found[] = [];
  for (let i = 0; i < usernames.length; i += 50) {
    const params = {
      action: 'query', list: 'usercontribs', ucuser: usernames.slice(i, i + 50).join('|'),
      ucstart: iso(until), ucend: iso(from), ucprop: 'ids|title|timestamp|comment|sizediff|flags|tags', uclimit: '500',
    };
    await keep(wiki, 'Participants', errors, async () => { for await (const data of pages(wiki, params)) out.push(...((data.query?.usercontribs || []) as Loose[]).map((r) => rev(wiki, 'participant', r))); });
  }
  return out;
}

async function hashtagEdits(wiki: string, hashtags: string[], from: Date, until: Date, errors: string[]): Promise<Found[]> {
  if (from.getTime() < Date.now() - RC_DAYS * 86400000) errors.push(`${wiki}: hashtags: the wiki keeps recent changes for about ${RC_DAYS} days; older edits cannot be found`);
  const tags = hashtags.map((h) => `#${h.replace(/^#/, '').toLowerCase()}`);
  const out: Found[] = [];
  const params = {
    action: 'query', list: 'recentchanges', rcstart: iso(until), rcend: iso(from), rctype: 'edit|new',
    rcprop: 'user|comment|title|ids|timestamp|sizes|flags|tags', rclimit: '500',
  };
  await keep(wiki, 'Hashtag', errors, async () => { for await (const data of pages(wiki, params)) {
    for (const r of (data.query?.recentchanges || []) as Loose[]) {
      const comment = String(r.comment || '').toLowerCase();
      if (tags.some((t) => new RegExp(`${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(comment))) out.push(rev(wiki, 'hashtag', r));
    }
  } });
  return out;
}

async function categoryPages(wiki: string, categories: string[], from: Date, until: Date, errors: string[]): Promise<Found[]> {
  const out: Found[] = [];
  for (const cat of categories) {
    const params = {
      action: 'query', list: 'categorymembers', cmtitle: `Category:${cat.replace(/^Category:/i, '')}`,
      cmprop: 'ids|title|timestamp', cmsort: 'timestamp', cmstart: iso(from), cmend: iso(until), cmlimit: '500',
    };
    await keep(wiki, `Category:${cat}`, errors, async () => { for await (const data of pages(wiki, params)) {
      for (const p of (data.query?.categorymembers || []) as Loose[]) {
        out.push({ wiki, key: `${wiki}:page:${p.pageid}`, source: 'category', username: '', pageTitle: p.title, ns: p.ns ?? 0, revId: null, isNew: false, sizeDiff: 0, comment: `Category:${cat}`, timestamp: new Date(p.timestamp), excluded: false, excludedWhy: '' });
      }
    } });
  }
  return out;
}

export function enabledFor(settings: Loose) {
  return {
    participants: !!settings.contributionDiscoveryEnabled,
    hashtags: jsonList(settings.trackHashtags),
    categories: jsonList(settings.trackCategories),
  };
}

/** Looks for new contributions on every active wiki of the event, each with its own settings and dates. */
/** since: read only what is newer than the last check (with some overlap); without it, the whole event. */
export async function refresh({ contest, settings, eventWikis = [], now = new Date(), since = null }: { contest: Loose; settings: Loose; eventWikis?: Loose[]; now?: Date; since?: Date | null }): Promise<{ added: number; errors: string[] }> {
  const wikis = eventWikis.filter((w) => w.status === 'active');
  const parts: (Loose | null)[] = wikis.length ? wikis : [null];
  const found: Found[] = [];
  const errors: string[] = [];
  const participants = await prisma.contestMembership.findMany({
    where: { contestId: contest.id, role: 'participant', status: 'active' },
    include: { user: { select: { id: true, username: true, wikimediaId: true, nameCheckedAt: true } } },
  });
  // Edits are listed by username, so a renamed participant's name is brought up to date (matched by their
  // permanent Wikimedia id) before it is read; their row, and the edits found before, stay theirs.
  const nameWiki: string = wikis[0]?.wiki || contest.primaryWiki;
  if (participants.length && nameWiki) {
    try {
      const current = new Map((await userDirectory.checkNames(participants.map((m) => m.user), nameWiki)).map((u) => [u.id, u.username]));
      for (const m of participants) m.user.username = current.get(m.user.id) || m.user.username;
    } catch (e) { console.error(`tracking names for event ${contest.id}: ${(e as Error).message}`); }
  }
  const participantId = new Map(participants.map((m) => [m.user.username, m.user.id]));

  for (const eventWiki of parts) {
    const eff = effective.effectiveFor(contest, settings, eventWiki, now) as Loose;
    const wiki: string = eventWiki ? eventWiki.wiki : contest.primaryWiki;
    const start: Date | null = eff.contest.startDate ? new Date(eff.contest.startDate) : null;
    if (!start || start > now) continue;
    const from = since && since.getTime() - OVERLAP > start.getTime() ? new Date(since.getTime() - OVERLAP) : start;
    const until = eff.contest.endDate && new Date(eff.contest.endDate) < now ? new Date(eff.contest.endDate) : now;
    const t = enabledFor(eff.settings);
    const here = participants.filter((m) => !m.wiki || m.wiki === wiki || parts.length === 1);
    // Someone who joined after the last check: all of their edits since the start, not only the newest.
    const joined = (m: Loose) => from > start && m.assignedAt && new Date(m.assignedAt).getTime() > from.getTime();
    const users = here.filter((m) => !joined(m)).map((m) => m.user.username);
    const newcomers = here.filter(joined).map((m) => m.user.username);
    const jobs = [
      t.participants && users.length ? participantEdits(wiki, users, from, until, errors) : null,
      t.participants && newcomers.length ? participantEdits(wiki, newcomers, start, until, errors) : null,
      t.hashtags.length ? hashtagEdits(wiki, t.hashtags, from, until, errors) : null,
      t.categories.length ? categoryPages(wiki, t.categories, start, until, errors) : null,
    ].filter((j): j is Promise<Found[]> => !!j);
    for (const result of await Promise.allSettled(jobs)) {
      if (result.status === 'fulfilled') found.push(...result.value);
      else errors.push(`${wiki}: ${(result.reason as Error).message}`, CUT);
    }
  }

  // A participant's edit that also carries the hashtag is kept once, as theirs.
  const byKey = new Map<string, Found>();
  for (const c of found) if (!byKey.has(c.key) || c.source === 'participant') byKey.set(c.key, c);
  const stored = new Map((await prisma.contribution.findMany({ where: { contestId: contest.id }, select: { id: true, key: true, excluded: true, excludedWhy: true } })).map((c) => [c.key, c]));
  const fresh = [...byKey.values()].filter((c) => !stored.has(c.key));
  // People behind the names the wikis list (current names): participants are known; anyone else by name, and a
  // name Zury does not know may be a Zury person renamed since (matched by their central id).
  const idOf = new Map<string, number>(participantId);
  for (const w of new Set(fresh.map((c) => c.wiki))) {
    const names = [...new Set(fresh.filter((c) => c.wiki === w && c.username && !idOf.has(c.username)).map((c) => c.username))];
    if (!names.length) continue;
    try { for (const [n, id] of await userDirectory.resolveNames(w, names)) idOf.set(n, id); } catch { /* left unlinked; linked by name later */ }
  }
  if (fresh.length) {
    await prisma.contribution.createMany({ data: fresh.map((c) => ({ ...c, contestId: contest.id, userId: idOf.get(c.username) ?? null, checkedAt: now })), skipDuplicates: true });
  }
  // Edits read again (the overlap): what the listing says now about reverts. A listed edit is not deleted, so a
  // "deleted" mark goes; a "hidden" one stays for the re-check (recent changes do not say it).
  for (const c of byKey.values()) {
    const had = stored.get(c.key);
    if (!had || c.source === 'category') continue;
    const why = c.excludedWhy || (had.excludedWhy === 'hidden' ? 'hidden' : '');
    if (why !== had.excludedWhy) await prisma.contribution.update({ where: { id: had.id }, data: { excluded: !!why, excludedWhy: why, checkedAt: now } });
  }
  await linkNames(contest.id).catch(() => null);
  await recheck(contest.id, now).catch((e: Error) => console.error(`tracking re-check for event ${contest.id}: ${e.message}`));
  // A hashtag-only event (such as #WPWP): whoever used the hashtag is a participant.
  if ((participation.read(settings) as Loose).mode === 'hashtag') {
    const taggers = [...new Set(fresh.filter((c) => c.source === 'hashtag' && c.username).map((c) => c.username))];
    if (taggers.length) await joinTaggers({ contest, settings, names: taggers }).catch((e: Error) => errors.push(e.message));
  }
  // A read that failed or was cut short leaves the last check where it was.
  if (!errors.includes(CUT)) await prisma.contestSettings.updateMany({ where: { contestId: contest.id }, data: { trackedAt: now } });
  else failedAt.set(contest.id, Date.now());
  // Article events that make their entries by themselves: from what tracking has found (in the background).
  import('./autoEntries').then((A) => { if (A.isOn(contest, settings)) void A.run({ contest, settings, eventWikis }); }).catch(() => null);
  return { added: fresh.length, errors: errors.filter((e) => e !== CUT) };
}

// Found edits not yet tied to a person (found before they came to Zury): tied by the name they were found under.
async function linkNames(contestId: number) {
  const loose = await prisma.contribution.groupBy({ by: ['username'], where: { contestId, userId: null, username: { not: '' } }, orderBy: { username: 'asc' }, take: 5000 });
  if (!loose.length) return;
  const users = await prisma.user.findMany({ where: { username: { in: loose.map((r) => r.username) } }, select: { id: true, username: true } });
  for (const u of users) await prisma.contribution.updateMany({ where: { contestId, userId: null, username: u.username }, data: { userId: u.id } });
}

// Edits of the last RECHECK_DAYS are asked again whether they still count (at most RECHECK_MAX rows a read, each
// at most every RECHECK_EVERY): reverted (tag "mw-reverted"), text deleted, or the revision or its page deleted.
// One found restored counts again. Pages found by category: whether the page still exists.
const RECHECK_DAYS = 30;
const RECHECK_EVERY = 6 * 60 * 60 * 1000;
const RECHECK_MAX = 1000;
async function recheck(contestId: number, now: Date) {
  const rows = await prisma.contribution.findMany({
    where: { contestId, timestamp: { gte: new Date(now.getTime() - RECHECK_DAYS * 86400000) }, OR: [{ checkedAt: null }, { checkedAt: { lt: new Date(now.getTime() - RECHECK_EVERY) } }] },
    orderBy: [{ checkedAt: 'asc' }, { id: 'asc' }],
    take: RECHECK_MAX,
    select: { id: true, wiki: true, key: true, revId: true, excluded: true, excludedWhy: true },
  });
  const verdict = new Map<number, string>(); // row id → why it does not count ('' = counts)
  for (const wiki of new Set(rows.map((r) => r.wiki))) {
    const revs = rows.filter((r) => r.wiki === wiki && r.revId);
    for (let i = 0; i < revs.length; i += 50) {
      const part = revs.slice(i, i + 50);
      let data: Loose;
      try { data = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', revids: part.map((r) => r.revId).join('|'), rvprop: 'ids|tags|sha1' }); } catch { continue; } // next time
      const seen = new Map<number, Loose>();
      for (const pg of (data.query?.pages || []) as Loose[]) for (const r of (pg.revisions || []) as Loose[]) seen.set(Number(r.revid), r);
      const bad = new Set(Object.keys(data.query?.badrevids || {}).map(Number));
      for (const r of part) {
        const got = seen.get(r.revId!);
        if (got) verdict.set(r.id, notCounted(got));
        else if (bad.has(r.revId!)) verdict.set(r.id, 'deleted');
      }
    }
    const pagesOf = rows.filter((r) => r.wiki === wiki && !r.revId && /:page:d+$/.test(r.key));
    for (let i = 0; i < pagesOf.length; i += 50) {
      const part = pagesOf.slice(i, i + 50);
      const idOfRow = new Map(part.map((r) => [Number(r.key.split(':page:')[1]), r.id]));
      let data: Loose;
      try { data = await wikiApi.get(wiki, { action: 'query', prop: 'info', pageids: [...idOfRow.keys()].join('|') }); } catch { continue; }
      for (const pg of (data.query?.pages || []) as Loose[]) {
        const id = idOfRow.get(Number(pg.pageid));
        if (id) verdict.set(id, pg.missing ? 'deleted' : '');
      }
    }
  }
  const checked = [...verdict.keys()];
  if (checked.length) await prisma.contribution.updateMany({ where: { id: { in: checked } }, data: { checkedAt: now } });
  for (const r of rows) {
    const why = verdict.get(r.id);
    if (why === undefined || why === r.excludedWhy) continue;
    await prisma.contribution.update({ where: { id: r.id }, data: { excluded: !!why, excludedWhy: why } });
  }
}

async function joinTaggers({ contest, settings, names }: { contest: Loose; settings: Loose; names: string[] }) {
  for (const name of names.slice(0, 2000)) {
    const user = await userDirectory.findOrImport(name).catch(() => null);
    if (!user) continue;
    if ((await membership.activeRoles(contest.id, user.id)).includes('participant')) continue;
    await membership.addMember({ actorId: null, contest, settings, user, role: 'participant', source: 'hashtag' }).catch(() => null);
  }
}

// Which found contributions count in totals and rankings (here and in series/edition totals): not reverted or deleted.
export const COUNTED = { excluded: false };
export const COUNTED_SQL = Prisma.sql` AND excluded = 0`;

// Totals for the tracking page; wiki limits to one wiki of the event.
export async function summary(contestId: number, { wiki }: { wiki?: string | null } = {}) {
  const where = { contestId, ...COUNTED, ...(wiki && { wiki }) };
  const [totals, newPages, bySource, byWiki, recent, [people]] = await Promise.all([
    prisma.contribution.aggregate({ where, _count: { _all: true }, _sum: { sizeDiff: true } }),
    prisma.contribution.count({ where: { ...where, isNew: true } }),
    prisma.contribution.groupBy({ by: ['source'], where, _count: { _all: true } }),
    prisma.contribution.groupBy({ by: ['wiki'], where, _count: { _all: true }, _sum: { sizeDiff: true } }),
    prisma.contribution.findMany({ where, orderBy: { timestamp: 'desc' }, take: 100 }),
    prisma.$queryRaw<Loose[]>`
      SELECT COUNT(DISTINCT NULLIF(username, '')) AS n, COALESCE(SUM(GREATEST(sizeDiff, 0)), 0) AS added
      FROM Contribution WHERE contestId = ${contestId}${wiki ? Prisma.sql` AND wiki = ${wiki}` : Prisma.empty}${COUNTED_SQL}`,
  ]);
  return {
    total: totals._count._all,
    bytes: totals._sum.sizeDiff || 0,
    added: Number(people.added || 0),
    newPages,
    contributors: Number(people.n || 0),
    bySource: Object.fromEntries(bySource.map((r) => [r.source, r._count._all])) as Record<string, number>,
    byWiki: byWiki.map((r) => ({ wiki: r.wiki, count: r._count._all, bytes: r._sum.sizeDiff || 0 })).sort((a, b) => b.count - a.count),
    recent,
  };
}

// The whole ranking of contributors, a page at a time: edits, bytes added (positive changes), net bytes, new pages.
// place is the rank by the chosen measure (edits when sorted by name), the same with or without a name search.
export const RANK_SORTS: Record<string, string> = { edits: 'edits', added: 'added', net: 'net', newPages: 'newPages', username: 'username' };
export const RANK_PER = 50;
export async function ranking(contestId: number, { wiki = null, sort = 'edits', dir = '', page = 1, q = '' }: { wiki?: string | null; sort?: string; dir?: string; page?: number; q?: string } = {}) {
  const by = RANK_SORTS[sort] || 'edits';
  const desc = dir ? dir !== 'asc' : by !== 'username';
  const measure = by === 'username' ? 'edits' : by;
  const name = String(q || '').trim().slice(0, 100);
  const like = name ? `%${name.replace(/[\\%_]/g, (c) => '\\' + c)}%` : '';
  const where = Prisma.sql`contestId = ${contestId} AND username <> ''${wiki ? Prisma.sql` AND wiki = ${wiki}` : Prisma.empty}${COUNTED_SQL}`;
  const at = Math.max(1, Math.floor(Number(page) || 1));
  const order = Prisma.raw(`${by} ${desc ? 'DESC' : 'ASC'}${by === 'username' ? '' : ', username ASC'}`);
  const [rows, [count]] = await Promise.all([
    prisma.$queryRaw<Loose[]>`
      SELECT * FROM (
        SELECT username, COUNT(*) AS edits, COALESCE(SUM(GREATEST(sizeDiff, 0)), 0) AS added, COALESCE(SUM(sizeDiff), 0) AS net,
               COALESCE(SUM(isNew), 0) AS newPages, COUNT(DISTINCT wiki) AS wikis, MAX(timestamp) AS lastAt,
               RANK() OVER (ORDER BY ${Prisma.raw(measure === 'edits' ? 'COUNT(*)' : measure === 'added' ? 'SUM(GREATEST(sizeDiff, 0))' : measure === 'net' ? 'SUM(sizeDiff)' : 'SUM(isNew)')} DESC) AS place
        FROM Contribution WHERE ${where} GROUP BY username) AS r
      ${like ? Prisma.sql`WHERE username LIKE ${like}` : Prisma.empty}
      ORDER BY ${order} LIMIT ${RANK_PER} OFFSET ${(at - 1) * RANK_PER}`,
    prisma.$queryRaw<Loose[]>`SELECT COUNT(DISTINCT username) AS n FROM Contribution WHERE ${where}${like ? Prisma.sql` AND username LIKE ${like}` : Prisma.empty}`,
  ]);
  const total = Number(count.n || 0);
  return {
    sort: by, dir: desc ? 'desc' : 'asc', page: at, per: RANK_PER, total, q: name,
    rows: rows.map((r) => ({ place: Number(r.place), username: String(r.username), edits: Number(r.edits), added: Number(r.added), net: Number(r.net), newPages: Number(r.newPages), wikis: Number(r.wikis), lastAt: r.lastAt })),
  };
}

// Every contribution found for the event (or one wiki of it), counted or not, in the order found, read in batches so
// a big event never sits in memory at once.
export async function* allContributions(contestId: number, { wiki = null, batch = 2000 }: { wiki?: string | null; batch?: number } = {}) {
  let after = 0;
  for (;;) {
    const rows = await prisma.contribution.findMany({
      where: { contestId, ...(wiki && { wiki }), id: { gt: after } }, orderBy: { id: 'asc' }, take: batch,
      select: { id: true, timestamp: true, wiki: true, pageTitle: true, ns: true, username: true, source: true, revId: true, sizeDiff: true, isNew: true, comment: true, excluded: true, excludedWhy: true },
    });
    if (!rows.length) return;
    for (const r of rows) yield r;
    if (rows.length < batch) return;
    after = rows[rows.length - 1].id;
  }
}

// Opening the tracking page brings it up to now: what is new since the last check is read first (at most once a
// minute per event; two people opening it at once share one read).
const reading = new Map<number, Promise<{ added: number; errors: string[] }>>();
// A read that failed is tried again on opening the page only after a while (not by every visitor).
const failedAt = new Map<number, number>();
export function upToNow({ contest, settings, eventWikis }: { contest: Loose; settings: Loose; eventWikis: Loose[] }) {
  const t = enabledFor(settings);
  if (!t.participants && !t.hashtags.length && !t.categories.length) return Promise.resolve({ added: 0, errors: [] as string[] });
  const last = settings.trackedAt ? new Date(settings.trackedAt) : null;
  if (last && Date.now() - last.getTime() < 60 * 1000) return Promise.resolve({ added: 0, errors: [] as string[] });
  if (Date.now() - (failedAt.get(contest.id) || 0) < 10 * 60 * 1000) return Promise.resolve({ added: 0, errors: [] as string[] });
  const on = reading.get(contest.id);
  if (on) return on;
  const p = refresh({ contest, settings, eventWikis, since: last }).finally(() => reading.delete(contest.id));
  reading.set(contest.id, p);
  return p;
}
