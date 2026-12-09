// /tools/mass: a mass message tool on its own. People are
// gathered from several sources at once (the events someone runs, a pasted list, the user links on a wiki
// page, a wiki's active editors, a Quarry result), shown for a check, then sent as a Zury notification,
// talk-page sections, emails, or a MassMessage list on the wiki. Admins only.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { wikiApi } from '@zury/core';
import { HttpError, requireAuth } from '../../auth';
import * as features from '../../features';
import * as msg from '../../lib/event-org/message';
import { activeEditors } from '../../lib/tools/activeEditors';
import * as quarry from '../../lib/tools/quarry';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Msg = { text: string; params?: Loose };
type Ev = { id: number; title: string; path: string | null; primaryWiki: string | null; status: string };
type P = msg.Person & { id: number | null };

const { MessageError } = msg;
const lines = (v: unknown) => [...new Set(String(v || '').split(/[\n,]/).map((s) => s.replace(/^(User|User talk|ব্যবহারকারী|ব্যবহারকারী আলাপ):/i, '').replace(/_/g, ' ').trim()).filter(Boolean))];
const MAX_NAMES = 5000;
const str = (v: unknown, n = 10000) => (typeof v === 'string' ? v : v == null ? '' : String(v)).slice(0, n);
const arr = (v: unknown) => ([] as unknown[]).concat(v == null ? [] : v).map((x) => String(x));
// A message the page shows translated, with its numbers.
class Said extends Error { constructor(public said: Msg) { super(said.text); } }

// Who may use it: organizers of any event, and site staff who send notifications.
async function managedEvents(userId: number): Promise<Ev[]> {
  const rows = await prisma.contestMembership.findMany({
    where: { userId, role: 'organizer', status: 'active', contest: { deletedAt: null } },
    select: { contest: { select: { id: true, title: true, path: true, primaryWiki: true, status: true } } },
    distinct: ['contestId'], orderBy: { id: 'desc' }, take: 200,
  });
  return rows.map((r) => r.contest as Ev);
}
const staff = (req: FastifyRequest) => req.permissions.has('sendNotifications') || req.permissions.has('maintainSite');

// The user links on a wiki page (namespaces User and User talk), e.g. a sign-up page.
async function namesOnPage(wiki: string, title: string): Promise<string[]> {
  if (!wiki || !title) return [];
  const out = new Set<string>();
  let cont: Loose = {};
  for (let i = 0; i < 20; i += 1) {
    const d: Loose = await wikiApi.get(wiki, { action: 'query', prop: 'links', titles: title, plnamespace: '2|3', pllimit: 'max', redirects: '1', ...cont });
    for (const l of d.query?.pages?.[0]?.links || []) out.add(String(l.title).replace(/^[^:]+:/, '').replace(/\/.*$/, ''));
    if (!d.continue) break;
    cont = d.continue;
  }
  return [...out];
}

// An IP address (v4 or v6) or a temporary account (~2025-12345-67).
const anonymous = (n: string) => /^~/.test(n) || /^\d{1,3}(\.\d{1,3}){3}$/.test(n) || /^[0-9a-f]{1,4}(:[0-9a-f]{0,4}){2,7}$/i.test(n);

