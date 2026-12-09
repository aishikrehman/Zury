// Public data and embeds.
//
//   GET /api                          what the public API offers (JSON)
//   GET /api/v1/events                listed events (?status=active|upcoming|completed&wiki=&type=&page=)
//   GET /api/v1/series/:series        a series: editions, events, totals
//   GET /api/v1/series/:series/:edition
//   GET /api/by-path/<event address>/<file>   an event's own files, found from its address as /api/resolve does:
//         api.json · entries.json · results.json   public data (CORS open; private or draft → 404)
//         badge.svg · widget                       embeds for other sites (no X-Frame-Options; private or draft → 404 text)
//         chat/download[?room=jury]                the event's chat as a text file (its own people, signed in)
//         participants/jury.csv                    the reviewers' work (as the review statistics allow)
//         calendar.ics · export/<data>.<format> · rounds/votes.csv · rounds/photos.csv
//         certificate.svg (signed in) · certificates/issued/<id>.svg   → the API's own address for them
//   GET /api/chat/download?c=<channel>  (also /api/by-path/chat/download?c=…)   a series', edition's or direct chat as text
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { chat } from '@zury/core';
import { resolve, byId, type EventContext } from '../../event';
import { forbidden } from '../../auth';
import { env } from '../../config';
import * as features from '../../features';
import { isLocalPath } from '../../security';
import { CONTEST_STATUSES } from '../../eventLook';
import { helpersFor } from '../review';
import * as data from '../../lib/public-api/data';
import * as widget from '../../lib/public-api/widget';
import { chatFile, juryCsv } from '../../lib/public-api/downloads';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Req = FastifyRequest<{ Params: Loose; Querystring: Loose }>;

const cors =(reply: FastifyReply) => reply.header('Access-Control-Allow-Origin', '*');
const pageOf = (req: Req) => Math.min(1e6, Math.max(1, Number.parseInt(String(req.query.page), 10) || 1));
const noJson = (reply: FastifyReply) => reply.code(404).send({ error: 'not found' });
const noText = (reply: FastifyReply, status = 404, text = 'Not found') => reply.code(status).type('text/plain; charset=utf-8').send(text);

// The files this answers after an event's address, and the ones the API already serves at /api/events/:id/….
const FILES = new Set(['api.json', 'entries.json', 'results.json', 'badge.svg', 'widget', 'chat/download', 'participants/jury.csv']);
const ELSEWHERE = /^(calendar\.ics|export\/[a-z]+\.[a-z]+|rounds\/(votes|photos)\.csv|certificate\.svg|certificates\/issued\/\d{1,9}\.svg)$/;
const known = (file: string) => FILES.has(file) || ELSEWHERE.test(file);

// Embeds are shown inside other sites' pages: these answers go out without X-Frame-Options, and without the
// visitor's cookie (they are the same for everyone and may be kept by caches).
const EMBEDS = new WeakMap<FastifyRequest, 'badge' | 'widget'>();

/** The address asked for, as the site has it: /wam/2026/bn/widget. */
function publicPath(req: FastifyRequest): string {
  const path = req.url.split('?')[0];
  const at = path.indexOf('/by-path');
  return at < 0 ? path : path.slice(at + '/by-path'.length) || '/';
}
const queryOf = (req: FastifyRequest) => { const i = req.url.indexOf('?'); return i < 0 ? '' : req.url.slice(i); };

const siteOf = (req: FastifyRequest) => {
  if (env.siteUrl) return env.siteUrl.replace(/\/$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0];
  return `${proto}://${host}`;
};

/** The event an address belongs to and the file asked of it; null when the address is no event's. */
async function locate(req: FastifyRequest, path: string): Promise<{ context: EventContext | null; file: string } | null> {
  // By number (/contest/12/widget, /contest/12/bn/widget): for events without an address of their own.
  const byNumber = /^\/contest\/(\d{1,9})(\/.*)?$/.exec(path);
  if (byNumber) {
    let rest = (byNumber[2] || '').split('/').filter(Boolean);
    let code: string | null = null;
    if (rest.length > 1 && !known(rest.join('/'))) { code = rest[0]; rest = rest.slice(1); }
    return { context: await byId(req.subject, Number(byNumber[1]), code), file: rest.join('/') };
  }
  const found = await resolve(req.subject, path);
  return found ? { context: found.context, file: found.rest.replace(/^\/+/, '') } : null;
}

