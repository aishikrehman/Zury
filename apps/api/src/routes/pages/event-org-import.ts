import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { submission as subSvc, wikiApi } from '@zury/core';
import type { Loose } from '@zury/core';
import type { EventContext } from '../../event';
import { languageFor, dictionary } from '../shell';
import { wikiLocalFor } from '../../eventLook';
import { orgEvent, eventWide } from './event-org-config';
import * as I from '../../lib/event-org/import';
import * as J from '../../lib/event-org/importJob';
import { csvCell } from '../../lib/event-org/rounds';
import { ReadError } from '../../lib/tools/tracking';
import { i18n } from '@zury/shared';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });
const SOURCES = ['wiki', 'text', 'fountain', 'category', 'montage'];
const isPhoto = (c: EventContext) => ['photo', 'photowalk'].includes(c.contest.type);
const wikisOf = (c: EventContext) => (c.eventWikis && c.eventWikis.length ? c.eventWikis.map((w) => w.wiki) : [c.contest.primaryWiki]).filter(Boolean) as string[];
const TEXT_MAX = 4_000_000;
const BODY_LIMIT = 16 * 1024 * 1024;
const RUNNING = 'An import is already running for this event. Wait until it finishes.';
const isOver = (c: Loose) => ['completed', 'archived', 'cancelled'].includes(c.status) || (c.endDate && new Date(c.endDate) < new Date());

function form(b: Loose) {
  const source = SOURCES.includes(b.source) ? b.source : 'wiki';
  return {
    source,
    page: String(b.page || '').trim().slice(0, 300),
    text: String(b.text || '').slice(0, TEXT_MAX),
    code: String(b.code || '').trim().slice(0, 300),
    wiki: String(b.wiki || '').trim(),
    category: String(b.category || '').trim().slice(0, 300),
    depth: String(Math.min(Math.max(Number.parseInt(b.depth, 10) || 0, 0), 3)),
    montage: String(b.montage || '').slice(0, TEXT_MAX),
    montageKind: I.MONTAGE_KINDS.includes(b.montageKind) ? b.montageKind : 'auto',
  };
}
type Form = ReturnType<typeof form>;

async function rowsFor(c: EventContext, f: Form) {
  const wikis = wikisOf(c);
  const photos = isPhoto(c);
  if (f.source === 'wiki') {
    const wiki = wikis.includes(f.wiki) ? f.wiki : wikis[0];
    return (await I.fromWikiPage(wiki, f.page, { files: photos })).map((r) => ({ ...r, wiki: photos ? 'commonswiki' : wiki }));
  }
  if (f.source === 'category') {
    if (!photos) throw new I.ImportError('Categories can be imported only into photo events.');
    return I.fromCategory(f.category, Number(f.depth) || 0);
  }
  if (f.source === 'text') return I.fromText(f.text).map((r) => (photos ? { ...r, article: /^[^:]{1,20}:/.test(r.article) || /^https?:/.test(r.article) ? r.article : 'File:' + r.article, wiki: 'commonswiki' } : r));
  if (f.source === 'montage') {
    if (!photos) throw new I.ImportError('Montage files can be imported only into photo events.');
    return I.fromMontage(f.montage, f.montageKind, Number(c.eventSettings && c.eventSettings.passScore) || 3);
  }
  return I.fromFountain(f.code, wikis);
}
const known = (err: unknown) => err instanceof I.ImportError || err instanceof subSvc.SubmissionError || err instanceof wikiApi.WikiApiError || err instanceof ReadError;
const ctxOf = (c: EventContext): I.Ctx => ({ contest: c.contest, settings: c.settings, eventSettings: c.eventSettings, eventWikis: c.eventWikis, contextWiki: c.contextWiki });

export default async function orgImportRoutes(app: FastifyInstance) {
  async function importer(req: Req, reply: FastifyReply): Promise<EventContext | { over: true; to: string }> {
    const c = await orgEvent(req, reply);
    if (isOver(c.effectiveContest)) return { over: true, to: `${c.base}/submissions` };
    eventWide(c, 'manageEvent');
    return c;
  }
  const overReply = (to: string) => ({ ok: false, warning: say('The event is over: entries can no longer be added.'), redirect: to });
  async function organizers(req: Req, reply: FastifyReply): Promise<EventContext> {
    const c = await orgEvent(req, reply);
    eventWide(c, 'manageEvent');
    return c;
  }

  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/import', async (req, reply) => {
    const c = await importer(req as Req, reply);
    if ('over' in c) return overReply(c.to);
    const local = await wikiLocalFor(languageFor(req));
    const wikis = wikisOf(c);
    return {
      ok: true,
      wikis: wikis.map((w) => ({ wiki: w, text: local(w) })),
      photos: isPhoto(c),
      f: { source: isPhoto(c) ? 'category' : 'wiki', page: '', text: '', code: '', wiki: wikis[0] || '', category: '', depth: '0', montage: '', montageKind: 'auto' },
      preview: null,
      error: null,
      job: await J.status(c.contest.id),
    };
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/import/preview', { bodyLimit: BODY_LIMIT, config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await importer(req as Req, reply);
    if ('over' in c) return overReply(c.to);
    const f = form(req.body || {});
    try {
      const rows = await rowsFor(c, f);
      if (rows.length > I.MAX_ROWS) throw new I.ImportError('At most 20000 entries in one import.');
      const preview = await I.check({ ctx: ctxOf(c), user: req.user as Loose, rows: rows.slice(0, I.PREVIEW_ROWS) });
      return { ok: true, f, preview: { ...preview, all: rows.length, more: Math.max(0, rows.length - I.PREVIEW_ROWS) }, error: null };
    } catch (err) {
      if (known(err)) return { ok: false, f, preview: null, error: (err as Error).message };
      throw err;
    }
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/import', { bodyLimit: BODY_LIMIT, config: { rateLimit: { max: 10, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await importer(req as Req, reply);
    if ('over' in c) return overReply(c.to);
    const f = form(req.body || {});
    const busy = await J.status(c.contest.id);
    if (busy && busy.status === 'running') return { ok: false, danger: say(RUNNING), job: busy };
    try {
      const job = await J.start({ ctx: ctxOf(c), actor: req.user as Loose, rows: await rowsFor(c, f), source: f.source });
      return { ok: true, success: say('The import has started. You can leave this page; it goes on.'), f, preview: null, error: null, job };
    } catch (err) {
      if (err instanceof I.ImportError && err.message === RUNNING) return { ok: false, danger: say(RUNNING), job: await J.status(c.contest.id) };
      if (known(err)) return { ok: false, f, preview: null, error: (err as Error).message };
      throw err;
    }
  });

  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/import/status', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await organizers(req as Req, reply);
    return { ok: true, job: await J.status(c.contest.id) };
  });

  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/import/not-imported.csv', async (req, reply) => {
    const c = await organizers(req as Req, reply);
    const code = languageFor(req);
    const t = i18n.translator(code, dictionary(code));
    const head = ['line', 'entry', 'outcome', 'reason'];
    const rows = (await J.notImported(c.contest.id)).map((r) => [r.n, r.entry, r.outcome === 'skipped' ? t('Skipped') : t('Failed'), r.reasons.map((x) => t(x)).join('; ')]);
    reply.headers({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="event-${c.contest.id}-not-imported.csv"`, 'Cache-Control': 'no-store' });
    return reply.send('﻿' + [head.join(','), ...rows.map((r) => r.map(csvCell).join(','))].join('\n'));
  });
}
