// Mass messages from organizers to people chosen by a list (participants, those with no entries, reviewers
// with work waiting, last edition's people who did not come back, …), sent as a Zury notification, a
// talk-page section or Special:EmailUser with the organizer's own login, or a MassMessage list page.
// People who asked for no mass messages are left out of wiki messages.
import { prisma } from '@zury/db';
import { audit, notification, wikiApi, urls } from '@zury/core';
import type { Loose } from '@zury/core';
import { userApi } from '../../oauth';
import * as features from '../../features';
import { compareWithPrevious } from '../event-public/statistics';

export const METHODS: Record<string, string> = { massmessage: 'MassMessage bot', bell: 'Zury notification', talk: 'Talk page', email: 'Email' };
export const AUDIENCES: Record<string, string> = { participant: 'Participants', nosubmit: 'Participants with no entries', waiting: 'Reviewers with entries waiting', lapsed: 'Took part last time, not this time', jury: 'Reviewers', organizer: 'Organizers' };
export const MAX_RECIPIENTS = 200; // one by one with the organizer's login
const MAX_LIST = 5000; // notifications and MassMessage lists
const optedOut = (u: Loose) => { try { return !!JSON.parse(u.uiPrefs || '{}').noMass; } catch { return false; } };

export class MessageError extends Error {}

// id is null for someone who never signed in to Zury (the mass-message tool lists them too).
export interface Person { id: number | null; username: string; homeWiki: string | null; uiPrefs: string | null; wiki: string }

/** People to message: wiki limits to that wiki's participants and staff; usernames narrows further. */
export async function recipients({ contestId, audience, wiki, usernames = [] }: { contestId: number; audience: string; wiki?: string | null; usernames?: string[] }): Promise<Person[]> {
  if (!AUDIENCES[audience]) throw new MessageError('Choose who to message.');
  const wanted = new Set(usernames.map((u) => u.trim().toLowerCase()).filter(Boolean));
  if (audience === 'lapsed') {
    // Last time's people are the whole event's, not one wiki's.
    if (wiki) throw new MessageError('Only the whole event’s organizers can message last time’s participants.');
    const contest = await prisma.contest.findUnique({ where: { id: contestId } });
    const cmp: Loose | null = contest ? await compareWithPrevious(contest) : null;
    const names: string[] = cmp ? cmp.goneNames : [];
    const users = await prisma.user.findMany({ where: { username: { in: names }, status: 'active' }, select: { id: true, username: true, homeWiki: true, uiPrefs: true } });
    return users.filter((u) => !wanted.size || wanted.has(u.username.toLowerCase())).map((u) => ({ ...u, wiki: contest!.primaryWiki || '' }));
  }
  const role = audience === 'nosubmit' ? 'participant' : audience === 'waiting' ? 'jury' : audience;
  const rows = await prisma.contestMembership.findMany({
    where: {
      contestId,
      role,
      ...(audience === 'nosubmit' && { user: { status: 'active', eventBlocks: { none: { contestId, liftedAt: null } }, submissions: { none: { contestId } } } }),
      ...(audience === 'waiting' && { user: { status: 'active', assignments: { some: { contestId, submission: { status: { in: ['pending', 'validated', 'under_review'] } } } } } }),
      status: 'active',
      ...(wiki && { wiki: role === 'participant' ? wiki : { in: ['', wiki] } }),
      ...(!['nosubmit', 'waiting'].includes(audience) && { user: { status: 'active', eventBlocks: { none: { contestId, liftedAt: null } } } }),
    } as Loose,
    include: { user: { select: { id: true, username: true, homeWiki: true, uiPrefs: true } } },
    orderBy: { user: { username: 'asc' } },
  });
  const seen = new Map<number, Person>(); // by user id
  for (const m of rows) {
    if (wanted.size && !wanted.has(m.user.username.toLowerCase())) continue;
    if (!seen.has(m.user.id)) seen.set(m.user.id, { ...m.user, wiki: m.wiki });
  }
  return [...seen.values()];
}

type Token = Parameters<typeof userApi>[1];

async function csrfToken(wiki: string, token: Token): Promise<string> {
  const data: Loose = await userApi(wiki, token, { action: 'query', meta: 'tokens', type: 'csrf' });
  const value = data?.query?.tokens?.csrftoken;
  if (!value || value === '+\\') throw new MessageError(`Wikimedia did not accept your login on ${wiki}. Log out and in again.`);
  return value;
}

// The person's rights on that wiki, read from the wiki (kept 10 minutes).
const rightsKept = new Map<string, { at: number; ok: boolean }>();
export async function canMassMessage(username: string | null | undefined, wiki: string | null | undefined): Promise<boolean> {
  if (!username || !wiki) return false;
  const key = `${wiki}|${username}`;
  const hit = rightsKept.get(key);
  if (hit && Date.now() - hit.at < 600000) return hit.ok;
  const d: Loose = await wikiApi.get(wiki, { action: 'query', list: 'users', ususers: username, usprop: 'rights' }).catch(() => null);
  const ok = !!(d && ((d.query?.users?.[0]?.rights as string[]) || []).includes('massmessage'));
  rightsKept.set(key, { at: Date.now(), ok });
  return ok;
}

export interface Result { sent: number; failed: { username: string; error: string }[]; bot?: boolean; list?: { title: string; people: number; pageUrl: string; sendUrl: string; why: string } | null }

