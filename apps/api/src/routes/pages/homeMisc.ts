// Small pages and steps of the home area:
// the notifications list and opening one, the bell's counts, display and language choices, checking a
// certificate, robots.txt and the sitemap.
import crypto from 'crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { notification } from '@zury/core';
import { i18n, display } from '@zury/shared';
import { requireAuth, HttpError } from '../../auth';
import { env } from '../../config';
import { localOr } from '../../security';
import { legacyTarget } from '../../legacy';
import { dictionary, languageFor, viewerZone } from '../shell';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const NOT_CHAT = { kind: { not: 'chat.message' } };
const PER_PAGE = 25;

const helpersFor = (req: FastifyRequest) => { const code = languageFor(req); return i18n.helpers(code, dictionary(code), viewerZone(req)); };
const pageParam = (v: unknown) => Math.min(1e6, Math.max(1, Number.parseInt(String(v ?? ''), 10) || 1));

// Display choices: on the account when signed in, else in the session.
async function savePrefs(req: FastifyRequest, changes: Loose) {
  if (!Object.keys(changes).length) return;
  const u = req.user as Loose | null;
  if (u) {
    let prefs: Loose = {};
    try { prefs = JSON.parse(u.uiPrefs || '{}'); } catch { prefs = {}; }
    const { wide, textLarge, ...rest } = changes;
    const data: Loose = { uiPrefs: JSON.stringify({ ...prefs, ...rest }) };
    if (wide !== undefined) data.uiWide = wide;
    if (textLarge !== undefined) data.uiTextLarge = textLarge;
    await prisma.user.update({ where: { id: u.id }, data });
  } else {
    req.session.ui = { ...((req.session.ui as Loose) || {}), ...changes };
  }
}

