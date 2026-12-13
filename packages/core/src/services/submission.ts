import { prisma } from '@zury/db';
import * as audit from './audit';
import type { Db } from './audit';
import { parseEntry, dbnameToHost } from '../wiki/urls';
import { config } from '../config';
import { fetchEntryMetadata } from '../wiki/entryMetadata';
import { WikiApiError } from '../wiki/api';
import { checkEntry, pageKeyFor, submissionWindow } from './submissionRules';
import { effectiveFor } from '../events/effective';
import * as improvement from '../wiki/improvement';
import * as proofread from '../wiki/proofread';
import * as awardSvc from './award';
import { readTypeConfig } from '../events/eventTypes';
import { autoAssign } from './assignment';
import { wordsFollow } from './articleWatch';
import type { Loose } from '../types';
import * as reviewSvc from './review';

const MAX_BATCH = 50;
const STATUSES = ['pending', 'validated', 'invalid', 'under_review', 'approved', 'rejected', 'disqualified', 'withdrawn', 'appealed', 'needs_fix'];
const INACTIVE = ['withdrawn', 'invalid'];
const WITHDRAWABLE = ['pending', 'validated', 'invalid', 'under_review'];

class SubmissionError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function splitLines(text: unknown): string[] {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

async function activeKeys(contestId: number, client: Db = prisma, keys: string[] | null = null): Promise<Set<string>> {
  if (keys && !keys.length) return new Set<string>();
  const rows = await client.submission.findMany({ where: { contestId, status: { notIn: INACTIVE }, ...(keys && { pageKey: { in: keys } }) }, select: { pageKey: true } });
  return new Set(rows.map((r) => r.pageKey));
}

function activeCount(contestId: number, participantId: number, client: Db = prisma) {
  return client.submission.count({ where: { contestId, participantId, status: { notIn: INACTIVE } } });
}

async function prepare({ contest, settings, participantId, participantName = null, text, eventWikis, defaultWiki, lateAllowed = false, bypassRules = false }: Loose): Promise<Loose[]> {
  const lines = splitLines(text);
  if (!lines.length) throw new SubmissionError('Enter at least one URL or title.');
  if (lines.length > MAX_BATCH) throw new SubmissionError('At most 50 entries at a time.');

  const wikis = eventWikis && eventWikis.length ? eventWikis : [{ wiki: contest.primaryWiki, overrides: '{}', status: 'active' }];
  const byWiki = new Map<string, Loose>(wikis.map((w: Loose) => [w.wiki, w]));
  const count = await activeCount(contest.id, participantId);
  const username = participantName || (participantId ? (await prisma.user.findUnique({ where: { id: participantId }, select: { username: true } }))?.username : null);

  const looked = await mapLimit(lines, 4, async (input): Promise<Loose> => {
    const ref = parseEntry(input, defaultWiki || contest.primaryWiki);
    if (ref.error) return { input, error: ref.error };
    try {
      const meta = await fetchEntryMetadata(ref as { wiki: string; title?: string }, { language: contest.language, wordCountMethod: settings?.wordCountMethod });
      const ew = meta.exists && byWiki.get(meta.wiki);
      if (ew) await improvement.annotate(meta, { contest: effectiveFor(contest, settings, ew).contest as Parameters<typeof improvement.annotate>[1]['contest'], username });
      if (ew && contest.type === 'proofread') await proofread.annotate(meta, { contest: effectiveFor(contest, settings, ew).contest, settings, username });
      return { input, meta };
    } catch (err) {
      if (err instanceof WikiApiError) return { input, error: `Could not check this entry: ${(err as Error).message}` };
      throw err;
    }
  });

  const existing = await activeKeys(contest.id, prisma, [...new Set(looked.filter((i) => i.meta).map((i) => pageKeyFor(i.meta)))]);
  const seen = new Set(existing);
  const shaSeen = await sha1Taken(contest.id, looked.map((i) => i.meta && i.meta.file && i.meta.file.sha1).filter(Boolean));
  const team = await teamNames(contest);
  let accepted = count;
  return looked.map((item) => {
    if (item.error) return { ...item, ok: false, reasons: [item.error], warnings: [] };
    const eventWiki = byWiki.get(item.meta.wiki);
    if (!eventWiki) {
      return { ...item, ok: false, reasons: [`${item.meta.wiki} is not part of this event.`], warnings: [] };
    }
    const eff = effectiveFor(contest, settings, eventWiki);
    const window = submissionWindow(eff.contest);
    const result = checkEntry({
      meta: item.meta,
      contest: eff.contest,
      settings: eff.settings,
      typeConfig: eff.typeConfig,
      existingKeys: seen,
      entriesByParticipant: accepted,
      allowedWikis: [eventWiki.wiki],
      existingSha1: shaSeen,
      teamNames: team,
      participantName: username,
    });
    if (!window.open && !lateAllowed && !bypassRules) result.hard.unshift(`${eventWiki.code}: ${window.reason}`);
    const auto = eff.settings.autoValidationEnabled;
    const MUST = /does not exist|Already submitted/;
    const blocking = bypassRules ? result.hard.filter((m) => MUST.test(m)) : [...result.hard, ...result.rules];
    const warnings = bypassRules ? [...result.hard.filter((m) => !MUST.test(m)), ...result.rules, ...result.warnings] : result.warnings;
    const ok = blocking.length === 0;
    if (ok) {
      if (item.meta.file && item.meta.file.sha1) shaSeen.add(item.meta.file.sha1);
      seen.add(pageKeyFor(item.meta));
      accepted += 1;
    }
    return { ...item, ok, reasons: blocking, warnings, status: auto ? 'validated' : 'pending' };
  });
}

async function save({ actor, contest, settings, participant, items, ensureParticipant, award = '' }: Loose): Promise<Loose[]> {
  const created = await saveEntries({ actor, contest, settings, participant, items, ensureParticipant, award });
  await autoAssign({ contest, settings, ids: created.map((c) => c.id) }).catch((err) => console.error('Automatic assignment failed:', err.message));
  return created;
}

async function saveEntries({ actor, contest, settings, participant, items, ensureParticipant, award = '' }: Loose): Promise<Loose[]> {
  const awards = awardSvc.list(readTypeConfig(contest.type, settings && settings.typeConfig));
  const chosen = awardSvc.pick(award, awards);
  const valid = items.filter((i: Loose) => i.ok);
  if (!valid.length) throw new SubmissionError('None of these entries can be submitted.');
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Contest WHERE id = ${contest.id} FOR UPDATE`;
    if (ensureParticipant) await ensureParticipant(tx);
    const keys = await activeKeys(contest.id, tx, valid.map((i: Loose) => pageKeyFor(i.meta)));
    const created: Loose[] = [];
    for (const item of valid) {
      const pageKey = pageKeyFor(item.meta);
      if (keys.has(pageKey)) continue;
      keys.add(pageKey);
      const submission = await tx.submission.create({
        data: {
          contestId: contest.id,
          participantId: participant.id,
          submittedById: actor.id,
          wiki: item.meta.wiki,
          title: item.meta.title,
          url: item.meta.url,
          pageKey,
          entryType: item.meta.entryType,
          status: item.status,
          metadata: JSON.stringify(item.meta),
          kind: item.meta?.kind === 'improved' ? 'improved' : 'new',
          wordCount: improvement.countedWords(item.meta),
          revId: item.meta?.revId ?? null,
          award: chosen || awardSvc.auto(item.meta, awards),
          validation: JSON.stringify({ errors: [], warnings: item.warnings }),
          checkedAt: new Date(),
          history: {
            create: {
              actorId: actor.id,
              action: 'submitted',
              newValue: item.status,
              note: actor.id !== participant.id ? `Submitted on behalf of ${participant.username}` : null,
            },
          },
        },
      });
      created.push(submission);
    }
    if (created.length) {
      await audit.record(
        {
          actorId: actor.id,
          contestId: contest.id,
          action: 'submissions.created',
          entityType: 'User',
          entityId: participant.id,
          details: { count: created.length, participant: participant.username, onBehalf: actor.id !== participant.id },
        },
        tx,
      );
    }
    return created;
  }, { timeout: 60000, maxWait: 10000 });
}

async function teamNames(contest: Loose): Promise<Set<string>> {
  if (!['photo', 'photowalk'].includes(contest.type)) return new Set<string>();
  const m = await prisma.contestMembership.findMany({ where: { contestId: contest.id, role: { in: ['organizer', 'jury'] }, status: 'active' }, select: { user: { select: { username: true } } } });
  return new Set(m.map((x) => String(x.user.username).toLowerCase()));
}

async function sha1Taken(contestId: number, sums: string[], exceptId: number | null = null): Promise<Set<string>> {
  const out = new Set<string>();
  for (const sum of [...new Set(sums)].slice(0, 200)) {
    const hit = await prisma.submission.findFirst({ where: { contestId, status: { not: 'withdrawn' }, metadata: { contains: `"sha1":"${sum}"` }, ...(exceptId && { NOT: { id: exceptId } }) }, select: { id: true } });
    if (hit) out.add(sum);
  }
  return out;
}

const filling = new Set<number>();
function fillMissingDetails(items: Loose[], contest: Loose): void {
  const start = contest.startDate && ['writing', 'editathon'].includes(contest.type) ? new Date(contest.startDate).getTime() : null;
  if (start) {
    const late = items.filter((s) => { if (s.kind === 'improved') return false; let m: Loose = {}; try { m = JSON.parse(s.metadata || '{}'); } catch { m = {}; } return m.createdAt && new Date(m.createdAt).getTime() < start; }).map((s) => s.id);
    if (late.length) prisma.submission.updateMany({ where: { id: { in: late } }, data: { kind: 'improved' } }).catch(() => {});
  }
  const todo = items.filter((s) => {
    if (filling.has(s.id)) return false;
    let m: Loose = {}; try { m = JSON.parse(s.metadata || '{}'); } catch { m = {}; }
    return (!m.entryType || m.entryType === 'article') && !m.createdAt && m.exists !== false;
  }).slice(0, 25);
  if (!todo.length) return;
  todo.forEach((s) => filling.add(s.id));
  setImmediate(async () => {
    for (const s of todo) {
      try {
        const fresh = await fetchEntryMetadata({ wiki: s.wiki, title: s.title }, { language: contest.language });
        let m: Loose = {}; try { m = JSON.parse(s.metadata || '{}'); } catch { m = {}; }
        const merged: Loose = fresh && fresh.exists
          ? { ...fresh, ...m, entryType: m.entryType || fresh.entryType, createdAt: fresh.createdAt, creator: fresh.creator, sizeBytes: m.sizeBytes ?? fresh.sizeBytes, currentRevId: fresh.revId }
          : { ...m, exists: false };
        const improved = start && merged.createdAt && new Date(merged.createdAt).getTime() < start;
        await prisma.submission.update({ where: { id: s.id }, data: { metadata: JSON.stringify(improved ? { ...merged, kind: 'improved' } : merged), ...(improved && { kind: 'improved' }) } });
      } catch (e) {
      } finally {
        filling.delete(s.id);
      }
    }
  });
}

async function changeStatus({ actor, submission, contestId, status, note, action = 'status_changed' }: Loose): Promise<Loose> {
  if (!STATUSES.includes(status)) throw new SubmissionError('Unknown status.');
  if (status === submission.status) return submission;
  return prisma.$transaction(async (tx) => {
    const updated = await tx.submission.update({
      where: { id: submission.id },
      data: {
        status,
        history: { create: { actorId: actor.id, action, previousValue: submission.status, newValue: status, note: note?.slice(0, 500) || null } },
      },
    });
    await audit.record(
      { actorId: actor.id, contestId, action: `submission.${action}`, entityType: 'Submission', entityId: submission.id, details: { title: submission.title, from: submission.status, to: status } },
      tx,
    );
    return updated;
  });
}

async function removeMany({ actor, contestId, ids }: Loose): Promise<number> {
  const list = ([] as unknown[]).concat(ids || []).map(Number).filter(Number.isInteger).slice(0, 500);
  const rows = await prisma.submission.findMany({ where: { contestId, id: { in: list }, status: { not: 'withdrawn' } } });
  for (const s of rows) await changeStatus({ actor, submission: s, contestId, status: 'withdrawn', note: 'Removed by an organizer' });
  return rows.length;
}

async function repin(submission: Loose): Promise<Loose | null> {
  const contest = await prisma.contest.findUnique({ where: { id: submission.contestId }, select: { language: true, type: true, startDate: true, endDate: true } });
  const meta: Loose = await fetchEntryMetadata({ wiki: submission.wiki, title: submission.title }, { language: contest?.language });
  if (!meta.exists) return null;
  const owner = await prisma.user.findUnique({ where: { id: submission.participantId }, select: { username: true } });
  if (contest) await improvement.annotate(meta as never, { contest, username: owner?.username });
  return prisma.submission.update({ where: { id: submission.id }, data: { revId: meta.revId ?? null, wordCount: improvement.countedWords(meta as never), ...(meta.kind && { kind: meta.kind }), metadata: JSON.stringify({ ...meta, currentRevId: meta.revId, ...keptMeta(submission.metadata) }) } });
}

async function pinRevision(submission: Loose, revId: number): Promise<Loose | null> {
  const host = dbnameToHost(submission.wiki);
  const q = new URLSearchParams({ action: 'query', prop: 'revisions', revids: String(revId), rvprop: 'ids|size|timestamp', format: 'json', formatversion: '2' });
  const r: Loose | null = await fetch(`https://${host}/w/api.php?${q}`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(20000) }).then((x) => x.json()).catch(() => null);
  const page = r && r.query && r.query.pages && r.query.pages[0];
  const rev = page && page.revisions && page.revisions[0];
  if (!rev || (page.title && page.title.replace(/_/g, ' ') !== submission.title.replace(/_/g, ' '))) return null;
  const meta = JSON.parse(submission.metadata || '{}');
  return prisma.submission.update({ where: { id: submission.id }, data: { revId: rev.revid, metadata: JSON.stringify({ ...meta, sizeBytes: rev.size, pinnedAt: rev.timestamp }) } });
}

function visibilityWhere({ contestId, user, can }: { contestId: number; user: Loose | null; can: (p: string) => boolean }): Loose {
  if (can('viewAllSubmissions')) return { contestId };
  return { contestId, OR: [{ status: { not: 'withdrawn' } }, ...(user ? [{ participantId: user.id }] : [])] };
}

const SORTS: Record<string, (dir: 'asc' | 'desc') => Loose[]> = {
  title: (dir) => [{ title: dir }],
  participant: (dir) => [{ participant: { username: dir } }],
  reviewers: (dir) => [{ reviews: { _count: dir } }],
  status: (dir) => [{ status: dir }],
  submitted: (dir) => [{ submittedAt: dir }],
  words: (dir) => [{ wordCount: { sort: dir, nulls: 'last' } }],
};

const HIDDEN_AS_WAITING = ['approved', 'rejected', 'disqualified', 'under_review', 'appealed'];
const maskStatus = (st: string): string => (HIDDEN_AS_WAITING.includes(st) ? 'pending' : st);

type Split = { approved: number; pending: number; rejected: number };
const zero = (): Split => ({ approved: 0, pending: 0, rejected: 0 });

async function list({ hidden = false, contestId, user, can, status, q, searchNames = false, mine, others = false, participant, kind, award = '', reviewed, skipOwn = false, wiki, sort = 'submitted', dir = 'desc', page = 1, perPage = 25 }: Loose): Promise<Loose> {
  let base: Loose = visibilityWhere({ contestId, user, can });
  if (wiki) base = { AND: [base, { wiki }] };
  if (hidden) {
    if (!user) return { items: [], total: 0, page, perPage, counts: {}, words: 0, participants: [] };
    base = { AND: [base, { OR: [{ participantId: user.id }, { reviews: { some: { jurorId: user.id } } }] }] };
    status = '';
    if (sort === 'status') sort = 'submitted';
  }
  const where: { AND: Loose[] } = { AND: [base] };
  const GROUPS: Record<string, string[]> = { pending: ['pending', 'validated', 'under_review', 'appealed'], approved: ['approved'], rejected: ['rejected', 'disqualified', 'invalid'], withdrawn: ['withdrawn'], needs_fix: ['needs_fix'] };
  if (GROUPS[status]) where.AND.push({ status: { in: GROUPS[status] } });
  else where.AND.push({ status: { not: 'withdrawn' } });
  if (q) where.AND.push(searchNames ? { OR: [{ title: { contains: q } }, { participant: { username: { contains: q } } }, { metadata: { contains: '"uploader":' + JSON.stringify(q) } }] } : { title: { contains: q } });
  if (mine && user) where.AND.push({ participantId: user.id });
  if (others && user) where.AND.push({ participantId: { not: user.id } });
  if (participant) where.AND.push({ participantId: participant });
  if (kind) where.AND.push({ kind });
  if (award) where.AND.push({ award: award === '-' ? '' : award });
  if (reviewed === 'none') where.AND.push({ reviews: { none: {} } });
  else if (reviewed === 'mine' && user) where.AND.push({ reviews: { some: { jurorId: user.id } } });
  else if (reviewed === 'notmine' && user) where.AND.push({ reviews: { none: { jurorId: user.id } } });
  if (skipOwn && user && (reviewed === 'none' || reviewed === 'notmine')) where.AND.push({ participantId: { not: user.id } });
  const [items, total, grouped, sums, byPerson, personStatus] = await Promise.all([
    prisma.submission.findMany({
      where,
      orderBy: [...(SORTS[sort] || SORTS.submitted)(dir === 'asc' ? 'asc' : 'desc'), { id: 'desc' }] as never,
      skip: (page - 1) * perPage,
      take: perPage,
      include: { participant: { select: { username: true } }, reviews: { select: { jurorId: true, decision: true, comment: true, source: true, updatedAt: true, juror: { select: { username: true } } }, orderBy: { createdAt: 'asc' } } },
    }),
    prisma.submission.count({ where }),
    prisma.submission.groupBy({ by: ['status'], where: base, _count: true }),
    prisma.submission.groupBy({ by: ['status'], where, _sum: { wordCount: true } }),
    prisma.submission.groupBy({ by: ['participantId'], where: base, _count: { _all: true }, _sum: { wordCount: true } }),
    prisma.submission.groupBy({ by: ['participantId', 'status'], where: base, _sum: { wordCount: true }, _count: { _all: true } }),
  ]) as unknown as [Loose[], number, Loose[], Loose[], Loose[], Loose[]];
  if (hidden) {
    for (const it of items) { it.status = maskStatus(it.status); it.reviews = it.reviews.filter((r: Loose) => r.jurorId === user.id); }
    for (const g of [...grouped, ...sums, ...personStatus]) g.status = maskStatus(g.status);
  }
  const kindOf = (k: string): keyof Split | 'withdrawn' => (k === 'approved' || k === 'withdrawn' ? k : k === 'rejected' || k === 'disqualified' || k === 'invalid' ? 'rejected' : 'pending');
  const wordsBy = zero();
  let words = 0;
  for (const g of sums) { const n = g._sum.wordCount || 0; const k = kindOf(g.status); if (k !== 'withdrawn') { wordsBy[k] += n; words += n; } }
  const personWords: Record<string, Split> = {};
  const personCounts: Record<string, Split> = {};
  for (const g of personStatus) {
    const k = kindOf(g.status);
    if (k === 'withdrawn') continue;
    const w = (personWords[g.participantId] ||= zero()); w[k] += g._sum.wordCount || 0;
    const c = (personCounts[g.participantId] ||= zero()); c[k] += g._count._all;
  }
  const rankOf: Record<string, number> = {};
  Object.keys(personWords).sort((a, b) => (personWords[b].approved - personWords[a].approved) || ((personCounts[b]?.approved || 0) - (personCounts[a]?.approved || 0))).forEach((id, i) => { rankOf[id] = i + 1; });
  byPerson.sort((x, y) => y._count._all - x._count._all);
  const shown = byPerson.filter((g, i) => i < 300 || g.participantId === participant);
  const names = await prisma.user.findMany({ where: { id: { in: shown.map((g) => g.participantId) } }, select: { id: true, username: true } });
  const nameOf: Record<string, string> = Object.fromEntries(names.map((u) => [u.id, u.username]));
  const participants = shown
    .map((g) => ({ id: g.participantId, username: nameOf[g.participantId] || '?', entries: g._count._all, words: g._sum.wordCount || 0, wordsBy: personWords[g.participantId] || zero(), countsBy: personCounts[g.participantId] || zero(), rank: (rankOf[g.participantId] || null) as number | null }))
    .sort((a, b) => a.username.localeCompare(b.username));
  const raw: Record<string, number> = Object.fromEntries(grouped.map((g) => [g.status, g._count]));
  const counts: Record<string, number> = { pending: 0, approved: 0, rejected: 0, withdrawn: 0 };
  for (const [k, n] of Object.entries(raw)) counts[k === 'approved' || k === 'withdrawn' ? k : k === 'rejected' || k === 'disqualified' ? 'rejected' : 'pending'] += n;
  if (raw.needs_fix) counts.needs_fix = raw.needs_fix;
  if (hidden) for (const p of participants) p.rank = null;
  return { items, total, page, perPage, counts, words, wordsBy, participants, people: byPerson.length };
}

async function findVisible({ contestId, id, user, can, wiki }: Loose): Promise<Loose | null> {
  const base = visibilityWhere({ contestId, user, can });
  return prisma.submission.findFirst({
    where: { AND: [base, { id }, ...(wiki ? [{ wiki }] : [])] },
    include: {
      participant: { select: { id: true, username: true } },
      submittedBy: { select: { username: true } },
      history: { orderBy: { id: 'desc' }, include: { actor: { select: { username: true } } } },
    },
  });
}

const STARTED_STATUSES = ['under_review', 'appealed'];
const STARTED_ACTIONS = ['reviewed', 'review_changed', 'appealed', 'appeal_accepted', 'patrol_reopened', 'flagged'];
async function reviewStartedIds(ids: number[], db: Db = prisma): Promise<Set<number>> {
  const list = [...new Set(ids.filter(Number.isInteger))];
  if (!list.length) return new Set();
  const [rows, reviews, appeals, history] = await Promise.all([
    db.submission.findMany({ where: { id: { in: list } }, select: { id: true, status: true, metadata: true } }),
    db.review.groupBy({ by: ['submissionId'], where: { submissionId: { in: list } } }),
    db.appeal.groupBy({ by: ['submissionId'], where: { submissionId: { in: list } } }),
    db.submissionHistory.groupBy({ by: ['submissionId'], where: { submissionId: { in: list }, action: { in: STARTED_ACTIONS } } }),
  ]);
  const out = new Set<number>([...reviews, ...appeals, ...history].map((r) => r.submissionId));
  for (const r of rows) if (STARTED_STATUSES.includes(r.status) || reviewSvc.holdOf(r)) out.add(r.id);
  return out;
}
const reviewStarted = async (submission: Loose, db: Db = prisma): Promise<boolean> => (await reviewStartedIds([submission.id], db)).has(submission.id);

async function withdraw({ actor, submission, contestId, untilReview = false }: Loose): Promise<Loose> {
  if (submission.participantId !== actor.id) throw new SubmissionError('Only the participant can withdraw this entry.', 403);
  if (!untilReview) {
    if (!WITHDRAWABLE.includes(submission.status)) throw new SubmissionError('This entry can no longer be withdrawn.');
    return changeStatus({ actor, submission, contestId, status: 'withdrawn', action: 'withdrawn' });
  }
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM Submission WHERE id = ${submission.id} FOR UPDATE`;
    const now = await tx.submission.findUnique({ where: { id: submission.id } });
    if (!now || !WITHDRAWABLE.includes(now.status)) throw new SubmissionError('This entry can no longer be withdrawn.');
    if (await reviewStarted(now, tx)) throw new SubmissionError('Its review has started: the entry can no longer be withdrawn.');
    const updated = await tx.submission.update({ where: { id: now.id }, data: { status: 'withdrawn', history: { create: { actorId: actor.id, action: 'withdrawn', previousValue: now.status, newValue: 'withdrawn' } } } });
    await audit.record({ actorId: actor.id, contestId, action: 'submission.withdrawn', entityType: 'Submission', entityId: now.id, details: { title: now.title, from: now.status, to: 'withdrawn' } }, tx);
    return updated;
  });
}

const KEPT_META = ['behalf', 'auto', 'hold', 'placed', 'override', 'needsFix', 'fixed', 'proofRevert', 'proofDecision', 'proofRestored'];
function keptMeta(raw: unknown): Loose {
  let m: Loose = {};
  try { m = JSON.parse(String(raw || '{}')) || {}; } catch { m = {}; }
  return Object.fromEntries(KEPT_META.filter((k) => m[k] !== undefined).map((k) => [k, m[k]]));
}

async function revalidate({ actor, submission, contest, settings, eventWikis = [] }: Loose): Promise<Loose> {
  const meta: Loose = await fetchEntryMetadata({ wiki: submission.wiki, title: submission.title }, { language: contest.language, wordCountMethod: settings?.wordCountMethod });
  const eventWiki = (eventWikis as Loose[]).find((w) => w.wiki === submission.wiki);
  const eff = effectiveFor(contest, settings, eventWiki);
  const owner = await prisma.user.findUnique({ where: { id: submission.participantId }, select: { username: true } });
  await improvement.annotate(meta as never, { contest: eff.contest as never, username: owner?.username });
  if (contest.type === 'proofread') await proofread.annotate(meta, { contest: eff.contest, settings, username: owner?.username });
  const others = await activeKeys(contest.id, prisma, [pageKeyFor(meta)]);
  others.delete(submission.pageKey);
  const result = checkEntry({
    meta,
    contest: eff.contest,
    settings: eff.settings,
    typeConfig: eff.typeConfig,
    existingKeys: others,
    existingSha1: await sha1Taken(contest.id, meta.file && meta.file.sha1 ? [meta.file.sha1] : [], submission.id),
    teamNames: await teamNames(contest),
    participantName: owner?.username,
    entriesByParticipant: 0,
    allowedWikis: eventWikis.length ? (eventWikis as Loose[]).map((w) => w.wiki) : undefined,
  });
  const errors = [...result.hard, ...result.rules];
  let status = submission.status;
  if (eff.settings.autoValidationEnabled && ['pending', 'validated', 'invalid'].includes(status)) status = errors.length ? 'invalid' : 'validated';
  return prisma.$transaction(async (tx) => tx.submission.update({
    where: { id: submission.id },
    data: {
      metadata: JSON.stringify(meta.exists ? { ...meta, currentRevId: meta.revId, revId: submission.revId || meta.revId, ...keptMeta(submission.metadata) } : { ...JSON.parse(submission.metadata), exists: false }),
      ...(meta.exists && (!submission.revId || wordsFollow(contest, eff.settings, submission.status)) && { wordCount: improvement.countedWords(meta as never), revId: meta.revId ?? null }),
      ...(meta.exists && meta.kind && { kind: meta.kind }),
      validation: JSON.stringify({ errors, warnings: result.warnings }),
      checkedAt: new Date(),
      status,
      history: { create: { actorId: actor.id, action: 'revalidated', previousValue: submission.status, newValue: status, note: errors.length ? errors.join(' ') : 'All checks passed.' } },
    },
  }));
}

const GROUP: Record<string, string> = { approved: 'accepted', rejected: 'rejected', disqualified: 'rejected', invalid: 'rejected' };
const groupOf = (status: string): string => GROUP[status] || 'pending';
function fixNote(raw: unknown): { note: string; at: string | null } | null {
  try { const f = (JSON.parse(String(raw || '{}')) || {}).needsFix; return f && f.note ? { note: String(f.note), at: f.at || null } : null; } catch { return null; }
}

async function myEntries(userId: number, contestId: number): Promise<{ entries: Loose[]; counts: Record<string, number> }> {
  const rows = await prisma.submission.findMany({
    where: { participantId: userId, contestId, status: { not: 'withdrawn' } },
    orderBy: { submittedAt: 'desc' },
    take: 200,
    select: { id: true, title: true, wiki: true, status: true, wordCount: true, submittedAt: true, metadata: true, reviews: { where: { comment: { not: '' } }, select: { comment: true, decision: true }, orderBy: { createdAt: 'asc' } } },
  });
  const entries = rows.map(({ metadata, ...r }) => ({ ...r, group: groupOf(r.status), comments: ['accepted', 'rejected'].includes(groupOf(r.status)) ? r.reviews.map((v) => v.comment) : [], fix: r.status === 'needs_fix' ? fixNote(metadata) : null }));
  const counts: Record<string, number> = { accepted: 0, pending: 0, rejected: 0 };
  for (const e of entries) counts[e.group] += 1;
  return { entries, counts };
}

function maskMine(m: { entries: Loose[]; counts: Record<string, number> }) {
  const entries = m.entries.map((e) => ({ ...e, status: maskStatus(e.status), group: e.group === 'rejected' && e.status === 'invalid' ? 'rejected' : 'pending', comments: [], reviews: [] }));
  const counts: Record<string, number> = { accepted: 0, pending: 0, rejected: 0 };
  for (const e of entries) counts[e.group] += 1;
  return { ...m, entries, counts };
}

export {
  MAX_BATCH, STATUSES, INACTIVE, WITHDRAWABLE, SubmissionError, splitLines, mapLimit, activeKeys, activeCount, prepare, save, saveEntries, teamNames, sha1Taken, fillMissingDetails, changeStatus, removeMany, repin, pinRevision,
  SORTS, HIDDEN_AS_WAITING, maskStatus, list, findVisible, withdraw, reviewStarted, reviewStartedIds, revalidate, myEntries, maskMine, fixNote,
};
