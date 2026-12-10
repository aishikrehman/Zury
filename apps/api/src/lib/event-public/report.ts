// An event's end report: its numbers, a day-by-day chart, the winners
// (once results are open) and the wikis; as a page to print or save as PDF, as wikitext to copy, or put on a wiki
// page by an organizer with their own login.
import { prisma, Prisma } from '@zury/db';
import { eventContext, config } from '@zury/core';
import type { EventContext } from '../../event';
import type { Loose } from './common';
import { hostOf } from './front';
import { eventStats, statsPrivacy } from './stats';
import { leaderboard } from './leaderboard';
import { publishedBoard } from './resultsCopy';

// The biggest accepted entries (up to 8), each with its picture from the wiki when it has one.
async function pictures(contestIds: number[]) {
  const rows: Loose[] = await prisma.submission.findMany({
    where: { contestId: { in: contestIds }, status: 'approved' },
    orderBy: [{ wordCount: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    distinct: ['pageKey'], take: 8,
    select: { title: true, url: true, wiki: true, wordCount: true, participant: { select: { username: true } } },
  });
  const byWiki = new Map<string, Loose[]>();
  rows.forEach((r) => byWiki.set(r.wiki, [...(byWiki.get(r.wiki) || []), r]));
  await Promise.all([...byWiki.entries()].map(async ([wiki, list]) => {
    try {
      const q = new URLSearchParams({ action: 'query', prop: 'pageimages', piprop: 'thumbnail', pithumbsize: '360', titles: list.map((r) => r.title).join('|'), format: 'json', formatversion: '2', redirects: '1' });
      const out = (await fetch(`https://${hostOf(wiki)}/w/api.php?${q}`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(4000) }).then((x) => x.json())) as Loose;
      const norm = new Map<string, string>([...(out.query.normalized || []), ...(out.query.redirects || [])].map((n: Loose) => [n.from, n.to]));
      const thumbs = new Map<string, string>((out.query.pages || []).filter((p: Loose) => p.thumbnail).map((p: Loose) => [p.title, p.thumbnail.source]));
      list.forEach((r) => { const t = norm.get(r.title) || r.title; r.thumb = thumbs.get(norm.get(t) || t) || null; });
    } catch { /* no pictures from this wiki now */ }
  }));
  return rows.map((r) => ({ title: r.title, url: r.url, wiki: r.wiki, words: r.wordCount || 0, by: r.participant ? r.participant.username : '', thumb: r.thumb && /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(r.thumb) ? r.thumb.split('?')[0] : null }));
}

async function byWiki(contestIds: number[]) {
  const ids = [...new Set(contestIds)].map(Number).filter(Number.isInteger);
  if (!ids.length) return [];
  const rows = await prisma.$queryRaw<Loose[]>`
    SELECT wiki, COUNT(DISTINCT pageKey) AS entries, COUNT(DISTINCT CASE WHEN status = 'approved' THEN pageKey END) AS approved,
           COUNT(DISTINCT participantId) AS participants
    FROM Submission WHERE contestId IN (${Prisma.join(ids)}) AND status <> 'withdrawn' GROUP BY wiki ORDER BY entries DESC`;
  return rows.map((r) => ({ wiki: r.wiki as string, entries: Number(r.entries), approved: Number(r.approved), participants: Number(r.participants) }));
}

/** Same rule as the statistics page. */
export const canSeeReport = (c: EventContext) => !!c.settings.publicStatisticsEnabled || c.permissions.has('viewStatistics');

export async function gather(c: EventContext) {
  const contest = c.contest;
  const wiki = c.wikiScope ? c.wikiScope.wiki : null;
  const s = await eventStats(contest, { wiki, ...statsPrivacy(c) });
  const open = eventContext.resultsOpen(contest, c.settings);
  let winners: Loose[] = [];
  if (open) {
    const rows: Loose[] = (await publishedBoard(contest, c.settings, wiki)) || await leaderboard({ contest, settings: c.eventSettings, wiki });
    const anonymous = !!c.settings.anonymousParticipants;
    winners = rows.slice(0, 10).map((r, i) => ({ rank: r.rank || i + 1, name: anonymous ? null : r.username || (r.user && r.user.username) || null, accepted: r.entries ?? 0, words: r.words ?? 0, points: r.points ?? null }));
  }
  const wikis = wiki ? [] : await byWiki([contest.id]);
  return {
    c: {
      title: contest.title, startDate: contest.startDate, endDate: contest.endDate, timezone: contest.timezone || 'UTC', primaryWiki: contest.primaryWiki,
      logoUrl: contest.logoUrl || (c.edition && c.edition.logoUrl) || (c.series && c.series.logoUrl) || null,
    },
    open,
    final: open && eventContext.resultsFinal(contest, c.settings),
    winners,
    wikis: wikis.length > 1 ? wikis : [],
    nums: {
      participants: s.roles.participant || 0,
      entries: s.active,
      accepted: s.status.approved || 0,
      words: s.approvedWords,
      reviews: s.reviewsGiven,
      reviewers: s.reviewersActive,
      withAccepted: s.peopleAccepted,
      stand: s.survival && s.survival.checked ? Math.round((s.survival.stand / s.survival.checked) * 100) : null,
    },
    series: s.series,
    pictures: await pictures([contest.id]),
  };
}

const dateEn = (d: unknown, timeZone = 'UTC') => {
  if (!d) return '';
  try { return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone }).format(new Date(d as string)); } catch { return new Date(d as string).toISOString().slice(0, 10); }
};

