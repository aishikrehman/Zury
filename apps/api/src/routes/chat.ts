// The chat page's API and the live stream, and presence, answering with
// JSON; the rules are in @zury/core's chat.ts and presence.ts. One server-sent-events stream per tab carries
// everything the person may see (messages, hidden messages, read marks, presence), fanned out through Redis.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ServerResponse } from 'http';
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
  // Signed out: 401 on everything here, before the form token is asked for.
  app.addHook('onRequest', async (req) => {
    if (!req.session || !req.session.userId) throw new HttpError(401, 'Log in first.');
  });
  app.addHook('preHandler', async (req) => {
    if (!req.user) throw new HttpError(401, 'Log in first.');
  });

  // Offline is noticed here (each process sweeps; one tells). Chats of archived events, and old direct
  // messages, go once a day.
  live.redis(); // connected before the first ping or message
  const stopSweep = presence.start();
  const prune = () => features.all().then((F) => chat.prune(Number(F.directDays) || chat.DIRECT_DAYS)).then((n) => { if (n) app.log.info(`Chat: ${n} old messages deleted.`); }).catch((err) => app.log.error(`Chat prune failed: ${err.message}`));
  const first = setTimeout(prune, 15 * 60 * 1000); first.unref();
  const daily = setInterval(prune, 24 * 60 * 60 * 1000); daily.unref();
  const streams = new Set<() => void>();
  app.addHook('preClose', async () => { for (const end of [...streams]) end(); });
  app.addHook('onClose', async () => { stopSweep(); clearTimeout(first); clearInterval(daily); await live.close(); });

  app.get('/chat/rooms', async (req) => {
    const F = await features.all();
    const u = req.user!;
    return { rooms: await chat.rooms(u.id, F), me: { id: u.id, username: u.username, avatarUrl: u.avatarUrl ?? null }, can: { directMessages: !!F.directMessages } };
  });

  // A conversation by its address (@User_name, an event's path): its channel.
  app.get<{ Querystring: Loose }>('/chat/where', async (req, reply) => {
    const channel = await chat.channelAt(req.query.a, req.user!.id);
    if (!channel) return reply.code(404).send({ error: 'Not found' });
    return { channel };
  });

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
    // This person may now get this room's news on their stream, even if it is not in their list.
    if (a.kind !== 'direct') live.publish({ type: 'allow', userId: req.user!.id, channel: a.channel }).catch(() => undefined);
    return { items: page.items, more: page.more, canWrite: a.write, canModerate: a.moderate, readUpTo: await chat.readUpTo(a.channel, req.user!.id) };
  });

  app.post('/chat/c/:channel/messages', async (req: Req) => {
    const a = await accessOf(req);
    try {
      return { ok: true, item: await chat.send(req.user!, a, (req.body || {}).body) };
    } catch (err) {
      if (!(err instanceof chat.ChatError)) throw err;
      return { ok: false, message: say(err.message) };
    }
  });

  // Hidden by a moderator (superusers).
  app.post('/chat/c/:channel/messages/:id/hide', async (req: Req) => {
    const a = await accessOf(req);
    if (!a.moderate) throw forbidden();
    const id = positive(req.params.id);
    if (!id || !(await chat.hide({ actor: req.user!, id, channel: a.channel, own: false }))) throw notFound();
    return { ok: true };
  });

  // Deleted by its writer.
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

  app.post('/chat/c/:channel/read', async (req: Req) => {
    const a = await accessOf(req);
    const lastId = positive((req.body || {}).lastId);
    if (!lastId) throw new HttpError(400, 'Bad Request');
    await chat.markRead(req.user!.id, a.channel, lastId);
    return { ok: true };
  });

  app.get('/chat/c/:channel/info', async (req: Req) => chat.info(await accessOf(req)));

  // One stream per tab. The usual headers; a comment every 25 seconds keeps proxies from closing it.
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
      try { res.write(`event: ${event}\n${id ? `id: ${id}\n` : ''}data: ${JSON.stringify(data)}\n\n`); } catch { /* closed */ }
    };
    let stop: (() => void) | null = null;
    const beat = setInterval(() => { if (!closed) { try { res.write(': ping\n\n'); } catch { /* closed */ } } }, 25000);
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
    // Closed while it was starting, or too many: let go at once.
    if (!stop || closed) { const s = stop; stop = null; if (s) s(); end(); }
  });

  // ── Presence ──
  app.post('/presence/ping', async (req) => {
    const r = await presence.ping(req.user!.id);
    return { ok: true, online: r.online };
  });
  app.get<{ Querystring: Loose }>('/presence', async (req) => {
    const ids = String(req.query.ids || '').split(',').map((s) => Number(s.trim())).filter((n) => Number.isSafeInteger(n) && n > 0);
    return presence.status(ids);
  });
}
