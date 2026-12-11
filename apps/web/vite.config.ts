// The browser app: Vue 3, built by Vite. In development it runs on :5000 and passes the API, login and
// logout to the Fastify server (:5100). The shared code is used from its TypeScript source.
import { fileURLToPath, URL } from 'node:url';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type ViteDevServer } from 'vite';
import vue from '@vitejs/plugin-vue';
import { injectBoot, type Boot } from '../../packages/shared/src/boot';
import { execSync } from 'node:child_process';

// The version shown in the foot: the project's version, the commit it was built from (when git is there) and the build day.
const ver = (() => {
  const pkg = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { version?: string };
  let commit = (process.env.SOURCE_VERSION || '').slice(0, 7);
  try { commit = commit || execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* no git: no commit */ }
  return { v: String(pkg.version || '').replace(/-.*$/, ''), commit, built: new Date().toISOString().slice(0, 10) };
})();

const api = process.env.ZURY_API || 'http://127.0.0.1:5100';
// Addresses that are not pages of the app: the API's own, Vite's module files, and anything with a file ending.
const NOT_A_PAGE = /^\/(api\/|@|src\/|node_modules\/|login|logout|auth\/|calendar\/|healthz)|\.(?:m?js|css|map|json|xml|txt|ics|csv|tsv|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|webmanifest|html?|pdf|zip|xlsx?|ods|odt|docx?|wasm|mp3|ogg|oga|webm|mp4)$/i;
const BY_PATH = /\/(widget|badge\.svg|api\.json|entries\.json|results\.json|calendar\.ics|chat\/download|participants\/jury\.csv|rounds\/[a-z]+\.csv|export\/[a-z]+\.[a-z]+)$/;

// index.html for a page, with the boot data from the API (asked as the visitor: their cookie and language).
async function page(server: ViteDevServer, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = req.url || '/';
  const ask: Record<string, string> = {};
  for (const h of ['cookie', 'accept-language', 'user-agent']) if (req.headers[h]) ask[h] = String(req.headers[h]);
  const r = await fetch(`${api}/api/boot?path=${encodeURIComponent(url.split('?')[0])}`, { headers: ask });
  if (!r.ok) throw new Error(String(r.status));
  const html = await server.transformIndexHtml(url, fs.readFileSync(fileURLToPath(new URL('./index.html', import.meta.url)), 'utf8'));
  const cookies = r.headers.getSetCookie();
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(injectBoot(html, (await r.json()) as Boot));
}

export default defineConfig({
  define: { __ZURY_VER__: JSON.stringify(ver) },
  // Whitespace between tags is kept, as the EJS pages had it: inline elements keep the same gaps.
  plugins: [
    vue({ template: { compilerOptions: { whitespace: 'preserve' } } }),
    // Meta sends people back to the registered callback, the site root with oauth_verifier and oauth_token:
    // that goes to the API's login callback (before the proxy, which then passes it on).
    {
      name: 'zury-login-callback',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const url = req.url || '';
          // The sign-in cookie belongs to one host name, and Meta returns to 127.0.0.1: stay on that one name.
          const host = String(req.headers.host || '');
          if (/^localhost(:|$)/i.test(host)) {
            res.statusCode = 302;
            res.setHeader('Location', `http://127.0.0.1${host.slice('localhost'.length)}${url}`);
            res.end();
            return;
          }
          if (url.startsWith('/?') && ((/[?&]oauth_verifier=/.test(url) && /[?&]oauth_token=/.test(url)) || (/[?&]code=/.test(url) && /[?&]state=/.test(url)))) req.url = '/auth/callback' + url.slice(1);
          // What other sites and programs read at an event's own address (the iframe card, the badge, the open
          // data, the downloads) is answered by the API, which finds the event from the address.
          else if (!url.startsWith('/api/') && BY_PATH.test(url.split('?')[0])) req.url = '/api/by-path' + url;
          // A page: index.html with what the app needs for its first draw already in it (packages/shared/src/boot.ts),
          // as the API sends it in production.
          else if (req.method === 'GET' && /text\/html/.test(String(req.headers.accept || '')) && !NOT_A_PAGE.test(url.split('?')[0])) {
            void page(server, req, res).catch(() => next());
            return;
          }
          next();
        });
      },
    },
  ],
  resolve: {
    alias: {
      '@zury/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      '@dict': fileURLToPath(new URL('../../packages/shared/i18n', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5000,
    strictPort: true,
    proxy: {
      // /api itself, opened in a browser, is the data documentation page (a page of the app).
      '/api': { target: api, changeOrigin: false, bypass: (req) => (/^\/api\/?(\?.*)?$/.test(req.url || '') && /text\/html/.test(String(req.headers.accept || '')) ? '/index.html' : undefined) },
      ...Object.fromEntries(['/login', '/logout', '/auth', '/healthz'].map((p) => [p, { target: api, changeOrigin: false }])),
      // Addresses outside /api that the API answers (calendar feeds for calendar apps, robots, the sitemap).
      ...Object.fromEntries(['/calendar', '/robots.txt', '/sitemap.xml'].map((p) => [p, { target: api, changeOrigin: false, rewrite: (path: string) => '/api' + path }])),
    },
  },
  // The manifest tells the server which built file holds each language, so a page can ask for its own at once.
  // While watching, the old files stay: a page open (or loading) during a rebuild still finds its code.
  build: { outDir: 'dist', emptyOutDir: !process.argv.includes('--watch'), manifest: true },
});
