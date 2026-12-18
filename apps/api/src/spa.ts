import fs from 'fs';
import path from 'path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { ROOT } from '@zury/db';
import { boot } from '@zury/shared';
import { env } from './config';
import { bootFor } from './routes/shell';
import { pageExists, previewFor, siteDefault, titled } from './lib/preview';

const DIST = path.join(ROOT, 'apps', 'web', 'dist');
export const servesWeb = () => (env.production || process.env.ZURY_SERVE_WEB === '1') && fs.existsSync(path.join(DIST, 'index.html'));

const BY_PATH = /\/(widget|badge\.svg|api\.json|entries\.json|results\.json|calendar\.ics|chat\/download|participants\/jury\.csv|rounds\/[a-z]+\.csv|export\/[a-z]+\.[a-z]+|certificate\.svg|certificates\/issued\/\d{1,9}\.svg)$/;
export function rewriteUrl(url: string, accept = ''): string {
  const pathname = url.split('?')[0];
  if ((pathname === '/api' || pathname === '/api/') && /text\/html/.test(accept) && servesWeb()) return '/__page';
  if (pathname === '/' && ((/[?&]oauth_verifier=/.test(url) && /[?&]oauth_token=/.test(url)) || (/[?&]code=/.test(url) && /[?&]state=/.test(url)))) return '/auth/callback' + url.slice(1);
  if (pathname.startsWith('/api/')) return url;
  if (BY_PATH.test(pathname)) return '/api/by-path' + url;
  if (pathname.startsWith('/calendar/') || pathname === '/robots.txt' || pathname === '/sitemap.xml') return '/api' + url;
  return url;
}

const NOT_A_PAGE = /^\/(api\/|auth\/|login\/start$|logout$|healthz$|i18n\/|assets\/)|\.(?:m?js|css|map|json|xml|txt|ics|csv|tsv|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|webmanifest|html?|pdf|zip|xlsx?|ods|odt|docx?|wasm|mp3|ogg|oga|webm|mp4)$/i;

export default async function spa(app: FastifyInstance) {
  if (!servesWeb()) return;
  if (!env.production) app.addHook('onRequest', async (req, reply) => {
    const host = String(req.headers.host || '');
    if (/^localhost(:|$)/i.test(host)) return reply.redirect(`http://127.0.0.1${host.slice('localhost'.length)}${req.raw.url || '/'}`);
  });
  await app.register(fastifyStatic, {
    root: DIST,
    index: false,
    cacheControl: false,
    preCompressed: true,
    setHeaders: (res, file) => { res.header('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : /\.(css|js)(\.br|\.gz)?$/.test(file) ? 'no-cache' : 'public, max-age=86400'); },
  });
  app.addHook('onSend', async (req, reply, payload) => {
    if (/^\/(css|icons)\/[^?]+\.css\?v=[0-9a-z]+$/.test(req.url) && reply.statusCode === 200) reply.header('Cache-Control', 'public, max-age=31536000, immutable');
    return payload;
  });
}

const versionOf = (rel: string): string => { try { const st = fs.statSync(path.join(DIST, rel)); return Math.abs(Math.round(st.mtimeMs) ^ st.size).toString(36); } catch { return ''; } };
const SCRIPT_CUT: Record<string, string> = { bn: 'bengali', as: 'bengali', hi: 'devanagari', mr: 'devanagari', ne: 'devanagari', ar: 'arabic', fa: 'arabic', ur: 'arabic', ru: 'cyrillic', uk: 'cyrillic', el: 'greek', he: 'hebrew', ta: 'tamil', te: 'telugu', kn: 'kannada', ml: 'malayalam', gu: 'gujarati', pa: 'gurmukhi', or: 'oriya', si: 'sinhala', th: 'thai', vi: 'vietnamese' };
const PAGE_MODS: Record<string, string> = { '/review': 'src/pages/ReviewWindow.vue', '/submissions': 'src/pages/SubmissionsPage.vue' };
function fontPreloads(lang: unknown, page = ''): string {
  const cuts = ['latin', SCRIPT_CUT[String(lang || '').split('-')[0]]].filter(Boolean);
  const fonts = cuts.map((c) => `<link rel="preload" href="/fonts/google-sans/${c}.woff2" as="font" type="font/woff2" crossorigin>\n`).join('');
  const files = builtFiles();
  const code = String(lang || '').split('-')[0];
  const mods = [files[`../../packages/shared/i18n/${code}.json`], ...Object.entries(files).filter(([k]) => /zury-base/.test(k)).map(([, v]) => v), PAGE_MODS[page] && files[PAGE_MODS[page]]].filter(Boolean);
  return fonts + mods.map((f) => `<link rel="modulepreload" href="/${f}">\n`).join('');
}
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
  } catch {}
  return manifest;
}

