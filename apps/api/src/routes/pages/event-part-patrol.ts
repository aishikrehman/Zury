import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { review as svc, participation, eventTypes, eventContext, articleWatch, submission as subSvc } from '@zury/core';
import { HttpError, forbidden } from '../../auth';
import type { EventContext } from '../../event';
import { notOver, judgedWikis, canJudge } from '../review';
import { eventFor, signedIn, notFound, say, type Loose, type PReq } from '../../lib/event-part/common';
import { checkEvent, flagsOf } from '../../lib/event-part/patrolWatch';
import { statsPrivacy } from '../../lib/event-public/stats';
import { untemplateLater } from '../../lib/event-part/untemplate';
import { similarFor } from '../../lib/event-part/similar';
import * as syncLog from '../../lib/event-org/syncLog';

type R = { Params: { id: string; sid?: string; aid?: string }; Querystring: Loose; Body: Loose };
const parse = (s: unknown): Loose => { try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };
const patrolStaff = (c: EventContext) => c.permissions.has('reviewAppeal') || c.permissions.has('manageAppeals') || c.permissions.has('manageEvent') || (c.scope.eventRoles || []).includes('jury');
const SHOWS = ['all', 'deleted', 'redirect', 'moved', 'shrunk', 'grew', 'split', 'synced', 'appeals', 'mine'];
async function syncSummary(c: EventContext): Promise<Loose[]> {
  const ws: Loose[] = await prisma.contestWiki.findMany({ where: { contestId: c.contest.id, OR: [{ fountainCode: { not: '' } }, { featherCode: { not: '' } }] }, select: { id: true, wiki: true, fountainCode: true, featherCode: true } });
  if (!ws.length) return [];
  const runs = await syncLog.forWikis(ws.map((w) => w.id));
  const out: Loose[] = [];
  for (const w of ws) {
    const kind = w.featherCode ? 'feather' : 'fountain';
    const last = (runs.get(w.id) || []).find((r) => r.ok && r.kind === kind && r.total != null);
    if (!last) continue;
    const here = await prisma.submission.count({ where: { contestId: c.contest.id, wiki: w.wiki, status: { not: 'withdrawn' } } });
    const notes: Loose[] = await prisma.submissionHistory.findMany({ where: { action: 'merged', actorId: null, submission: { contestId: c.contest.id, wiki: w.wiki, status: 'withdrawn' } }, select: { note: true, submissionId: true }, distinct: ['submissionId'] });
    const gone = notes.filter((n) => /No longer/.test(String(n.note))).length;
    if (last.total === here && !gone) continue;
    out.push({ kind, wiki: w.wiki, tool: last.total, here, twice: Math.max(0, last.total! - here), gone });
  }
  return out;
}

