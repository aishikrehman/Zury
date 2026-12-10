// An event's people page and the team's tools on it (agent 3): GET /participants and the POSTs
// /members, /members/:id/remove, /blocks, /blocks/:id/lift, /overrides, /overrides/:id/remove and
// /participants/import, /notes (the team's private note on a person) and /bulk (one action for many people),
// answered with JSON instead of a flash and a redirect. Here under /api/events/:id/people/….
import type { FastifyInstance, FastifyReply } from 'fastify';
import { prisma } from '@zury/db';
import { membership, registry, userDirectory, participation, review, audit } from '@zury/core';
import { requireAuth, forbidden } from '../../auth';
import * as features from '../../features';
import type { EventContext } from '../../event';
import { eventFor, wikiNames, notFound, type PReq, type Loose } from '../../lib/event-public/common';
import { peopleModel } from '../../lib/event-public/people';
import * as extras from '../../lib/event-public/peopleExtras';
import * as msg from '../../lib/event-org/message';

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

// Takes one role away: a reviewer's unfinished assignments go back; their reviews stay or go, by the event's rule.
const removalAllowed = (c: EventContext) => (p: string, wiki: string) => (wiki ? c.scope.forWiki(wiki) : c.eventWikis.length > 1 && !p.includes('Participants') ? c.scope.global : c.permissions).has(p);
async function removeOne(c: EventContext, actorId: number, membershipId: number) {
  await membership.removeMember({ actorId, contest: c.contest, membershipId, allowed: removalAllowed(c) });
  const gone = await prisma.contestMembership.findUnique({ where: { id: membershipId } });
  if (gone && gone.role === 'jury') {
    const open = await prisma.reviewAssignment.findMany({ where: { contestId: c.contest.id, jurorId: gone.userId, submission: { reviews: { none: { jurorId: gone.userId } }, ...(gone.wiki && { wiki: gone.wiki }) } }, select: { id: true } });
    if (open.length) await prisma.reviewAssignment.deleteMany({ where: { id: { in: open.map((a) => a.id) } } });
    await audit.record({ actorId, contestId: c.contest.id, action: 'assignments.released', entityType: 'User', entityId: gone.userId, details: { count: open.length } });
    if (participation.read(c.settings).rules.jurorRemoved === 'delete') {
      const theirs = await prisma.review.findMany({ where: { contestId: c.contest.id, jurorId: gone.userId, ...(gone.wiki && { submission: { wiki: gone.wiki } }) }, select: { id: true, submissionId: true } });
      await prisma.review.deleteMany({ where: { id: { in: theirs.map((x) => x.id) } } });
      for (const sid of new Set(theirs.map((x) => x.submissionId))) {
        const s = await prisma.submission.findUnique({ where: { id: sid } });
        const left = await prisma.review.findMany({ where: { submissionId: sid }, orderBy: { createdAt: 'asc' } });
        const next = left.length ? review.decide(left, c.eventSettings) : { status: 'pending', score: null };
        if (s && ['pending', 'validated', 'under_review', 'approved', 'rejected'].includes(s.status)) await prisma.submission.update({ where: { id: sid }, data: review.settled(s, next, c.eventSettings) });
      }
    }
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
      await removeOne(c, req.user!.id, membershipId);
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

  // The team's private note on a person (organizers only; empty deletes it). The words stay out of the history.
  app.post('/events/:id/people/notes', async (req, reply) => {
    const c = await signedIn(req as PReq, reply);
    anyOf(c, 'manageParticipants', 'manageEvent');
    const body = (req.body || {}) as Loose;
    const userId = num(body.user);
    const text = String(body.note ?? '');
    if (text.trim().length > extras.NOTE_MAX) return { ok: false, danger: say('At most {n} characters.', { n: extras.NOTE_MAX }) };
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, username: true } });
    const here = user && ((await prisma.contestMembership.count({ where: { contestId: c.contest.id, userId } })) || (await prisma.eventBlock.count({ where: { contestId: c.contest.id, userId } })));
    if (!user || !here) throw notFound('Not Found');
    const note = await extras.setNote(c.contest.id, userId, text, req.user!.username);
    await audit.record({ actorId: req.user!.id, contestId: c.contest.id, action: note ? 'personNote.saved' : 'personNote.deleted', entityType: 'User', entityId: userId, details: { username: user.username } });
    return { ok: true, note, success: say(note ? 'Note saved.' : 'Note deleted.') };
  });

  // The same action for many people at once: remove (every role the team member may take away), block, give a
  // role, or message. Each one is checked and written down as the single action is; the answer counts them.
  app.post('/events/:id/people/bulk', { config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await signedIn(req as PReq, reply);
    const body = (req.body || {}) as Loose;
    const action = String(body.action || '');
    const ids = [...new Set(String(body.ids || '').split(',').map((x) => Number(x)).filter((x) => Number.isInteger(x) && x > 0))].slice(0, 5000);
    if (!ids.length) return { ok: false, danger: say('Choose people first.') };
    const role = String(body.role || '');
    if (action === 'remove') anyOf(c, 'manageParticipants', 'manageJury', 'manageEvent');
    else if (action === 'block') eventWide(c, 'manageParticipants');
    else if (action === 'role') {
      closedCheck(c);
      if (!registry.EVENT_ROLES[role] || !c.permissions.has(registry.ROLE_MANAGEMENT_PERMISSION[role])) return { ok: false, danger: say("You can't add people with that role.") };
    } else if (action === 'message') anyOf(c, 'sendNotifications');
    else return { ok: false, danger: say('Choose what to do.') };
    // Only people of this event (in this wiki's part, when one is open).
    const wiki = c.wikiScope?.wiki;
    const userSel = { select: { id: true, username: true, homeWiki: true, uiPrefs: true } };
    const mems = await prisma.contestMembership.findMany({ where: { contestId: c.contest.id, userId: { in: ids }, status: 'active' }, include: { user: userSel } });
    const inScope = mems.filter((m) => !wiki || !m.wiki || m.wiki === wiki);
    const blocked = await prisma.eventBlock.findMany({ where: { contestId: c.contest.id, userId: { in: ids }, liftedAt: null }, include: { user: userSel } });
    const isBlocked = new Set(blocked.map((b) => b.userId));
    const users = new Map<number, Loose>();
    for (const m of inScope) users.set(m.userId, m.user);
    for (const b of blocked) users.set(b.userId, b.user);
    const done: string[] = [];
    const failed: { username: string; error: string }[] = [];
    for (const id of ids) if (!users.has(id)) failed.push({ username: `#${id}`, error: 'Not in this event.' });
    const people = [...users.values()];
    if (action === 'message') {
      const method = ['bell', 'talk', 'email'].includes(body.method) ? String(body.method) : 'bell';
      const wikiOf = new Map(inScope.filter((m) => m.role === 'participant').map((m) => [m.userId, m.wiki]));
      for (const u of people) if (isBlocked.has(u.id)) failed.push({ username: u.username, error: 'Blocked from this event.' });
      const to = people.filter((u) => !isBlocked.has(u.id));
      try {
        const r = await msg.send({
          actor: req.user as Loose, accessToken: req.session.wikimediaToken as never, contest: c.contest, method, subject: body.subject, body: body.body,
          people: to.map((u) => ({ id: u.id, username: u.username, homeWiki: u.homeWiki, uiPrefs: u.uiPrefs, wiki: wikiOf.get(u.id) || '' })),
          fallbackWiki: (c.contextWiki && c.contextWiki.wiki) || c.contest.primaryWiki,
        });
        const notSent = new Set(r.failed.map((f) => f.username));
        failed.push(...r.failed);
        const sent = to.filter((u) => !notSent.has(u.username)).map((u) => u.username);
        // Left out by the sender: they asked for no mass messages.
        done.push(...sent.slice(0, r.sent));
        failed.push(...sent.slice(r.sent).map((username) => ({ username, error: 'Asked not to get mass messages.' })));
      } catch (err) {
        if (!(err instanceof msg.MessageError)) throw err;
        return { ok: false, danger: say(err.message) };
      }
    } else {
      const allowed = removalAllowed(c);
      for (const u of people) {
        try {
          if (action === 'remove') {
            const theirs = inScope.filter((m) => m.userId === u.id);
            const can = theirs.filter((m) => allowed(registry.ROLE_MANAGEMENT_PERMISSION[m.role], m.wiki));
            if (!can.length) throw new membership.MembershipError(theirs.length ? "You can't remove this person's roles." : 'Has no role here.');
            for (const m of can) await removeOne(c, req.user!.id, m.id);
          } else if (action === 'block') {
            await membership.block({ actorId: req.user!.id, contest: c.contest, user: u, reason: String(body.reason || '').trim() });
          } else {
            const w = c.wikiScope ? c.wikiScope.wiki : c.eventWikis.some((x) => x.wiki === body.wiki) ? body.wiki : '';
            await membership.addMember({ actorId: req.user!.id, contest: c.contest, settings: c.settings, user: u, role, wiki: w });
          }
          done.push(u.username);
        } catch (err) {
          const known = err instanceof membership.MembershipError || (err as Loose)?.status === 403;
          if (!known) req.log.warn(`people bulk ${action}: ${(err as Error).message}`);
          failed.push({ username: u.username, error: known ? (err as Error).message : 'Something went wrong.' });
        }
      }
    }
    await audit.record({ actorId: req.user!.id, contestId: c.contest.id, action: 'people.bulk', entityType: 'Contest', entityId: c.contest.id, details: { action, role: action === 'role' ? role : undefined, done: done.length, failed: failed.length } });
    const reasons = [...new Set(failed.map((f) => f.error))].slice(0, 3);
    const summary = failed.length ? say('{done} done, {failed} failed: {reason}', { done: done.length, failed: failed.length, reason: reasons.join(' ') }) : say('{done} done.', { done: done.length });
    return { ok: !failed.length, done: done.length, failed: failed.slice(0, 200), ...(failed.length ? (done.length ? { warning: summary } : { danger: summary }) : { success: summary }) };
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
