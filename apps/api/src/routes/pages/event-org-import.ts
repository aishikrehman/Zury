// Importing entries:
// GET /api/events/:id/org/import (the form), POST /api/events/:id/import/preview (the check, nothing saved)
// and POST /api/events/:id/import (checked again, then saved). Organizers of the whole event, while it runs.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { submission as subSvc, wikiApi } from '@zury/core';
import type { Loose } from '@zury/core';
import type { EventContext } from '../../event';
import { languageFor } from '../shell';
import { wikiLocalFor } from '../../eventLook';
import { orgEvent, eventWide } from './event-org-config';
import * as I from '../../lib/event-org/import';
import { ReadError } from '../../lib/tools/tracking';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });
const SOURCES = ['wiki', 'text', 'fountain', 'category', 'montage'];
const isPhoto = (c: EventContext) => ['photo', 'photowalk'].includes(c.contest.type);
const wikisOf = (c: EventContext) => (c.eventWikis && c.eventWikis.length ? c.eventWikis.map((w) => w.wiki) : [c.contest.primaryWiki]).filter(Boolean) as string[];
const isOver = (c: Loose) => ['completed', 'archived', 'cancelled'].includes(c.status) || (c.endDate && new Date(c.endDate) < new Date());

function form(b: Loose) {
  const source = SOURCES.includes(b.source) ? b.source : 'wiki';
  return {
    source,
    page: String(b.page || '').trim().slice(0, 300),
    text: String(b.text || '').slice(0, 200000),
    code: String(b.code || '').trim().slice(0, 300),
    wiki: String(b.wiki || '').trim(),
    category: String(b.category || '').trim().slice(0, 300),
    depth: String(Math.min(Math.max(Number.parseInt(b.depth, 10) || 0, 0), 3)),
    montage: String(b.montage || '').slice(0, 190000),
    montageKind: I.MONTAGE_KINDS.includes(b.montageKind) ? b.montageKind : 'auto',
  };
}
type Form = ReturnType<typeof form>;

async function rowsFor(c: EventContext, f: Form) {
  const wikis = wikisOf(c);
  const photos = isPhoto(c);
  if (f.source === 'wiki') {
    const wiki = wikis.includes(f.wiki) ? f.wiki : wikis[0];
    // Photo events read the files a page shows; the files themselves live on Commons.
    return (await I.fromWikiPage(wiki, f.page, { files: photos })).map((r) => ({ ...r, wiki: photos ? 'commonswiki' : wiki }));
  }
  if (f.source === 'category') {
    if (!photos) throw new I.ImportError('Categories can be imported only into photo events.');
    return I.fromCategory(f.category, Number(f.depth) || 0);
  }
  // Photo events: a plain name in the list is a file on Commons.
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
  // Organizers of the whole event; once it is over nobody adds entries.
  async function importer(req: Req, reply: FastifyReply): Promise<EventContext | { over: true; to: string }> {
    const c = await orgEvent(req, reply);
    if (isOver(c.effectiveContest)) return { over: true, to: `${c.base}/submissions` };
    eventWide(c, 'manageEvent');
    return c;
  }
  const overReply = (to: string) => ({ ok: false, warning: say('The event is over: entries can no longer be added.'), redirect: to });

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
    };
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/import/preview', { config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await importer(req as Req, reply);
    if ('over' in c) return overReply(c.to);
    const f = form(req.body || {});
    try {
      const preview = await I.check({ ctx: ctxOf(c), user: req.user as Loose, rows: await rowsFor(c, f) });
      return { ok: true, f, preview, error: null };
    } catch (err) {
      if (known(err)) return { ok: false, f, preview: null, error: (err as Error).message };
      throw err;
    }
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/import', { config: { rateLimit: { max: 10, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await importer(req as Req, reply);
    if ('over' in c) return overReply(c.to);
    const f = form(req.body || {});
    try {
      // Checked again on confirm: the sources may have changed since the preview.
      const preview = await I.check({ ctx: ctxOf(c), user: req.user as Loose, rows: await rowsFor(c, f) });
      if (!preview.summary.ready) throw new I.ImportError('None of these entries can be imported.');
      const done = await I.commit({ ctx: ctxOf(c), actor: req.user as Loose, preview, source: f.source });
      return {
        ok: true,
        success: done.reviewed
          ? say('{n} entries imported. {m} reviews brought in.', { n: done.created, m: done.reviewed })
          : say('{n} entries imported.', { n: done.created }),
        redirect: `${c.base}/submissions`,
      };
    } catch (err) {
      if (known(err)) return { ok: false, f, preview: null, error: (err as Error).message };
      throw err;
    }
  });
}