interface Found { people: P[]; left: { username: string; why: string }[]; notOnZury: number }
// Everyone from the chosen sources, without repeats, minus the excluded names.
async function gather(req: FastifyRequest, form: Loose, events: Ev[]): Promise<Found> {
  const byName = new Map<string, P>();
  const left: { username: string; why: string }[] = [];
  const add = (p: P) => { const k = p.username.toLowerCase(); if (!byName.has(k)) byName.set(k, p); };
  const allowed = new Set(events.map((e) => e.id));
  for (const id of arr(form.events).map(Number).filter((n) => Number.isInteger(n) && (allowed.has(n) || staff(req)))) {
    const ev = events.find((e) => e.id === id);
    for (const p of await msg.recipients({ contestId: id, audience: form.audience || 'participant' })) add({ ...p, wiki: p.wiki || (ev && ev.primaryWiki) || form.wiki });
  }
  // Active editors of a wiki over a period (no bots).
  let active: string[] = [];
  if (form.activeWiki) {
    const r = await activeEditors({ wiki: form.activeWiki, days: form.activeDays, minEdits: form.activeMin }).catch((err: Error) => { throw new Said({ text: err.message || 'The wiki database could not be read.' }); });
    active = r.people.map((p) => p.username);
    left.push(...r.left.map((p) => ({ username: p.username, why: p.why || '' })));
  }
  // A Quarry query's result.
  let fromQuarry: string[] = [];
  if (form.quarry) {
    const q = await quarry.names(form.quarry, form.quarryColumn).catch((err: Error) => { throw new Said({ text: err.message }); });
    fromQuarry = q.names;
  }
  const onPage = form.pageTitle ? await namesOnPage(form.pageWiki || form.wiki, form.pageTitle).catch(() => { throw new Said({ text: 'The wiki page could not be read.' }); }) : [];
  const loose = [...lines(form.names), ...active, ...fromQuarry, ...onPage].slice(0, MAX_NAMES);
  if (loose.length) {
    const known = await prisma.user.findMany({ where: { username: { in: loose } }, select: { id: true, username: true, homeWiki: true, uiPrefs: true } });
    const k = new Map(known.map((u) => [u.username.toLowerCase(), u]));
    for (const n of loose) { const u = k.get(n.toLowerCase()); add(u ? { ...u, wiki: form.wiki } : { id: null, username: n, homeWiki: null, uiPrefs: null, wiki: form.wiki }); }
  }
  const skip = new Set(lines(form.exclude).map((n) => n.toLowerCase()));
  const optedOut = (p: P) => { try { return !!JSON.parse(p.uiPrefs || '{}').noMass; } catch { return false; } };
  const people: P[] = [];
  let notOnZury = 0;
  for (const p of [...byName.values()].sort((a, b) => a.username.localeCompare(b.username))) {
    // IP addresses and temporary accounts never get mass messages and are not listed anywhere.
    if (anonymous(p.username)) continue;
    if (skip.has(p.username.toLowerCase())) continue;
    if (/bot(?![a-z])|বট/i.test(p.username)) left.push({ username: p.username, why: 'Bot-like name' });
    else if (form.method !== 'bell' && optedOut(p)) continue;
    else if (form.method === 'bell' && !p.id) notOnZury += 1;
    else people.push(p);
  }
  // Only the suspected bots and tools are shown as left out.
  return { people: people.slice(0, MAX_NAMES), left: left.filter((u) => !anonymous(u.username) && /bot/i.test(u.why || '')), notOnZury };
}

// How the message will look: wikitext made into HTML by the wiki itself (talk page, MassMessage); a
// notification is plain text.
async function preview(form: Loose, homeWiki?: string | null): Promise<Loose | null> {
  const body = String(form.body || '').trim();
  if (!body) return null;
  if (form.method === 'bell') return { subject: form.subject, text: `${form.subject} — ${body}`.slice(0, 400) };
  const wiki = form.wiki || homeWiki;
  if (!wiki) return { subject: form.subject, text: body.slice(0, 400) };
  const d: Loose = await wikiApi.get(wiki, { action: 'parse', text: `${body.slice(0, 1500)} ~~~~`, contentmodel: 'wikitext', prop: 'text', disablelimitreport: '1', pst: '1' });
  return { subject: form.subject, html: d.parse?.text || '' };
}