async function flaggedFor(c: EventContext): Promise<Loose[]> {
  const wikis = judgedWikis(c);
  const rows = await prisma.submission.findMany({
    where: { contestId: c.contest.id, status: { not: 'withdrawn' }, OR: ['"shrunk"', '"grew"', '"state":"deleted"', '"state":"redirect"', '"state":"moved"'].map((x) => ({ metadata: { contains: x } })), ...(wikis && { wiki: { in: wikis } }) },
    select: { id: true, title: true, wiki: true, url: true, status: true, revId: true, wordCount: true, metadata: true, entryType: true, participant: { select: { username: true } } },
    orderBy: { id: 'desc' }, take: 5000,
  });
  const flagged: Loose[] = rows.map((r) => ({ ...r, flags: flagsOf(r), watch: parse(r.metadata).watch || {} })).filter((r) => r.flags.length);
  const pick = { id: true, title: true, wiki: true, url: true, status: true, revId: true, wordCount: true, metadata: true, participant: { select: { username: true } }, reviews: { where: { decision: { in: ['accept', 'reject'] } }, select: { decision: true, points: true, juror: { select: { username: true } } } } };
  const split: Loose[] = await prisma.submission.findMany({
    where: { contestId: c.contest.id, status: { in: ['under_review', 'approved', 'rejected'] }, AND: [{ reviews: { some: { decision: 'accept' } } }, { reviews: { some: { decision: 'reject' } } }], ...(wikis && { wiki: { in: wikis } }) },
    select: pick as Loose, orderBy: { id: 'desc' }, take: 500,
  });
  for (const r of split) {
    const w0 = parse(r.metadata).watch || {};
    if (r.status !== 'under_review' && w0.seen && w0.seen.split) continue;
    const have = flagged.find((x) => x.id === r.id);
    if (have) { have.flags.push('split'); have.votes = r.reviews; } else flagged.push({ ...r, flags: ['split'], watch: {}, votes: r.reviews });
  }
  const st = c.eventSettings || c.settings;
  if (svc.pointsGap(st) != null) {
    const scored: Loose[] = await prisma.submission.findMany({
      where: { contestId: c.contest.id, status: { in: ['under_review', 'approved', 'rejected'] }, id: { notIn: split.map((x) => x.id) }, reviews: { some: {} }, ...(wikis && { wiki: { in: wikis } }) },
      select: pick as Loose, orderBy: { id: 'desc' }, take: 3000,
    });
    for (const r of scored) {
      if (r.reviews.length < 2 || svc.disagreement(r.reviews, st) !== 'points') continue;
      const w0 = parse(r.metadata).watch || {};
      if (r.status !== 'under_review' && w0.seen && w0.seen.split) continue;
      const have = flagged.find((x) => x.id === r.id);
      if (have) { have.flags.push('split'); have.votes = r.reviews; have.gap = true; } else flagged.push({ ...r, flags: ['split'], watch: {}, votes: r.reviews, gap: true });
    }
  }
  const gone: Loose[] = await prisma.submission.findMany({
    where: { contestId: c.contest.id, status: 'withdrawn', history: { some: { action: 'merged', actorId: null } }, ...(wikis && { wiki: { in: wikis } }) },
    select: { ...pick, history: { where: { action: 'merged', actorId: null }, select: { note: true }, orderBy: { id: 'desc' }, take: 1 } } as Loose, orderBy: { id: 'desc' }, take: 500,
  });
  const fresh = gone.filter((r) => !((parse(r.metadata).watch || {}).seen || {}).synced);
  if (fresh.length) {
    const kept: Loose[] = await prisma.submission.findMany({ where: { contestId: c.contest.id, status: { not: 'withdrawn' }, title: { in: [...new Set(fresh.map((r) => r.title))] } }, select: { id: true, title: true, wiki: true } });
    for (const r of fresh) {
      const note = String((r.history[0] || {}).note || '');
      const k = kept.find((x) => x.title === r.title && x.wiki === r.wiki);
      flagged.push({ ...r, history: undefined, flags: ['synced'], watch: {}, why: /No longer/.test(note) ? 'gone' : 'twice', keptId: k ? k.id : null });
    }
  }
  const secret = !!(c.eventSettings || {}).secretBallot && !c.permissions.has('manageEvent');
  return flagged.map(({ metadata, ...r }) => (secret && r.status === 'under_review' ? { ...r, votes: (r.votes || []).map((v: Loose) => ({ ...v, juror: null, jurorId: null, decision: null, points: null, comment: null })) } : r)); // eslint-disable-line @typescript-eslint/no-unused-vars
}

