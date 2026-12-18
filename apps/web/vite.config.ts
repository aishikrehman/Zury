import { fileURLToPath, URL } from 'node:url';
import fs from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type ViteDevServer } from 'vite';
import vue from '@vitejs/plugin-vue';
import { injectBoot, type Boot } from '../../packages/shared/src/boot';
import { execSync } from 'node:child_process';

const ver = (() => {
  const pkg = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../package.json', import.meta.url)), 'utf8')) as { version?: string };
  let commit = (process.env.SOURCE_VERSION || '').slice(0, 7);
  try { commit = commit || execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch {}
  return { v: String(pkg.version || '').replace(/-.*$/, ''), commit, built: new Date().toISOString().slice(0, 10) };
})();

const api = process.env.ZURY_API || 'http://127.0.0.1:5100';
const NOT_A_PAGE = /^\/(api\/|@|src\/|node_modules\/|login\/start|logout|auth\/|calendar\/|healthz)|\.(?:m?js|css|map|json|xml|txt|ics|csv|tsv|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|webmanifest|html?|pdf|zip|xlsx?|ods|odt|docx?|wasm|mp3|ogg|oga|webm|mp4)$/i;
const BY_PATH = /\/(widget|badge\.svg|api\.json|entries\.json|results\.json|calendar\.ics|chat\/download|participants\/jury\.csv|rounds\/[a-z]+\.csv|export\/[a-z]+\.[a-z]+)$/;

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
  plugins: [
    vue({ template: { compilerOptions: { whitespace: 'preserve' } } }),
    {
      name: 'zury-login-callback',
      configureServer(server) {
        server.middlewares.use((req, res, next) => {
          const url = req.url || '';
          const host = String(req.headers.host || '');
          if (/^localhost(:|$)/i.test(host)) {
            res.statusCode = 302;
            res.setHeader('Location', `http://127.0.0.1${host.slice('localhost'.length)}${url}`);
            res.end();
            return;
          }
          if (url.startsWith('/?') && ((/[?&]oauth_verifier=/.test(url) && /[?&]oauth_token=/.test(url)) || (/[?&]code=/.test(url) && /[?&]state=/.test(url)))) req.url = '/auth/callback' + url.slice(1);
          else if (!url.startsWith('/api/') && BY_PATH.test(url.split('?')[0])) req.url = '/api/by-path' + url;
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
      '/api': { target: api, changeOrigin: false, bypass: (req) => (/^\/api\/?(\?.*)?$/.test(req.url || '') && /text\/html/.test(String(req.headers.accept || '')) ? '/index.html' : undefined) },
      ...Object.fromEntries(['/login/start', '/logout', '/auth', '/healthz'].map((p) => [p, { target: api, changeOrigin: false }])),
      ...Object.fromEntries(['/calendar', '/robots.txt', '/sitemap.xml'].map((p) => [p, { target: api, changeOrigin: false, rewrite: (path: string) => '/api' + path }])),
    },
  },
  build: { outDir: 'dist', emptyOutDir: !process.argv.includes('--watch'), manifest: true },
});
