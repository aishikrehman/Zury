// Advice for the next edition, read from a finished edition's own numbers:
// weak wikis, who came back, how long reviews took, a late rush, many rejections.
// Each tip: { icon, tone: 'good' | 'warn', text, params }.
import { prisma, Prisma } from '@zury/db';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Finished: every event has ended (or the edition is marked so). */
export function finished(edition: Loose, events: Loose[], now = new Date()): boolean {
  if (['completed', 'archived'].includes(edition.status)) return true;
  if (!events.length) return false;
  return events.every((e) => ['completed', 'archived', 'cancelled'].includes(e.status) || (e.endDate && new Date(e.endDate) < now));
}

export async function forEdition({ ids, wikiRows = [], carry = null }: { ids: number[]; wikiRows?: Loose[]; carry?: Loose | null }): Promise<Loose[]> {
  if (!ids.length) return [];
  const inIds = Prisma.join(ids.map(Number));
  const tips: Loose[] = [];

  // Wikis far behind the others (by accepted entries), when there are a few to compare.
  if (wikiRows.length >= 3) {
    const mid = median(wikiRows.map((w) => Number(w.approved) || 0)) || 0;
    const weak = wikiRows.filter((w) => w.participants <= 1 || (mid > 0 && w.approved < mid * 0.25));
    if (weak.length && weak.length < wikiRows.length) tips.push({ icon: 'world-off', tone: 'warn', text: 'Weak on {wikis}: find a local organizer or partner there.', params: { wikis: weak.slice(0, 6).map((w) => w.wiki) }, wikis: true });
  }

  // Who came back from the edition before.
  if (carry && carry.before >= 5) {
    const pct = Math.round((carry.back / carry.before) * 100);
    if (pct < 25) tips.push({ icon: 'repeat-off', tone: 'warn', text: 'Only {pct}% of the last edition’s people came back: invite them before it opens.', params: { pct } });
    else if (pct >= 50) tips.push({ icon: 'repeat', tone: 'good', text: '{pct}% came back from the last edition: a loyal base, keep them close.', params: { pct } });
  }

  const [[late], [dec], waits, [left]] = await Promise.all([
    // A late rush: entries in the last three days of events that ran ten days or more.
    prisma.$queryRaw<Loose[]>`
      SELECT COUNT(*) AS n, COALESCE(SUM(s.submittedAt >= DATE_SUB(c.endDate, INTERVAL 3 DAY)), 0) AS late
      FROM Submission s JOIN Contest c ON c.id = s.contestId
      WHERE s.contestId IN (${inIds}) AND s.status <> 'withdrawn' AND c.endDate IS NOT NULL AND c.startDate IS NOT NULL AND DATEDIFF(c.endDate, c.startDate) >= 10`,
    prisma.$queryRaw<Loose[]>`
      SELECT COALESCE(SUM(status = 'approved'), 0) AS ok, COALESCE(SUM(status = 'rejected'), 0) AS no
      FROM Submission WHERE contestId IN (${inIds})`,
    // Hours from an entry to its first review made in Zury.
    prisma.$queryRaw<Loose[]>`
      SELECT TIMESTAMPDIFF(HOUR, s.submittedAt, MIN(r.createdAt)) AS h
      FROM Submission s JOIN Review r ON r.submissionId = s.id AND r.source = ''
      WHERE s.contestId IN (${inIds}) GROUP BY s.id`,
    prisma.$queryRaw<Loose[]>`SELECT COUNT(*) AS n FROM Submission WHERE contestId IN (${inIds}) AND status IN ('pending', 'validated', 'under_review')`,
  ]);

  const n = Number(late.n || 0);
  if (n >= 30) {
    const pct = Math.round((Number(late.late || 0) / n) * 100);
    if (pct >= 35) tips.push({ icon: 'clock-exclamation', tone: 'warn', text: '{pct}% of entries came in the last three days: send a reminder half-way, or give it more days.', params: { pct } });
  }

  const ok = Number(dec.ok || 0);
  const no = Number(dec.no || 0);
  if (ok + no >= 20) {
    const pct = Math.round((no / (ok + no)) * 100);
    if (pct >= 40) tips.push({ icon: 'file-x', tone: 'warn', text: '{pct}% of entries were rejected: make the rules clearer, with examples.', params: { pct } });
    else if (pct <= 10) tips.push({ icon: 'file-check', tone: 'good', text: 'Only {pct}% rejected: the rules were well understood.', params: { pct } });
  }

  const hours = waits.map((w) => Number(w.h)).filter((x) => Number.isFinite(x) && x >= 0);
  if (hours.length >= 20) {
    const days = Math.round(((median(hours) || 0) / 24) * 10) / 10;
    if (days > 7) tips.push({ icon: 'hourglass-high', tone: 'warn', text: 'An entry waited {days} days for its first review: add reviewers or share the entries out.', params: { days } });
    else if (days <= 2) tips.push({ icon: 'bolt', tone: 'good', text: 'Entries got their first review within {days} days: the jury kept up.', params: { days } });
  }

  const open = Number(left.n || 0);
  if (open) tips.push({ icon: 'list-check', tone: 'warn', text: '{n} entries were never decided: give the review a deadline and a reminder.', params: { n: open } });

  return tips;
}
