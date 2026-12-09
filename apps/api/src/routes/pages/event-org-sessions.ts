// An activity's sessions (/workshop/sessions and /workshop/sessions/12): the list, one session, adding one,
// registering, cancelling, attendance and the report.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { eventTypes, membership } from '@zury/core';
import type { Loose } from '@zury/core';
import { byId, type EventContext } from '../../event';
import { HttpError, forbidden, requireAuth } from '../../auth';
import { languageFor } from '../shell';
import { wikiLocalFor } from '../../eventLook';
import { orgEvent } from './event-org-config';
import * as S from '../../lib/event-org/sessions';

type Req = FastifyRequest<{ Params: Loose & { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });
const certificateAfter = (c: EventContext) => (eventTypes.readTypeConfig(c.contest.type, c.settings.typeConfig) as Loose).minSessionsForCertificate || 0;

// Anyone who may see the event; activities only.
async function activity(req: Req): Promise<EventContext> {
  const c = await byId(req.subject, Number(req.params.id), typeof req.query.scope === 'string' && req.query.scope ? req.query.scope : null);
  if (!c) throw new HttpError(404, 'Event Not Found');
  req.permissions = c.permissions;
  if (!eventTypes.EVENT_TYPES[c.contest.type]?.activity) throw new HttpError(404, 'Not Found');
  return c;
}
async function managed(req: Req, reply: FastifyReply): Promise<EventContext> {
  const c = await orgEvent(req, reply, 'manageEvent');
  if (!eventTypes.EVENT_TYPES[c.contest.type]?.activity) throw new HttpError(404, 'Not Found');
  return c;
}
// One session of this event (and of this wiki, in a wiki's part).
async function sessionOf(c: EventContext, id: unknown) {
  const s = await S.find(c.contest.id, Number(id) || 0);
  if (!s || (c.wikiScope && s.wiki && s.wiki !== c.wikiScope.wiki)) throw new HttpError(404, 'Session Not Found');
  return s;
}
const labels = () => ({ modes: S.MODES, statuses: S.STATUSES, attendanceLabels: S.ATTENDANCE });

export default async function orgSessionsRoutes(app: FastifyInstance) {
  async function listPage(req: Req, c: EventContext, form: Loose = {}, errors: Loose = {}) {
    const canManage = c.permissions.has('manageEvent');
    const user = req.user as Loose | null;
    const [sessions, summary] = await Promise.all([
      S.list(c.contest.id, { wiki: c.wikiScope ? c.wikiScope.wiki : null, userId: user ? user.id : null }),
      S.attendanceSummary(c.contest.id, certificateAfter(c)),
    ]);
    const local = await wikiLocalFor(languageFor(req));
    return {
      sessions: sessions.map((s) => ({ ...s, wikiName: s.wiki && !c.wikiScope ? local(s.wiki) : '' })),
      summary: canManage ? summary : summary.filter((s) => user && s.userId === user.id),
      certificateAfter: certificateAfter(c),
      canManage,
      form: { mode: 'offline', status: 'open', ...form },
      errors,
      tz: c.effectiveContest.timezone,
      signedIn: !!user,
      ...labels(),
    };
  }

  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/sessions', async (req) => {
    const c = await activity(req as unknown as Req);
    return listPage(req as unknown as Req, c);
  });

  app.get<{ Params: { id: string; sessionId: string }; Querystring: Loose }>('/events/:id/org/sessions/:sessionId', async (req) => {
    const c = await activity(req as unknown as Req);
    const session = await sessionOf(c, req.params.sessionId);
    const user = req.user as Loose | null;
    const local = await wikiLocalFor(languageFor(req));
    return {
      session: { ...session, wikiName: session.wiki ? local(session.wiki) : '' },
      mine: (user && session.attendances.find((a) => a.userId === user.id)?.status) || null,
      canManage: c.permissions.has('manageEvent'),
      tz: c.effectiveContest.timezone,
      signedIn: !!user,
      ...labels(),
    };
  });

  // A new session (organizers); problems come back with the form as sent.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/sessions', async (req, reply) => {
    const c = await managed(req as unknown as Req, reply);
    const { errors, data } = S.parse(req.body || {}, c.effectiveContest.timezone);
    if (Object.keys(errors).length) return { ok: false, page: await listPage(req as unknown as Req, c, req.body || {}, errors) };
    await S.create({ actorId: req.user!.id, contest: c.contest, data, wiki: c.wikiScope ? c.wikiScope.wiki : '' });
    return { ok: true, success: say('Session “{title}” added.', { title: data.title }) };
  });

  // Actions on one session: the note comes back and the page reads itself again.
  const act = (path: string, manage: boolean, fn: (req: Req, c: EventContext, s: Loose) => Promise<Loose>) =>
    app.post<{ Params: { id: string; sessionId: string }; Querystring: Loose; Body: Loose }>(`/events/:id/sessions/:sessionId/${path}`, async (req, reply) => {
      let c: EventContext;
      if (manage) c = await managed(req as unknown as Req, reply);
      else { c = await activity(req as unknown as Req); await requireAuth(req, reply); }
      const s = await sessionOf(c, req.params.sessionId);
      // A wiki's organizers manage that wiki's sessions; the whole event's need its own organizers.
      if (manage && c.wikiScope && s.wiki !== c.wikiScope.wiki) throw forbidden();
      try {
        return { ok: true, success: await fn(req as unknown as Req, c, s) };
      } catch (err) {
        if (!(err instanceof S.SessionError) && !(err instanceof membership.MembershipError)) throw err;
        return { ok: false, danger: say((err as Error).message) };
      }
    });

  act('register', false, async (req, c, s) => {
    const open = c.eventWikis.filter((w) => w.status === 'active');
    const chosen = (req.body || {}).wiki;
    const user = req.user as Loose;
    const wiki = chosen && open.some((w) => w.wiki === chosen) ? chosen : c.wikiScope ? c.wikiScope.wiki : open.length === 1 ? open[0].wiki : open.find((w) => w.wiki === user.homeWiki)?.wiki || '';
    const status = await S.register({ user, contest: c.contest, settings: c.settings, session: s, wiki });
    return say(status === 'waitlisted' ? "The session is full; you're on the waiting list." : "You're registered.");
  });
  act('cancel', false, async (req, c, s) => {
    await S.cancel({ user: req.user as Loose, contest: c.contest, session: s });
    return say('Registration cancelled.');
  });
  act('attendance', true, async (req, c, s) => {
    const n = await S.recordAttendance({ actorId: req.user!.id, contest: c.contest, session: s, present: ([] as unknown[]).concat((req.body || {}).present || []) });
    return say('Attendance saved: {n} attended.', { n });
  });
  act('update', true, async (req, c, s) => {
    const b = req.body || {};
    const data: Loose = {};
    if (S.STATUSES[b.status]) data.status = b.status;
    if (typeof b.report === 'string') data.report = b.report.trim().slice(0, 10000);
    await S.update({ actorId: req.user!.id, contest: c.contest, session: s, data });
    return say('Session updated.');
  });

}
