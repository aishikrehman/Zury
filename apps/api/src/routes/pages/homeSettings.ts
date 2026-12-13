import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { config, time, user as userService, notification, wikiApi } from '@zury/core';
import { i18n, display } from '@zury/shared';
import { requireAuth } from '../../auth';
import { dictionary, languageFor, chosenHomeWiki } from '../shell';
import { catalog as wikiCatalog } from '../../lib/event-org/events';
import { wikiLocalFor } from '../../eventLook';
import { feed, feedPath, check } from '../../lib/home/ics';
import { erasePersonalData } from '../../lib/home/erase';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const say = (text: string, params?: Loose) => ({ text, ...(params && { params }) });

class AvatarError extends Error {}
const cleanFile = (input: unknown) => {
  let s = String(input || '').trim();
  const decode = (x: string) => { try { return decodeURIComponent(x); } catch { return x; } };
  const up = s.match(/^(?:https?:)?\/\/upload\.wikimedia\.org\/[^/]+\/commons\/(thumb\/)?[0-9a-f]\/[0-9a-f]{2}\/([^/?#]+)/i);
  if (up) s = decode(up[2]);
  else if (/^(?:https?:)?\/\//i.test(s)) {
    const q = s.match(/[?&]title=([^&#]+)/);
    s = s.replace(/[?#].*$/, '');
    const m = q || s.match(/\/wiki\/(.+)$/);
    s = decode(m ? m[1] : s.replace(/^.*\//, ''));
  }
  return s.replace(/^(Special|বিশেষ):FilePath\//i, '').replace(/^(File|Image|ফাইল|চিত্র):/i, '').replace(/_/g, ' ').trim();
};
async function thumbnailFor(fileName: unknown, width = 160) {
  const name = cleanFile(fileName);
  if (!name || name.length > 240) throw new AvatarError('Type the name of a file on Commons, e.g. Example.jpg.');
  const url = `https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url|mime&iiurlwidth=${width}&titles=${encodeURIComponent('File:' + name)}`;
  let page: Loose | undefined;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(10000) });
    page = ((await res.json()) as Loose).query?.pages?.[0];
  } catch {
    throw new AvatarError("Commons didn't answer; try again in a moment.");
  }
  const info = page?.imageinfo?.[0];
  if (!page || page.missing || !info) throw new AvatarError(`There is no file called “${name}” on Commons.`);
  if (!/^image\//.test(info.mime || '')) throw new AvatarError('That file is not a picture.');
  return { name, url: info.thumburl || info.url };
}

export default async function homeSettingsRoutes(app: FastifyInstance) {
  app.get('/user/settings', { preHandler: requireAuth }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const u = req.user as Loose;
    const code = languageFor(req);
    const locale = (i18n.LANGUAGES[code] || i18n.LANGUAGES.en).locale;
    const wikiLocal = await wikiLocalFor(code);
    let prefs: Loose = {};
    try { prefs = JSON.parse(u.uiPrefs || '{}') || {}; } catch { prefs = {}; }
    const ui = display.read({ ...prefs, wide: u.uiWide, textLarge: u.uiTextLarge });
    const myTz: string | null = u.timezone || null;
    const opts: Loose[] = time.dayStartOptions().map((o: Loose) => ({ ...o }));
    if (myTz) {
      const off = time.offsetOf(myTz);
      const m = opts.find((o) => o.offset === off);
      if (m) m.zone = myTz; else opts.push({ offset: off, zone: myTz });
      opts.sort((x, y) => x.offset - y.offset);
    }
    const two = new Intl.NumberFormat(locale, { minimumIntegerDigits: 2 });
    const timezones = opts.map((o) => {
      const ab = Math.abs(o.offset);
      return { value: o.zone, label: `UTC${o.offset < 0 ? '−' : '+'}${two.format(Math.floor(ab / 60))}:${two.format(ab % 60)} · ${new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit', hourCycle: 'h12', timeZone: o.zone }).format(new Date())}` };
    });
    const lang = u.preferredLanguage ? await prisma.language.findUnique({ where: { code: u.preferredLanguage } }) : null;
    const origin = `${req.protocol}://${req.headers.host}`;
    return {
      me: { username: u.username, avatarUrl: u.avatarUrl || null, homeWiki: u.homeWiki ? wikiLocal(u.homeWiki) : 'Wikimedia', preferredLanguage: u.preferredLanguage || '', timezone: myTz || '', ownHomeWiki: chosenHomeWiki(u) || '', centralHomeWiki: u.homeWiki || '' },
      languageName: lang ? (code === 'en' ? lang.name : lang.localName || lang.name) : u.preferredLanguage || '',
      noMass: !!prefs.noMass,
      mute: Array.isArray(prefs.mute) ? prefs.mute : [],
      timezones,
      ui,
      switches: Object.entries(display.SWITCHES).map(([key, o]) => ({ key, ...o })),
      calendarUrl: `${origin}${feedPath(u.id)}`,
    };
  });

  // Every language and every open wiki, for the pickers that filter as one types (small lists, kept by the browser).
  app.get('/home/languages/all', async (req, reply) => {
    reply.header('Cache-Control', 'private, max-age=3600');
    const rows = await prisma.language.findMany({ select: { code: true, name: true, localName: true }, orderBy: { code: 'asc' } });
    return rows.map((l) => ({ code: l.code, name: l.name, local: l.localName || l.name }));
  });
  app.get('/home/wikis', async (req, reply) => {
    reply.header('Cache-Control', 'private, max-age=3600');
    const rows = await prisma.wikiSite.findMany({ where: { private: false, closed: false }, select: { dbname: true, name: true, localName: true }, orderBy: { dbname: 'asc' } });
    return rows.map((w) => ({ db: w.dbname, name: w.name, local: w.localName }));
  });

  app.get<{ Querystring: { q?: string; prefer?: string } }>('/home/languages', async (req) => {
    const term = String(req.query.q || '').trim();
    const lower = term.toLowerCase();
    // Nothing typed yet: the languages asked for first (prefer=bn,en,…), in that order.
    const prefer = term ? [] : String(req.query.prefer || '').split(',').map((c) => c.trim().toLowerCase()).filter((c) => /^[a-z][a-z0-9-]{1,19}$/.test(c)).slice(0, 20);
    if (prefer.length) {
      const got = await prisma.language.findMany({ where: { code: { in: prefer } } });
      return prefer.map((c) => got.find((l) => l.code === c)).filter(Boolean).map((l) => ({ value: l!.code, text: l!.localName && l!.localName !== l!.name ? `${l!.name} · ${l!.localName}` : l!.name, local: l!.localName || l!.name, code: l!.code }));
    }
    const rows = await prisma.language.findMany({
      where: term ? { OR: [{ code: { startsWith: lower } }, { name: { contains: term } }, { localName: { contains: term } }] } : {},
      orderBy: { code: 'asc' },
      take: 25,
    });
    rows.sort((a, b) => Number(b.code === lower) - Number(a.code === lower));
    return rows.map((l) => ({ value: l.code, text: l.localName && l.localName !== l.name ? `${l.name} · ${l.localName}` : l.name, local: l.localName || l.name, code: l.code }));
  });

  app.post<{ Body: Loose }>('/user/settings', { preHandler: requireAuth }, async (req) => {
    const body = { ...(req.body || {}) };
    const typed = String(body.preferredLanguage || '').trim();
    if (typed && !(await prisma.language.findUnique({ where: { code: typed } }))) {
      const byName = await prisma.language.findFirst({ where: { OR: [{ name: typed }, { localName: typed }] }, select: { code: true } });
      if (byName) body.preferredLanguage = byName.code;
    }
    const known = body.preferredLanguage ? !!(await prisma.language.findUnique({ where: { code: String(body.preferredLanguage).trim() } })) : true;
    const { errors, values } = userService.validatePreferences({ preferredLanguage: body.preferredLanguage, timezone: body.timezone }, () => known);
    if (Object.keys(errors).length) return { ok: false, danger: say(Object.values(errors)[0]) };
    // The home wiki chosen here (kept with the display choices); empty: CentralAuth's is used.
    const wantWiki = String(body.homeWiki ?? '').trim().toLowerCase();
    const cat = await wikiCatalog();
    if (wantWiki && (!/^[a-z0-9_]{2,40}$/.test(wantWiki) || !cat.known(wantWiki))) return { ok: false, danger: say('This wiki does not exist.') };
    const me = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { uiPrefs: true } });
    let prefs: Loose = {};
    try { prefs = JSON.parse((me && me.uiPrefs) || '{}') || {}; } catch { prefs = {}; }
    if (wantWiki) prefs.homeWiki = wantWiki; else delete prefs.homeWiki;
    await userService.updatePreferences(req.user!.id, values);
    const fresh = await prisma.user.update({ where: { id: req.user!.id }, data: { uiPrefs: JSON.stringify(prefs) } });
    req.user = { ...(req.user as Loose), ...fresh } as never;
    return { ok: true, saved: true, lang: languageFor(req) };
  });

  // Wikis to offer as the home wiki: where the person edits most (CentralAuth's attached accounts), busiest first.
  app.get('/user/setup/wikis', { preHandler: requireAuth }, async (req) => {
    const u = req.user as Loose;
    const d: Loose = await wikiApi.get('metawiki', { action: 'query', meta: 'globaluserinfo', guiuser: u.username, guiprop: 'merged' }).catch(() => null);
    const merged: Loose[] = (d && d.query && d.query.globaluserinfo && d.query.globaluserinfo.merged) || [];
    const edits = merged.filter((m) => m.wiki && m.editcount > 0).sort((a, b) => b.editcount - a.editcount).slice(0, 40).map((m) => ({ wiki: String(m.wiki), n: Number(m.editcount) }));
    let email = '';
    try { const row = await prisma.user.findUnique({ where: { id: u.id }, select: { profile: true } }); email = String((JSON.parse((row && row.profile) || '{}') || {}).email || ''); } catch { email = ''; }
    return { central: u.homeWiki || '', edits, email };
  });

  // The one-time question after signing in: the person's language and home wiki (both needed) and an email (if they like).
  app.post<{ Body: Loose }>('/user/setup', { preHandler: requireAuth }, async (req) => {
    const body = req.body || {};
    const me = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { uiPrefs: true, preferredLanguage: true, profile: true } });
    let prefs: Loose = {};
    try { prefs = JSON.parse((me && me.uiPrefs) || '{}') || {}; } catch { prefs = {}; }
    const data: Loose = {};
    {
      const lang = String(body.lang || '').trim();
      if (!lang) return { ok: false, danger: say('Choose your language.') };
      if (lang && (!/^[a-z][a-z0-9-]{1,19}$/.test(lang) || !(await prisma.language.findUnique({ where: { code: lang }, select: { code: true } })))) return { ok: false, danger: say('Unknown language.') };
      const wiki = String(body.homeWiki || '').trim().toLowerCase();
      if (!wiki) return { ok: false, danger: say('Choose your home wiki.') };
      if (wiki && (!/^[a-z0-9_]{2,40}$/.test(wiki) || !(await wikiCatalog()).known(wiki))) return { ok: false, danger: say('This wiki does not exist.') };
      // An email is not required; given, it is kept with the person's details, which event registrations reuse.
      const email = String(body.email || '').trim();
      if (email && (email.length > 200 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) return { ok: false, danger: say('Enter a valid email address.') };
      if (email) {
        let profile: Loose = {};
        try { profile = JSON.parse((me && me.profile) || '{}') || {}; } catch { profile = {}; }
        data.profile = JSON.stringify({ ...profile, email });
      }
      if (lang) data.preferredLanguage = lang;
      if (wiki) prefs.homeWiki = wiki;
    }
    prefs.setupAsked = true;
    data.uiPrefs = JSON.stringify(prefs);
    await prisma.user.update({ where: { id: req.user!.id }, data });
    const before = languageFor(req);
    req.user = { ...(req.user as Loose), preferredLanguage: data.preferredLanguage ?? (req.user as Loose).preferredLanguage, uiPrefs: data.uiPrefs } as never;
    return { ok: true, reload: languageFor(req) !== before };
  });

  app.post<{ Body: Loose }>('/user/settings/avatar', { preHandler: requireAuth }, async (req) => {
    const body = req.body || {};
    try {
      if (body.remove === '1') {
        await prisma.user.update({ where: { id: req.user!.id }, data: { avatarUrl: null } });
        return { ok: true, success: say('Profile picture removed.'), avatarUrl: null };
      }
      const { url } = await thumbnailFor(body.file);
      await prisma.user.update({ where: { id: req.user!.id }, data: { avatarUrl: url } });
      return { ok: true, success: say('Profile picture saved.'), avatarUrl: url };
    } catch (err) {
      if (!(err instanceof AvatarError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  });

  app.post<{ Body: Loose }>('/account/mass-messages', { preHandler: requireAuth }, async (req) => {
    const u = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { uiPrefs: true } });
    let p: Loose = {};
    try { p = JSON.parse((u && u.uiPrefs) || '{}') || {}; } catch { p = {}; }
    p.noMass = (req.body || {}).noMass === 'on';
    await prisma.user.update({ where: { id: req.user!.id }, data: { uiPrefs: JSON.stringify(p) } });
    return { ok: true, success: say(p.noMass ? 'You will not get mass messages.' : 'You will get mass messages again.') };
  });

  app.post<{ Body: Loose }>('/account/notify-mute', { preHandler: requireAuth }, async (req) => {
    const b = req.body || {};
    const group = String(b.group || '');
    if (!notification.MUTE_KEYS.includes(group)) return { ok: false };
    const u = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { uiPrefs: true } });
    let p: Loose = {};
    try { p = JSON.parse((u && u.uiPrefs) || '{}') || {}; } catch { p = {}; }
    const mute = new Set<string>((Array.isArray(p.mute) ? p.mute : []).flatMap((k: string) => notification.MUTE_GROUPS[k] || [k]));
    if (b.off === true || b.off === 'on') mute.add(group); else mute.delete(group);
    p.mute = [...mute];
    await prisma.user.update({ where: { id: req.user!.id }, data: { uiPrefs: JSON.stringify(p) } });
    return { ok: true, mute: p.mute };
  });

  app.post<{ Body: Loose }>('/user/settings/erase', { preHandler: requireAuth, config: { rateLimit: { max: 5, timeWindow: 60 * 60 * 1000 } } }, async (req) => {
    const typed = String((req.body || {}).username || '').trim().replace(/_/g, ' ');
    if (typed !== req.user!.username) return { ok: false, danger: say('Type your username exactly to confirm.') };
    const done = await erasePersonalData(req.user!.id);
    if (!done) return { ok: false };
    await req.sessionControl.destroy();
    return { ok: true, erased: true };
  });

  app.get<{ Params: { token: string } }>('/calendar/:token', async (req, reply) => {
    const uid = check(String(req.params.token).replace(/\.ics$/, ''));
    if (!uid) return reply.code(404).type('text/plain').send('Not found');
    const u = await prisma.user.findUnique({ where: { id: uid }, select: { preferredLanguage: true, status: true } });
    if (!u || u.status !== 'active') return reply.code(404).type('text/plain').send('Not found');
    const code = u.preferredLanguage && i18n.LANGUAGES[u.preferredLanguage] ? u.preferredLanguage : 'en';
    const t = i18n.translator(code, dictionary(code));
    reply.headers({ 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=900', 'X-Robots-Tag': 'noindex' });
    return reply.send(await feed(uid, { site: `${req.protocol}://${req.headers.host}`, t: (s) => t(s) }));
  });
}