// The report as wikitext (plain tables, no local templates).
export function wikitext(r: Loose, { t, site, base }: { t: (s: string, v?: Loose) => string; site: string; base: string }) {
  const n = (x: unknown) => Number(x || 0).toLocaleString('en');
  const lines: string[] = [];
  lines.push(`== ${t('Report')}: ${r.c.title} ==`);
  lines.push(`${r.c.startDate ? dateEn(r.c.startDate, r.c.timezone) : ''} – ${r.c.endDate ? dateEn(r.c.endDate, r.c.timezone) : ''} · [${site}${base || ''} Zury]`);
  lines.push('');
  lines.push('{| class="wikitable"');
  ([[t('Participants'), r.nums.participants], [t('Entries'), r.nums.entries], [t('Accepted'), r.nums.accepted], [t('Accepted words'), r.nums.words], [t('Reviews'), r.nums.reviews], [t('Reviewers'), r.nums.reviewers]] as [string, number][])
    .forEach(([k, v]) => { lines.push('|-'); lines.push(`! ${k}`); lines.push(`| ${n(v)}`); });
  if (r.nums.stand != null) { lines.push('|-'); lines.push(`! ${t('Accepted articles still standing')}`); lines.push(`| ${r.nums.stand}%`); }
  lines.push('|}');
  if (r.winners.length) {
    lines.push('');
    lines.push(`=== ${t('Results')}${r.final ? '' : ` (${t('not final')})`} ===`);
    lines.push('{| class="wikitable sortable"');
    lines.push(`! # !! ${t('Participant')} !! ${t('Accepted')} !! ${t('Words')}`);
    r.winners.forEach((w: Loose) => { lines.push('|-'); lines.push(`| ${w.rank} || ${w.name ? `[[User:${w.name}|${w.name}]]` : '—'} || ${n(w.accepted)} || ${n(w.words)}`); });
    lines.push('|}');
  }
  if (r.wikis.length) {
    lines.push('');
    lines.push(`=== ${t('Wikis')} ===`);
    lines.push('{| class="wikitable sortable"');
    lines.push(`! ${t('Wiki')} !! ${t('Participants')} !! ${t('Entries')} !! ${t('Accepted')}`);
    r.wikis.forEach((w: Loose) => { lines.push('|-'); lines.push(`| ${w.wiki} || ${n(w.participants)} || ${n(w.entries)} || ${n(w.approved)}`); });
    lines.push('|}');
  }
  return lines.join('\n');
}