async function viewData(c: EventContext, view: string, q: string, query: Loose, userId: number): Promise<Loose | null> {
  if (view === 'decided') {
    const rows = await prisma.review.findMany({
      where: { contestId: c.contest.id, jurorId: userId, ...(q && { submission: { OR: [{ title: { contains: q } }, { participant: { username: { contains: q } } }] } }) },
      orderBy: { updatedAt: 'desc' }, take: 600,
      select: { decision: true, comment: true, updatedAt: true, submission: { select: { id: true, title: true, status: true, participant: { select: { username: true } } } } },
    });
    return { accept: rows.filter((r) => r.decision === 'accept'), reject: rows.filter((r) => r.decision === 'reject'), other: rows.filter((r) => !['accept', 'reject'].includes(r.decision)) };
  }
  if (view === 'log') {
    const kind = ['submission', 'review', 'appeal', 'assignment'].includes(query.kind) ? query.kind : '';
    const rows = await prisma.auditLog.findMany({
      where: { contestId: c.contest.id, ...(kind ? { action: { startsWith: kind } } : { OR: ['submission', 'review', 'appeal', 'assignment', 'conflict'].map((k) => ({ action: { startsWith: k } })) }), ...(q && { OR: [{ details: { contains: q } }, { actor: { username: { contains: q } } }] }) },
      orderBy: { createdAt: 'desc' }, take: 300,
      select: { id: true, action: true, details: true, createdAt: true, entityId: true, entityType: true, actor: { select: { username: true } } },
    });
    const secret = !!(c.eventSettings || {}).secretBallot && !c.permissions.has('manageEvent');
    return { rows: rows.filter((r) => !secret || !r.action.startsWith('review')).map(({ details, ...r }) => ({ ...r, d: parse(details) })), kind };
  }
  if (view === 'sections') {
    const tc = eventTypes.readTypeConfig(c.contest.type, c.eventSettings.typeConfig);
    const needed = ([] as unknown[]).concat(tc.requiredSections || []).map((x) => String(x).trim()).filter(Boolean);
    let rows: Loose[] = [];
    if (needed.length) {
      const waiting = await prisma.submission.findMany({ where: { contestId: c.contest.id, status: { in: ['pending', 'validated', 'under_review'] } }, select: { id: true, title: true, wiki: true, metadata: true, participant: { select: { username: true } } }, take: 3000 });
      rows = waiting.map(({ metadata, ...s }) => {
        const m = parse(metadata);
        const missing = Array.isArray(m.headings) ? needed.filter((h) => !m.headings.some((x: unknown) => String(x).includes(h))) : null;
        return { ...s, missing };
      }).filter((s) => s.missing === null || s.missing.length);
    }
    return { needed, rows };
  }
  return null;
}

async function actionEvent(req: PReq): Promise<EventContext> {
  const c = await eventFor(req);
  notOver(c);
  signedIn(req);
  if (!eventTypes.takesEntries(c.contest.type)) throw notFound();
  return c;
}

