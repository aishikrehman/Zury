// The assignments page (/wam/2026/bn/assignments): who reviews which entry. Turning assignment on or off
// is in event-org-controls.ts (the header's menu sends it too).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { eventTypes, review } from '@zury/core';
import type { Loose } from '@zury/core';
import { i18n } from '@zury/shared';
import { HttpError } from '../../auth';
import { languageFor, dictionary } from '../shell';
import { wikiLocalFor } from '../../eventLook';
import { orgEvent } from './event-org-config';
import * as A from '../../lib/event-org/assignments';
import { setAssignment } from '../../lib/event-org/controls';

type Req = FastifyRequest<{ Params: Loose & { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });

async function assignEvent(req: Req, reply: FastifyReply) {
  const c = await orgEvent(req, reply, 'assignJury', 'manageAssignments');
  if (eventTypes.EVENT_TYPES[c.contest.type]?.entries === false) throw new HttpError(404, 'Not Found');
  return c;
}

// Inside one wiki's page, an organizer works on that wiki's entries only.
async function entryInScope(c: Loose, submissionId: number) {
  if (!Number.isSafeInteger(submissionId) || submissionId < 1) throw new A.AssignError('That entry is not part of this event.');
  const entry = await prisma.submission.findFirst({ where: { id: submissionId, contestId: c.contest.id }, select: { wiki: true } });
  if (!entry || (c.wikiScope && entry.wiki !== c.wikiScope.wiki)) throw new A.AssignError('That entry is not part of this wiki.');
}

