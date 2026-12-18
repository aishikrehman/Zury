import './styles/app.css';
import { createApp } from 'vue';
import App from './App.vue';
import { router } from './router';
import { loadShell, text } from './lib/shell';
import { ApiError, arrived, prefetch, asksOf, warm } from './lib/api';
import { say } from './lib/toast';
import { installUi } from './lib/ui';
import { startHeartbeat } from './lib/presence';
import { installLinks, installPrefetch } from './lib/links';
import { watchWall } from './lib/login';
import { freshLoad } from '@/lib/lazy';

if (window.self !== window.top) document.documentElement.classList.add('z-embed');

const told = (err: unknown): boolean => { if (!(err instanceof ApiError)) return false; if (navigator.onLine === false) return true; say('error', text.value.t(err.message)); return true; };
window.addEventListener('unhandledrejection', (e) => { if (told(e.reason)) e.preventDefault(); });

loadShell().finally(() => {
  installUi(); installLinks(router); watchWall(router); installPrefetch(router, prefetch, asksOf); startHeartbeat();
  const HOLD = 900;
  let line = 0;
  router.beforeEach(async (to, from) => {
    if (to.path === from.path && from.matched.length) return;
    const asks = from.matched.length ? asksOf(to.path) : [];
    if (asks.length) {
      clearTimeout(line);
      line = window.setTimeout(() => document.documentElement.classList.add('z-nav-wait'), 120);
      await Promise.race([Promise.all(asks.map(warm)), new Promise((r) => setTimeout(r, HOLD))]);
    }
    arrived(to.path);
  });
  router.afterEach(() => {
    clearTimeout(line); document.documentElement.classList.remove('z-nav-wait');
    const menu = document.getElementById('z-navbar');
    if (menu?.classList.contains('show')) {
      menu.classList.remove('show');
      document.querySelectorAll('[data-bs-target="#z-navbar"]').forEach((b) => { b.classList.add('collapsed'); b.setAttribute('aria-expanded', 'false'); });
    }
  });
  router.onError(() => { clearTimeout(line); document.documentElement.classList.remove('z-nav-wait'); });
  const app = createApp(App);
  app.config.errorHandler = (err) => { if (!told(err)) console.error(err); };
  app.use(router).mount('#app');
  void import('../vendor/zury-base.js');
});

window.addEventListener('vite:preloadError', (e) => { if (freshLoad(location.pathname + location.search + location.hash)) e.preventDefault(); });
