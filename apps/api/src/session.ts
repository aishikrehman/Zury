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
  wikimediaToken?: unknown;
  oauthRequestToken?: { key: string; secret: string };
  oauthState?: string;
  [key: string]: unknown;
}

export interface SessionControl {
  id: string | null;
  regenerate(): Promise<void>;
  destroy(): Promise<void>;
}

declare module 'fastify' {
  interface FastifyRequest {
    session: SessionData;
    sessionControl: SessionControl;
  }
}

export function sign(val: string, secret: string): string {
  return val + '.' + crypto.createHmac('sha256', secret).update(val).digest('base64').replace(/=+$/, '');
}
export function unsign(val: string, secret: string): string | false {
  const str = val.slice(0, val.lastIndexOf('.'));
  const mac = sign(str, secret);
  const sha1 = (s: string) => crypto.createHash('sha1').update(s).digest('hex');
  return sha1(mac) === sha1(val) ? str : false;
}
const newId = () => crypto.randomBytes(24).toString('base64url');

function freshCookie(now = Date.now()): CookieData {
  return { originalMaxAge: MAX_AGE_MS, expires: new Date(now + MAX_AGE_MS).toISOString(), secure: env.production, httpOnly: true, path: '/', sameSite: 'lax' };
}
const expiry = (s: SessionData) => (s.cookie?.expires ? new Date(s.cookie.expires) : new Date(Date.now() + DAY_MS));
// Signed-out visitors' display choices (theme, colours, language) live in a cookie of their own, not in the
// database: a session row is made only for what a sign-in needs.
const LIGHT = 'zury_ui';
const LIGHT_KEYS = ['ui', 'lang'] as const;
const content = (s: SessionData) => {
  const { cookie: _cookie, ...rest } = s as Record<string, unknown>;
  if (!rest.userId) for (const k of LIGHT_KEYS) delete rest[k];
  return JSON.stringify(rest);
};
const lightOf = (s: SessionData): string => {
  const o: Record<string, unknown> = {};
  for (const k of LIGHT_KEYS) if ((s as Record<string, unknown>)[k] != null) o[k] = (s as Record<string, unknown>)[k];
  return Object.keys(o).length ? JSON.stringify(o) : '';
};

const TOKEN_KEY = crypto.createHash('sha256').update('zury-token:' + env.sessionSecret).digest();
const sealToken = (v: unknown): unknown => {
  if (v == null || (typeof v === 'object' && (v as { sealed?: string }).sealed)) return v;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', TOKEN_KEY, iv);
  const body = Buffer.concat([c.update(JSON.stringify(v), 'utf8'), c.final()]);
  return { sealed: Buffer.concat([iv, c.getAuthTag(), body]).toString('base64') };
};
const openToken = (v: unknown): unknown => {
  const sealed = v && typeof v === 'object' ? (v as { sealed?: string }).sealed : undefined;
  if (!sealed) return v;
  try {
    const b = Buffer.from(sealed, 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', TOKEN_KEY, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch { return undefined; }
};

export async function save(id: string, s: SessionData) {
  const data = JSON.stringify(s.wikimediaToken == null ? s : { ...s, wikimediaToken: sealToken(s.wikimediaToken) });
  const expiresAt = expiry(s);
  await prisma.$executeRaw`INSERT INTO Session (sid, data, expiresAt) VALUES (${id}, ${data}, ${expiresAt}) ON DUPLICATE KEY UPDATE data = VALUES(data), expiresAt = VALUES(expiresAt)`;
}

const reseal = new WeakSet<SessionData>();

export async function load(id: string): Promise<SessionData | null> {
  const row = await prisma.session.findUnique({ where: { sid: id } });
  if (!row || row.expiresAt <= new Date()) return null;
  const s = JSON.parse(row.data) as SessionData;
  if (s.wikimediaToken != null) {
    if (!(s.wikimediaToken as { sealed?: string }).sealed) reseal.add(s);
    s.wikimediaToken = openToken(s.wikimediaToken);
  }
  return s;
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
    const state: State = { id: found ? id : null, stored: found && !reseal.has(found) ? content(found) : null, destroyed: false, oldId: null };
    req.session = found ? { ...found, cookie: freshCookie() } : { cookie: freshCookie() };
    if (!req.session.userId) {
      const raw = req.cookies[LIGHT];
      if (raw && raw.length < 1500) {
        try {
          const o = JSON.parse(raw);
          if (o && typeof o === 'object') for (const k of LIGHT_KEYS) if (o[k] != null && (req.session as Record<string, unknown>)[k] == null) (req.session as Record<string, unknown>)[k] = o[k];
        } catch {}
      }
    }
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
    if (!req.session.userId) {
      const light = lightOf(req.session);
      if (light && light !== req.cookies[LIGHT]) reply.setCookie(LIGHT, light, { path: '/', httpOnly: true, sameSite: 'lax', secure: env.production, maxAge: 365 * 86400 });
    }
    const now = content(req.session);
    const changed = now !== (state.stored ?? content({ cookie: req.session.cookie }));
    if (!state.id && !changed) return payload;
    if (!state.id) state.id = newId();
    if (changed || state.stored === null) await save(state.id, req.session);
    else await prisma.session.updateMany({ where: { sid: state.id }, data: { expiresAt: expiry(req.session) } });
    reply.setCookie(COOKIE, 's:' + sign(state.id, env.sessionSecret), {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: env.production,
      expires: expiry(req.session),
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
