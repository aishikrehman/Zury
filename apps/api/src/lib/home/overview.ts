// The public home page's picture of everything: totals, this month, wikis, events ending soon, top contributors, the communities, a picture per
// running photo event, series and projects. Only public, non-draft events; never names from events whose
// participants are anonymous. Kept a few minutes (the same for everyone).
import { prisma } from '@zury/db';
import { organizers } from '@zury/core';
import { eventProject } from '../../eventLook';
import { placeOf } from './places';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const PUBLIC = { deletedAt: null, visibility: 'public', status: { not: 'draft' } };
const DAY = 86400000;

// Counted at most every few minutes (heavy, and slow to change).
const kept = new Map<string, { at: number; p: Promise<unknown> }>();
export function every<T>(key: string, ms: number, fn: () => Promise<T>): Promise<T> {
  const k = kept.get(key);
  if (k && Date.now() - k.at < ms) return k.p as Promise<T>;
  const p = fn().catch((e) => { kept.delete(key); throw e; });
  kept.set(key, { at: Date.now(), p });
  return p;
}

const n = (v: unknown) => Number(v || 0);

/** Entries per day over the last 30 days. */
export async function entriesPerDay(now = new Date(), days = 30): Promise<{ labels: string[]; values: number[] }> {
  const from = new Date(now.getTime() - (days - 1) * DAY);
  const subs = await prisma.submission.findMany({ where: { submittedAt: { gte: from } }, select: { submittedAt: true } });
  const key = (d: Date) => d.toISOString().slice(0, 10);
  const counts = new Map<string, number>();
  for (const s of subs) if (s.submittedAt) counts.set(key(s.submittedAt), (counts.get(key(s.submittedAt)) || 0) + 1);
  const labels: string[] = []; const values: number[] = [];
  for (let i = 0; i < days; i++) {
    const at = from.getTime() + i * DAY;
    if (at > now.getTime()) break;
    const k = key(new Date(at));
    if (labels[labels.length - 1] === k) continue;
    labels.push(k); values.push(counts.get(k) || 0);
  }
  const last = key(now);
  if (labels[labels.length - 1] !== last) { labels.push(last); values.push(counts.get(last) || 0); }
  return { labels, values };
}

// Every organizer named by a public event, with its number of events.
const NAMED = [{ organizingCommunity: { not: '' } }, { editionOf: { organizingCommunity: { not: '' } } }, { editionOf: { series: { organizingCommunity: { not: '' } } } }, { series: { organizingCommunity: { not: '' } } }];
const levelText = (r: Loose) => [r.organizingCommunity, r.editionOf && r.editionOf.organizingCommunity, r.editionOf && r.editionOf.series && r.editionOf.series.organizingCommunity, r.series && r.series.organizingCommunity].filter(Boolean).join('\n');
async function communities() {
  const [rows, profiles] = await Promise.all([
    prisma.contest.findMany({ where: { ...organizerPublic(), OR: NAMED }, select: { id: true, organizingCommunity: true, editionOf: { select: { organizingCommunity: true, series: { select: { organizingCommunity: true } } } }, series: { select: { organizingCommunity: true } } } }),
    prisma.organizer.findMany(),
  ]);
  const alias = new Map<string, string>();
  for (const p of profiles) for (const l of organizers.slugsOf(p)) if (l !== p.slug) alias.set(l, p.slug);
  const by = new Map<string, { slug: string; name: string; ids: Set<number> }>();
  const of = (slug: string, name: string) => { if (!by.has(slug)) by.set(slug, { slug, name, ids: new Set() }); return by.get(slug)!; };
  for (const r of rows) {
    for (const name of organizers.namesOf(levelText(r))) {
      let slug = organizers.slugOf(name);
      if (!slug) continue;
      slug = alias.get(slug) || slug;
      of(slug, name).ids.add(r.id);
    }
  }
  for (const p of profiles) { const x = of(p.slug, p.name); x.name = p.name || x.name; }
  return [...by.values()].map((x) => ({ slug: x.slug, name: x.name, events: x.ids.size }))
    .sort((a, b) => b.events - a.events || a.name.localeCompare(b.name));
}
const organizerPublic = () => (organizers.PUBLIC as Loose);

export interface Overview {
  ending: { title: string; path: string | null; id: number; days: number }[];
  top: { username: string; avatarUrl: string | null; accepted: number; words: number; entries: number }[];
  communities: { name: string; slug: string; events: number }[];
  totals: { articles: number; words: number; people: number; wikis: number; entries: number };
  month: { entries: number; words: number; people: number };
  wikis: { wiki: string; entries: number; people: number; place: { x: number; y: number } | null }[];
  series: { slug: string; title: string; shortDescription: string | null; logoUrl: string | null; editions: number }[];
  projects: { key: string; label: string; icon: string; color: string; logo: string; total: number; running: number }[];
}

