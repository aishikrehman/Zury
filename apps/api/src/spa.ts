// The built browser app (apps/web/dist) as the API sends it in production (or with ZURY_SERVE_WEB=1): its files,
// and for every page address index.html with what the app needs for its first draw already in it
// (packages/shared/src/boot.ts). While developing, Vite's dev server does the same (apps/web/vite.config.ts).
import fs from 'fs';
import path from 'path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { ROOT } from '@zury/db';
import { boot } from '@zury/shared';
import { env } from './config';
import { bootFor } from './routes/shell';
import { LEGACY, legacyTarget } from './legacy';

const DIST = path.join(ROOT, 'apps', 'web', 'dist');
export const servesWeb = () => (env.production || process.env.ZURY_SERVE_WEB === '1') && fs.existsSync(path.join(DIST, 'index.html'));

// Addresses the API answers under /api though the world knows them without it: what other sites and
// programs read at an event's own address (found from the address), calendar feeds, robots, the sitemap;
// and the way back from Meta's login, which is the site root with the login's answer.
const BY_PATH = /\/(widget|badge\.svg|api\.json|entries\.json|results\.json|calendar\.ics|chat\/download|participants\/jury\.csv|rounds\/[a-z]+\.csv|export\/[a-z]+\.[a-z]+|certificate\.svg|certificates\/issued\/\d{1,9}\.svg)$/;
export function rewriteUrl(url: string, accept = ''): string {
  const pathname = url.split('?')[0];
  // /api opened in a browser is the data documentation page (a page of the app); programs get the JSON index.
  if ((pathname === '/api' || pathname === '/api/') && /text\/html/.test(accept) && servesWeb()) return '/__page';
  if (pathname === '/' && ((/[?&]oauth_verifier=/.test(url) && /[?&]oauth_token=/.test(url)) || (/[?&]code=/.test(url) && /[?&]state=/.test(url)))) return '/auth/callback' + url.slice(1);
  if (pathname.startsWith('/api/')) return url;
  if (BY_PATH.test(pathname)) return '/api/by-path' + url;
  if (pathname.startsWith('/calendar/') || pathname === '/robots.txt' || pathname === '/sitemap.xml') return '/api' + url;
  return url;
}

const NOT_A_PAGE = /^\/(api\/|auth\/|login$|logout$|healthz$|i18n\/|assets\/)|\.(?:m?js|css|map|json|xml|txt|ics|csv|tsv|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|webmanifest|html?|pdf|zip|xlsx?|ods|odt|docx?|wasm|mp3|ogg|oga|webm|mp4)$/i;

