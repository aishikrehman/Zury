// An event's results page.
import { prisma } from '@zury/db';
import { review, award, eventContext } from '@zury/core';
import type { EventContext } from '../../event';
import { HttpError } from '../../auth';
import { json, type Loose } from './common';
import { leaderboard } from './leaderboard';
import { eventStats, statsPrivacy } from './stats';

// The best accepted photos (by score, then earliest), ranks shared on equal scores.
// insider: organizers and reviewers also get what was set by hand ({ jury, reason, by }) beside the final score.
async function photoWinners(c: EventContext, wiki: string | null | undefined, insider = false) {
  const round = c.settings.roundsOn ? c.settings.currentRound : null;
  const subs = await prisma.submission.findMany({
    where: { contestId: c.contest.id, status: 'approved', ...(round && { round }), ...(wiki && { wiki }) },
    select: { id: true, title: true, score: true, award: true, metadata: true, round: true, participant: { select: { username: true } } },
    orderBy: [{ score: 'desc' }, { id: 'asc' }],
    take: 1000,
  });
  const item = (s: Loose) => {
    const f: Loose = json(s.metadata).file || {};
    const th = f.thumbUrl ? String(f.thumbUrl).replace(/\/\d+px-/, '/500px-') : '';
    const o = insider ? review.overrideOf(s) : null;
    const hand = o ? { jury: o.jury ? o.jury.score : null, reason: o.reason, by: o.by } : null;
    return { hand, id: s.id, file: 'File:' + s.title.replace(/^[^:]+:/, ''), title: s.title.replace(/^[^:]+:/, '').replace(/\.[a-z0-9]+$/i, ''), by: s.participant ? s.participant.username : '', score: s.score == null ? null : Number(s.score), award: s.award, th, big: f.thumbUrl ? (f.width >= 1920 ? String(f.thumbUrl).replace(/\/\d+px-/, '/1920px-') : (f.url || f.thumbUrl)) : '' };
  };
  const ranked = (list: Loose[], n: number) => {
    const out: Loose[] = []; let rank = 0; let last: unknown;
    list.forEach((s, i) => { const sc = s.score == null ? null : Number(s.score); if (sc == null || sc !== last) { rank = i + 1; last = sc; } if (rank <= n && out.length < n) out.push({ ...item(s), rank }); });
    return out;
  };
  const awards = award.list(json(c.settings.typeConfig)).map((a) => ({ name: a.name, items: ranked(subs.filter((s) => s.award === a.name), 3) })).filter((a) => a.items.length);
  return { overall: ranked(subs, 10), awards, round };
}

export async function resultsModel(c: EventContext): Promise<Loose> {
  const can = (p: string) => c.permissions.has(p);
  const contest = c.effectiveContest;
  const hidden = c.hiddenNow;
  const insider = !hidden && (can('reviewEvent') || can('manageEvent'));
  const open = eventContext.resultsOpen(c.contest, c.settings);
  const showRanking = !hidden && (open || insider);
  const showStats = !hidden && (c.settings.publicStatisticsEnabled || can('viewStatistics'));
  const canExport = can('manageEvent') || can('exportData');
  if (hidden) return { waiting: true, waitUntil: contest.resultsAnnouncedAt || null, rows: [], showRanking: false, progress: null, published: null, showNames: false, canExport: false, showStats: false };
  if (!showRanking && !showStats) throw new HttpError(403, 'The results have not been published yet.');
  const wiki = c.wikiScope?.wiki;
  const board = showRanking ? await leaderboard({ contest: c.contest, settings: c.eventSettings, wiki }) : [];
  const rows: Loose[] = board.map((r) => ({ ...r }));
  let withWordsBy = false;
  if (rows.length && c.settings.wordCountEnabled) {
    const g = await prisma.submission.groupBy({ by: ['participantId', 'status'], where: { contestId: c.contest.id, ...(wiki && { wiki }), status: { not: 'withdrawn' } }, _sum: { wordCount: true } });
    const users = await prisma.user.findMany({ where: { id: { in: [...new Set(g.map((x) => x.participantId))] } }, select: { id: true, username: true } });
    const nameOf = Object.fromEntries(users.map((u) => [u.id, u.username]));
    const by: Record<string, Loose> = {};
    for (const x of g) { const k = x.status === 'approved' ? 'approved' : ['rejected', 'disqualified'].includes(x.status) ? 'rejected' : 'pending'; const w = (by[nameOf[x.participantId]] ||= { approved: 0, pending: 0, rejected: 0 }); w[k] += x._sum.wordCount || 0; }
    for (const r of rows) r.wordsBy = by[r.username] || { approved: 0, pending: 0, rejected: 0 };
    withWordsBy = true;
  }
  // Organizers and reviewers: how many of each person's entries an organizer set by hand.
  if (insider && rows.length) {
    const set = await prisma.submission.findMany({ where: { contestId: c.contest.id, ...(wiki && { wiki }), metadata: { contains: '"override":{' } }, select: { participantId: true, metadata: true, round: true, status: true, score: true } });
    const n = new Map<number, number>();
    for (const s of set) if (review.overrideOf(s)) n.set(s.participantId, (n.get(s.participantId) || 0) + 1);
    for (const r of rows) r.hand = n.get(r.participantId) || 0;
  }
  // Blind judging: reviewers see the ranking before it is open, but not whose entries they are.
  const blindNow = !open && eventContext.blindFor(c.permissions, c.contest, c.settings);
  const showNames = !blindNow && (!c.settings.anonymousParticipants || insider || open);
  // Without names, the names stay on the server.
  const out = rows.map((r) => ({ rank: r.rank, username: showNames ? r.username : '', submitted: r.submitted ?? r.entries, entries: r.entries, points: r.points, words: r.words, wordsBy: r.wordsBy || null, hand: r.hand || 0 }));
  const winners = showRanking && ['photo', 'photowalk'].includes(c.contest.type) ? await photoWinners(c, wiki, insider) : null;
  if (winners && !showNames) for (const w of [...winners.overall, ...winners.awards.flatMap((a) => a.items)]) w.by = '';
  const p = insider || c.eventSettings.juryStatsEnabled !== false ? await review.progress(c.contest.id, { wiki }) : null;
  return {
    waiting: false,
    rows: out,
    byWords: !!board.byWords,
    withWordsBy,
    winners,
    showRanking,
    progress: p ? { waiting: p.waiting, approved: p.approved, rejected: p.rejected, jurors: p.jurors.length } : null,
    published: open ? (contest.resultsPublishedAt || c.contest.resultsPublishedAt || true) : null,
    showNames,
    canExport,
    canManage: can('manageEvent'),
    showStats,
    stats: showStats && (c.settings.wordCountEnabled || ['words', 'both'].includes(c.settings.rankBy)) ? await eventStats(c.contest, { wiki, ...statsPrivacy(c) }) : null,
  };
}