async function build(): Promise<Overview> {
  const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1));
  const soon = new Date(Date.now() + 7 * DAY);
  const [[tot], [month], wikis, series, evs, ending, topRows, comms] = await Promise.all([
    prisma.$queryRaw<Loose[]>`
      SELECT COUNT(DISTINCT CASE WHEN s.status = 'approved' THEN s.pageKey END) AS articles,
             COALESCE(SUM(CASE WHEN s.status = 'approved' THEN s.wordCount ELSE 0 END), 0) AS words,
             COUNT(DISTINCT s.participantId) AS people, COUNT(DISTINCT s.wiki) AS wikis, COUNT(*) AS entries
      FROM Submission s JOIN Contest c ON c.id = s.contestId
      WHERE c.deletedAt IS NULL AND c.visibility = 'public' AND c.status <> 'draft' AND s.status <> 'withdrawn'`,
    prisma.$queryRaw<Loose[]>`
      SELECT COUNT(*) AS entries, COALESCE(SUM(CASE WHEN s.status = 'approved' THEN s.wordCount ELSE 0 END), 0) AS words,
             COUNT(DISTINCT s.participantId) AS people
      FROM Submission s JOIN Contest c ON c.id = s.contestId
      WHERE c.deletedAt IS NULL AND c.visibility = 'public' AND c.status <> 'draft' AND s.status <> 'withdrawn' AND s.submittedAt >= ${monthStart}`,
    prisma.$queryRaw<Loose[]>`
      SELECT s.wiki AS wiki, COUNT(*) AS entries, COUNT(DISTINCT s.participantId) AS people
      FROM Submission s JOIN Contest c ON c.id = s.contestId
      WHERE c.deletedAt IS NULL AND c.visibility = 'public' AND c.status <> 'draft' AND s.status <> 'withdrawn'
      GROUP BY s.wiki ORDER BY entries DESC LIMIT 12`,
    prisma.eventSeries.findMany({
      where: { deletedAt: null, visibility: 'public', status: 'active' },
      orderBy: { updatedAt: 'desc' }, take: 6,
      select: { slug: true, title: true, shortDescription: true, logoUrl: true, _count: { select: { editionRecords: { where: { deletedAt: null } } } } },
    }).catch(() => []),
    prisma.contest.findMany({ where: PUBLIC, select: { status: true, primaryWiki: true, wikis: { select: { wiki: true } } } }),
    prisma.contest.findMany({ where: { ...PUBLIC, status: 'active', endDate: { gte: new Date(), lte: soon } }, orderBy: { endDate: 'asc' }, take: 6, select: { id: true, title: true, path: true, endDate: true } }),
    prisma.$queryRaw<Loose[]>`
      SELECT u.username AS username, MAX(u.avatarUrl) AS avatarUrl, SUM(p.a) AS accepted, SUM(CASE WHEN p.a = 1 THEN p.w ELSE 0 END) AS words, COUNT(*) AS entries
      FROM (SELECT s.participantId AS uid, s.pageKey, MAX(s.status = 'approved') AS a, MAX(COALESCE(s.wordCount, 0)) AS w
            FROM Submission s JOIN Contest c ON c.id = s.contestId JOIN ContestSettings cs ON cs.contestId = c.id
            WHERE c.deletedAt IS NULL AND c.visibility = 'public' AND c.status <> 'draft' AND cs.anonymousParticipants = 0
              AND s.status <> 'withdrawn' AND s.submittedAt >= ${monthStart}
            GROUP BY s.participantId, s.pageKey) AS p JOIN User u ON u.id = p.uid
      GROUP BY u.username ORDER BY words DESC, accepted DESC, entries DESC LIMIT 3`,
    communities().catch(() => []),
  ]);
  const projects: Record<string, Overview['projects'][number]> = {};
  for (const c of evs) {
    const p = eventProject(c);
    const x = (projects[p.key] ||= { key: p.key, label: p.label, icon: p.icon, color: p.color, logo: p.logo, total: 0, running: 0 });
    x.total += 1;
    if (c.status === 'active') x.running += 1;
  }
  return {
    ending: ending.map((c) => ({ id: c.id, title: c.title, path: c.path, days: Math.max(0, Math.ceil((new Date(c.endDate!).getTime() - Date.now()) / DAY)) })),
    top: topRows.map((r) => ({ username: r.username, avatarUrl: r.avatarUrl || null, accepted: n(r.accepted), words: n(r.words), entries: n(r.entries) })),
    communities: comms.filter((x) => x.events).slice(0, 16),
    totals: { articles: n(tot.articles), words: n(tot.words), people: n(tot.people), wikis: n(tot.wikis), entries: n(tot.entries) },
    month: { entries: n(month.entries), words: n(month.words), people: n(month.people) },
    wikis: wikis.map((w) => ({ wiki: w.wiki, entries: n(w.entries), people: n(w.people), place: placeOf(w.wiki) })),
    series: series.map((s) => ({ slug: s.slug, title: s.title, shortDescription: s.shortDescription, logoUrl: s.logoUrl, editions: s._count.editionRecords })),
    projects: Object.values(projects).sort((a, b) => b.total - a.total),
  };
}

export const overview = () => every('overview', 2 * 60000, build);
