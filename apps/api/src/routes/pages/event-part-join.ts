// Joining an event.
// The form only when the event asks for details, a team or a wiki; otherwise the event page has the
// button, which posts here too. Answers { redirect, success|danger } for the page to follow.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { membership, participation } from '@zury/core';
import type { EventContext } from '../../event';
import { eventFor, signedIn, say, type Loose, type PReq } from '../../lib/event-part/common';
import * as invitations from '../../lib/event-public/invitations';

// A waiting invitation to take part: joining answers it (and the join is marked as invited).
const participantInvite = async (c: EventContext, userId: number) => { const i = await invitations.pendingFor(c.contest.id, userId); return i && i.role === 'participant' ? i : null; };

// The wiki one joins from: the one chosen, the part in view, the only one, or one's home wiki.
function defaultWikiFor(req: PReq, c: EventContext, chosen: unknown): string {
  const open = c.eventWikis.filter((w) => w.status === 'active');
  if (typeof chosen === 'string' && chosen && open.some((w) => w.wiki === chosen)) return chosen;
  if (c.wikiScope) return c.wikiScope.wiki;
  if (open.length === 1) return open[0].wiki;
  return open.find((w) => w.wiki === (req.user as Loose | null)?.homeWiki)?.wiki || '';
}

export default async function eventPartJoin(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/join', async (req) => {
    const c = await eventFor(req as PReq);
    signedIn(req as PReq);
    const p = participation.read(c.settings);
    // Saved details are only shown partly hidden; the server puts the whole one in when the person shares it.
    const saved = participation.profileOf((await prisma.user.findUnique({ where: { id: req.user!.id }, select: { profile: true } }))?.profile);
    const masked = Object.fromEntries(p.ask.filter((k) => saved[k]).map((k) => [k, participation.maskDetail(k, saved[k])]));
    // A participant: their own registration details, to fix (until the event is archived).
    const mine = await prisma.contestMembership.findFirst({ where: { contestId: c.contest.id, userId: req.user!.id, role: 'participant', status: 'active' }, select: { details: true } });
    if (mine) {
      if (!p.ask.length || c.contest.status === 'archived') return { redirect: c.base };
      let current: Loose = {};
      try { current = JSON.parse(mine.details || '{}') || {}; } catch { current = {}; }
      return {
        edit: true, ask: p.ask, ASK: participation.ASK, saved: masked,
        values: Object.fromEntries(p.ask.map((k) => [k, typeof current[k] === 'string' ? current[k] : ''])),
        teams: [], teamMode: 'individual', joinWikis: [],
      };
    }
    if (!p.ask.length && c.settings.participationMode === 'individual') return { redirect: c.base };
    const teams = c.settings.participationMode === 'individual' ? [] : await participation.teams(c.contest.id);
    return {
      edit: false,
      invitedBy: (await participantInvite(c, req.user!.id))?.byName || '',
      ask: p.ask,
      ASK: participation.ASK,
      saved: masked,
      values: Object.fromEntries(p.ask.map((k) => [k, ''])),
      teams: teams.map((tm) => ({ name: tm.name })),
      teamMode: c.settings.participationMode,
      joinWikis: c.eventWikis.length > 1 && !c.wikiScope ? c.eventWikis.filter((w) => w.status === 'active').map((w) => ({ wiki: w.wiki })) : [],
    };
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/join', async (req) => {
    const c = await eventFor(req as PReq);
    signedIn(req as PReq);
    const body = req.body || {};
    try {
      const wiki = defaultWikiFor(req as PReq, c, body.wiki);
      if (c.eventWikis.length > 1 && !wiki) throw new membership.MembershipError('Choose the wiki you will take part from.');
      const invite = await participantInvite(c, req.user!.id);
      await membership.join({ user: req.user, contest: c.contest, settings: c.settings, wiki, details: body, team: body.team, source: invite ? 'invited' : '' });
      if (invite) await invitations.accepted(c, req.user as Loose, invite);
      return { ok: true, redirect: c.base, success: say(wiki && c.eventWikis.length > 1 ? `You've joined this event on ${wiki}.` : "You've joined this event.") };
    } catch (err) {
      if (!(err instanceof membership.MembershipError)) throw err;
      return { ok: false, redirect: c.base, danger: say(err.message) };
    }
  });

  // A participant changes their own registration details (same checks as joining).
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/join/details', async (req) => {
    const c = await eventFor(req as PReq);
    signedIn(req as PReq);
    const r = await participation.changeDetails({ user: req.user as Loose,contest: c.contest, settings: c.settings, body: req.body || {} });
    if (r.error) return { ok: false, danger: say(r.error) };
    return { ok: true, redirect: c.base, success: say(r.changed.length ? 'Your details are saved.' : 'Nothing changed.') };
  });
}
