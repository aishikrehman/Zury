// An event's numbers.
import { prisma } from '@zury/db';
import type { Loose } from '../types';

const DECIDED = ['approved', 'rejected', 'disqualified'];
const INACTIVE = ['withdrawn'];
const toMap = (rows: Loose[], key: string): Record<string, number> => Object.fromEntries(rows.map((r) => [r[key], r._count._all]));

/** Entries by status, how far reviewing has got, people by role, and words by outcome (when words count). */
export async function keyStats(contest: Loose, { wiki }: { wiki?: string | null } = {}) {
  const where = { contestId: contest.id, ...(wiki && { wiki }) };
  const [byStatus, memberships, rankRow] = await Promise.all([
    prisma.submission.groupBy({ by: ['status'], where, _count: { _all: true }, _sum: { wordCount: true } }),
    prisma.contestMembership.groupBy({ by: ['role'], where: { contestId: contest.id, status: 'active' }, _count: { _all: true } }),
    prisma.contestSettings.findUnique({ where: { contestId: contest.id }, select: { rankBy: true, wordCountEnabled: true } }),
  ]);
  const status = toMap(byStatus, 'status');
  const total = Object.values(status).reduce((a, b) => a + b, 0);
  const active = total - (status.withdrawn || 0);
  const decided = DECIDED.reduce((n, s) => n + (status[s] || 0), 0);
  let wordStats: Loose | null = null;
  if (rankRow && (rankRow.wordCountEnabled || ['words', 'both'].includes(rankRow.rankBy as string))) {
    const ws: Record<string, number> = Object.fromEntries(byStatus.filter((r) => !INACTIVE.includes(r.status)).map((r) => [r.status, r._sum.wordCount || 0]));
    const sum = (keys: string[]) => ({ words: keys.reduce((a, k) => a + (ws[k] || 0), 0) });
    const all = sum(Object.keys(ws));
    const accepted = sum(['approved']);
    const rejected = sum(['rejected', 'disqualified', 'invalid']);
    wordStats = { all, accepted, rejected, pending: { words: all.words - accepted.words - rejected.words } };
  }
  return { total, active, status, decided, reviewProgress: active ? Math.round((decided / active) * 100) : 0, roles: toMap(memberships, 'role'), wordStats };
}
