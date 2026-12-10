// The review window's tools on entries: delete one review, remove ticked entries from the event, and
// judge an entry at the page's latest or another revision,
// answering with JSON instead of a flash and a redirect.
// The entries page's actions: withdraw, delete for good, set a status, check again (one or all), delete the
// reviews of ticked entries, and appeal a decision, with its route
// guards in the same order: the event (404), "this event is over" (CLOSED_POST, 409), takes entries (404),
// signed in (401), then the permission (requirePermission / requireEventWide, 403).
import type { FastifyInstance, FastifyReply } from 'fastify';
import { prisma } from '@zury/db';
import { review as svc, submission, eventContext, eventTypes, audit, maintenance, wikiApi, participation } from '@zury/core';
import type { Loose } from '@zury/core';
import { HttpError, forbidden, requireAuth } from '../auth';
import { byId } from '../event';
import { load, say, sid, notFound, notOver, canJudge, type Req } from './review';
import type { EventContext } from '../event';
import { untemplateLater } from '../lib/event-part/untemplate';

type P = { Params: { id: string; sid: string }; Querystring: Loose; Body: Loose };
const anyOf = (c: EventContext, ...perms: string[]) => { if (!perms.some((p) => c.permissions.has(p))) throw forbidden(); };
const LOCKED = 'Results are locked, so the words and revision can no longer change.';

// The guards in their order. closed: the CLOSED_POST guard; entries: entriesOnly.
async function guard(req: Req, reply: FastifyReply, { closed = false, entries = false } = {}): Promise<EventContext> {
  const c = await byId(req.subject, Number(req.params.id), typeof req.query.scope === 'string' ? req.query.scope : null);
  if (!c) throw notFound('Event Not Found');
  req.permissions = c.permissions;
  if (closed) notOver(c);
  if (entries && !eventTypes.takesEntries(c.contest.type)) throw notFound('Event Not Found');
  await requireAuth(req, reply);
  return c;
}
// For actions on the whole event: in a multi-wiki event only event-wide roles count, even from a wiki's part.
const eventWide = (c: EventContext, permission: string) => { if (!(c.wikiScope || c.eventWikis.length > 1 ? c.scope.global : c.permissions).has(permission)) throw forbidden(); };
const can = (c: EventContext) => (p: string) => c.permissions.has(p);

// One entry this person may see, an action on it, and what to tell them.
async function onEntry(req: Req, c: EventContext, fn: (s: Loose) => Promise<unknown>, done: string): Promise<Loose> {
  const s = await submission.findVisible({ contestId: c.contest.id, id: sid(req), user: req.user, can: can(c), wiki: c.wikiScope?.wiki });
  if (!s) throw notFound();
  try {
    await fn(s);
  } catch (err) {
    if (!(err instanceof submission.SubmissionError || err instanceof wikiApi.WikiApiError)) throw err;
    if ((err as Loose).status === 403) throw new HttpError(403, err.message);
    return { ok: false, danger: say(err.message) };
  }
  return { ok: true, success: say(done) };
}

