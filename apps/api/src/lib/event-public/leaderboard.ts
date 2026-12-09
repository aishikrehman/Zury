// The ranking of an event's participants. With a jury: approved entries
// and their scores (1 point each when there are no marks). Proofread-a-thons: points per page level.
// Otherwise: entries that passed the checks.
import { prisma } from '@zury/db';
import { eventTypes, review } from '@zury/core';
import type { Loose } from './common';

export interface Row { participantId: number; submitted?: number; entries: number; points: number; words: number; username: string; rank: number }
export type Board = Row[] & { byWords?: boolean };

export async function leaderboard({ contest, settings, wiki }: { contest: Loose; settings: Loose; wiki?: string | null }): Promise<Board> {
  const where = { contestId: contest.id, ...(wiki && { wiki }) };
  const typeConfig = eventTypes.readTypeConfig(contest.type, settings.typeConfig);
  let byWords = settings.rankBy ? ['words', 'both'].includes(settings.rankBy) : !!settings.wordCountEnabled;
  const rows = new Map<number, Loose>();
  if (contest.type === 'proofread') {
    const entries = await prisma.submission.findMany({ where: { ...where, status: { in: ['validated', 'approved'] } }, select: { participantId: true, metadata: true, wordCount: true } });
    const pointsOf = (e: Loose) => {
      let level: number | undefined; try { level = JSON.parse(e.metadata || '{}').proofread?.level; } catch { level = undefined; }
      return (level ?? 0) >= 4 ? typeConfig.pointsValidated : level === 3 ? typeConfig.pointsProofread : 0;
    };
    for (const e of entries) {
      const row = rows.get(e.participantId) || { participantId: e.participantId, entries: 0, points: 0, words: 0 };
      row.entries += 1;
      row.points += pointsOf(e);
      row.words += e.wordCount || 0;
      rows.set(e.participantId, row);
    }
  } else {
    // Reviewed events count only what reviewers accepted; any review at all counts as reviewed.
    const jury = settings.juryReviewEnabled || (await prisma.review.count({ where: { contestId: contest.id }, take: 1 })) > 0;
    const byPoints = jury && (settings.rankBy ? settings.rankBy === 'points' : review.markScheme(settings).length > 0);
    const [all, counted] = await Promise.all([
      prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: { notIn: ['withdrawn'] } }, _count: { _all: true } }),
      prisma.submission.groupBy({
        by: ['participantId'],
        where: { ...where, status: jury ? 'approved' : { in: ['validated', 'approved'] }, ...(settings.roundsOn && { round: settings.currentRound }) },
        _count: { _all: true },
        _sum: { score: true, wordCount: true },
      }),
    ]);
    for (const g of all) rows.set(g.participantId, { participantId: g.participantId, submitted: g._count._all, entries: 0, points: 0, words: 0 });
    for (const g of counted) {
      const row = rows.get(g.participantId) || { participantId: g.participantId, submitted: g._count._all };
      rows.set(g.participantId, { ...row, entries: g._count._all, points: byPoints ? Number(g._sum.score || 0) : g._count._all, words: g._sum.wordCount || 0 });
    }
  }
  // Organizers and reviewers aren't ranked unless the event lets them take part.
  const barred = [...(settings.allowJuryParticipation ? [] : ['jury']), ...(settings.allowOrganizerParticipation ? [] : ['organizer'])];
  if (barred.length && rows.size) {
    const staff = await prisma.contestMembership.findMany({ where: { contestId: contest.id, role: { in: barred }, status: 'active', userId: { in: [...rows.keys()] } }, select: { userId: true } });
    for (const s of staff) rows.delete(s.userId);
  }
  if (byWords && ![...rows.values()].some((r) => r.words > 0)) byWords = false;
  const users = await prisma.user.findMany({ where: { id: { in: [...rows.keys()] } }, select: { id: true, username: true } });
  const name = Object.fromEntries(users.map((u) => [u.id, u.username]));
  const sorted = [...rows.values()]
    .map((r): Loose => ({ ...r, points: Math.round(r.points * 100) / 100, username: name[r.participantId] || "" }))
    .sort((a, b) => (byWords ? b.words - a.words : 0) || b.points - a.points || b.entries - a.entries || (b.submitted || 0) - (a.submitted || 0) || a.username.localeCompare(b.username));
  const key = (r: Loose) => [byWords ? r.words : r.points, r.entries, r.submitted || 0].join('|');
  let rank = 0;
  const ranked = sorted.map((r, i) => {
    if (i === 0 || key(r) !== key(sorted[i - 1])) rank = i + 1;
    return { ...r, rank } as Row;
  }) as Board;
  ranked.byWords = byWords;
  return ranked;
}
