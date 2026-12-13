import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { proofread, urls, review as svc, eventTypes, wikiApi, membership, banCheck, submissionRules, submission as subSvc, audit } from '@zury/core';
import { requireAuth, forbidden } from '../../auth';
import { eventFor, notFound, json, type PReq, type Loose } from '../../lib/event-public/common';
import { load, canJudge, type Req } from '../review';
import * as P from '../../lib/event-part/proofread';
import * as T from '../../lib/event-part/proofTrack';
import { userApi } from '../../oauth';

const canEdit = (c: Loose) => c.permissions.has('editEvent') || c.permissions.has('manageEvent');
const norm = (s: unknown) => String(s || '').replace(/_/g, ' ').trim();
const HOLD_MS = 20 * 60 * 1000;
const holds = new Map<string, { contestId: number; pageId: number; userId: number; until: number }>();
const liveHolds = (contestId: number) => {
  const now = Date.now();
  const out = new Map<number, number>();
  for (const [k, h] of holds) {
    if (h.until < now) { holds.delete(k); continue; }
    if (h.contestId === contestId) out.set(h.pageId, h.userId);
  }
  return out;
};
const ended = (ec: Loose) => !!ec.endDate && new Date(ec.endDate).getTime() < Date.now();
const wikisOf = (c: Loose) => (c.allWikis && c.allWikis.length ? c.allWikis : c.eventWikis) as Loose[];

async function proofEvent(req: PReq) {
  const c = await eventFor(req);
  if (c.contest.type !== 'proofread') throw notFound();
  return c;
}

async function restorePlan(wiki: string, e: Loose): Promise<Loose> {
  const meta = json(e.metadata);
  const cr: Loose = (meta.proofread && meta.proofread.credit) || {};
  const va = String(e.pageKey).endsWith(':v');
  const rev = Number(va ? cr.validateRev : cr.proofreadRev) || null;
  const parent = Number(va ? cr.validateParent : cr.proofreadParent) || null;
  const who = e.participant ? e.participant.username : '';
  const out: Loose = { id: e.id, title: e.title, participant: who, status: e.status, kind: va ? 'va' : 'pr', rev, parent, url: urls.pageUrl(wiki, e.title), ok: false, why: null as string | null, latest: null as number | null };
  if (meta.proofRestored) { out.why = 'Already restored.'; return out; }
  if (!rev) { out.why = 'The edit could not be found.'; return out; }
  if (!parent) { out.why = 'The page was created in this edit; there is no earlier revision.'; return out; }
  const d = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', titles: e.title, rvprop: 'ids|user', rvstartid: String(rev), rvdir: 'newer', rvlimit: '50' }).catch(() => null);
  const revs: Loose[] = (d && d.query && d.query.pages && d.query.pages[0] && d.query.pages[0].revisions) || [];
  if (!revs.length) { out.why = 'The page could not be read.'; return out; }
  if (d.continue) { out.why = 'Changed by others since; restore it by hand.'; return out; }
  if (revs.some((r) => norm(r.user) !== norm(who))) { out.why = 'Changed by others since; restore it by hand.'; return out; }
  out.latest = Number(revs[revs.length - 1].revid);
  out.later = revs.length - 1;
  out.ok = true;
  return out;
}

