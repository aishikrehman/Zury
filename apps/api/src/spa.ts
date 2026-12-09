// The built browser app (apps/web/dist) as the API sends it in production (or with ZURY_SERVE_WEB=1): its files,
// and for every page address index.html with what the app needs for its first draw already in it
// (packages/shared/src/boot.ts). While developing, Vite's dev server does the same (apps/web/vite.config.ts).
import fs from 'fs';
import path from 'path';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import compress from '@fastify/compress';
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
  // Scripts, styles and pages go out compressed (the largest script is a third the size).
  await app.register(compress, { global: true, threshold: 1024 });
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
}

let index = '';
/** What an unknown address gets: a page of the app (which shows its own "not found") when the app is served, else a 404. */
export async function notFound(req: FastifyRequest, reply: FastifyReply) {
  const pathname = req.url.split('?')[0];
  if (servesWeb() && req.method === 'GET' && !NOT_A_PAGE.test(pathname)) {
    // An old address whose page is elsewhere now: there in one step, before anything is drawn.
    if (LEGACY.test(pathname)) {
      const to = await legacyTarget(req, req.url).catch(() => null);
      // 302: where they lead depends on the viewer and can change (an event's address).
      if (to) return reply.header('Cache-Control', 'no-store').redirect(to, 302);
    }
    if (!index) index = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
    const data = await bootFor(req, req.url);
    return reply.header('Cache-Control', 'no-store').type('text/html; charset=utf-8').send(boot.injectBoot(index, data as unknown as boot.Boot));
  }
  return reply.code(404).send({ error: 'Not Found' });
}