export default async function spa(app: FastifyInstance) {
  if (!servesWeb()) return;
  // The sign-in cookie belongs to one host name, and Meta returns to the callback's: localhost goes to 127.0.0.1.
  if (!env.production) app.addHook('onRequest', async (req, reply) => {
    const host = String(req.headers.host || '');
    if (/^localhost(:|$)/i.test(host)) return reply.redirect(`http://127.0.0.1${host.slice('localhost'.length)}${req.raw.url || '/'}`);
  });
  await app.register(fastifyStatic, {
    root: DIST,
    index: false,
    cacheControl: false,
    // The built script and style files carry their content in their names; the rest (fonts, icons, pictures) a day.
    // Hashed build files are kept for good. Stylesheets and scripts at fixed addresses (/css/style.css,
    // /icons/icons.css, sw.js) are checked again on every visit (cheap: unchanged answers 304), so a new
    // version shows at once; other files (fonts, pictures) are kept for a day.
    setHeaders: (res, file) => { res.header('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : /\.(css|js)$/.test(file) ? 'no-cache' : 'public, max-age=86400'); },
  });
  // The page asks for the stylesheets with their version (?v=, see indexHtml): those answers are kept for good.
  app.addHook('onSend', async (req, reply, payload) => {
    if (/^\/(css|icons)\/[^?]+\.css\?v=[0-9a-z]+$/.test(req.url) && reply.statusCode === 200) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    return payload;
  });
}

// The version of a file in the built site (its size and time), for its address: a new build, a new address.
const versionOf = (rel: string): string => { try { const st = fs.statSync(path.join(DIST, rel)); return Math.abs(Math.round(st.mtimeMs) ^ st.size).toString(36); } catch { return ''; } };
// The fonts a page in this language draws first, fetched together with the stylesheet (no jump when they arrive):
// the Latin cut always, and the cut of the language's script.
const SCRIPT_CUT: Record<string, string> = { bn: 'bengali', as: 'bengali', hi: 'devanagari', mr: 'devanagari', ne: 'devanagari', ar: 'arabic', fa: 'arabic', ur: 'arabic', ru: 'cyrillic', uk: 'cyrillic', el: 'greek', he: 'hebrew', ta: 'tamil', te: 'telugu', kn: 'kannada', ml: 'malayalam', gu: 'gujarati', pa: 'gurmukhi', or: 'oriya', si: 'sinhala', th: 'thai', vi: 'vietnamese' };
function fontPreloads(lang: unknown): string {
  const cuts = ['latin', SCRIPT_CUT[String(lang || '').split('-')[0]]].filter(Boolean);
  const fonts = cuts.map((c) => `<link rel="preload" href="/fonts/google-sans/${c}.woff2" as="font" type="font/woff2" crossorigin>\n`).join('');
  // The page's words (its language's file) and Tabler's script, fetched alongside the app's own script
  // instead of after it: the first draw waits for the words.
  const files = builtFiles();
  const code = String(lang || '').split('-')[0];
  const mods = [files[`../../packages/shared/i18n/${code}.json`], ...Object.entries(files).filter(([k]) => /tabler\.min/.test(k)).map(([, v]) => v)].filter(Boolean);
  return fonts + mods.map((f) => `<link rel="modulepreload" href="/${f}">\n`).join('');
}
// The build's list of its files (vite's manifest), read again when a new build replaces it.
let manifest: Record<string, string> = {};
let manifestAt = 0;
function builtFiles(): Record<string, string> {
  const file = path.join(DIST, '.vite', 'manifest.json');
  try {
    const at = fs.statSync(file).mtimeMs;
    if (at !== manifestAt) {
      const m = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, { file: string }>;
      manifest = Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.file]));
      manifestAt = at;
    }
  } catch { /* no build yet: nothing to name */ }
  return manifest;
}

let index = '';
let indexAt = '';
const STYLES = ['css/style.css', 'icons/icons.css'];
/** The built page, read again whenever a new build replaces it or its stylesheets (so a rebuild never serves a
 *  page whose files are gone), with each stylesheet's address carrying its version. */
function indexHtml(): string {
  const file = path.join(DIST, 'index.html');
  let at = indexAt;
  try { at = [fs.statSync(file).mtimeMs, ...STYLES.map(versionOf)].join(':'); } catch { /* mid-build: keep the last one */ }
  if (!index || at !== indexAt) {
    index = fs.readFileSync(file, 'utf8');
    for (const rel of STYLES) { const v = versionOf(rel); if (v) index = index.replace(`href="/${rel}"`, `href="/${rel}?v=${v}"`); }
    indexAt = at;
  }
  return index;
}
/** What an unknown address gets: a page of the app (which shows its own "not found") when the app is served, else a 404. */
export async function notFound(req: FastifyRequest, reply: FastifyReply) {
  const pathname = req.url.split('?')[0];
  // Browsers ask for /favicon.ico on pages with no icon link (a JSON answer, a file): the site logo.
  if (pathname === '/favicon.ico') return reply.header('Cache-Control', 'public, max-age=86400').redirect('/images/logo.svg?v=2', 301);
  if (servesWeb() && req.method === 'GET' && !NOT_A_PAGE.test(pathname)) {
    // An old address whose page is elsewhere now: there in one step, before anything is drawn.
    if (LEGACY.test(pathname)) {
      const to = await legacyTarget(req, req.url).catch(() => null);
      // 302: where they lead depends on the viewer and can change (an event's address).
      if (to) return reply.header('Cache-Control', 'no-store').redirect(to, 302);
    }
    const data = await bootFor(req, req.url);
    return reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(boot.injectBoot(indexHtml(), data as unknown as boot.Boot, fontPreloads((data as unknown as boot.Boot).shell?.lang?.code)));
  }
  return reply.code(404).send({ error: 'Not Found' });
}