// Certificates: the ID is signed with a server secret.
const KINDS: Record<string, string> = { p: 'participant', j: 'reviewer', o: 'organizer', s: 'sessions' };
const sign = (body: string) => crypto.createHmac('sha256', process.env.CERT_SECRET || env.sessionSecret).update('zury-cert:' + body).digest('base64url').replace(/[-_]/g, '').slice(0, 10).toUpperCase();
function parseCert(id: unknown) {
  const m = /^([PJOS])-([0-9A-Z]{1,10})-([0-9A-Z]{1,10})-([0-9A-Z]{6,12})$/.exec(String(id || '').trim().toUpperCase());
  if (!m) return null;
  const want = Buffer.from(sign(`${m[1]}-${m[2]}-${m[3]}`));
  const got = Buffer.from(m[4]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  return { kind: m[1].toLowerCase(), contestId: parseInt(m[2], 36), userId: parseInt(m[3], 36) };
}
async function checkCert(id: string) {
  const p = parseCert(id);
  if (!p) return { ok: false, reason: 'invalid' };
  const row = await prisma.certificateIssue.findUnique({ where: { contestId_userId_kind: { contestId: p.contestId, userId: p.userId, kind: p.kind } }, include: { user: { select: { username: true } } } });
  const contest = row && await prisma.contest.findUnique({ where: { id: p.contestId }, select: { id: true, title: true, path: true, timezone: true, deletedAt: true } });
  if (!row || !contest || contest.deletedAt) return { ok: false, reason: 'invalid' };
  let facts: Loose = {};
  try { facts = JSON.parse(row.facts || '{}'); } catch { facts = {}; }
  return { ok: true, id: String(id).trim().toUpperCase(), kind: KINDS[p.kind], issuedAt: row.issuedAt, user: { username: row.user.username }, contest: { title: contest.title, path: contest.path || `/contest/${contest.id}`, timezone: contest.timezone }, facts };
}

export default async function homeMiscRoutes(app: FastifyInstance) {
  // A page that needs a sign-in: where to come back to after logging in.
  app.get<{ Querystring: { to?: string } }>('/home/return-to', async (req) => {
    if (!req.user) req.session.returnTo = localOr(req.query.to, '/dashboard');
    return { go: '/login' };
  });

  // ---- Notifications ------------------------------------------------------------------------------
  // The full list (/notifications, ?f=unread, ?page=).
  app.get<{ Querystring: Loose }>('/notifications', { preHandler: requireAuth }, async (req) => {
    const uid = req.user!.id;
    const h = helpersFor(req);
    const f = req.query.f === 'unread' ? 'unread' : 'all';
    const n = pageParam(req.query.page);
    const where = { userId: uid, ...NOT_CHAT, ...(f === 'unread' && { readAt: null }) };
    const [items, total, unreadNotes] = await Promise.all([
      prisma.notification.findMany({ where, orderBy: { id: 'desc' }, skip: (n - 1) * PER_PAGE, take: PER_PAGE }),
      prisma.notification.count({ where }),
      notification.unreadCount(uid),
    ]);
    const evIds = [...new Set(items.map((x) => x.contestId).filter(Boolean))] as number[];
    const evs = evIds.length ? await prisma.contest.findMany({ where: { id: { in: evIds } }, select: { id: true, title: true } }) : [];
    const today = new Date().toDateString();
    return {
      f,
      unreadNotes,
      page: n,
      perPage: PER_PAGE,
      total,
      items: items.map((x) => ({
        id: x.id,
        text: notification.text(h.t, x),
        // Today: the time; before: the date.
        day: new Date(x.createdAt).toDateString() === today ? h.formatDateTime(x.createdAt).replace(/^.*?(\d{1,2}[:.]\d{2}.*)$/, '$1') : h.formatDate(x.createdAt),
        unread: !x.readAt,
        event: (evs.find((e) => e.id === x.contestId) || ({} as Loose)).title || '',
      })),
    };
  });

  // Opening one marks it read, then goes where it leads (an event's link on the event's address of today).
  app.get<{ Params: { id: string } }>('/notifications/:id/open', { preHandler: requireAuth }, async (req) => {
    if (!/^\d{1,9}$/.test(req.params.id)) throw new HttpError(404, 'Not Found');
    const n = await notification.open(req.user!.id, Number(req.params.id));
    let link = n && n.link;
    if (link && n!.contestId) {
      const m = link.match(/\/(submissions|review|patrol|results|participants|statistics|certificate|submit|chat)(?:[/?#].*)?$/);
      const c = m && await prisma.contest.findUnique({ where: { id: n!.contestId }, select: { id: true, path: true } });
      if (c) link = (c.path || `/contest/${c.id}`) + m![0];
    }
    // An old address in it (/inbox?c=…, an entry by its number): where that leads now.
    const go = localOr(link, '/notifications');
    return { go: (await legacyTarget(req, go).catch(() => null)) || go };
  });

  // An old address the app moved to by itself (an /inbox link, an entry by its number): where it leads now; null: as it is.
  app.get<{ Querystring: { path?: string } }>('/legacy', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const path = String(req.query.path || '');
    return { go: localOr(path, '') ? await legacyTarget(req, path) : null };
  });

  // The bell: the unread count (its quiet check), the latest few, and mark all as read.
  app.get('/notifications/count.json', async (req, reply) => {
    if (!req.user) return reply.code(401).send({ signedOut: true });
    reply.header('Cache-Control', 'no-store');
    return { unread: await notification.unreadCount(req.user.id) };
  });
  app.get('/notifications.json', { preHandler: requireAuth }, async (req) => {
    const h = helpersFor(req);
    const [items, unread] = await Promise.all([notification.latest(req.user!.id), notification.unreadCount(req.user!.id)]);
    return {
      unread,
      items: (items as Loose[]).map((n) => ({
        id: n.id, text: notification.text(h.t, n as { message: string; params: string | null }), href: `/notifications/${n.id}`, when: h.formatDateTime(n.createdAt), unread: !n.readAt, kind: n.kind,
        level: /not accepted|was appealed|blocked|removed/i.test(n.message || '') ? 'urgent' : /accepted|upheld|now /i.test(n.message || '') ? 'good' : 'normal',
      })),
    };
  });
  app.post('/notifications/read-all', { preHandler: requireAuth }, async (req) => {
    await notification.markAllRead(req.user!.id);
    return { ok: true };
  });

  // ---- Display and language ------------------------------------------------------------------------
  app.get<{ Querystring: Loose }>('/preferences/display', async (req, reply) => {
    const q = req.query;
    const changes: Loose = {};
    for (const key of Object.keys(display.SWITCHES)) if (q[key] === '1' || q[key] === '0') changes[key] = q[key] === '1';
    if (display.THEMES.includes(q.theme)) changes.theme = q.theme;
    if (display.PALETTES.includes(q.palette)) changes.palette = q.palette;
    if (display.REVIEW_MODES.includes(q.reviewMode)) changes.reviewMode = q.reviewMode;
    await savePrefs(req, changes);
    // The page's own script asks for nothing back: the option is already applied.
    if (req.headers['x-requested-with'] === 'zury') return reply.code(204).send();
    return { go: localOr(q.next, '/') };
  });
  app.get<{ Params: { code: string }; Querystring: Loose }>('/preferences/language/:code', async (req) => {
    const { code } = req.params;
    if (i18n.LANGUAGES[code]) {
      if (req.user) await prisma.user.update({ where: { id: req.user.id }, data: { preferredLanguage: code } });
      else req.session.lang = code;
    }
    return { go: localOr(req.query.next, '/') };
  });

  // ---- Checking a certificate (anyone; the QR code on it leads here) -----------------------------------
  app.get<{ Params: { id: string } }>('/verify/:id', async (req, reply) => {
    const result = await checkCert(req.params.id);
    reply.header('X-Robots-Tag', 'noindex');
    return result;
  });

  // ---- Search engines ---------------------------------------------------------------------------------
  const originOf = (req: FastifyRequest) => `${req.protocol}://${req.headers.host}`;
  app.get('/robots.txt', async (req, reply) => {
    return reply.type('text/plain').send(['User-agent: *', 'Disallow: /admin', 'Disallow: /api', 'Disallow: /user/settings', 'Disallow: /dashboard', 'Disallow: /review', 'Disallow: /login', 'Disallow: /*/export/', `Sitemap: ${originOf(req)}/sitemap.xml`, ''].join('\n'));
  });
  app.get('/sitemap.xml', async (req, reply) => {
    const origin = originOf(req);
    const [events, series] = await Promise.all([
      prisma.contest.findMany({ where: { deletedAt: null, visibility: 'public', status: { notIn: ['draft'] } }, select: { id: true, path: true, updatedAt: true, wikis: { where: { status: 'active' }, select: { code: true } } } }),
      prisma.eventSeries.findMany({ where: { deletedAt: null, visibility: 'public', status: { not: 'draft' } }, select: { slug: true, createdAt: true } }),
    ]);
    const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const url = (loc: string, at?: Date | null) => `<url><loc>${xml(origin + loc)}</loc>${at ? `<lastmod>${new Date(at).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`;
    const urls = [url('/'), url('/events'), ...series.map((sr) => url(`/${sr.slug}`, sr.createdAt))];
    for (const e of events) {
      const base = e.path || `/contest/${e.id}`;
      urls.push(url(base, e.updatedAt), url(`${base}/results`, e.updatedAt));
      if (e.wikis.length > 1) for (const w of e.wikis) urls.push(url(`${base}/${w.code}`, e.updatedAt));
    }
    return reply.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`);
  });
}
