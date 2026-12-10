// Invitations: an organizer invites one Wikimedia user by name to an event with a role. Kept as site
// settings rows `invite:c<contestId>:u<userId>` (JSON), one per person and event; a new invitation
// replaces an answered, withdrawn or expired one. Expiry is worked out when read.
import { prisma } from '@zury/db';
import { membership, registry, notification, audit, participation, permission } from '@zury/core';
import { setupEvent, EVENT_INCLUDE, type EventContext } from '../../event';
import type { Loose } from './common';

export const KEEP_DAYS = 30;
export const PER_DAY = 100;
export const ROLES = ['participant', 'jury', 'organizer'];
const DAY_MS = 864e5;

export interface Invitation {
  contestId: number; userId: number; username: string; role: string; wiki: string; message: string;
  byId: number; byName: string; status: 'pending' | 'accepted' | 'declined' | 'withdrawn'; at: string; until: string; answeredAt?: string;
}

export const keyOf = (contestId: number, userId: number) => `invite:c${contestId}:u${userId}`;
const parse = (v: string | null | undefined): Invitation | null => { try { const x = JSON.parse(String(v || '')); return x && typeof x === 'object' && x.userId ? x : null; } catch { return null; } };
/** pending, accepted, declined, withdrawn or expired (pending past its date). */
export const stateOf = (inv: Invitation, now = Date.now()) => (inv.status === 'pending' && new Date(inv.until).getTime() < now ? 'expired' : inv.status);

export async function get(contestId: number, userId: number): Promise<Invitation | null> {
  return parse((await prisma.siteSetting.findUnique({ where: { key: keyOf(contestId, userId) } }))?.value);
}
async function put(inv: Invitation) {
  const key = keyOf(inv.contestId, inv.userId);
  const value = JSON.stringify(inv);
  await prisma.siteSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
}
/** The person's invitation to this event while it can still be answered. */
export async function pendingFor(contestId: number, userId: number): Promise<Invitation | null> {
  const inv = await get(contestId, userId);
  return inv && stateOf(inv) === 'pending' ? inv : null;
}
export async function list(contestId: number): Promise<Invitation[]> {
  const rows = await prisma.siteSetting.findMany({ where: { key: { startsWith: `invite:c${contestId}:u` } } });
  return rows.map((r) => parse(r.value)).filter((x): x is Invitation => !!x && x.contestId === contestId).sort((a, b) => b.at.localeCompare(a.at));
}

const fail = (text: string) => { throw new membership.MembershipError(text); };
const NOTE: Record<string, string> = {
  participant: '{by} invited you to take part in {event}.',
  jury: '{by} invited you to review entries in {event}.',
  organizer: '{by} invited you to organize {event}.',
};

/** Sends one. The caller has checked the inviter may give this role. */
export async function send(c: EventContext, actor: Loose, user: Loose, { role, wiki, message }: { role: string; wiki: string; message: string }) {
  if (!ROLES.includes(role)) fail('Unknown role.');
  if (user.id === actor.id) fail("You can't invite yourself.");
  if (await membership.isBlocked(c.contest.id, user.id)) fail(`${user.username} is blocked from this event.`);
  const roles = await membership.activeRoles(c.contest.id, user.id);
  if (roles.includes(role)) fail(`${user.username} already has this role here.`);
  const conflict = membership.roleConflict(role, roles, c.settings);
  if (conflict) fail(conflict);
  const was = await get(c.contest.id, user.id);
  if (was && stateOf(was) === 'pending') fail(`${user.username} already has an invitation waiting.`);
  const sent = await prisma.auditLog.count({ where: { actorId: actor.id, action: 'invitation.sent', createdAt: { gt: new Date(Date.now() - DAY_MS) } } });
  if (sent >= PER_DAY) fail(`You can send at most ${PER_DAY} invitations a day.`);
  const now = new Date();
  const inv: Invitation = {
    contestId: c.contest.id, userId: user.id, username: user.username, role, wiki, message: message.slice(0, 300),
    byId: actor.id, byName: actor.username, status: 'pending', at: now.toISOString(), until: new Date(now.getTime() + KEEP_DAYS * DAY_MS).toISOString(),
  };
  await put(inv);
  await audit.record({ actorId: actor.id, contestId: c.contest.id, action: 'invitation.sent', entityType: 'User', entityId: user.id, details: { username: user.username, role, wiki: wiki || undefined } });
  await notification.notify(user.id, { kind: 'event.invite', message: NOTE[role], params: { by: actor.username, event: c.contest.title }, link: c.base, contestId: c.contest.id });
  return inv;
}

