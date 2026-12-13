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
import { chatFile, juryCsv, juryJson, juryWiki } from '../../lib/public-api/downloads';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Req = FastifyRequest<{ Params: Loose; Querystring: Loose }>;

const cors =(reply: FastifyReply) => reply.header('Access-Control-Allow-Origin', '*');
const pageOf = (req: Req) => Math.min(1e6, Math.max(1, Number.parseInt(String(req.query.page), 10) || 1));
const noJson = (reply: FastifyReply) => reply.code(404).send({ error: 'not found' });
const noText = (reply: FastifyReply, status = 404, text = 'Not found') => reply.code(status).type('text/plain; charset=utf-8').send(text);

const FILES = new Set(['api.json', 'entries.json', 'results.json', 'badge.svg', 'widget', 'chat/download', 'participants/jury.csv', 'participants/jury.json', 'participants/jury.wiki']);
const ELSEWHERE = /^(calendar\.ics|export\/[a-z]+\.[a-z]+|rounds\/(votes|photos)\.csv|certificate\.svg|certificates\/issued\/\d{1,9}\.svg)$/;
const known = (file: string) => FILES.has(file) || ELSEWHERE.test(file);

const EMBEDS = new WeakMap<FastifyRequest, 'badge' | 'widget'>();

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

async function locate(req: FastifyRequest, path: string): Promise<{ context: EventContext | null; file: string } | null> {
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

  const count = app.createRateLimit({ max: 120, timeWindow: 60 * 1000 });
  const limited = {
    onRequest: async (req: FastifyRequest, reply: FastifyReply) => {
      const r = await count(req);
      if (r.isAllowed) return;
      reply.headers({ 'x-ratelimit-limit': r.max, 'x-ratelimit-remaining': r.remaining, 'x-ratelimit-reset': r.ttlInSeconds });
      if (r.isExceeded) return cors(reply).code(429).header('retry-after', r.ttlInSeconds).send({ error: 'Rate limit exceeded, retry in 1 minute' });
    },
  };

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

  const chatDownload = async (req: Req, reply: FastifyReply, back: string) => {
    if (!req.user) return toLogin(req, reply, back);
    const channel = String(req.query.c || '');
    const a = await chat.access(req.subject, channel, await features.all());
    if (chat.denied(a) || a.mask) throw forbidden();
    const { t } = helpersFor(req);
    const title = a.kind === 'event' || a.kind === 'jury' ? `${a.title} — ${t(a.kind === 'jury' ? 'Reviewers and organizers' : 'Everyone')}` : a.channel;
    return sendFile(reply, 'text/plain; charset=utf-8', await chatFile(a.channel, title));
  };
  app.get('/chat/download', async (req: Req, reply) => chatDownload(req, reply, '/chat/download' + queryOf(req)));

  app.get('/by-path/*', async (req: Req, reply) => {
    const path = publicPath(req);
    if (/^\/chat\/download\/?$/.test(path)) return chatDownload(req, reply, '/chat/download' + queryOf(req));
    const found = await locate(req, path);
    const file = found ? found.file : [...FILES].find((f) => path.replace(/\/+$/, '').endsWith('/' + f)) || '';
    const c = found ? found.context : null;

    if (file === 'api.json' || file === 'entries.json' || file === 'results.json') {
      cors(reply);
      if (!c || data.hiddenEvent(c.contest)) return noJson(reply);
      if (file === 'api.json') return data.event(c);
      if (file === 'entries.json') return data.entries(c, { page: pageOf(req) });
      return data.results(c);
    }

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

    if (file === 'chat/download') {
      if (!req.user) return toLogin(req, reply, path + queryOf(req));
      if (!c) return reply.code(404).send({ error: 'Event Not Found' });
      const room = req.query.room === 'jury' ? 'jury' : 'event';
      const a = await chat.access(req.subject, `${room === 'jury' ? 'j' : 'e'}${c.contest.id}`, await features.all());
      if (chat.denied(a)) throw forbidden();
      const { t } = helpersFor(req);
      return sendFile(reply, 'text/plain; charset=utf-8', await chatFile(a.channel, `${c.contest.title} — ${t(room === 'jury' ? 'Reviewers and organizers' : 'Everyone')}`));
    }

    if (file === 'participants/jury.csv') {
      if (!c) return noText(reply);
      const out = await juryCsv(c, req.user);
      if ('status' in out) return out.status === 404 ? noText(reply) : noText(reply, 403, 'Forbidden');
      return sendFile(reply, 'text/csv; charset=utf-8', out);
    }

    if (file === 'participants/jury.json' || file === 'participants/jury.wiki') {
      if (!c) return noText(reply);
      const json = file.endsWith('.json');
      const out = await (json ? juryJson : juryWiki)(c, req.user);
      if ('status' in out) return out.status === 404 ? noText(reply) : noText(reply, 403, 'Forbidden');
      return sendFile(reply, json ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', out);
    }

    if (c && ELSEWHERE.test(file)) {
      if (file === 'certificate.svg' && !req.user) return toLogin(req, reply, path + queryOf(req));
      const q = new URLSearchParams(queryOf(req).slice(1));
      if (c.wikiScope && c.wikiScope.code && !q.has('scope')) q.set('scope', c.wikiScope.code);
      const s = q.toString();
      return reply.redirect(`/api/events/${c.contest.id}/${file}${s ? '?' + s : ''}`);
    }
    return reply.code(404).send({ error: 'Not Found' });
  });
}
