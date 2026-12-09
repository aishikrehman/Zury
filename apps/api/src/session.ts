// Sessions in the database's Session table, in express-session's format
// (cookie "zuryv2.sid" = "s:" + id + "." + HMAC-SHA256 signature; the row's data is the session as JSON,
// with its cookie). The cookie name is ZuryV2's own, so it never shares a sign-in with another site on the host.
// saveUninitialized false (a visitor gets no session until something is put in it),
// rolling (every answer to a signed-in visitor moves the expiry 30 days on).
import crypto from 'crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { prisma } from '@zury/db';
import { env } from './config';

export const COOKIE = 'zuryv2.sid';
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const PRUNE_MS = 60 * 60 * 1000;

export interface CookieData {
  originalMaxAge: number | null;
  expires: string | null;
  secure: boolean;
  httpOnly: boolean;
  path: string;
  sameSite: 'lax';
}
export interface SessionData {
  cookie: CookieData;
  userId?: number;
  csrfToken?: string;
  returnTo?: string;
  /** OAuth 1.0a { key, secret } or OAuth 2.0 { v: 2, accessToken, refreshToken, expiresAt }: kept server-side only. */
  wikimediaToken?: unknown;
  oauthRequestToken?: { key: string; secret: string };
  oauthState?: string;
  [key: string]: unknown;
}

export interface SessionControl {
  /** The session id (null while the visitor has none). */
  id: string | null;
  /** A new id with an empty session: on login, against session fixation. */
  regenerate(): Promise<void>;
  destroy(): Promise<void>;
}

declare module 'fastify' {
  interface FastifyRequest {
    session: SessionData;
    sessionControl: SessionControl;
  }
}

// cookie-signature 1.0.7, as express-session 1.19 uses it.
export function sign(val: string, secret: string): string {
  return val + '.' + crypto.createHmac('sha256', secret).update(val).digest('base64').replace(/=+$/, '');
}
export function unsign(val: string, secret: string): string | false {
  const str = val.slice(0, val.lastIndexOf('.'));
  const mac = sign(str, secret);
  const sha1 = (s: string) => crypto.createHash('sha1').update(s).digest('hex');
  return sha1(mac) === sha1(val) ? str : false;
}
// uid-safe(24), as express-session makes ids.
const newId = () => crypto.randomBytes(24).toString('base64url');

function freshCookie(now = Date.now()): CookieData {
  return { originalMaxAge: MAX_AGE_MS, expires: new Date(now + MAX_AGE_MS).toISOString(), secure: env.production, httpOnly: true, path: '/', sameSite: 'lax' };
}
const expiry = (s: SessionData) => (s.cookie?.expires ? new Date(s.cookie.expires) : new Date(Date.now() + DAY_MS));
// What counts as a change: anything but the cookie (that moves on every request).
const content = (s: SessionData) => {
  const { cookie: _cookie, ...rest } = s;
  return JSON.stringify(rest);
};

export async function save(id: string, s: SessionData) {
  const data = JSON.stringify(s);
  const expiresAt = expiry(s);
  // One statement, so requests saving the same session at once never clash.
  await prisma.$executeRaw`INSERT INTO Session (sid, data, expiresAt) VALUES (${id}, ${data}, ${expiresAt}) ON DUPLICATE KEY UPDATE data = VALUES(data), expiresAt = VALUES(expiresAt)`;
}

export async function load(id: string): Promise<SessionData | null> {
  const row = await prisma.session.findUnique({ where: { sid: id } });
  return row && row.expiresAt > new Date() ? (JSON.parse(row.data) as SessionData) : null;
}

export const prune = async () => (await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } })).count;

interface State {
  id: string | null;
  stored: string | null;
  destroyed: boolean;
  oldId: string | null;
}
const STATE = Symbol('session');

async function sessions(app: FastifyInstance, opts: { prune?: boolean }) {
  app.decorateRequest('session', null as unknown as SessionData);
  app.decorateRequest('sessionControl', null as unknown as SessionControl);

  app.addHook('onRequest', async (req: FastifyRequest) => {
    const raw = req.cookies[COOKIE];
    let id: string | null = null;
    if (raw && raw.startsWith('s:')) id = unsign(raw.slice(2), env.sessionSecret) || null;
    const found = id ? await load(id) : null;
    const state: State = { id: found ? id : null, stored: found ? content(found) : null, destroyed: false, oldId: null };
    // Each request starts the 30 days again (express-session's rolling touch).
    req.session = found ? { ...found, cookie: freshCookie() } : { cookie: freshCookie() };
    (req as unknown as Record<symbol, State>)[STATE] = state;
    req.sessionControl = {
      get id() {
        return state.id;
      },
      async regenerate() {
        if (state.id) state.oldId = state.id;
        state.id = newId();
        state.stored = null;
        req.session = { cookie: freshCookie() };
      },
      async destroy() {
        state.destroyed = true;
      },
    };
  });

  app.addHook('onSend', async (req: FastifyRequest, reply: FastifyReply, payload) => {
    const state = (req as unknown as Record<symbol, State>)[STATE];
    if (!state) return payload;
    if (state.oldId) await prisma.session.deleteMany({ where: { sid: state.oldId } });
    if (state.destroyed) {
      if (state.id) await prisma.session.deleteMany({ where: { sid: state.id } });
      reply.clearCookie(COOKIE, { path: '/' });
      return payload;
    }
    const now = content(req.session);
    const changed = now !== (state.stored ?? content({ cookie: req.session.cookie }));
    if (!state.id && !changed) return payload; // nothing to keep for this visitor
    if (!state.id) state.id = newId();
    if (changed || state.stored === null) await save(state.id, req.session);
    else await prisma.session.updateMany({ where: { sid: state.id }, data: { expiresAt: expiry(req.session) } });
    reply.setCookie(COOKIE, 's:' + sign(state.id, env.sessionSecret), {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: env.production,
      expires: expiry(req.session),
      // As express-session writes it (s%3A...), so both read the same bytes.
      encode: encodeURIComponent,
    });
    return payload;
  });

  if (opts.prune !== false) {
    const timer = setInterval(() => prune().catch((err) => app.log.error(`Session prune failed: ${err.message}`)), PRUNE_MS);
    timer.unref();
    app.addHook('onClose', async () => clearInterval(timer));
  }
}

export default fp(sessions, { name: 'zury-sessions', dependencies: ['@fastify/cookie'] });