export default async function submissionRoutes(app: FastifyInstance) {
  // Superusers and organizers: one review deleted; the entry is decided again from the reviews left.
  app.post<{ Params: { id: string; sid: string; rid: string }; Querystring: Loose; Body: Loose }>('/events/:id/submissions/:sid/reviews/:rid/delete', async (req, reply) => {
    const c = await load(req as unknown as Req, reply, { entries: false, closed: false });
    anyOf(c, 'manageEvent', 'deleteAnything');
    const id = sid(req as unknown as Req);
    if (!/^\d{1,9}$/.test(req.params.rid)) throw notFound('Not Found');
    if (eventContext.archivedFor(c.effectiveContest, c.permissions)) return { ok: false, danger: say('This event is over: it can no longer change.'), query: `entry=${id}` };
    const done = await svc.deleteReview({ actor: req.user, contest: c.contest, settings: c.eventSettings, submissionId: id, reviewId: Number(req.params.rid) });
    return { ok: true, ...(done && { success: say('Review deleted; the entry was decided again.') }), query: `entry=${id}` };
  });

  // Organizers: several entries removed from the event at once.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/submissions/remove', async (req, reply) => {
    const c = await load(req as Req, reply, { entries: false, closed: false });
    anyOf(c, 'manageEvent');
    const ids = ([] as unknown[]).concat((req.body || {}).ids || []).map(Number).filter(Number.isInteger).slice(0, 500);
    const before = await prisma.submission.findMany({ where: { contestId: c.contest.id, id: { in: ids }, status: { not: 'withdrawn' } }, select: { id: true, wiki: true, title: true, entryType: true, metadata: true } });
    const n = await submission.removeMany({ actor: req.user, contestId: c.contest.id, ids });
    untemplateLater({ req, contest: c.contest, settings: c.settings, base: c.base, subs: before });
    return { ok: true, n, success: say('{n} entries removed.', { n }) };
  });

  // The entry becomes the page as it is now (revision and word count).
  app.post<P>('/events/:id/submissions/:sid/latest', async (req, reply) => {
    const c = await load(req as Req, reply, { entries: false, closed: false });
    const s = await prisma.submission.findFirst({ where: { id: sid(req as Req), contestId: c.contest.id } });
    if (!s) throw notFound();
    if (!(c.permissions.has('manageEvent') || ((c.scope.eventRoles || []).includes('jury') && canJudge(c, s)))) throw forbidden();
    // Published results don't move: hide them first to change an entry's revision.
    if (eventContext.resultsFinal(c.effectiveContest, c.settings)) return { ok: false, warning: say(LOCKED), query: `entry=${s.id}` };
    await submission.repin(s);
    return { ok: true, success: say('The entry is now the latest revision.'), query: `entry=${s.id}` };
  });

  // The entry judged at a given revision (its number, or a link with oldid=).
  app.post<P>('/events/:id/submissions/:sid/revision', async (req, reply) => {
    const c = await load(req as Req, reply, { entries: false, closed: false });
    const s = await prisma.submission.findFirst({ where: { id: sid(req as Req), contestId: c.contest.id } });
    if (!s) throw notFound();
    if (!(c.permissions.has('manageEvent') || (((c.scope.eventRoles || []).includes('jury') || c.permissions.has('reviewAssignedEntry')) && canJudge(c, s)))) throw forbidden();
    if (eventContext.resultsFinal(c.effectiveContest, c.settings)) return { ok: false, warning: say(LOCKED), query: `entry=${s.id}` };
    const raw = String((req.body || {}).rev || '').trim();
    const revId = Number((raw.match(/oldid=(\d+)/) || raw.match(/^(\d+)$/) || [])[1]);
    const done = revId ? await submission.pinRevision(s, revId) : null;
    return done
      ? { ok: true, success: say('The entry is now judged at revision {n}.', { n: revId }), query: `entry=${s.id}` }
      : { ok: false, danger: say('That revision was not found for this page.', { n: revId }), query: `entry=${s.id}` };
  });

  // The participant takes their entry back; reviewers or organizers remove it, as the event's "withdraw" rule allows.
  app.post<P>('/events/:id/submissions/:sid/withdraw', async (req, reply) => {
    sid(req as Req);
    const c = await guard(req as Req, reply, { closed: true });
    return onEntry(req as Req, c, async (s) => {
      const rule = participation.read(c.settings).rules.withdraw;
      const own = s.participantId === req.user!.id;
      const staff = c.permissions.has('manageEvent') || (c.scope.eventRoles || []).includes('jury');
      const staffOk = (staff && ['reviewers', 'both'].includes(rule)) || c.permissions.has('deleteAnything');
      const ok = (own && ['participant', 'both'].includes(rule)) || staffOk;
      if (!ok) throw new submission.SubmissionError('Entries cannot be removed in this event.', 403);
      // A participant may take their entry back only until its review has started.
      await (own ? submission.withdraw({ actor: req.user, submission: s, contestId: c.contest.id, untilReview: !staffOk }) : submission.changeStatus({ actor: req.user, submission: s, contestId: c.contest.id, status: 'withdrawn', note: 'Removed by a reviewer' }));
      untemplateLater({ req, contest: c.contest, settings: c.settings, base: c.base, subs: [s] });
    }, 'Entry withdrawn.');
  });

  // Superusers: one entry deleted for good (its reviews, assignments and history go with it).
  app.post<P>('/events/:id/submissions/:sid/delete', async (req, reply) => {
    sid(req as Req);
    const c = await guard(req as Req, reply);
    eventWide(c, 'deleteAnything');
    const s = await prisma.submission.findFirst({ where: { id: sid(req as Req), contestId: c.contest.id } });
    if (!s) return { ok: false };
    await prisma.submission.delete({ where: { id: s.id } });
    if (s.status !== 'withdrawn') untemplateLater({ req, contest: c.contest, settings: c.settings, base: c.base, subs: [s] });
    await maintenance.cleanOrphans().catch((err) => req.log.error(err, 'orphan clean-up'));
    await audit.record({ actorId: req.user!.id, contestId: c.contest.id, action: 'submission.deleted', entityType: 'Submission', entityId: s.id, details: { title: s.title, wiki: s.wiki, participantId: s.participantId } });
    return { ok: true, success: say('Entry deleted.') };
  });

  // Organizers: an entry's status set by hand (with a note for its history).
  app.post<P>('/events/:id/submissions/:sid/status', async (req, reply) => {
    sid(req as Req);
    const c = await guard(req as Req, reply);
    anyOf(c, 'manageEvent');
    const body = req.body || {};
    return onEntry(req as Req, c, async (s) => {
      await submission.changeStatus({ actor: req.user, submission: s, contestId: c.contest.id, status: body.status, note: typeof body.note === 'string' ? body.note : undefined });
      if (body.status === 'withdrawn' && s.status !== 'withdrawn') untemplateLater({ req, contest: c.contest, settings: c.settings, base: c.base, subs: [s] });
    }, 'Status updated.');
  });

  // Organizers: one entry checked again (fresh details from the wiki, the rules run again).
  app.post<P>('/events/:id/submissions/:sid/revalidate', async (req, reply) => {
    sid(req as Req);
    const c = await guard(req as Req, reply, { closed: true });
    anyOf(c, 'manageEvent');
    return onEntry(req as Req, c, (s) => submission.revalidate({ actor: req.user, submission: s, contest: c.contest, settings: c.eventSettings, eventWikis: c.eventWikis }), 'Entry checked again.');
  });

  // Organizers: every entry checked again, in the background. Entries from a Fountain wiki the event no
  // longer follows are withdrawn first.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/submissions/revalidate-all', async (req, reply) => {
    const c = await guard(req as Req, reply, { closed: true });
    anyOf(c, 'manageEvent');
    const list = await prisma.submission.findMany({ where: { contestId: c.contest.id, status: { in: ['pending', 'validated', 'invalid'] } }, take: 2000 });
    const followed = new Set(c.eventWikis.filter((w) => w.fountainCode).map((w) => w.wiki));
    const everything = await prisma.submission.findMany({ where: { contestId: c.contest.id, status: { not: 'withdrawn' }, metadata: { contains: '"source":"fountain"' } } });
    const orphans = everything.filter((s) => !followed.has(s.wiki));
    for (const s of orphans) await submission.changeStatus({ actor: req.user, submission: s, contestId: c.contest.id, status: 'withdrawn', note: 'Fountain no longer followed' });
    const gone = new Set(orphans.map((s) => s.id));
    const todo = list.filter((s) => !gone.has(s.id));
    const actor = req.user;
    setImmediate(async () => {
      for (const s of todo) await submission.revalidate({ actor, submission: s, contest: c.contest, settings: c.eventSettings, eventWikis: c.eventWikis }).catch(() => null);
    });
    return { ok: true, n: todo.length, success: say('Checking {n} entries again; reload in a minute to see them.', { n: todo.length }) };
  });

  // The reviews of the ticked entries deleted: organizers and superusers any, others only their own.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/bulk-delete', async (req, reply) => {
    const c = await guard(req as Req, reply, { closed: true });
    const n = await svc.deleteReviews({ contestId: c.contest.id, settings: c.eventSettings, ids: (req.body || {}).ids, actorId: req.user!.id, higher: c.permissions.has('manageEvent') || c.permissions.has('deleteAnything') });
    return { ok: true, n, success: say('{n} reviews deleted.', { n }) };
  });

  // A participant appeals the decision on their entry.
  app.post<P>('/events/:id/submissions/:sid/appeal', async (req, reply) => {
    sid(req as Req);
    const c = await guard(req as Req, reply, { closed: true, entries: true });
    const s = await prisma.submission.findFirst({ where: { id: sid(req as Req), contestId: c.contest.id } });
    if (!s) throw notFound();
    try {
      await svc.createAppeal({ user: req.user, contest: c.effectiveContest, settings: c.settings, submission: s, reason: (req.body || {}).reason });
    } catch (err) {
      if (!(err instanceof svc.ReviewError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
    return { ok: true, success: say('Appeal sent to the organizers.') };
  });
}
