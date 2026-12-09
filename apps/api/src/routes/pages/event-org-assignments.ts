// The assignments page (/wam/2026/bn/assignments): who reviews which entry. Turning assignment on or off
// is in event-org-controls.ts (the header's menu sends it too).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { eventTypes, review, assignment } from '@zury/core';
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

  act('/distribute', async (req, c, t) => {
    // Entries handed out bind the reviewers: in "anyone of them" mode, assignment is turned on first.
    let note = '';
    if (!review.assignedMode(c.settings) && !c.wikiScope) {
      await setAssignment({ actorId: req.user!.id, contest: c.contest, mode: 'assigned' });
      note = t('Assignment is on: each reviewer now sees only their own entries.') + ' ';
    }
    const settings = { ...c.eventSettings, ...(note && { reviewAssignment: 'assigned' }) };
    const { created, unfilled } = await assignment.distribute({ actor: req.user as Loose, contest: c.contest, settings, wiki: c.wikiScope ? c.wikiScope.wiki : null });
    return note + (unfilled ? t('{n} assignments made; {m} entries still need more reviewers.', { n: created, m: unfilled }) : t('{n} assignments made.', { n: created }));
  });

  act('/reassign', async (req, c, t) => {
    const days = Math.max(1, Math.min(90, Number.parseInt(String((req.body || {}).days), 10) || 7));
    const r = await A.reassignInactive({ actor: req.user as Loose, contest: c.contest, settings: c.eventSettings, wiki: c.wikiScope ? c.wikiScope.wiki : null, days });
    if (!r.reviewers) return t('Every reviewer with entries has reviewed in the last {n} days.', { n: days });
    return t('{m} entries of {r} inactive reviewers were given to the others.', { m: r.moved, r: r.reviewers }) + (r.unfilled ? ' ' + t('{n} still need a reviewer.', { n: r.unfilled }) : '');
  });

  act('/rebalance', async (req, c, t) => {
    const r = await A.rebalance({ actor: req.user as Loose, contest: c.contest, settings: c.eventSettings, wiki: c.wikiScope ? c.wikiScope.wiki : null, mode: (req.body || {}).mode === 'equal' ? 'equal' : 'share' });
    return t('Shared out again: {m} entries changed hands.', { m: r.moved }) + (r.unfilled ? ' ' + t('{n} still need a reviewer.', { n: r.unfilled }) : '');
  });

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
