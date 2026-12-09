// What every page's frame needs: the language, the
// display choices, the site's features, who is signed in and what they may do, the bell, and the form token.
import fs from 'fs';
import path from 'path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma, ROOT } from '@zury/db';
import { notification, chat } from '@zury/core';
import { i18n, display } from '@zury/shared';
import { onJury } from '../auth';
import { ensureCsrfToken } from '../csrf';
import * as features from '../features';
import { resolve, publicView } from '../event';

// Dictionaries for text made here (the bell's lines), read once.
const dicts: Record<string, i18n.Dictionary> = {};
export function dictionary(code: string): i18n.Dictionary {
  if (!dicts[code]) {
    const file = path.join(ROOT, 'packages', 'shared', 'i18n', `${code}.json`);
    dicts[code] = code !== 'en' && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  }
  return dicts[code];
}

const cookieOf = (req: FastifyRequest, name: string) => decodeURIComponent((String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`)) || [])[1] || '');

// The person's choice when signed in or saved in the session, else where they are (Bangladesh → Bangla), else the browser's.
export function languageFor(req: FastifyRequest): string {
  const chosen = (req.user as { preferredLanguage?: string } | null)?.preferredLanguage || (req.session.lang as string | undefined);
  if (chosen && i18n.LANGUAGES[chosen]) return chosen;
  const byPlace = ({ 'Asia/Dhaka': 'bn' } as Record<string, string>)[cookieOf(req, 'zury_tz')];
  if (byPlace && i18n.LANGUAGES[byPlace]) return byPlace;
  return i18n.fromAcceptLanguage(req.headers['accept-language']) || i18n.DEFAULT_LANGUAGE;
}

// The viewer's time zone, as their browser reported it (only a zone Intl knows).
const zoneOk = new Map<string, boolean>();
export function viewerZone(req: FastifyRequest): string | null {
  const tz = cookieOf(req, 'zury_tz').trim();
  if (!tz || tz.length > 64) return null;
  if (!zoneOk.has(tz)) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); zoneOk.set(tz, true); } catch { zoneOk.set(tz, false); } }
  return zoneOk.get(tz) ? tz : null;
}

// Events, series and editions waiting for this administrator's approval (kept 30 seconds).
const counted = new Map<string, { n: number; at: number }>();
async function approvalsWaiting(req: FastifyRequest): Promise<number> {
  const global = req.permissions.has('approveEvents');
  const wikis = [...(req.subject?.adminWikis || [])].sort();
  if (!global && !wikis.length) return 0;
  const key = global ? '*' : wikis.join(',');
  const hit = counted.get(key);
  if (hit && hit.at > Date.now() - 30000) return hit.n;
  const [a, b, c] = await Promise.all([
    prisma.contest.count({ where: { approval: 'pending', deletedAt: null, ...(global ? {} : { primaryWiki: { in: wikis } }) } }),
    global ? prisma.eventSeries.count({ where: { approval: 'pending', deletedAt: null } }) : 0,
    global ? prisma.edition.count({ where: { approval: 'pending', deletedAt: null } }) : 0,
  ]);
  counted.set(key, { n: a + b + c, at: Date.now() });
  return a + b + c;
}

/** The frame's data for whoever is asking. */
export async function shellFor(req: FastifyRequest) {
  const code = languageFor(req);
  const h = i18n.helpers(code, dictionary(code), viewerZone(req));
  const u = req.user as Record<string, any> | null; // eslint-disable-line @typescript-eslint/no-explicit-any
  let saved: Record<string, unknown> = (req.session.ui as Record<string, unknown>) || {};
  if (u) {
    try { saved = JSON.parse(u.uiPrefs || '{}'); } catch { saved = {}; }
    saved = { ...saved, wide: u.uiWide, textLarge: u.uiTextLarge };
  }
  const ui = display.read(saved);
  const base = { lang: h.lang, ui, uiClasses: display.classes(ui), features: await features.all(), permissions: [...req.permissions].sort(), csrfToken: u ? ensureCsrfToken(req) : (req.session.csrfToken as string) || '' };
  if (!u) return { ...base, user: null, onJury: false, approvalsWaiting: 0, unreadNotifications: 0, unreadRooms: 0, bellNotes: [] };
  const [unread, latest] = await Promise.all([
    notification.unreadCount(u.id).catch(() => 0),
    notification.latest(u.id, 6).catch(() => []),
  ]);
  return {
    ...base,
    user: { id: u.id, username: u.username, avatarUrl: u.avatarUrl ?? null, preferredLanguage: u.preferredLanguage ?? null },
    onJury: await onJury(u.id),
    approvalsWaiting: req.permissions.has('accessAdmin') ? await approvalsWaiting(req).catch(() => 0) : 0,
    unreadNotifications: unread,
    unreadRooms: await chat.unreadRooms(u.id, base.features as Parameters<typeof chat.unreadRooms>[1]).catch(() => 0),
    bellNotes: (latest as Record<string, any>[]).map((n) => ({ // eslint-disable-line @typescript-eslint/no-explicit-any
      id: n.id,
      text: notification.text(h.t, n as { message: string; params: string | null }),
      href: `/notifications/${n.id}`,
      when: h.formatDateTime(n.createdAt),
      unread: !n.readAt,
      kind: n.kind,
      level: /not accepted|was appealed|blocked|removed/i.test(n.message || '') ? 'urgent' : /accepted|upheld|now /i.test(n.message || '') ? 'good' : 'normal',
    })),
  };
}

// Addresses whose first part is a section of the site, never an event or a series.
const SECTIONS = /^\/(|dashboard|home|events|series|organizers|review|notifications|inbox|chat|verify|user|users|tools|create|admin|api|preferences)(\/|$)/;

/** What a page needs before it can draw anything, in one answer: the frame's data and, at an event's address, the event. */
export async function bootFor(req: FastifyRequest, at: string) {
  const pathname = ('/' + String(at || '').split(/[?#]/)[0].replace(/^\/+/, '')).slice(0, 300);
  const section = SECTIONS.test(pathname);
  const [shell, found] = await Promise.all([
    shellFor(req),
    section ? null : resolve(req.subject, pathname).then((f) => f || false).catch(() => null),
  ]);
  // The event there; `data: null` says "looked, and there is none" (a series' or an edition's address); nothing when not looked.
  const event = found && found.context ? { path: pathname, data: { ...publicView(found.context), page: found.rest } } : found === false || (found && !found.context) ? { path: pathname, data: null } : null;
  return { shell, event };
}

export default async function shellRoutes(app: FastifyInstance) {
  app.get('/shell', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return shellFor(req);
  });
  app.get<{ Querystring: { path?: string } }>('/boot', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return bootFor(req, String(req.query.path || '/'));
  });
}
