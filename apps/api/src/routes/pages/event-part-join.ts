// Joining an event.
// The form only when the event asks for details, a team or a wiki; otherwise the event page has the
// button, which posts here too. Answers { redirect, success|danger } for the page to follow.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { membership, participation } from '@zury/core';
import type { EventContext } from '../../event';
import { eventFor, signedIn, say, type Loose, type PReq } from '../../lib/event-part/common';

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
    if (!p.ask.length && c.settings.participationMode === 'individual') return { redirect: c.base };
    let profile: Loose = {};
    try { profile = JSON.parse((await prisma.user.findUnique({ where: { id: req.user!.id }, select: { profile: true } }))?.profile || '{}') || {}; } catch { profile = {}; }
    const teams = c.settings.participationMode === 'individual' ? [] : await participation.teams(c.contest.id);
    return {
      ask: p.ask,
      ASK: participation.ASK,
      profile: Object.fromEntries(p.ask.map((k: string) => [k, typeof profile[k] === 'string' ? profile[k] : ''])),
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
      await membership.join({ user: req.user, contest: c.contest, settings: c.settings, wiki, details: body, team: body.team });
      return { ok: true, redirect: c.base, success: say(wiki && c.eventWikis.length > 1 ? `You've joined this event on ${wiki}.` : "You've joined this event.") };
    } catch (err) {
      if (!(err instanceof membership.MembershipError)) throw err;
      return { ok: false, redirect: c.base, danger: say(err.message) };
    }
  });
}