/** Withdrawn by an organizer who may give its role. */
export async function withdraw(c: EventContext, actorId: number, inv: Invitation) {
  if (stateOf(inv) !== 'pending') fail('This invitation can no longer be withdrawn.');
  await put({ ...inv, status: 'withdrawn', answeredAt: new Date().toISOString() });
  await audit.record({ actorId, contestId: c.contest.id, action: 'invitation.withdrawn', entityType: 'User', entityId: inv.userId, details: { username: inv.username, role: inv.role } });
}

export async function decline(c: EventContext, user: Loose) {
  const inv = await pendingFor(c.contest.id, user.id);
  if (!inv) fail('This invitation is no longer open.');
  await put({ ...inv!, status: 'declined', answeredAt: new Date().toISOString() });
  await audit.record({ actorId: user.id, contestId: c.contest.id, action: 'invitation.declined', entityType: 'User', entityId: user.id, details: { username: user.username, role: inv!.role, invitedBy: inv!.byName } });
}

/** Marks it accepted once the role is held (by the join form, or by accept() below). */
export async function accepted(c: EventContext, user: Loose, inv: Invitation) {
  await put({ ...inv, status: 'accepted', answeredAt: new Date().toISOString() });
  await audit.record({ actorId: user.id, contestId: c.contest.id, action: 'invitation.accepted', entityType: 'User', entityId: user.id, details: { username: user.username, role: inv.role, invitedBy: inv.byName } });
}

/** Does the participant's join need the form (details, a team or a wiki to choose)? */
export function needsForm(c: EventContext) {
  const p = participation.read(c.settings);
  return p.ask.length > 0 || c.settings.participationMode !== 'individual' || (c.eventWikis.length > 1 && !c.wikiScope);
}

/** Whether the one who sent it may still give its role here. */
async function inviterMayGive(c: EventContext, inv: Invitation): Promise<boolean> {
  const raw = await prisma.contest.findUnique({ where: { id: c.contest.id }, include: EVENT_INCLUDE });
  if (!raw) return false;
  const code = inv.wiki ? (raw.wikis.find((w) => w.wiki === inv.wiki)?.code ?? null) : null;
  const subject = await permission.loadSubject(inv.byId);
  if (!subject) return false;
  const ctx = await setupEvent(subject, raw, code).catch(() => null);
  return !!ctx && ctx.permissions.has(registry.ROLE_MANAGEMENT_PERMISSION[inv.role]);
}

/**
 * Accepting: a reviewer or organizer gets the role at once; a participant joins by the event's own rules
 * (straight away, or on the join form when it asks for something). { redirect } says where to go next.
 */
export async function accept(c: EventContext, user: Loose): Promise<{ redirect: string; form: boolean }> {
  const inv = await pendingFor(c.contest.id, user.id);
  if (!inv) fail('This invitation is no longer open.');
  if (['completed', 'archived', 'cancelled'].includes(c.contest.status)) fail('This event is over: it can no longer change.');
  if (inv!.role === 'participant') {
    if (needsForm(c)) return { redirect: `${c.base}/join`, form: true };
    const open = c.eventWikis.filter((w) => w.status === 'active');
    const wiki = inv!.wiki || (c.wikiScope ? c.wikiScope.wiki : open.length === 1 ? open[0].wiki : '');
    await membership.join({ user, contest: c.contest, settings: c.settings, wiki, details: {}, source: 'invited' });
  } else {
    if (!registry.EVENT_ROLES[inv!.role]) fail('Unknown role.');
    // The inviter must still be able to give this role (they may have lost it since sending).
    if (!(await inviterMayGive(c, inv!))) fail('This invitation is no longer open.');
    await membership.addMember({ actorId: user.id, contest: c.contest, settings: c.settings, user, role: inv!.role, wiki: inv!.wiki, source: 'invited' });
  }
  await accepted(c, user, inv!);
  return { redirect: c.base, form: false };
}

/** What the invited person sees on the event page. */
export const forInvitee = (inv: Invitation) => ({ role: inv.role, roleLabel: registry.EVENT_ROLES[inv.role]?.label || inv.role, by: inv.byName, message: inv.message, wiki: inv.wiki, until: inv.until });
