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

const dicts: Record<string, i18n.Dictionary> = {};
export function dictionary(code: string): i18n.Dictionary {
  if (!dicts[code]) {
    const file = path.join(ROOT, 'packages', 'shared', 'i18n', `${code}.json`);
    dicts[code] = code !== 'en' && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  }
  return dicts[code];
}

const cookieOf = (req: FastifyRequest, name: string) => decodeURIComponent((String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`)) || [])[1] || '');

// A wiki's language code from its database name: bnwiki → bn, zh_yuewiki → zh-yue.
export const wikiLangOf = (db: unknown): string => String(db || '').replace(/(wiki|wiktionary|wikibooks|wikisource|wikiquote|wikivoyage|wikinews|wikiversity)$/, '').replace(/_/g, '-');
// The home wiki a person chose in their settings (uiPrefs.homeWiki), apart from CentralAuth's.
export function chosenHomeWiki(u: { uiPrefs?: string | null } | null | undefined): string | null {
  if (!u) return null;
  try { const w = (JSON.parse(u.uiPrefs || '{}') || {}).homeWiki; return typeof w === 'string' && /^[a-z0-9_]{2,40}$/.test(w) ? w : null; } catch { return null; }
}
// Where the viewer is, told by the browser's time zone (no address is looked up): the main language there.
const ZONE_LANG: Record<string, string> = {
  'Asia/Dhaka': 'bn',
  'Asia/Shanghai': 'zh', 'Asia/Chongqing': 'zh', 'Asia/Urumqi': 'zh', 'Asia/Harbin': 'zh', 'Asia/Hong_Kong': 'zh', 'Asia/Macau': 'zh', 'Asia/Taipei': 'zh',
  'Asia/Riyadh': 'ar', 'Asia/Dubai': 'ar', 'Asia/Baghdad': 'ar', 'Asia/Kuwait': 'ar', 'Asia/Qatar': 'ar', 'Asia/Bahrain': 'ar', 'Asia/Muscat': 'ar', 'Asia/Aden': 'ar', 'Asia/Amman': 'ar', 'Asia/Beirut': 'ar', 'Asia/Damascus': 'ar', 'Asia/Gaza': 'ar', 'Asia/Hebron': 'ar',
  'Africa/Cairo': 'ar', 'Africa/Khartoum': 'ar', 'Africa/Tripoli': 'ar', 'Africa/Tunis': 'ar', 'Africa/Algiers': 'ar', 'Africa/Casablanca': 'ar', 'Africa/El_Aaiun': 'ar', 'Africa/Nouakchott': 'ar',
  'Europe/Madrid': 'es', 'Atlantic/Canary': 'es', 'Africa/Ceuta': 'es', 'Africa/Malabo': 'es',
};
export function locationLanguage(req: FastifyRequest): string | null {
  const tz = viewerZone(req);
  if (!tz) return null;
  if (ZONE_LANG[tz]) return ZONE_LANG[tz];
  // The Americas south of the United States and Canada speak Spanish, but for Brazil and a few others.
  if (/^America\/(Argentina\/|Mexico_City|Monterrey|Merida|Matamoros|Chihuahua|Ciudad_Juarez|Hermosillo|Mazatlan|Bahia_Banderas|Cancun|Tijuana|Ojinaga|Bogota|Lima|Santiago|Punta_Arenas|Caracas|La_Paz|Asuncion|Montevideo|Guayaquil|Panama|Costa_Rica|Managua|Tegucigalpa|El_Salvador|Guatemala|Havana|Santo_Domingo|Puerto_Rico)/.test(tz)) return 'es';
  return null;
}
// The site's language: the one the person picked; else where they are; else their home wiki's (CentralAuth,
// then their settings); else English. Only languages Zury is translated into count.
export function languageFor(req: FastifyRequest): string {
  const u = req.user as { preferredLanguage?: string; homeWiki?: string | null; uiPrefs?: string | null } | null;
  const chosen = u?.preferredLanguage || (req.session.lang as string | undefined);
  if (chosen && i18n.LANGUAGES[chosen]) return chosen;
  for (const c of [locationLanguage(req), wikiLangOf(u?.homeWiki), wikiLangOf(chosenHomeWiki(u))]) if (c && i18n.LANGUAGES[c]) return c;
  return i18n.DEFAULT_LANGUAGE;
}
// Which community's event a joint card opens: the home wiki in settings, the person's language, the CentralAuth
// home wiki, where they are; else none.
export function wikiOrder(req: FastifyRequest, siteLang: string): { wiki?: string; lang?: string }[] {
  const u = req.user as { preferredLanguage?: string | null; homeWiki?: string | null; uiPrefs?: string | null } | null;
  const out: { wiki?: string; lang?: string }[] = [];
  const own = chosenHomeWiki(u);
  if (own) out.push({ wiki: own });
  out.push({ lang: (u && u.preferredLanguage) || (req.session.lang as string | undefined) || siteLang });
  if (u && u.homeWiki) out.push({ wiki: u.homeWiki });
  const here = locationLanguage(req);
  if (here) out.push({ lang: here });
  return out;
}

const zoneOk = new Map<string, boolean>();
export function viewerZone(req: FastifyRequest): string | null {
  const tz = cookieOf(req, 'zury_tz').trim();
  if (!tz || tz.length > 64) return null;
  if (!zoneOk.has(tz)) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); zoneOk.set(tz, true); } catch { zoneOk.set(tz, false); } }
  return zoneOk.get(tz) ? tz : null;
}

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
  const base = { lang: h.lang, wikiOrder: wikiOrder(req, code), ui, uiClasses: display.classes(ui), features: await features.all(), permissions: [...req.permissions].sort(), csrfToken: u ? ensureCsrfToken(req) : (req.session.csrfToken as string) || '' };
  if (!u) return { ...base, user: null, onJury: false, approvalsWaiting: 0, unreadNotifications: 0, unreadRooms: 0, bellNotes: [] };
  const [unread, latest] = await Promise.all([
    notification.unreadCount(u.id).catch(() => 0),
    notification.latest(u.id, 6).catch(() => []),
  ]);
  return {
    ...base,
    user: { id: u.id, username: u.username, avatarUrl: u.avatarUrl ?? null, homeWiki: u.homeWiki ?? null, preferredLanguage: u.preferredLanguage ?? null },
    // Asked once after signing in (also people who signed up before): the site's language and their home wiki.
    askSetup: !saved.setupAsked,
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

const SECTIONS = /^\/(|dashboard|home|events|series|organizers|review|notifications|inbox|chat|verify|user|users|tools|create|admin|api|preferences)(\/|$)/;

export async function bootFor(req: FastifyRequest, at: string) {
  const pathname = ('/' + String(at || '').split(/[?#]/)[0].replace(/^\/+/, '')).slice(0, 300);
  const section = SECTIONS.test(pathname);
  const [shell, found] = await Promise.all([
    shellFor(req),
    section ? null : resolve(req.subject, pathname).then((f) => f || false).catch(() => null),
  ]);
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