export default async function (app: FastifyInstance) {
  async function setUp(req: FastifyRequest, wiki: string) {
    if (!req.permissions.has('accessAdmin')) throw new HttpError(403, 'Only admins can use this tool.');
    const user = req.user as Loose;
    const [events, mmOk, feats] = await Promise.all([managedEvents(user.id), msg.canMassMessage(user.username, wiki || user.homeWiki || ''), features.all()]);
    const methods = feats.massMessages && mmOk ? msg.METHODS : Object.fromEntries(Object.entries(msg.METHODS).filter(([k]) => k !== 'massmessage'));
    return { events, methods };
  }
  // What the page shows; people stay as names (and whether each uses Zury).
  function view(req: FastifyRequest, s: { events: Ev[]; methods: Loose }, locals: Loose) {
    const user = req.user as Loose;
    const found: Found | null = locals.found || null;
    return {
      ok: !locals.error,
      step: locals.step || 'compose',
      form: { audience: 'participant', method: 'bell', wiki: user.homeWiki || '', ...locals.form },
      people: found ? found.people.map((p) => ({ username: p.username, onZury: !!p.id })) : null,
      left: found ? found.left : [],
      notOnZury: found ? found.notOnZury : 0,
      preview: locals.preview || null,
      result: locals.result || null,
      error: locals.error || null,
      events: s.events.map((e) => ({ id: e.id, title: e.title })),
      methods: s.methods,
      audiences: msg.AUDIENCES,
      hasToken: !!req.session.wikimediaToken,
    };
  }

  app.get('/tools/mass', { preHandler: requireAuth }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const s = await setUp(req, '');
    return view(req, s, { form: {} });
  });

  // One page to write it (compose, with "people" listing who it reaches), a check (preview), then sending.
  app.post<{ Body: Loose }>('/tools/mass', { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: 10 * 60 * 1000 } } }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const b = req.body || {};
    const form: Loose = {
      quarry: str(b.quarry, 500).trim(), quarryColumn: str(b.quarryColumn, 100).trim(), activeWiki: str(b.activeWiki, 64).trim(), activeDays: str(b.activeDays, 8), activeMin: str(b.activeMin, 8),
      events: arr(b.events).slice(0, 200), audience: msg.AUDIENCES[str(b.audience, 32)] ? str(b.audience, 32) : 'participant', names: str(b.names, 200000), pageWiki: str(b.pageWiki, 64).trim(), pageTitle: str(b.pageTitle, 300).trim(),
      exclude: str(b.exclude, 200000), wiki: str(b.wiki, 64).trim(), method: str(b.method, 32), subject: str(b.subject, 200), body: str(b.body, 10000),
    };
    const s = await setUp(req, form.wiki);
    const { events } = s;
    const fail = (error: Msg, extra: Loose = {}) => { reply.code(422); return view(req, s, { form, step: 'compose', error, ...extra }); };
    try {
      // People ticked to drop on the people step join the "leave out" list.
      const drop = arr(b.drop).map((x) => x.trim()).filter(Boolean);
      if (drop.length) form.exclude = [String(form.exclude || '').trim(), ...drop].filter(Boolean).join('\n');
      const step = ['compose', 'people', 'preview', 'send'].includes(b.step) ? String(b.step) : 'compose';
      if (step === 'compose') return view(req, s, { form, step });
      // The same page with who it will reach listed beside the sources (no message needed yet). Everyone
      // is listed here whatever the way of sending (people not on Zury are marked "wiki only").
      if (step === 'people') {
        const found = await gather(req, { ...form, method: '' }, events);
        if (!found.people.length) return fail({ text: 'Nobody matches these recipients.' });
        return view(req, s, { form, step: 'compose', found });
      }
      if (String(form.subject || '').trim().length < 3 || String(form.body || '').trim().length < 3) return fail({ text: 'Enter a subject and a message.' });
      const found = await gather(req, form, events);
      const noneOnZury = { text: '{n} people found, but none use Zury, so a Zury notification cannot reach them. Choose talk page or email.', params: { n: found.notOnZury } };
      if (!found.people.length && found.notOnZury) return fail(noneOnZury, { found: await gather(req, { ...form, method: '' }, events) });
      if (!found.people.length) return fail({ text: 'Nobody matches these recipients.' });
      if (step === 'preview') return view(req, s, { form, step, found, preview: await preview(form, (req.user as Loose)?.homeWiki).catch(() => null) });
      const user = req.user as Loose;
      const result = await msg.send({ actor: user, accessToken: req.session.wikimediaToken as never, contest: { id: null, title: 'Zury', path: '/notifications' }, method: form.method, subject: form.subject, body: form.body, people: found.people as msg.Person[], fallbackWiki: form.wiki || user.homeWiki || '' });
      return view(req, s, { form, step: 'status', found, result });
    } catch (err) {
      if (err instanceof Said) return fail(err.said);
      if (err instanceof MessageError) return fail({ text: err.message });
      throw err;
    }
  });
}
