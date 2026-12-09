// An event's people page and the team's tools on it (agent 3): GET /participants and the POSTs
// /members, /members/:id/remove, /blocks, /blocks/:id/lift, /overrides, /overrides/:id/remove and
// /participants/import, answered with JSON instead of a flash
// and a redirect. Here under /api/events/:id/people/….
import type { FastifyInstance, FastifyReply } from 'fastify';
import { prisma } from '@zury/db';
import { membership, registry, userDirectory, participation, review, audit } from '@zury/core';
import { requireAuth, forbidden } from '../../auth';
import * as features from '../../features';
import type { EventContext } from '../../event';
import { eventFor, wikiNames, notFound, type PReq, type Loose } from '../../lib/event-public/common';
import { peopleModel } from '../../lib/event-public/people';

const say = (text: string, params: Loose = {}) => ({ text, params });
const CLOSED = ['completed', 'archived', 'cancelled'];
const anyOf = (c: EventContext, ...perms: string[]) => { if (!perms.some((p) => c.permissions.has(p))) throw forbidden(); };
const eventWide = (c: EventContext, permission: string) => { if (!(c.wikiScope || c.eventWikis.length > 1 ? c.scope.global : c.permissions).has(permission)) throw forbidden(); };
const closedCheck = (c: EventContext) => { const ev = c.effectiveContest || c.contest; if (CLOSED.includes(ev.status) && !c.permissions.has('deleteAnything')) throw Object.assign(new Error('This event is over: it can no longer change.'), { status: 409 }); };
const num = (v: unknown) => { if (!/^\d{1,9}$/.test(String(v))) throw notFound('Not Found'); return Number(v); };

async function signedIn(req: PReq, reply: FastifyReply, { closed = false } = {}) {
  const c = await eventFor(req);
  if (closed) closedCheck(c);
  await requireAuth(req, reply);
  return c;
}
async function resolveUser(body: Loose) {
  const user = await userDirectory.findOrImport(body.username);
  if (!user) throw new membership.MembershipError(`No Wikimedia user named “${String(body.username || '').trim()}” was found.`);
  return user;
}
// Expected failures (membership errors) become a message; anything else is a real error.
async function act(fn: () => Promise<Loose>): Promise<Loose> {
  try { return await fn(); } catch (err) {
    if (err instanceof membership.MembershipError) return { ok: false, danger: say(err.message) };
    throw err;
  }
}