// One run per event at a time: a second click while posts are going out posts nothing.
const busy = new Set<string>();
export async function send(opts: { actor: Loose; accessToken: Token | null | undefined; contest: Loose; method: string; subject: string; body: string; people: Person[]; fallbackWiki: string }): Promise<Result> {
  const key = opts.contest ? 'c' + opts.contest.id : 'u' + (opts.actor && opts.actor.id);
  if (busy.has(key)) return { sent: 0, failed: [] };
  busy.add(key);
  try { return await sendNow(opts); } finally { busy.delete(key); }
}

async function sendNow({ actor, accessToken, contest, method, subject, body, people, fallbackWiki }: Parameters<typeof send>[0]): Promise<Result> {
  if (!METHODS[method]) throw new MessageError('Choose how to send the message.');
  subject = String(subject || '').trim();
  body = String(body || '').trim();
  if (subject.length < 3 || subject.length > 200) throw new MessageError('Enter a subject of 3 to 200 characters.');
  if (body.length < 3 || body.length > 10000) throw new MessageError('Enter a message of 3 to 10000 characters.');
  if (method !== 'bell') people = people.filter((p) => !optedOut(p));
  if (!people.length) throw new MessageError('Nobody matches these recipients.');
  if (method === 'bell') {
    if (people.length > MAX_LIST) throw new MessageError('At most 5000 people at a time.');
    const link = contest.path || (contest.id ? `/contest/${contest.id}` : '/notifications');
    await notification.notify(people.map((p) => p.id).filter((x): x is number => x != null), { kind: 'message', message: '{event}: {text}', params: { event: contest.title, text: `${subject} — ${body}`.slice(0, 400) }, link, contestId: contest.id });
    await audit.record({ actorId: actor.id, contestId: contest.id, action: 'message.sent', entityType: 'Contest', entityId: contest.id, details: { method, subject, sent: people.length } });
    return { sent: people.length, failed: [] };
  }
  if (!accessToken) throw new MessageError('Log in with your Wikimedia account to send messages.');
  if (method === 'massmessage' && !(await features.all()).massMessages) throw new MessageError('Choose how to send the message.');
  if (method === 'massmessage' && !(await canMassMessage(actor.username, fallbackWiki))) throw new MessageError('Only admins of this wiki can use the MassMessage bot.');
  if (method === 'massmessage') return massList({ actor, accessToken, contest, subject, body, people, wiki: fallbackWiki });
  if (people.length > MAX_RECIPIENTS) throw new MessageError(`At most ${MAX_RECIPIENTS} people at a time.`);

  const tokens = new Map<string, string>();
  const failed: Result['failed'] = [];
  let sent = 0;
  for (const person of people) {
    const wiki = person.wiki || fallbackWiki;
    try {
      if (!tokens.has(wiki)) tokens.set(wiki, await csrfToken(wiki, accessToken));
      const params: Record<string, string> = method === 'talk'
        ? { action: 'edit', title: `User talk:${person.username}`, section: 'new', sectiontitle: subject, text: `${body} ~~~~`, summary: `${contest.title}: ${subject}` }
        : { action: 'emailuser', target: person.username, subject, text: body };
      const result: Loose = await userApi(wiki, accessToken, { ...params, token: tokens.get(wiki)! }, { post: true });
      if (result.error) throw new Error(result.error.info || result.error.code);
      if (method === 'email' && result.emailuser?.result !== 'Success') throw new Error('This user does not accept email.');
      sent += 1;
    } catch (err) {
      if (err instanceof MessageError) throw err;
      failed.push({ username: person.username, error: (err as Error).message });
    }
  }
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'message.sent', entityType: 'Contest', entityId: contest.id, details: { method, subject, sent, failed: failed.map((f) => f.username) } });
  return { sent, failed };
}

// MassMessage only sends to a list page: the recipients are written to one fixed page and sent at once.
// If the API refuses, the Special:MassMessage link is given.
const MASS_LIST_PAGE = 'Project:Zury/MassMessage';
async function massList({ actor, accessToken, contest, subject, body, people, wiki }: { actor: Loose; accessToken: Token; contest: Loose; subject: string; body: string; people: Person[]; wiki: string }): Promise<Result> {
  if (people.length > MAX_LIST) throw new MessageError('At most 5000 people at a time.');
  const host = urls.dbnameToHost(wiki);
  const title = MASS_LIST_PAGE;
  const text = people.map((p) => {
    const site = urls.dbnameToHost(p.wiki || wiki) || host;
    return `# {{#target:User talk:${p.username}${site !== host ? `|${site}` : ''}}}`;
  }).join('\n');
  const token = await csrfToken(wiki, accessToken);
  const saved: Loose = await userApi(wiki, accessToken, { action: 'edit', title, text, summary: `${contest.title}: ${subject}`, token }, { post: true }).catch((err: Error) => ({ error: { info: err.message } }));
  if (saved.error) throw new MessageError(saved.error.info || 'The list page could not be saved.');
  const pageUrl = `https://${host}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`;
  const sent: Loose = await userApi(wiki, accessToken, { action: 'massmessage', spamlist: title, subject, message: body, token }, { post: true }).catch((err: Error) => ({ error: { info: err.message } }));
  await audit.record({ actorId: actor.id, contestId: contest.id, action: sent.error ? 'message.list' : 'message.massmessage', entityType: 'Contest', entityId: contest.id, details: { subject, people: people.length, title, error: sent.error ? sent.error.info : undefined } });
  if (!sent.error) return { sent: Number(sent.massmessage?.count) || people.length, failed: [], bot: true, list: null };
  const q = new URLSearchParams({ spamlist: title, subject, message: body });
  return { sent: 0, failed: [], list: { title, people: people.length, pageUrl, sendUrl: `https://${host}/wiki/Special:MassMessage?${q}`, why: sent.error.info || '' } };
}
