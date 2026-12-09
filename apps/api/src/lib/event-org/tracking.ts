// Finds contributions for an event straight from the wikis:
// - participants: every edit by registered participants during the event,
// - hashtags: edits whose summary contains one of the event's hashtags (recent changes reach back ~30 days),
// - categories: pages added to one of the event's categories during the event.
import { prisma } from '@zury/db';
import { wikiApi, effective, participation, userDirectory, membership } from '@zury/core';
import type { Loose } from '@zury/core';

export const SOURCES: Record<string, string> = { participant: 'Participants', hashtag: 'Hashtag', category: 'Category' };
const MAX_PAGES = 10;

export const jsonList = (v: unknown): string[] => {
  try {
    const list = JSON.parse(String(v || '[]'));
    return Array.isArray(list) ? list.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
};

// Follows the API's "continue" until done or MAX_PAGES requests.
async function* pages(wiki: string, params: Loose): AsyncGenerator<Loose> {
  let cont: Loose = {};
  for (let i = 0; i < MAX_PAGES; i++) {
    const data: Loose = await wikiApi.get(wiki, { ...params, ...cont });
    yield data;
    if (!data.continue) return;
    cont = data.continue;
  }
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
type Found = { wiki: string; key: string; source: string; username: string; pageTitle: string; ns: number; revId: number | null; isNew: boolean; sizeDiff: number; comment: string; timestamp: Date };

function rev(wiki: string, source: string, r: Loose, username?: string): Found {
  return {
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

async function participantEdits(wiki: string, usernames: string[], from: Date, until: Date): Promise<Found[]> {
  const out: Found[] = [];
  for (let i = 0; i < usernames.length; i += 50) {
    const params = {
      action: 'query', list: 'usercontribs', ucuser: usernames.slice(i, i + 50).join('|'),
      ucstart: iso(until), ucend: iso(from), ucprop: 'ids|title|timestamp|comment|sizediff|flags', uclimit: '500',
    };
    for await (const data of pages(wiki, params)) out.push(...((data.query?.usercontribs || []) as Loose[]).map((r) => rev(wiki, 'participant', r)));
  }
  return out;
}

async function hashtagEdits(wiki: string, hashtags: string[], from: Date, until: Date): Promise<Found[]> {
  const tags = hashtags.map((h) => `#${h.replace(/^#/, '').toLowerCase()}`);
  const out: Found[] = [];
  const params = {
    action: 'query', list: 'recentchanges', rcstart: iso(until), rcend: iso(from), rctype: 'edit|new',
    rcprop: 'user|comment|title|ids|timestamp|sizes|flags', rclimit: '500',
  };
  for await (const data of pages(wiki, params)) {
    for (const r of (data.query?.recentchanges || []) as Loose[]) {
      const comment = String(r.comment || '').toLowerCase();
      if (tags.some((t) => new RegExp(`${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(comment))) out.push(rev(wiki, 'hashtag', r));
    }
  }
  return out;
}

async function categoryPages(wiki: string, categories: string[], from: Date, until: Date): Promise<Found[]> {
  const out: Found[] = [];
  for (const cat of categories) {
    const params = {
      action: 'query', list: 'categorymembers', cmtitle: `Category:${cat.replace(/^Category:/i, '')}`,
      cmprop: 'ids|title|timestamp', cmsort: 'timestamp', cmstart: iso(from), cmend: iso(until), cmlimit: '500',
    };
    for await (const data of pages(wiki, params)) {
      for (const p of (data.query?.categorymembers || []) as Loose[]) {
        out.push({ wiki, key: `${wiki}:page:${p.pageid}`, source: 'category', username: '', pageTitle: p.title, ns: p.ns ?? 0, revId: null, isNew: false, sizeDiff: 0, comment: `Category:${cat}`, timestamp: new Date(p.timestamp) });
      }
    }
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
export async function refresh({ contest, settings, eventWikis = [], now = new Date() }: { contest: Loose; settings: Loose; eventWikis?: Loose[]; now?: Date }): Promise<{ added: number; errors: string[] }> {
  const wikis = eventWikis.filter((w) => w.status === 'active');
  const parts: (Loose | null)[] = wikis.length ? wikis : [null];
  const found: Found[] = [];
  const errors: string[] = [];
  const participants = await prisma.contestMembership.findMany({
    where: { contestId: contest.id, role: 'participant', status: 'active' },
    include: { user: { select: { username: true } } },
  });

  for (const eventWiki of parts) {
    const eff = effective.effectiveFor(contest, settings, eventWiki, now) as Loose;
    const wiki: string = eventWiki ? eventWiki.wiki : contest.primaryWiki;
    const from: Date | null = eff.contest.startDate ? new Date(eff.contest.startDate) : null;
    if (!from || from > now) continue;
    const until = eff.contest.endDate && new Date(eff.contest.endDate) < now ? new Date(eff.contest.endDate) : now;
    const t = enabledFor(eff.settings);
    const users = participants.filter((m) => !m.wiki || m.wiki === wiki || parts.length === 1).map((m) => m.user.username);
    const jobs = [
      t.participants && users.length ? participantEdits(wiki, users, from, until) : null,
      t.hashtags.length ? hashtagEdits(wiki, t.hashtags, from, until) : null,
      t.categories.length ? categoryPages(wiki, t.categories, from, until) : null,
    ].filter((j): j is Promise<Found[]> => !!j);
    for (const result of await Promise.allSettled(jobs)) {
      if (result.status === 'fulfilled') found.push(...result.value);
      else errors.push(`${wiki}: ${(result.reason as Error).message}`);
    }
  }

  // A participant's edit that also carries the hashtag is kept once, as theirs.
  const byKey = new Map<string, Found>();
  for (const c of found) if (!byKey.has(c.key) || c.source === 'participant') byKey.set(c.key, c);
  const existing = new Set((await prisma.contribution.findMany({ where: { contestId: contest.id }, select: { key: true } })).map((c) => c.key));
  const fresh = [...byKey.values()].filter((c) => !existing.has(c.key));
  const names = [...new Set(fresh.map((c) => c.username).filter(Boolean))];
  const users = await prisma.user.findMany({ where: { username: { in: names } }, select: { id: true, username: true } });
  const idOf: Record<string, number> = Object.fromEntries(users.map((u) => [u.username, u.id]));
  if (fresh.length) {
    await prisma.contribution.createMany({ data: fresh.map((c) => ({ ...c, contestId: contest.id, userId: idOf[c.username] ?? null })), skipDuplicates: true });
  }
  // A hashtag-only event (such as #WPWP): whoever used the hashtag is a participant.
  if ((participation.read(settings) as Loose).mode === 'hashtag') {
    const taggers = [...new Set(fresh.filter((c) => c.source === 'hashtag' && c.username).map((c) => c.username))];
    if (taggers.length) await joinTaggers({ contest, settings, names: taggers }).catch((e: Error) => errors.push(e.message));
  }
  await prisma.contestSettings.updateMany({ where: { contestId: contest.id }, data: { trackedAt: now } });
  return { added: fresh.length, errors };
}

async function joinTaggers({ contest, settings, names }: { contest: Loose; settings: Loose; names: string[] }) {
  for (const name of names.slice(0, 2000)) {
    const user = await userDirectory.findOrImport(name).catch(() => null);
    if (!user) continue;
    if ((await membership.activeRoles(contest.id, user.id)).includes('participant')) continue;
    await membership.addMember({ actorId: null, contest, settings, user, role: 'participant' }).catch(() => null);
  }
}

// Totals for the tracking page; wiki limits to one wiki of the event.
export async function summary(contestId: number, { wiki }: { wiki?: string | null } = {}) {
  const where = { contestId, ...(wiki && { wiki }) };
  const [totals, newPages, bySource, byWiki, byUser, recent, contributors] = await Promise.all([
    prisma.contribution.aggregate({ where, _count: { _all: true }, _sum: { sizeDiff: true } }),
    prisma.contribution.count({ where: { ...where, isNew: true } }),
    prisma.contribution.groupBy({ by: ['source'], where, _count: { _all: true } }),
    prisma.contribution.groupBy({ by: ['wiki'], where, _count: { _all: true }, _sum: { sizeDiff: true } }),
    prisma.contribution.groupBy({ by: ['username'], where: { ...where, username: { not: '' } }, _count: { _all: true }, _sum: { sizeDiff: true }, orderBy: { _count: { username: 'desc' } }, take: 15 }),
    prisma.contribution.findMany({ where, orderBy: { timestamp: 'desc' }, take: 100 }),
    prisma.contribution.groupBy({ by: ['username'], where: { ...where, username: { not: '' } } }),
  ]);
  return {
    total: totals._count._all,
    bytes: totals._sum.sizeDiff || 0,
    newPages,
    contributors: contributors.length,
    bySource: Object.fromEntries(bySource.map((r) => [r.source, r._count._all])) as Record<string, number>,
    byWiki: byWiki.map((r) => ({ wiki: r.wiki, count: r._count._all, bytes: r._sum.sizeDiff || 0 })).sort((a, b) => b.count - a.count),
    byUser: byUser.map((r) => ({ username: r.username, count: r._count._all, bytes: r._sum.sizeDiff || 0 })),
    recent,
  };
}