export default async function eventProofreadRoutes(app: FastifyInstance) {
  app.get('/events/:id/books', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await proofEvent(req as PReq);
    const wiki = P.eventWiki(c);
    const ps = proofread.readSettings(c.settings);
    const tc = eventTypes.readTypeConfig('proofread', c.settings.typeConfig);
    const names = wiki ? await proofread.namespaces(wiki).catch(() => null) : null;
    const books = P.bookList(c).map((b) => {
      const key = proofread.bookKeyOf(b, names ? names.indexNames : ['Index']);
      const title = `${names ? names.indexNames[1] || names.indexNames[0] : 'Index'}:${key}`;
      return { key, title, url: urls.pageUrl(wiki, title), setting: ps.books[key] || { pr: null, va: null, ex: '', from: null, to: null } };
    });
    const ec = c.effectiveContest;
    const user = req.user as Loose | undefined;
    const edit = canEdit(c);
    return {
      wiki, host: urls.dbnameToHost(wiki), books,
      canEdit: edit, markOnAccept: ps.markOnAccept, autoTrack: ps.autoTrack,
      points: { pr: Number(tc.pointsProofread || 0), va: Number(tc.pointsValidated || 0) },
      start: ec.startDate, end: ec.endDate, timezone: ec.timezone || null,
      canSubmit: !!user && ec.status === 'active',
      ended: ended(ec),
      jury: !!c.settings.juryReviewEnabled,
      held: edit ? await T.heldList(c.contest.id) : [],
      canWikiEdit: edit && !!req.session.wikimediaToken,
    };
  });

  app.get('/events/:id/books/pages', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await proofEvent(req as PReq);
    const q = (req.query || {}) as Loose;
    const wiki = P.eventWiki(c);
    const names = await proofread.namespaces(wiki);
    const keys = P.bookList(c).map((b) => proofread.bookKeyOf(b, names.indexNames));
    const key = String(q.book || '');
    if (!keys.includes(key)) throw notFound('Book Not Found');
    const book = await proofread.bookPages(wiki, key).catch((e: Error) => { if (e instanceof wikiApi.WikiApiError) return null; throw e; });
    if (!book) return { key, error: 'Could not load.' };
    const ps = proofread.readSettings(c.settings);
    const ex = proofread.parseRanges((ps.books[key] || { ex: '' }).ex).pages;
    const me = req.user ? (req.user as Loose).id : null;
    const taken = await P.takenPages(c.contest.id, wiki, me);
    const held = liveHolds(c.contest.id);
    return {
      key, title: book.title, missing: !!book.missing,
      pages: book.pages.map((p) => {
        const tk = p.pageId ? taken.get(p.pageId) : undefined;
        const h = p.pageId ? held.get(p.pageId) : undefined;
        return { n: p.n, label: p.label, title: p.title, level: p.level, ex: ex.has(p.n) || undefined, pr: tk && tk.pr ? 1 : undefined, va: tk && tk.va ? 1 : undefined, mine: tk && tk.mine ? 1 : undefined, rv: tk && tk.rv ? 1 : undefined, hold: h ? (h === me ? 2 : 1) : undefined };
      }),
    };
  });

  app.post('/events/:id/books/settings', async (req, reply) => {
    const c = await proofEvent(req as PReq);
    await requireAuth(req, reply);
    if (!canEdit(c)) throw forbidden();
    const body = (req.body || {}) as Loose;
    const wiki = P.eventWiki(c);
    const names = await proofread.namespaces(wiki).catch(() => null);
    const keys = new Set(P.bookList(c).map((b) => proofread.bookKeyOf(b, names ? names.indexNames : ['Index'])));
    const row = await prisma.contestSettings.findUnique({ where: { contestId: c.contest.id }, select: { extras: true } });
    if (!row) throw notFound();
    const x = json(row.extras);
    const prev = x.proof || {};
    const books: Loose = { ...(prev.books || {}) };
    const errors: Record<string, string> = {};
    const num = (v: unknown) => (v === '' || v == null ? null : Number(v));
    const day = (v: unknown) => { const s = String(v || '').trim(); if (!s) return null; const d = new Date(s); return Number.isNaN(d.getTime()) ? undefined : d.toISOString(); };
    for (const [k, v] of Object.entries((body.books || {}) as Record<string, Loose>)) {
      if (!keys.has(k)) continue;
      const pr = num(v.pr); const va = num(v.va);
      if ([pr, va].some((n) => n != null && (!Number.isFinite(n) || n < 0 || n > 1000))) { errors[k] = 'Enter a number from 0 to 1000, or leave blank.'; continue; }
      const ex = String(v.ex || '').trim().slice(0, 500);
      const r = proofread.parseRanges(ex);
      if (r.error) { errors[k] = r.error; continue; }
      const from = day(v.from); const to = day(v.to);
      if (from === undefined || to === undefined) { errors[k] = 'Enter a valid date.'; continue; }
      if (from && to && from > to) { errors[k] = 'The end is before the start.'; continue; }
      books[k] = { pr, va, ex, from, to };
    }
    if (Object.keys(errors).length) return { ok: false, errors };
    x.proof = {
      ...prev,
      books,
      markOnAccept: typeof body.markOnAccept === 'boolean' ? body.markOnAccept : prev.markOnAccept === true,
      autoTrack: typeof body.autoTrack === 'boolean' ? body.autoTrack : prev.autoTrack === true,
    };
    await prisma.contestSettings.update({ where: { contestId: c.contest.id }, data: { extras: JSON.stringify(x) } });
    return { ok: true };
  });

  app.post('/events/:id/books/check', { config: { rateLimit: { max: 4, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await proofEvent(req as PReq);
    await requireAuth(req, reply);
    if (!canEdit(c)) throw forbidden();
    const fresh = await prisma.contestSettings.findUnique({ where: { contestId: c.contest.id } });
    const r = await T.checkEvent(c.contest, fresh || c.eventSettings, wikisOf(c), { force: true });
    return { ok: true, ...r };
  });

  app.get('/events/:id/books/mine', { config: { rateLimit: { max: 10, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await proofEvent(req as PReq);
    await requireAuth(req, reply);
    const user = req.user as Loose;
    const wiki = P.eventWiki(c);
    const ns = await proofread.namespaces(wiki);
    const ps = proofread.readSettings(c.settings);
    const keys = new Set(P.bookList(c).map((b) => proofread.bookKeyOf(b, ns.indexNames)));
    const ec = c.effectiveContest;
    const start = ec.startDate ? new Date(ec.startDate) : null;
    const end = ec.endDate ? new Date(Math.min(new Date(ec.endDate).getTime(), Date.now())) : new Date();
    const pages = new Map<number, string>();
    let cont: Loose = {};
    for (let round = 0; round < 4; round += 1) {
      const d: Loose | null = await wikiApi.get(wiki, { action: 'query', list: 'usercontribs', ucuser: user.username, ucnamespace: String(ns.page), uclimit: '500', ucprop: 'ids|title', ucstart: end.toISOString(), ...(start && { ucend: start.toISOString() }), ...cont }).catch(() => null);
      for (const x of (d && d.query && d.query.usercontribs) || []) if (!pages.has(Number(x.pageid))) pages.set(Number(x.pageid), String(x.title));
      if (!d || !d.continue) break;
      cont = d.continue;
    }
    const cands: { pageId: number; title: string; book: string; n: number | null }[] = [];
    for (const [pageId, title] of pages) {
      const { key, n } = await proofread.bookOfPage(wiki, title);
      if (keys.size && !keys.has(key)) continue;
      const bs = ps.books[key];
      if (bs && n != null && proofread.parseRanges(bs.ex).pages.has(n)) continue;
      cands.push({ pageId, title, book: key, n });
    }
    const pk = cands.flatMap((x) => [`${wiki}:${x.pageId}`, `${wiki}:${x.pageId}:v`]);
    const have = pk.length ? await prisma.submission.findMany({ where: { contestId: c.contest.id, pageKey: { in: pk }, status: { notIn: ['withdrawn', 'invalid'] } }, select: { pageKey: true, participantId: true } }) : [];
    const owner = new Map(have.map((h) => [h.pageKey, h.participantId]));
    const fresh = cands.filter((x) => owner.get(`${wiki}:${x.pageId}`) !== user.id && owner.get(`${wiki}:${x.pageId}:v`) !== user.id);
    const LIMIT = 60;
    const looked = await subSvc.mapLimit(fresh.slice(0, LIMIT), 4, async (x) => {
      const w = proofread.windowFor(ec, ps.books[x.book]);
      const cr = await proofread.pageCredit(wiki, x.title, { start: w.start, end: w.end, user: user.username }).catch(() => null);
      if (!cr || (!cr.pr && !cr.va)) return null;
      const kind = cr.pr ? 'pr' : 'va';
      const who = owner.get(`${wiki}:${x.pageId}${kind === 'va' ? ':v' : ''}`);
      return { title: x.title, book: x.book, n: x.n, kind, level: cr.level, url: urls.pageUrl(wiki, x.title), taken: !!who && who !== user.id };
    });
    return { items: looked.filter(Boolean), more: fresh.length > LIMIT, open: submissionRules.submissionWindow(ec).open };
  });

  app.post('/events/:id/books/claim', { config: { rateLimit: { max: 40, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await proofEvent(req as PReq);
    await requireAuth(req, reply);
    const user = req.user as Loose;
    const title = String(((req.body || {}) as Loose).title || '').trim().slice(0, 500);
    if (!title) return { ok: false, error: 'Enter at least one URL or title.' };
    const win = submissionRules.submissionWindow(c.effectiveContest);
    if (!win.open) return { ok: false, error: win.reason || 'This event is not accepting submissions.' };
    if (!(await membership.activeRoles(c.contest.id, user.id)).includes('participant')) return { ok: false, error: 'Join this event before submitting.' };
    if (!c.permissions.has('submitEntry')) return { ok: false, error: "You can't submit entries to this event." };
    if (await membership.isBlocked(c.contest.id, user.id)) return { ok: false, error: "You've been blocked from this event." };
    const ctx = await T.context(c.contest, c.eventSettings, wikisOf(c));
    if (!ctx) throw notFound();
    const bans = await banCheck.wikimediaBans(user as { username: string }, ctx.wiki);
    if (bans.length) return { ok: false, error: bans.join(' ') };
    const info = await wikiApi.get(ctx.wiki, { action: 'query', titles: title });
    const page = info.query?.pages?.[0];
    if (!page || page.missing || !page.pageid) return { ok: false, error: 'This page does not exist.' };
    const { key, n } = await proofread.bookOfPage(ctx.wiki, page.title);
    if (ctx.keys.length && !ctx.keys.includes(key)) return { ok: false, error: 'This page is not from one of the event\'s books.' };
    const w = proofread.windowFor(ctx.eff.contest, ctx.ps.books[key]);
    const credit = await proofread.pageCredit(ctx.wiki, page.title, { start: w.start, end: w.end, user: user.username });
    const kinds = [credit.pr ? 'pr' : null, credit.va ? 'va' : null].filter(Boolean) as ('pr' | 'va')[];
    if (!kinds.length) return { ok: false, error: credit.why || 'You did not proofread or validate this page during the event.' };
    const out: string[] = [];
    const reasons: string[] = [];
    for (const kind of kinds) {
      const r = await T.claim(ctx, { user, title: page.title, pageId: Number(page.pageid), kind, book: key, n, credit, actor: user });
      out.push(r.outcome);
      if (r.reasons) reasons.push(...r.reasons);
    }
    if (out.includes('made')) return { ok: true, outcome: 'made' };
    if (out.includes('held')) return { ok: true, outcome: 'held' };
    if (out.includes('have')) return { ok: true, outcome: 'have' };
    return { ok: false, error: reasons[0] || 'None of these entries can be submitted.' };
  });

  app.post('/events/:id/books/random', { config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await proofEvent(req as PReq);
    await requireAuth(req, reply);
    const user = req.user as Loose;
    const want = String(((req.body || {}) as Loose).book || '');
    const wiki = P.eventWiki(c);
    const names = await proofread.namespaces(wiki);
    const ps = proofread.readSettings(c.settings);
    let keys = P.bookList(c).map((b) => proofread.bookKeyOf(b, names.indexNames));
    if (want) keys = keys.filter((k) => k === want);
    keys = keys.map((k) => [Math.random(), k] as [number, string]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    const taken = await P.takenPages(c.contest.id, wiki, user.id);
    const held = liveHolds(c.contest.id);
    for (const key of keys) {
      const book = await proofread.bookPages(wiki, key).catch(() => null);
      if (!book || book.missing) continue;
      const ex = proofread.parseRanges((ps.books[key] || { ex: '' }).ex).pages;
      const hid = (p: { pageId: number; n: number }) => (p.pageId > 0 ? p.pageId : -p.n);
      const open = book.pages.filter((p) => !ex.has(p.n) && (!held.has(hid(p)) || held.get(hid(p)) === user.id));
      const made = open.filter((p) => p.pageId > 0 && (p.level === 1 || p.level === 2) && !(taken.get(p.pageId) || {}).pr);
      const free = made.length ? made : open.filter((p) => p.pageId <= 0);
      if (!free.length) continue;
      const pick = free[Math.floor(Math.random() * free.length)];
      for (const [k, h] of holds) if (h.contestId === c.contest.id && h.userId === user.id) holds.delete(k);
      const until = Date.now() + HOLD_MS;
      holds.set(`${c.contest.id}:${hid(pick)}`, { contestId: c.contest.id, pageId: hid(pick), userId: user.id, until });
      const host = urls.dbnameToHost(wiki);
      return { ok: true, title: pick.title, book: key, n: pick.n, until: new Date(until).toISOString(), edit: `https://${host}/w/index.php?title=${encodeURIComponent(pick.title.replace(/ /g, '_'))}&action=edit` };
    }
    return { ok: false, error: 'No unproofread pages are left.' };
  });

  app.post('/events/:id/books/held', async (req, reply) => {
    const c = await proofEvent(req as PReq);
    await requireAuth(req, reply);
    if (!canEdit(c)) throw forbidden();
    const body = (req.body || {}) as Loose;
    const give = ['a', 'b', 'none'].includes(body.give) ? String(body.give) : '';
    if (!give) return { ok: false, error: 'Pick who gets the page.' };
    const h = (await T.heldList(c.contest.id)).find((x) => x.key === String(body.key || ''));
    if (!h) throw notFound();
    const me = req.user as Loose;
    const entry = await prisma.submission.findUnique({ where: { id: h.entryId } });
    const at = new Date().toISOString();
    const decision = { give, by: me.username, at, a: h.a.name, b: h.b.name };
    if (entry && entry.contestId === c.contest.id) {
      const m = json(entry.metadata);
      m.proofDecision = decision;
      const data: Loose = {};
      let note = '';
      if (give === 'a') { delete m.proofRevert; note = `Organizers gave the page to ${h.a.name}.`; }
      if (give === 'none') { m.proofRevert = m.proofRevert || { at, level: null, by: h.reopenedBy, why: null }; note = 'Organizers gave the page to nobody.'; }
      if (give === 'b' && !['withdrawn', 'invalid'].includes(entry.status)) { data.status = 'invalid'; data.validation = JSON.stringify({ errors: [`Organizers gave the page to ${h.b.name}.`], warnings: [] }); note = `Organizers gave the page to ${h.b.name}.`; }
      await prisma.submission.update({ where: { id: entry.id }, data: { ...data, metadata: JSON.stringify(m), history: { create: { actorId: me.id, action: 'status_changed', previousValue: entry.status, newValue: data.status || entry.status, note } } } });
    }
    if (give === 'b') {
      const ctx = await T.context(c.contest, c.eventSettings, wikisOf(c));
      const person = await prisma.user.findUnique({ where: { id: h.b.id } });
      if (!ctx || !person) return { ok: false, error: 'Not saved.' };
      const w = proofread.windowFor(ctx.eff.contest, ctx.ps.books[h.book]);
      const credit = await proofread.pageCredit(ctx.wiki, h.title, { start: w.start, end: w.end, user: person.username });
      const pageId = Number(h.key.split(':')[1]);
      const r = await T.claim(ctx, { user: person, title: h.title, pageId, kind: h.kind, book: h.book, n: h.n, credit, actor: me, late: true });
      if (r.outcome !== 'made' && r.outcome !== 'have') return { ok: false, error: (r.reasons && r.reasons[0]) || 'None of these entries can be submitted.' };
    }
    await T.dropHeld(c.contest.id, h.key);
    await audit.record({ actorId: me.id, contestId: c.contest.id, action: 'proofread.decided', entityType: 'Submission', entityId: h.entryId, details: { title: h.title, ...decision } }).catch(() => null);
    return { ok: true };
  });

  app.get('/events/:id/books/rejected', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await proofEvent(req as PReq);
    await requireAuth(req, reply);
    if (!canEdit(c)) throw forbidden();
    const wiki = P.eventWiki(c);
    const rows = await prisma.submission.findMany({ where: { contestId: c.contest.id, wiki, status: { in: ['rejected', 'disqualified'] } }, select: { id: true, title: true, status: true, metadata: true, participant: { select: { username: true } } }, orderBy: { id: 'asc' }, take: 1000 });
    return {
      ended: ended(c.effectiveContest),
      canWikiEdit: !!req.session.wikimediaToken,
      items: rows.map((r) => { const m = json(r.metadata); return { id: r.id, title: r.title, status: r.status, participant: r.participant ? r.participant.username : '', url: urls.pageUrl(wiki, r.title), restored: m.proofRestored || null }; }),
    };
  });

  app.post('/events/:id/books/restore', { config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await proofEvent(req as PReq);
    await requireAuth(req, reply);
    if (!canEdit(c)) throw forbidden();
    const body = (req.body || {}) as Loose;
    const ids = ([] as unknown[]).concat(body.ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 50);
    if (!ids.length) return { ok: false, error: 'Pick at least one page.' };
    if (ids.length > 1 && !ended(c.effectiveContest)) return { ok: false, error: 'Pages can be restored all together once the event has ended.' };
    const wiki = P.eventWiki(c);
    const rows = await prisma.submission.findMany({ where: { id: { in: ids }, contestId: c.contest.id, wiki, status: { in: ['rejected', 'disqualified'] } }, select: { id: true, title: true, pageKey: true, status: true, metadata: true, participant: { select: { username: true } } } });
    const plans = await subSvc.mapLimit(rows, 4, (r) => restorePlan(wiki, r));
    if (body.confirm !== true) return { ok: true, items: plans };
    const token = req.session.wikimediaToken as Parameters<typeof userApi>[1] | undefined;
    if (!token) return { ok: false, error: 'Log in with your Wikimedia account to edit the page.' };
    const me = req.user as Loose;
    const tk: Loose = await userApi(wiki, token, { action: 'query', meta: 'tokens', type: 'csrf' });
    const csrf = tk && tk.query && tk.query.tokens && tk.query.tokens.csrftoken;
    if (!csrf) return { ok: false, error: 'The wiki did not give an edit token.' };
    const done: Loose[] = [];
    for (const p of plans) {
      if (!p.ok) { done.push({ id: p.id, title: p.title, ok: false, why: p.why }); continue; }
      const d = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', revids: String(p.parent), rvprop: 'content', rvslots: 'main' }).catch(() => null);
      const text = d && d.query && d.query.pages && d.query.pages[0] && d.query.pages[0].revisions && d.query.pages[0].revisions[0] && d.query.pages[0].revisions[0].slots && d.query.pages[0].revisions[0].slots.main && d.query.pages[0].revisions[0].slots.main.content;
      if (typeof text !== 'string') { done.push({ id: p.id, title: p.title, ok: false, why: 'The page could not be read.' }); continue; }
      const res: Loose = await userApi(wiki, token, { action: 'edit', title: p.title, text, baserevid: Number(p.latest), nocreate: true, summary: `Undo rejected ${p.kind === 'va' ? 'validation' : 'proofreading'} ([[Special:Diff/${p.rev}]]) — ${c.contest.title}`, token: csrf }, { post: true });
      if (res && res.error) { done.push({ id: p.id, title: p.title, ok: false, why: String(res.error.info || res.error.code) }); continue; }
      const row = rows.find((r) => r.id === p.id)!;
      const m = json(row.metadata);
      m.proofRestored = { at: new Date().toISOString(), by: me.username, rev: res && res.edit ? res.edit.newrevid || null : null, from: p.parent };
      await prisma.submission.update({ where: { id: p.id }, data: { metadata: JSON.stringify(m), history: { create: { actorId: me.id, action: 'status_changed', previousValue: row.status, newValue: row.status, note: 'Restored on the wiki to the revision before this edit.' } } } });
      await audit.record({ actorId: me.id, contestId: c.contest.id, action: 'proofread.restored', entityType: 'Submission', entityId: p.id, details: { title: p.title, wiki, to: p.parent } }).catch(() => null);
      done.push({ id: p.id, title: p.title, ok: true });
    }
    return { ok: true, done };
  });

  app.get<{ Params: { id: string; sid: string }; Querystring: Loose }>('/events/:id/books/review/:sid', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await load(req as Req, reply);
    if (c.contest.type !== 'proofread') throw notFound();
    const entry = await svc.entryForReview(c.contest.id, Number(req.params.sid));
    if (!entry || !canJudge(c, entry)) throw notFound();
    const m = await P.reviewModel({ c, entry });
    const me = String((req.user as Loose).username || '').replace(/_/g, ' ');
    return { ...m, canValidate: m.markOnAccept && m.level === 3 && !!m.proofreader && m.proofreader !== me && !!req.session.wikimediaToken, youProofread: m.proofreader === me };
  });
}
