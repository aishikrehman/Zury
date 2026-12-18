import type { FastifyInstance, FastifyReply } from 'fastify';
import { prisma } from '@zury/db';
import { membership, registry, userDirectory } from '@zury/core';
import { requireAuth, forbidden } from '../../auth';
import type { EventContext } from '../../event';
import { eventFor, wikiNames, notFound, type PReq, type Loose } from '../../lib/event-public/common';
import * as inv from '../../lib/event-public/invitations';
import { previousOf, earlierPeople } from '../../lib/event-public/statistics';

const say = (text: string, params: Loose = {}) => ({ text, params });
const CLOSED = ['completed', 'archived', 'cancelled'];
const RMP = registry.ROLE_MANAGEMENT_PERMISSION;
const mayGive = (c: EventContext, role: string) => inv.ROLES.includes(role) && c.permissions.has(RMP[role]);
const closed = (c: EventContext) => CLOSED.includes((c.effectiveContest || c.contest).status);

async function signedIn(req: PReq, reply: FastifyReply) {
  const c = await eventFor(req);
  await requireAuth(req, reply);
  return c;
}
async function act(fn: () => Promise<Loose>): Promise<Loose> {
  try { return await fn(); } catch (err) {
    if (err instanceof membership.MembershipError) return { ok: false, danger: say(err.message) };
    throw err;
  }
}

export default async function eventInvitationRoutes(app: FastifyInstance) {
  app.get('/events/:id/people/invitations', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await signedIn(req as PReq, reply);
    const roles = inv.ROLES.filter((r) => c.permissions.has(RMP[r]));
    if (!roles.length) throw forbidden();
    const names = await wikiNames(req);
    const now = Date.now();
    const items = (await inv.list(c.contest.id)).filter((x) => !c.wikiScope || !x.wiki || x.wiki === c.wikiScope.wiki).slice(0, 100);
    const users = await prisma.user.findMany({ where: { id: { in: items.map((x) => x.userId) } }, select: { id: true, username: true, avatarUrl: true } });
    const byId = new Map(users.map((u) => [u.id, u]));
    return {
      canInvite: !closed(c),
      roleOpts: roles.map((key) => ({ key, label: registry.EVENT_ROLES[key].label })),
      memberWikis: !c.wikiScope && c.eventWikis.length > 1 ? c.eventWikis.map((w) => ({ wiki: w.wiki, name: names(w.wiki) })) : [],
      keepDays: inv.KEEP_DAYS,
      items: items.map((x) => ({
        userId: x.userId, username: byId.get(x.userId)?.username || x.username, avatarUrl: byId.get(x.userId)?.avatarUrl || null,
        role: x.role, roleLabel: registry.EVENT_ROLES[x.role]?.label || x.role, wiki: x.wiki ? names(x.wiki) : '', message: x.message,
        by: x.byName, at: x.at, until: x.until, answeredAt: x.answeredAt || null, state: inv.stateOf(x, now),
        canWithdraw: inv.stateOf(x, now) === 'pending' && c.permissions.has(RMP[x.role]),
      })),
    };
  });

  app.post('/events/:id/people/invitations', async (req, reply) => {
    const c = await signedIn(req as PReq, reply);
    if (closed(c)) return { ok: false, danger: say('This event is over: it can no longer change.') };
    const body = (req.body || {}) as Loose;
    const role = String(body.role || '');
    if (!mayGive(c, role)) return { ok: false, danger: say("You can't add people with that role.") };
    return act(async () => {
      const user = await userDirectory.findOrImport(body.username);
      if (!user) throw new membership.MembershipError(`No Wikimedia user named “${String(body.username || '').trim()}” was found.`);
      const wiki = c.wikiScope ? c.wikiScope.wiki : role !== 'participant' && c.eventWikis.some((w) => w.wiki === body.wiki) ? String(body.wiki) : '';
      await inv.send(c, req.user as Loose, user, { role, wiki, message: String(body.message || '').trim() });
      return { ok: true, success: say('{user} is invited.', { user: user.username }) };
    });
  });

  app.post('/events/:id/people/invitations/gone', { config: { rateLimit: { max: 5, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await signedIn(req as PReq, reply);
    if (closed(c)) return { ok: false, danger: say('This event is over: it can no longer change.') };
    if (!mayGive(c, 'participant')) return { ok: false, danger: say("You can't add people with that role.") };
    const found = await previousOf(c.contest);
    if (!found) return { ok: false, danger: say('This event has no previous edition.') };
    const then = await earlierPeople(found.before.id);
    const now = new Set((await prisma.contestMembership.findMany({ where: { contestId: c.contest.id, role: 'participant', status: 'active' }, select: { userId: true } })).map((m) => m.userId));
    const ids = [...then].filter((id) => !now.has(id));
    const users = await prisma.user.findMany({ where: { id: { in: ids }, status: 'active' }, orderBy: { username: 'asc' } });
    const message = String(((req.body || {}) as Loose).message || '').trim();
    const wiki = c.wikiScope ? c.wikiScope.wiki : '';
    let sent = 0;
    const skipped: string[] = [];
    for (const user of users) {
      try { await inv.send(c, req.user as Loose, user, { role: 'participant', wiki, message }); sent += 1; } catch (err) {
        if (!(err instanceof membership.MembershipError)) throw err;
        skipped.push(user.username);
        if (/at most/.test(err.message)) { skipped.push(...users.slice(users.indexOf(user) + 1).map((u) => u.username)); break; }
      }
    }
    if (!sent) return { ok: false, warning: say('No invitations were sent: everyone already has one, a role here, or a block.') };
    return { ok: true, success: say('{n} invitations sent.', { n: sent }), ...(skipped.length && { warning: say('{n} people were skipped (already invited, already in the event, or the daily limit was reached).', { n: skipped.length }) }) };
  });

  app.post<{ Params: { id: string; uid: string } }>('/events/:id/people/invitations/:uid/withdraw', async (req, reply) => {
    const c = await signedIn(req as unknown as PReq, reply);
    if (!/^\d{1,9}$/.test(req.params.uid)) throw notFound('Not Found');
    const found = await inv.get(c.contest.id, Number(req.params.uid));
    if (!found) throw notFound('Not Found');
    if (!c.permissions.has(RMP[found.role]) || (c.wikiScope && found.wiki && found.wiki !== c.wikiScope.wiki)) throw forbidden();
    return act(async () => { await inv.withdraw(c, req.user!.id, found); return { ok: true, success: say('Invitation withdrawn.') }; });
  });

  app.get('/events/:id/invitation', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await eventFor(req as PReq);
    if (!req.user) return { invitation: null };
    const found = await inv.pendingFor(c.contest.id, req.user.id);
    return { invitation: found && !closed(c) ? inv.forInvitee(found) : null };
  });

  app.post('/events/:id/invitation/accept', async (req, reply) => {
    const c = await signedIn(req as PReq, reply);
    return act(async () => {
      const r = await inv.accept(c, req.user as Loose);
      return r.form ? { ok: true, redirect: r.redirect } : { ok: true, redirect: r.redirect, reload: true, success: say("You've accepted the invitation.") };
    });
  });

  app.post('/events/:id/invitation/decline', async (req, reply) => {
    const c = await signedIn(req as PReq, reply);
    return act(async () => { await inv.decline(c, req.user as Loose); return { ok: true, success: say('Invitation declined.') }; });
  });
}