export default async function orgAssignmentsRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/assignments', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await assignEvent(req as Req, reply);
    const wiki = c.wikiScope ? c.wikiScope.wiki : null;
    const ov = await A.overview({ contestId: c.contest.id, settings: c.eventSettings, wiki });
    const local = await wikiLocalFor(languageFor(req));
    const many = c.eventWikis.length > 1 && !c.wikiScope;
    const can = (p: string) => c.permissions.has(p);
    return {
      overview: {
        ...ov,
        jurors: ov.jurors.map((j) => ({ ...j, wikiText: many ? (j.wikis.includes('') ? null : j.wikis.map((w) => local(w)).join(', ')) : undefined })),
        entries: ov.entries.map((e) => ({ ...e, wikiText: many ? local(e.wiki) : undefined })),
      },
      conflicts: await A.conflicts(c.contest.id),
      assignedMode: review.assignedMode(c.settings),
      assignMode: c.settings.reviewAssignment || 'open',
      // Assignments still open (not reviewed) on entries waiting for the jury.
      openAssignments: await prisma.reviewAssignment.count({ where: { contestId: c.contest.id, submission: { status: { in: review.REVIEWABLE as string[] } } } }),
      wikiScope: !!c.wikiScope,
      many,
      // The People / Assignments tabs.
      peopleTabs: !!c.settings.juryReviewEnabled && (can('assignJury') || can('manageAssignments')),
    };
  });

  // Every action answers with its note; the page reads itself again.
  const act = (path: string, fn: (req: Req, c: Loose, t: (s: string, v?: Loose) => string) => Promise<string>) =>
    app.post<{ Params: Loose & { id: string }; Querystring: Loose; Body: Loose }>(`/events/:id/assignments${path}`, async (req, reply) => {
      const c = await assignEvent(req as Req, reply);
      const code = languageFor(req);
      const t = i18n.translator(code, dictionary(code)) as (s: string, v?: Loose) => string;
      try {
        return { ok: true, success: say(await fn(req as Req, c, t)) };
      } catch (err) {
        if (!(err instanceof A.AssignError) && !(err instanceof review.ReviewError)) throw err;
        return { ok: false, danger: say((err as Error).message) };
      }
    });

  // Sharing out, rebalancing and the inactive's entries: sent without a token, the answer is a preview (nothing
  // saved); sent again with the preview's token, the same plan is saved. If the plan has come out differently
  // since (entries, reviewers or conflicts changed), nothing is saved and the new preview comes back instead.
  const planned = (path: string, toJob: (body: Loose) => A.Job, done: (r: Awaited<ReturnType<typeof A.run>>, t: (s: string, v?: Loose) => string) => string) =>
    app.post<{ Params: Loose & { id: string }; Querystring: Loose; Body: Loose }>(`/events/:id/assignments${path}`, async (req, reply) => {
      const c = await assignEvent(req as Req, reply);
      const code = languageFor(req);
      const t = i18n.translator(code, dictionary(code)) as (s: string, v?: Loose) => string;
      const body = (req.body || {}) as Loose;
      const job = toJob(body);
      const wiki = c.wikiScope ? c.wikiScope.wiki : null;
      // Entries handed out bind the reviewers: in "anyone of them" mode, sharing out turns assignment on first.
      const turnOn = job.kind === 'distribute' && !review.assignedMode(c.settings) && !c.wikiScope;
      const settings = { ...c.eventSettings, ...(turnOn && { reviewAssignment: 'assigned' }) };
      const prepared = await A.prepare({ contest: c.contest, settings, wiki, job });
      if (job.kind === 'reassign' && !prepared.inactive.length) return { ok: true, success: say(t('Every reviewer with entries has reviewed in the last {n} days.', { n: job.days })) };
      if (job.kind === 'overdue' && !prepared.inactive.length) return { ok: true, success: say(t('No entry is overdue.')) };
      const show = async () => ({ ...(await A.describe({ contest: c.contest, prepared, local: await wikiLocalFor(code), many: c.eventWikis.length > 1 && !c.wikiScope })), turnOn });
      const token = typeof body.token === 'string' ? body.token : '';
      if (!token) return { ok: true, preview: await show() };
      if (token !== prepared.token) return { ok: true, warning: say(t('Something changed since the preview, so nothing was assigned. Check the new preview.')), preview: await show() };
      let note = '';
      if (turnOn) {
        await setAssignment({ actorId: req.user!.id, contest: c.contest, mode: 'assigned' });
        note = t('Assignment is on: each reviewer now sees only their own entries.') + ' ';
      }
      const r = await A.run({ actor: req.user as Loose, contest: c.contest, wiki, prepared });
      return { ok: true, success: say(note + done(r, t)) };
    });

  planned('/distribute', () => ({ kind: 'distribute' }), (r, t) =>
    r.unfilled ? t('{n} assignments made; {m} entries still need more reviewers.', { n: r.created, m: r.unfilled }) : t('{n} assignments made.', { n: r.created }));

  planned('/reassign', (b) => ({ kind: 'reassign', days: Math.max(1, Math.min(90, Number.parseInt(String(b.days), 10) || 7)) }), (r, t) =>
    t('{m} entries of {r} inactive reviewers were given to the others.', { m: r.taken, r: r.reviewers }) + (r.unfilled ? ' ' + t('{n} still need a reviewer.', { n: r.unfilled }) : ''));

  planned('/rebalance', (b) => ({ kind: 'rebalance', mode: b.mode === 'equal' ? 'equal' : 'share' }), (r, t) =>
    t('Shared out again: {m} entries changed hands.', { m: r.moved }) + (r.unfilled ? ' ' + t('{n} still need a reviewer.', { n: r.unfilled }) : ''));

  planned('/overdue', () => ({ kind: 'overdue' }), (r, t) =>
    t('{m} overdue entries of {r} reviewers were given to the others.', { m: r.taken, r: r.reviewers }) + (r.unfilled ? ' ' + t('{n} still need a reviewer.', { n: r.unfilled }) : ''));

  act('/conflicts', async (req, c, t) => {
    const n = await A.addConflict({ actor: req.user as Loose, contest: c.contest, jurorName: (req.body || {}).juror, participantName: (req.body || {}).participant });
    return t('Conflict of interest saved.') + (n ? ' ' + t('{n} assignments between them were taken back.', { n }) : '');
  });

  act('/conflicts/:conflictId/remove', async (req, c, t) => {
    await A.removeConflict({ actor: req.user as Loose, contest: c.contest, id: Number(req.params.conflictId) });
    return t('Conflict of interest removed.');
  });

  act('/add', async (req, c, t) => {
    const submissionId = Number((req.body || {}).submissionId);
    await entryInScope(c, submissionId);
    await A.assign({ actor: req.user as Loose, contest: c.contest, settings: c.eventSettings, submissionId, jurorId: Number((req.body || {}).jurorId) });
    return t('Assigned.');
  });

  // One unreviewed entry handed from its reviewer to another.
  act('/:assignmentId/move', async (req, c, t) => {
    const a = await prisma.reviewAssignment.findFirst({ where: { id: Number(req.params.assignmentId) || 0, contestId: c.contest.id }, select: { submissionId: true } });
    if (a) await entryInScope(c, a.submissionId);
    await A.move({ actor: req.user as Loose, contest: c.contest, settings: c.eventSettings, assignmentId: Number(req.params.assignmentId), jurorId: Number((req.body || {}).jurorId) });
    return t('Given to another reviewer.');
  });

  act('/:assignmentId/remove', async (req, c, t) => {
    const a = await prisma.reviewAssignment.findFirst({ where: { id: Number(req.params.assignmentId) || 0, contestId: c.contest.id }, select: { submissionId: true } });
    if (a) await entryInScope(c, a.submissionId);
    await A.unassign({ actor: req.user as Loose, contest: c.contest, assignmentId: Number(req.params.assignmentId) });
    return t('Assignment removed.');
  });

  act('/release/:jurorId', async (req, c, t) => {
    const n = await A.releaseJuror({ actor: req.user as Loose, contest: c.contest, jurorId: Number(req.params.jurorId), wiki: c.wikiScope ? c.wikiScope.wiki : null });
    return t('{n} unreviewed entries taken back.', { n });
  });
}
