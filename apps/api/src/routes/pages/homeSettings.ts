// Settings: what the page shows, and saving each part in place.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { config, time, user as userService } from '@zury/core';
import { i18n, display } from '@zury/shared';
import { requireAuth } from '../../auth';
import { dictionary, languageFor } from '../shell';
import { wikiLocalFor } from '../../eventLook';
import { feed, feedPath, check } from '../../lib/home/ics';
import { erasePersonalData } from '../../lib/home/erase';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const say = (text: string, params?: Loose) => ({ text, ...(params && { params }) });

// Profile pictures come from Commons: the person types a file name and Zury keeps a link to a small thumbnail.
class AvatarError extends Error {}
// A file name, its page on Commons (any language or the mobile site), or a link to the picture itself
// (upload.wikimedia.org, full size or a thumbnail, or Special:FilePath): all come down to the file name.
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
    // One choice per UTC offset in use now, each showing the time there now (as on an event's "Day starts").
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
      me: { username: u.username, avatarUrl: u.avatarUrl || null, homeWiki: u.homeWiki ? wikiLocal(u.homeWiki) : 'Wikimedia', preferredLanguage: u.preferredLanguage || '', timezone: myTz || '' },
      languageName: lang ? (code === 'en' ? lang.name : lang.localName || lang.name) : u.preferredLanguage || '',
      noMass: !!prefs.noMass,
      timezones,
      ui,
      switches: Object.entries(display.SWITCHES).map(([key, o]) => ({ key, ...o })),
      calendarUrl: `${origin}${feedPath(u.id)}`,
    };
  });

  // Languages for the picker.
  app.get<{ Querystring: { q?: string } }>('/home/languages', async (req) => {
    const term = String(req.query.q || '').trim();
    const lower = term.toLowerCase();
    const rows = await prisma.language.findMany({
      where: term ? { OR: [{ code: { startsWith: lower } }, { name: { contains: term } }, { localName: { contains: term } }] } : {},
      orderBy: { code: 'asc' },
      take: 25,
    });
    rows.sort((a, b) => Number(b.code === lower) - Number(a.code === lower));
    return rows.map((l) => ({ value: l.code, text: l.localName && l.localName !== l.name ? `${l.name} · ${l.localName}` : l.name, local: l.localName || l.name, code: l.code }));
  });

  // Language and time zone.
  app.post<{ Body: Loose }>('/user/settings', { preHandler: requireAuth }, async (req) => {
    const body = { ...(req.body || {}) };
    // A language by its code, or typed by one of its names (English or its own).
    const typed = String(body.preferredLanguage || '').trim();
    if (typed && !(await prisma.language.findUnique({ where: { code: typed } }))) {
      const byName = await prisma.language.findFirst({ where: { OR: [{ name: typed }, { localName: typed }] }, select: { code: true } });
      if (byName) body.preferredLanguage = byName.code;
    }
    const known = body.preferredLanguage ? !!(await prisma.language.findUnique({ where: { code: String(body.preferredLanguage).trim() } })) : true;
    const { errors, values } = userService.validatePreferences({ preferredLanguage: body.preferredLanguage, timezone: body.timezone }, () => known);
    if (Object.keys(errors).length) return { ok: false, danger: say(Object.values(errors)[0]) };
    await userService.updatePreferences(req.user!.id, values);
    return { ok: true, saved: true };
  });

  // Profile picture: a file on Commons, or none.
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

  // No mass messages: leaves this person out of wiki messages sent to many people at once.
  app.post<{ Body: Loose }>('/account/mass-messages', { preHandler: requireAuth }, async (req) => {
    const u = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { uiPrefs: true } });
    let p: Loose = {};
    try { p = JSON.parse((u && u.uiPrefs) || '{}') || {}; } catch { p = {}; }
    p.noMass = (req.body || {}).noMass === 'on';
    await prisma.user.update({ where: { id: req.user!.id }, data: { uiPrefs: JSON.stringify(p) } });
    return { ok: true, success: say(p.noMass ? 'You will not get mass messages.' : 'You will get mass messages again.') };
  });

  // Delete my data: the username typed to confirm; then erased at once and signed out everywhere.
  app.post<{ Body: Loose }>('/user/settings/erase', { preHandler: requireAuth, config: { rateLimit: { max: 5, timeWindow: 60 * 60 * 1000 } } }, async (req) => {
    const typed = String((req.body || {}).username || '').trim().replace(/_/g, ' ');
    if (typed !== req.user!.username) return { ok: false, danger: say('Type your username exactly to confirm.') };
    const done = await erasePersonalData(req.user!.id);
    if (!done) return { ok: false };
    await req.sessionControl.destroy();
    return { ok: true, erased: true };
  });

  // One's deadlines as a calendar feed (signed address; calendar apps fetch it without a login).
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