export default async function eventPartPatrol(app: FastifyInstance) {
  app.get<R>('/events/:id/patrol', async (req) => {
    const c = await eventFor(req as PReq);
    if (c.hiddenNow) throw new HttpError(404, 'Not Found');
    const staff = patrolStaff(c);
    const open = participation.read(c.settings).rules.appealsPublic !== 'no';
    if (!staff && !c.settings.appealsEnabled) throw new HttpError(404, 'Not Found');
    let list: Loose[] = c.settings.appealsEnabled || staff ? await svc.appeals(c.contest.id) : [];
    if (!staff && !open) {
      signedIn(req as PReq);
      list = list.filter((a) => a.userId === req.user!.id);
    }
    const { hideNames } = statsPrivacy(c);
    const noName = { username: '' };
    const flagged = staff ? (await flaggedFor(c)).map((r) => (hideNames ? { ...r, participant: noName } : r)) : [];
    const syncSum = staff ? await syncSummary(c) : [];
    const show = SHOWS.includes(req.query.show) ? req.query.show : 'all';
    const rights: Record<number, Loose> = {};
    if (req.user) for (const a of list.filter((x) => x.status === 'open')) rights[a.id] = await svc.appealRights({ actor: req.user, permissions: c.permissions, appeal: a });
    const view = (hideNames ? ['decided', 'sections'] : ['decided', 'log', 'sections']).includes(req.query.view) && staff ? req.query.view : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    let extra = view && req.user ? await viewData(c, view, q, req.query, req.user.id) : null;
    if (extra && hideNames) {
      const strip = (r: Loose) => (r.submission ? { ...r, submission: { ...r.submission, participant: noName } } : { ...r, participant: noName });
      extra = Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, Array.isArray(v) && k !== 'needed' ? v.map(strip) : v]));
    }
    return {
      appeals: list.map((a) => ({ id: a.id, userId: a.userId, status: a.status, reason: a.reason, response: a.response, createdAt: a.createdAt, user: hideNames && a.userId !== req.user?.id ? noName : a.user, resolvedBy: a.resolvedBy, submission: a.submission })),
      flagged, syncSum, staff, show, rights, view: extra ? view : '', q, extra,
    };
  });

  app.get<R>('/events/:id/patrol/similar', { config: { rateLimit: { max: 6, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await eventFor(req as PReq);
    signedIn(req as PReq);
    if (!patrolStaff(c)) throw forbidden();
    const found = await similarFor(c.contest.id, judgedWikis(c));
    return statsPrivacy(c).hideNames ? { ...found, pairs: found.pairs.map((p: Loose) => ({ ...p, a: { ...p.a, by: '' }, b: { ...p.b, by: '' } })) } : found;
  });

  app.post<R>('/events/:id/patrol/check', { config: { rateLimit: { max: 5, timeWindow: 60 * 1000 } } }, async (req) => {
    const c = await actionEvent(req as PReq);
    if (!patrolStaff(c)) throw forbidden();
    const { contest, eventSettings } = c;
    setImmediate(() => { checkEvent(contest, eventSettings).catch((err: Error) => req.log.error(`Patrol check: ${err.message}`)); });
    return { ok: true, success: say('Checking the articles against the wikis; reload in a minute.') };
  });

  for (const action of ['seen', 'refresh', 'withdraw'] as const) {
    app.post<R>(`/events/:id/patrol/:sid/${action}`, async (req) => {
      const c = await actionEvent(req as PReq);
      if (!patrolStaff(c)) throw forbidden();
      if (!/^\d{1,9}$/.test(String(req.params.sid))) throw notFound('Not Found');
      if (eventContext.archivedFor(c.effectiveContest, c.permissions)) return { ok: false, danger: say('This event is over: it can no longer change.') };
      const s1 = await prisma.submission.findFirst({ where: { id: Number(req.params.sid), contestId: c.contest.id } });
      if (!s1) throw notFound('Not Found');
      if (!['manageEvent', 'manageAppeals', 'reviewAppeal'].some((p) => c.permissions.has(p)) && !canJudge(c, s1)) throw notFound('Not Found');
      const body = req.body || {};
      if (action === 'seen') {
        await articleWatch.markSeen(s1, ['shrunk', 'grew', 'split', 'synced'].includes(body.flag) ? body.flag : 'state');
        return { ok: true, success: say('Marked as looked at.') };
      }
      if (action === 'refresh') {
        if (eventContext.resultsFinal(c.effectiveContest, c.settings)) return { ok: false, danger: say('Results are locked, so the words and revision can no longer change.') };
        await checkEvent(c.contest, c.eventSettings, { force: true, ids: [s1.id] });
        return { ok: true, success: say('Brought up to date from the wiki.') };
      }
      if (!c.permissions.has('manageEvent')) throw forbidden();
      await subSvc.changeStatus({ actor: req.user, submission: s1, contestId: c.contest.id, status: 'withdrawn', note: 'Removed from the Patrol room' });
      if (s1.status !== 'withdrawn') untemplateLater({ req, contest: c.contest, settings: c.settings, base: c.base, subs: [s1] });
      return { ok: true, success: say('Removed from the event.') };
    });
  }

  app.post<R>('/events/:id/appeals/:aid/delete', async (req) => {
    const c = await eventFor(req as PReq);
    notOver(c);
    signedIn(req as PReq);
    if (!c.permissions.has('deleteAnything')) throw forbidden();
    const id = Number(req.params.aid);
    const appeal = /^\d{1,9}$/.test(String(req.params.aid)) ? await prisma.appeal.findFirst({ where: { id, contestId: c.contest.id }, select: { id: true, status: true, submissionId: true } }) : null;
    if (appeal) {
      await prisma.$transaction(async (tx) => {
        await tx.appeal.delete({ where: { id: appeal.id } });
        if (appeal.status === 'open' && !(await tx.appeal.count({ where: { submissionId: appeal.submissionId, status: 'open' } }))) {
          const h = await tx.submissionHistory.findFirst({ where: { submissionId: appeal.submissionId, action: 'appealed' }, orderBy: { id: 'desc' }, select: { previousValue: true } });
          const back = (h && h.previousValue) || 'rejected';
          const moved = await tx.submission.updateMany({ where: { id: appeal.submissionId, status: 'appealed' }, data: { status: back } });
          if (moved.count) await tx.submissionHistory.create({ data: { submissionId: appeal.submissionId, actorId: req.user!.id, action: 'appeal_deleted', previousValue: 'appealed', newValue: back } });
        }
      });
    }
    return { ok: true, success: say('Appeal deleted.') };
  });
}