export default async function eventPeopleRoutes(app: FastifyInstance) {
  app.get('/events/:id/participants', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await eventFor(req as PReq);
    const q = (req.query || {}) as Loose;
    // ?only=staff: the organizers and reviewers alone (the front page's team card); ?only=participants likewise.
    const only = q.only === 'staff' || q.only === 'participants' ? q.only : '';
    return peopleModel(c, { only, query: q, user: (req.user as Loose) || null, features: await features.all(), wikiLocal: await wikiNames(req) });
  });

  // Add someone to the event with a role.
  app.post('/events/:id/people/members', async (req, reply) => {
    const c = await signedIn(req as PReq, reply, { closed: true });
    anyOf(c, 'manageParticipants', 'manageJury', 'manageEvent');
    const body = (req.body || {}) as Loose;
    const role = String(body.role || '');
    if (!registry.EVENT_ROLES[role] || !c.permissions.has(registry.ROLE_MANAGEMENT_PERMISSION[role])) return { ok: false, danger: say("You can't add people with that role.") };
    return act(async () => {
      const user = await resolveUser(body);
      const wiki = c.wikiScope ? c.wikiScope.wiki : c.eventWikis.some((w) => w.wiki === body.wiki) ? body.wiki : '';
      await membership.addMember({ actorId: req.user!.id, contest: c.contest, settings: c.settings, user, role, wiki });
      return { ok: true, success: say(`${user.username} added as ${registry.EVENT_ROLES[role].label.toLowerCase()}${wiki ? ` for ${wiki}` : ''}.`) };
    });
  });

  // Take a role away (a reviewer's unfinished assignments go back; their reviews stay or go, by the event's rule).
  app.post<{ Params: { id: string; mid: string } }>('/events/:id/people/members/:mid/remove', async (req, reply) => {
    const c = await signedIn(req as unknown as PReq, reply);
    anyOf(c, 'manageParticipants', 'manageJury', 'manageEvent');
    const membershipId = num(req.params.mid);
    return act(async () => {
      await membership.removeMember({
        actorId: req.user!.id, contest: c.contest, membershipId,
        allowed: (p: string, wiki: string) => (wiki ? c.scope.forWiki(wiki) : c.eventWikis.length > 1 && !p.includes('Participants') ? c.scope.global : c.permissions).has(p),
      });
      const gone = await prisma.contestMembership.findUnique({ where: { id: membershipId } });
      if (gone && gone.role === 'jury') {
        const open = await prisma.reviewAssignment.findMany({ where: { contestId: c.contest.id, jurorId: gone.userId, submission: { reviews: { none: { jurorId: gone.userId } }, ...(gone.wiki && { wiki: gone.wiki }) } }, select: { id: true } });
        if (open.length) await prisma.reviewAssignment.deleteMany({ where: { id: { in: open.map((a) => a.id) } } });
        await audit.record({ actorId: req.user!.id, contestId: c.contest.id, action: 'assignments.released', entityType: 'User', entityId: gone.userId, details: { count: open.length } });
        if (participation.read(c.settings).rules.jurorRemoved === 'delete') {
          const theirs = await prisma.review.findMany({ where: { contestId: c.contest.id, jurorId: gone.userId, ...(gone.wiki && { submission: { wiki: gone.wiki } }) }, select: { id: true, submissionId: true } });
          await prisma.review.deleteMany({ where: { id: { in: theirs.map((x) => x.id) } } });
          for (const sid of new Set(theirs.map((x) => x.submissionId))) {
            const s = await prisma.submission.findUnique({ where: { id: sid } });
            const left = await prisma.review.findMany({ where: { submissionId: sid }, orderBy: { createdAt: 'asc' } });
            const next = left.length ? review.decide(left, c.eventSettings) : { status: 'pending', score: null };
            if (s && ['pending', 'validated', 'under_review', 'approved', 'rejected'].includes(s.status)) await prisma.submission.update({ where: { id: sid }, data: { status: next.status, score: next.score } });
          }
        }
      }
      return { ok: true, success: say('Removed.') };
    });
  });

  app.post('/events/:id/people/blocks', async (req, reply) => {
    const c = await signedIn(req as PReq, reply);
    eventWide(c, 'manageParticipants');
    const body = (req.body || {}) as Loose;
    return act(async () => {
      const user = await resolveUser(body);
      await membership.block({ actorId: req.user!.id, contest: c.contest, user, reason: String(body.reason || '').trim() });
      return { ok: true, success: say(`${user.username} is blocked from this event.`) };
    });
  });
  app.post<{ Params: { id: string; bid: string } }>('/events/:id/people/blocks/:bid/lift', async (req, reply) => {
    const c = await signedIn(req as unknown as PReq, reply);
    eventWide(c, 'manageParticipants');
    const blockId = num(req.params.bid);
    return act(async () => { await membership.unblock({ actorId: req.user!.id, contest: c.contest, blockId }); return { ok: true, success: say('Block lifted.') }; });
  });

  app.post('/events/:id/people/overrides', async (req, reply) => {
    const c = await signedIn(req as PReq, reply);
    eventWide(c, 'manageEvent');
    const body = (req.body || {}) as Loose;
    return act(async () => {
      const user = await resolveUser(body);
      await membership.setOverride({ actorId: req.user!.id, contest: c.contest, user, permission: body.permission, allowed: body.allowed === 'true' || body.allowed === true });
      return { ok: true, success: say(`Override saved for ${user.username}.`) };
    });
  });
  app.post<{ Params: { id: string; oid: string } }>('/events/:id/people/overrides/:oid/remove', async (req, reply) => {
    const c = await signedIn(req as unknown as PReq, reply);
    eventWide(c, 'manageEvent');
    const overrideId = num(req.params.oid);
    return act(async () => { await membership.removeOverride({ actorId: req.user!.id, contest: c.contest, overrideId }); return { ok: true, success: say('Override removed.') }; });
  });

  // Everyone on the on-wiki sign-up page (or the fixed list) becomes a participant.
  app.post('/events/:id/people/import', async (req, reply) => {
    const c = await signedIn(req as PReq, reply, { closed: true });
    anyOf(c, 'manageParticipants');
    try {
      const r = await participation.importParticipants({ actorId: req.user!.id, contest: c.contest, settings: c.settings });
      return { ok: true, success: say('{n} participants added from the list.', { n: r.added }), ...(r.missing.length && { warning: say('Not added: {list}.', { list: r.missing.slice(0, 20).join(', ') }) }) };
    } catch (err) {
      return { ok: false, danger: say(err instanceof Error ? err.message : String(err)) };
    }
  });
}