let index = '';
let indexAt = '';
const STYLES = ['css/style.css', 'icons/icons.css'];
const PARTS = ['event', 'review', 'home', 'tools', 'admin'];
const HOME = /^\/(home|dashboard|login|review|notifications|verify)?\/?$|^\/(users?|preferences|notifications|verify)\//;
const TOOLS = /^\/(events(\/|$)|tools\/|series\/[^/]+(\/[^/]+)?\/certificates$)/;
function partLinks(pathname: string, onEvent: boolean, page: string): string {
  const want = onEvent ? ['event', ...(page === '/review' ? ['review'] : [])] : /^\/admin(\/|$)/.test(pathname) ? ['admin'] : HOME.test(pathname) ? ['home'] : TOOLS.test(pathname) ? ['tools'] : [];
  return want.map((n) => { const v = versionOf(`css/${n}.css`); return `<link rel="stylesheet" id="css-${n}" href="/css/${n}.css${v ? `?v=${v}` : ''}">\n`; }).join('');
}
function indexHtml(): string {
  const file = path.join(DIST, 'index.html');
  let at = indexAt;
  try { at = [fs.statSync(file).mtimeMs, ...STYLES.map(versionOf), ...PARTS.map((n) => versionOf(`css/${n}.css`))].join(':'); } catch {}
  if (!index || at !== indexAt) {
    index = fs.readFileSync(file, 'utf8');
    for (const rel of STYLES) { const v = versionOf(rel); if (v) index = index.replace(`href="/${rel}"`, `href="/${rel}?v=${v}"`); }
    const parts = JSON.stringify(Object.fromEntries(PARTS.map((n) => [n, versionOf(`css/${n}.css`)])));
    index = index.replace('</head>', `<meta name="zury-css" content="${parts.replace(/"/g, '&quot;')}">\n</head>`);
    indexAt = at;
  }
  return index;
}
const PASS = ['cookie', 'accept-language', 'user-agent', 'host', 'x-forwarded-proto', 'x-forwarded-for', 'x-forwarded-host'];
async function preload(req: FastifyRequest, ev: { path: string; data: Record<string, unknown> | null } | null): Promise<Record<string, unknown>> {
  const d = ev && ev.data as { contest?: { id?: number }; wikiScope?: { code?: string } | null; page?: string } | null;
  const id = d && d.contest && d.contest.id;
  if (!ev || !id || !['', '/'].includes(String(d.page || ''))) return {};
  const code = d.wikiScope && d.wikiScope.code ? String(d.wikiScope.code) : '';
  const q = new URLSearchParams({ active: 'overview', path: ev.path });
  if (code) q.set('wiki', code);
  const sc = code ? '?' + new URLSearchParams({ scope: code }) : '';
  const urls = [`/api/events/${id}/head?${q}`, `/api/events/${id}/front${sc}`, `/api/events/${id}/invitation${sc}`];
  const headers: Record<string, string> = { accept: 'application/json' };
  for (const k of PASS) { const v = req.headers[k]; if (typeof v === 'string') headers[k] = v; }
  const got = await Promise.all(urls.map((url) => req.server.inject({ method: 'GET', url, headers }).then((r) => (r.statusCode === 200 ? JSON.parse(r.body) : undefined), () => undefined)));
  const out: Record<string, unknown> = {};
  urls.forEach((u, i) => { if (got[i] !== undefined) out[u] = got[i]; });
  return out;
}
export async function notFound(req: FastifyRequest, reply: FastifyReply) {
  const pathname = req.url.split('?')[0];
  if (pathname === '/favicon.ico') return reply.header('Cache-Control', 'public, max-age=86400').redirect("/images/logo.svg?v=3", 301);
  if (servesWeb() && req.method === 'GET' && !NOT_A_PAGE.test(pathname)) {
    const siteOrigin = env.siteUrl.replace(/\/+$/, '') || `${req.protocol}://${req.headers.host}`;
    const [data, found, there] = await Promise.all([bootFor(req, req.url), previewFor(pathname, siteOrigin).catch(() => null), pageExists(pathname).catch(() => true)]);
    const pre = await preload(req, (data as unknown as boot.Boot).event).catch(() => ({}));
    if (Object.keys(pre).length) (data as unknown as boot.Boot).pre = pre;
    return reply.code(there ? 200 : 404).header('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(boot.injectBoot(titled(indexHtml(), found || (there ? siteDefault(pathname, siteOrigin) : { ...siteDefault(pathname, siteOrigin), title: 'Zury', noindex: true })), data as unknown as boot.Boot, fontPreloads((data as unknown as boot.Boot).shell?.lang?.code, (String((data as unknown as boot.Boot).event?.data?.page || '').match(/^\/[a-z-]+/) || [''])[0]) + partLinks(pathname, !!(data as unknown as boot.Boot).event, (String((data as unknown as boot.Boot).event?.data?.page || '').match(/^\/[a-z-]+/) || [''])[0])));
  }
  return reply.code(404).send({ error: 'Not Found' });
}
