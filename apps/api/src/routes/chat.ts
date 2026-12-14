import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerResponse } from 'http';
import fs from 'fs';
import { chat, presence, live } from '@zury/core';
import type { Loose } from '@zury/core';
import { HttpError, forbidden } from '../auth';
import * as features from '../features';

type Req = FastifyRequest<{ Params: { channel: string; id?: string }; Querystring: Loose; Body: Loose }>;

const notFound = () => new HttpError(404, 'Not Found');
const say = (text: string, params: Loose = {}) => ({ text, params });

async function accessOf(req: Req): Promise<chat.Access> {
  const a = await chat.access(req.subject, String(req.params.channel || ''), await features.all());
  if (chat.denied(a)) throw a.status === 404 ? notFound() : forbidden();
  return a;
}
const positive = (v: unknown): number | null => (/^\d{1,9}$/.test(String(v ?? '')) && Number(v) > 0 ? Number(v) : null);

export default async function chatRoutes(app: FastifyInstance) {
  app.addHook('onRequest', async (req) => {
    if (!req.session || !req.session.userId) throw new HttpError(401, 'Log in first.');
  });
  app.addHook('preHandler', async (req) => {
    if (!req.user) throw new HttpError(401, 'Log in first.');
  });

  live.redis();
  const stopSweep = presence.start();
  const streams = new Set<() => void>();
  app.addHook('preClose', async () => { for (const end of [...streams]) end(); });
  const sweep = () => chat.sweepPhotos().then((n) => { if (n) app.log.info(`Chat: ${n} photos removed.`); }).catch((err) => app.log.error(err));
  const hourly = setInterval(sweep, 60 * 60 * 1000); hourly.unref();
  const firstSweep = setTimeout(sweep, 2 * 60 * 1000); firstSweep.unref();
  app.addHook('onClose', async () => { stopSweep(); clearInterval(hourly); clearTimeout(firstSweep); await live.close(); });

  app.get('/chat/rooms', async (req) => {
    const F = await features.all();
    const u = req.user!;
    return { rooms: await chat.rooms(u.id, F), me: { id: u.id, username: u.username, avatarUrl: u.avatarUrl ?? null }, can: { directMessages: !!F.directMessages, photos: !!F.chatPhotos } };
  });

  app.get<{ Querystring: Loose }>('/chat/where', async (req, reply) => {
    const channel = await chat.channelAt(req.query.a, req.user!.id);
    if (!channel) return reply.code(404).send({ error: 'Not found' });
    return { channel };
  });

  app.get<{ Querystring: Loose }>('/chat/entries', async (req) => ({ counts: await chat.entryCounts(req.subject, String(req.query.ids || '').split(','), await features.all()) }));

  app.get<{ Querystring: Loose }>('/chat/people', async (req) => {
    const F = await features.all();
    if (!F.directMessages) return { people: [] };
    return { people: await chat.findPeople(req.user!.id, req.query.q) };
  });

  app.get('/chat/c/:channel/messages', async (req: Req) => {
    const a = await accessOf(req);
    const q = req.query || {};
    const take = Math.max(1, Math.min(100, Number(q.take) || 50));
    const page = await chat.list(a.channel, { before: positive(q.before), after: positive(q.after), take, moderator: a.moderate });
    if (a.kind !== 'direct') live.publish({ type: 'allow', userId: req.user!.id, channel: a.channel }).catch(() => undefined);
    const firstPage = !positive(q.before) && !positive(q.after);
    return { items: chat.shownAll(a, page.items), more: page.more, canWrite: a.write, canModerate: a.moderate, team: await chat.teamOf(a), canPin: a.moderate || a.kind === 'direct', mute: a.mute || null, readUpTo: await chat.readUpTo(a.channel, req.user!.id), ...(firstPage ? { pinned: chat.shownAll(a, await chat.pinned(a.channel)) } : {}) };
  });

  app.post('/chat/c/:channel/messages', async (req: Req) => {
    const a = await accessOf(req);
    try {
      return { ok: true, item: chat.shown(a, await chat.send(req.user!, a, (req.body || {}).body, (req.body || {}).replyTo)) };
    } catch (err) {
      if (!(err instanceof chat.ChatError)) throw err;
      return { ok: false, message: say(err.message) };
    }
  });

  app.post('/chat/c/:channel/messages/:id/hide', async (req: Req) => {
    const a = await accessOf(req);
    if (!a.moderate) throw forbidden();
    const id = positive(req.params.id);
    if (!id || !(await chat.hide({ actor: req.user!, id, channel: a.channel, own: false }))) throw notFound();
    return { ok: true };
  });

  app.post('/chat/c/:channel/messages/:id/delete', async (req: Req) => {
    const a = await accessOf(req);
    const id = positive(req.params.id);
    if (!id) throw notFound();
    try {
      if (!(await chat.hide({ actor: req.user!, id, channel: a.channel, own: true }))) throw notFound();
    } catch (err) {
      if (!(err instanceof chat.ChatError)) throw err;
      return { ok: false, message: say(err.message) };
    }
    return { ok: true };
  });

  const act = async (req: Req, fn: (a: chat.Access, id: number) => Promise<unknown>) => {
    const a = await accessOf(req);
    const id = positive(req.params.id);
    if (!id) throw notFound();
    if (!a.write) throw forbidden();
    try { return { ok: true, result: await fn(a, id) }; } catch (err) {
      if (!(err instanceof chat.ChatError)) throw err;
      return { ok: false, message: say(err.message) };
    }
  };
  app.post('/chat/c/:channel/messages/:id/react', async (req: Req) => act(req, async (a, id) => chat.shownReactions(a, await chat.react(req.user!, a, id, (req.body || {}).emoji))));
  app.post('/chat/c/:channel/messages/:id/edit', async (req: Req) => act(req, async (a, id) => chat.shown(a, await chat.edit(req.user!, a, id, (req.body || {}).body))));
  app.post('/chat/c/:channel/messages/:id/pin', async (req: Req) => act(req, (a, id) => chat.pin(req.user!, a, id, !!(req.body || {}).on)));

  app.post('/chat/c/:channel/moderate', async (req: Req) => {
    const a = await accessOf(req);
    if (!a.moderate) throw forbidden();
    try {
      return { ok: true, mute: await chat.moderate(req.user!, a, req.body || {}) };
    } catch (err) {
      if (!(err instanceof chat.ChatError)) throw err;
      return { ok: false, message: say(err.message) };
    }
  });

  app.get('/chat/c/:channel/moderation', async (req: Req) => {
    const a = await accessOf(req);
    if (!a.moderate) throw forbidden();
    return chat.moderationLog(a);
  });

  app.get('/chat/c/:channel/search', async (req: Req) => {
    const a = await accessOf(req);
    return { items: chat.shownAll(a, await chat.search(a.channel, (req.query || {}).q)) };
  });

  app.post('/chat/c/:channel/typing', async (req: Req) => {
    const a = await accessOf(req);
    if (a.write) await chat.typing(req.user!, a);
    return { ok: true };
  });

  app.post('/chat/c/:channel/photo', { bodyLimit: 1024 * 1024, config: { rateLimit: { max: 20, timeWindow: 60 * 60 * 1000 } } }, async (req: Req) => {
    const F = await features.all();
    if (!F.chatPhotos) throw forbidden();
    const a = await accessOf(req);
    if (!a.write) throw forbidden();
    const b = req.body || {};
    try {
      return { ok: true, item: chat.shown(a, await chat.sendPhoto(req.user!, a, b.data, b.body, b.replyTo)) };
    } catch (err) {
      if (!(err instanceof chat.ChatError)) throw err;
      return { ok: false, message: say(err.message) };
    }
  });

  app.get('/chat/c/:channel/photo/:id', async (req: Req, reply: FastifyReply) => {
    const a = await accessOf(req);
    const id = positive(req.params.id);
    const p = id ? await chat.photoFile(a, id) : null;
    if (!p) throw notFound();
    const st = await fs.promises.stat(p.file).catch(() => null);
    if (!st) throw notFound();
    reply.header('Cache-Control', 'private, max-age=86400').header('X-Content-Type-Options', 'nosniff').header('Content-Disposition', 'inline').type(p.type);
    return reply.send(fs.createReadStream(p.file));
  });

  app.post('/chat/c/:channel/read', async (req: Req) => {
    const a = await accessOf(req);
    const lastId = positive((req.body || {}).lastId);
    if (!lastId) throw new HttpError(400, 'Bad Request');
    await chat.markRead(req.user!.id, a.channel, lastId);
    return { ok: true };
  });

  app.get('/chat/c/:channel/info', async (req: Req) => chat.info(await accessOf(req)));

  app.get('/chat/stream', async (req, reply: FastifyReply) => {
    const F = await features.all();
    const me = req.user!.id;
    if (chat.openStreamCount(me) >= chat.MAX_STREAMS) return reply.code(429).send({ error: 'Too many open chat streams.' });
    reply.hijack();
    const res: ServerResponse = reply.raw;
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    let closed = false;
    const write: chat.StreamWrite = (event, data, id) => {
      if (closed) return;
      try { res.write(`event: ${event}\n${id ? `id: ${id}\n` : ''}data: ${JSON.stringify(data)}\n\n`); } catch {}
    };
    let stop: (() => void) | null = null;
    const beat = setInterval(() => { if (!closed) { try { res.write(': ping\n\n'); } catch {} } }, 25000);
    const end = () => {
      if (closed) return;
      closed = true;
      clearInterval(beat);
      if (stop) stop();
      streams.delete(end);
      if (!res.writableEnded) res.end();
    };
    streams.add(end);
    res.on('close', end);
    res.on('error', end);
    const since = Number(req.headers['last-event-id']) || Number((req.query as Loose).after) || 0;
    try {
      stop = await chat.openStream(req.subject, F, write, since > 0 ? since : 0);
    } catch (err) {
      req.log.error(err);
      stop = null;
    }
    if (!stop || closed) { const s = stop; stop = null; if (s) s(); end(); }
  });

  app.post('/presence/ping', async (req) => {
    const r = await presence.ping(req.user!.id);
    return { ok: true, online: r.online };
  });
  app.get<{ Querystring: Loose }>('/presence', async (req) => {
    const ids = String(req.query.ids || '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isSafeInteger(n) && n > 0);
    return presence.status(ids);
  });
}