// Signed out: to the login, and back here afterwards.
function toLogin(req: FastifyRequest, reply: FastifyReply, back: string) {
  if (isLocalPath(back) && back.length < 1000) req.session.returnTo = back;
  return reply.redirect('/login');
}

function sendFile(reply: FastifyReply, type: string, file: { name: string; body: string }) {
  reply.headers({ 'Content-Type': type, 'Content-Disposition': `attachment; filename="${file.name}"`, 'Cache-Control': 'no-store' });
  return reply.send(file.body);
}

export default async function publicApiRoutes(app: FastifyInstance) {
  app.addHook('onSend', async (req, reply, payload) => {
    const kind = EMBEDS.get(req);
    if (!kind) return payload;
    reply.removeHeader('X-Frame-Options');
    reply.removeHeader('Set-Cookie');
    if (kind === 'widget') reply.header('Cross-Origin-Opener-Policy', 'unsafe-none');
    return payload;
  });

  // The public API: at most 120 requests a minute from one address, all of it together.
  // The whole API's own limit has already counted the request; this one is counted here, beside it.
  const count = app.createRateLimit({ max: 120, timeWindow: 60 * 1000 });
  const limited = {
    onRequest: async (req: FastifyRequest, reply: FastifyReply) => {
      const r = await count(req);
      if (r.isAllowed) return;
      reply.headers({ 'x-ratelimit-limit': r.max, 'x-ratelimit-remaining': r.remaining, 'x-ratelimit-reset': r.ttlInSeconds });
      if (r.isExceeded) return cors(reply).code(429).header('retry-after', r.ttlInSeconds).send({ error: 'Rate limit exceeded, retry in 1 minute' });
    },
  };

  // ---- The public API (v1): listed events, a series, an edition. Event data: <event address>/api.json.
  app.get('/', limited, async (_req, reply) => { cors(reply); return data.index(); });
  app.get('/v1/events', limited, async (req: Req, reply) => {
    cors(reply);
    return data.events({ status: String(req.query.status || ''), wiki: String(req.query.wiki || '').slice(0, 64), type: String(req.query.type || '').slice(0, 40), page: pageOf(req) });
  });
  app.get('/v1/series/:series', limited, async (req: Req, reply) => {
    cors(reply);
    const body = await data.level(String(req.params.series));
    return body || noJson(reply);
  });
  app.get('/v1/series/:series/:edition', limited, async (req: Req, reply) => {
    cors(reply);
    const body = await data.level(String(req.params.series), String(req.params.edition));
    return body || noJson(reply);
  });

  // ---- A chat as a text file: a series', an edition's or two people's (an event's rooms: <event>/chat/download).
  const chatDownload = async (req: Req, reply: FastifyReply, back: string) => {
    if (!req.user) return toLogin(req, reply, back);
    const channel = String(req.query.c || '');
    const a = await chat.access(req.subject, channel, await features.all());
    if (chat.denied(a)) throw forbidden();
    const { t } = helpersFor(req);
    const title = a.kind === 'event' || a.kind === 'jury' ? `${a.title} — ${t(a.kind === 'jury' ? 'Reviewers and organizers' : 'Everyone')}` : a.channel;
    return sendFile(reply, 'text/plain; charset=utf-8', await chatFile(a.channel, title));
  };
  app.get('/chat/download', async (req: Req, reply) => chatDownload(req, reply, '/chat/download' + queryOf(req)));

  // ---- An event's own files, by the event's address.
  app.get('/by-path/*', async (req: Req, reply) => {
    const path = publicPath(req);
    if (/^\/chat\/download\/?$/.test(path)) return chatDownload(req, reply, '/chat/download' + queryOf(req));
    const found = await locate(req, path);
    // No event at this address: the answer still has the form of the file asked for.
    const file = found ? found.file : [...FILES].find((f) => path.replace(/\/+$/, '').endsWith('/' + f)) || '';
    const c = found ? found.context : null;

    // The public, read-only data of an event (or one wiki of it).
    if (file === 'api.json' || file === 'entries.json' || file === 'results.json') {
      cors(reply);
      if (!c || data.hiddenEvent(c.contest)) return noJson(reply);
      if (file === 'api.json') return data.event(c);
      if (file === 'entries.json') return data.entries(c, { page: pageOf(req) });
      return data.results(c);
    }

    // For other sites: a badge (SVG) and a small card for an iframe. Public events only; no login, no script.
    if (file === 'badge.svg' || file === 'widget') {
      if (!c || data.hiddenEvent(c.contest)) return noText(reply);
      const ev = c.contest;
      const totals = (await data.totals([ev.id], c.wikiScope ? c.wikiScope.wiki : null)).get(ev.id)!;
      const h = helpersFor(req);
      if (file === 'badge.svg') {
        EMBEDS.set(req, 'badge');
        reply.headers({ 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
        return reply.send(widget.badge({ totals, show: String(req.query.show || 'entries'), t: h.t, fmt: h.formatNumber }));
      }
      const st = CONTEST_STATUSES[ev.status];
      const html = widget.card({
        ev: { title: ev.title }, totals, url: `${siteOf(req)}${c.base}`, t: h.t, fmt: h.formatNumber,
        dates: [ev.startDate, ev.endDate].filter(Boolean).map((d) => h.formatDate(d, ev.timezone)).join(' – '),
        status: st ? h.t(st.label) : '', lang: h.lang.code || 'en', dir: h.lang.dir || 'ltr',
      });
      EMBEDS.set(req, 'widget');
      reply.headers({ 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors *; base-uri 'none'", 'Cache-Control': 'public, max-age=300', 'X-Robots-Tag': 'noindex' });
      return reply.send(html);
    }

    // The event's chat (its room for everyone, or ?room=jury for its reviewers and organizers) as a text file.
    if (file === 'chat/download') {
      if (!req.user) return toLogin(req, reply, path + queryOf(req));
      if (!c) return reply.code(404).send({ error: 'Event Not Found' });
      const room = req.query.room === 'jury' ? 'jury' : 'event';
      const a = await chat.access(req.subject, `${room === 'jury' ? 'j' : 'e'}${c.contest.id}`, await features.all());
      if (chat.denied(a)) throw forbidden();
      const { t } = helpersFor(req);
      return sendFile(reply, 'text/plain; charset=utf-8', await chatFile(a.channel, `${c.contest.title} — ${t(room === 'jury' ? 'Reviewers and organizers' : 'Everyone')}`));
    }

    // The reviewers' work as a CSV, for whoever may see the reviewers.
    if (file === 'participants/jury.csv') {
      if (!c) return noText(reply);
      const out = await juryCsv(c, req.user);
      if ('status' in out) return out.status === 404 ? noText(reply) : noText(reply, 403, 'Forbidden');
      return sendFile(reply, 'text/csv; charset=utf-8', out);
    }

    // Files the API has at its own address (the pages send people there): the same from the event's address.
    if (c && ELSEWHERE.test(file)) {
      // One's own certificate: signed out, the login first, then back here.
      if (file === 'certificate.svg' && !req.user) return toLogin(req, reply, path + queryOf(req));
      const q = new URLSearchParams(queryOf(req).slice(1));
      if (c.wikiScope && c.wikiScope.code && !q.has('scope')) q.set('scope', c.wikiScope.code);
      const s = q.toString();
      return reply.redirect(`/api/events/${c.contest.id}/${file}${s ? '?' + s : ''}`);
    }
    return reply.code(404).send({ error: 'Not Found' });
  });
}
