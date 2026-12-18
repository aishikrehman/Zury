import { createHash } from 'crypto';
import { memo } from '../memo';
import { prisma } from '@zury/db';
import { eventTypes, review, proofread, eventContext } from '@zury/core';
import type { EventContext } from '../../event';
import type { Loose } from './common';

export type Figure = 'words' | 'proofread' | 'photos' | 'entries';
export const figureOf = (type: string): Figure => (type === 'writing' ? 'words' : type === 'proofread' ? 'proofread' : ['photo', 'photowalk'].includes(type) ? 'photos' : 'entries');
export const figureValue = (r: Row, f: Figure): number => (f === 'words' ? r.words || 0 : f === 'proofread' && r.proof ? r.proof.proofread : r.entries || 0);

export function rankingFor(c: EventContext): { visible: boolean; open: boolean; insider: boolean } {
  if (c.hiddenNow) return { visible: false, open: false, insider: false };
  const can = (p: string) => c.permissions.has(p);
  const insider = ['manageEvent', 'reviewEvent', 'viewStatistics', 'reviewAssignedEntry'].some(can) || c.scope.wikisWith('reviewAssignedEntry').length > 0;
  const open = eventContext.resultsMode(c.settings) === 'always' || eventContext.resultsOpen(c.contest, c.settings);
  const blind = !open && eventContext.blindFor(c.permissions, c.contest, c.settings);
  return { visible: !blind && (open || insider), open, insider };
}

export function eventEnded(contest: Loose): boolean {
  const endAt = contest.endDate ? new Date(contest.endDate).getTime() : 0;
  return ['completed', 'archived'].includes(contest.status) || (!!endAt && endAt < Date.now());
}

export interface ProofCounts { proofread: number; accepted: number; pending: number; validated: number; reverted: number }
export interface Row { participantId: number; submitted?: number; entries: number; points: number; words: number; username: string; rank: number; proof?: ProofCounts }
export type Board = Row[] & { byWords?: boolean };

export function leaderboard({ contest, settings, wiki }: { contest: Loose; settings: Loose; wiki?: string | null }): Promise<Board> {
  const sig = createHash('md5').update(JSON.stringify([contest.type, contest.status, contest.startDate, contest.endDate, settings])).digest('hex');
  return memo(contest.id, `board|${wiki || ''}|${sig}`, 120_000, () => boardNow({ contest, settings, wiki }));
}

async function boardNow({ contest, settings, wiki }: { contest: Loose; settings: Loose; wiki?: string | null }): Promise<Board> {
  const where = { contestId: contest.id, ...(wiki && { wiki }) };
  const typeConfig = eventTypes.readTypeConfig(contest.type, settings.typeConfig);
  let byWords = settings.rankBy ? ['words', 'both'].includes(settings.rankBy) : !!settings.wordCountEnabled;
  const rows = new Map<number, Loose>();
  if (contest.type === 'proofread') {
    const entries = await prisma.submission.findMany({ where: { ...where, status: { notIn: ['withdrawn', 'invalid'] } }, select: { participantId: true, metadata: true, wordCount: true, status: true, pageKey: true } });
    const ps = proofread.readSettings(settings);
    const jury = !!settings.juryReviewEnabled;
    for (const e of entries) {
      let meta: Loose = {}; try { meta = JSON.parse(e.metadata || '{}') || {}; } catch { meta = {}; }
      const row = rows.get(e.participantId) || { participantId: e.participantId, submitted: 0, entries: 0, points: 0, words: 0, proof: { proofread: 0, accepted: 0, pending: 0, validated: 0, reverted: 0 } };
      rows.set(e.participantId, row);
      row.submitted += 1;
      if (meta.proofRevert) { row.proof.reverted += 1; continue; }
      if (['rejected', 'disqualified'].includes(e.status)) continue;
      row.proof[String(e.pageKey).endsWith(':v') ? 'validated' : 'proofread'] += 1;
      if (e.status === 'approved') row.proof.accepted += 1;
      else if (e.status !== 'validated' || jury) row.proof.pending += 1;
      if (!['validated', 'approved'].includes(e.status)) continue;
      row.entries += 1;
      row.points += proofread.pointsFor(meta, typeConfig, settings, ps);
      row.words += e.wordCount || 0;
    }
  } else {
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
