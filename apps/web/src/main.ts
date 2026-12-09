// Starts the app: the frame's data and the language first, then the pages. Tabler's script (the dropdowns,
// collapses and the like) comes in its own file right after the first draw: it answers clicks through the
// document, so it works on everything drawn before it too, and the page does not wait for it.
import './styles/app.css';
import { createApp } from 'vue';
import App from './App.vue';
import { router } from './router';
import { loadShell, text } from './lib/shell';
import { ApiError, arrived, prefetch, asksOf } from './lib/api';
import { say } from './lib/toast';
import { installUi } from './lib/ui';
import { startHeartbeat } from './lib/presence';
import { installLinks, installPrefetch } from './lib/links';
import { freshLoad } from '@/lib/lazy';

// Inside another page's frame: the site's own bars step aside.
if (window.self !== window.top) document.documentElement.classList.add('z-embed');

// An action the API refused that its page did not answer itself: the reason in the corner, not only in the console.
// Offline: the page's mark says so already; no error notes.
const told = (err: unknown): boolean => { if (!(err instanceof ApiError)) return false; if (navigator.onLine === false) return true; say('error', text.value.t(err.message)); return true; };
window.addEventListener('unhandledrejection', (e) => { if (told(e.reason)) e.preventDefault(); });

// The site-wide behaviours once the page's language and display classes are set.
loadShell().finally(() => {
  installUi(); installLinks(router); installPrefetch(router, prefetch, asksOf); startHeartbeat();
  // A page opening: its first questions may be answered from memory (lib/api.ts).
  router.beforeEach((to, from) => { if (to.path !== from.path || !from.matched.length) arrived(to.path); });
  const app = createApp(App);
  app.config.errorHandler = (err) => { if (!told(err)) console.error(err); };
  app.use(router).mount('#app');
  void import('@tabler/core/dist/js/tabler.min.js');
});

// A preloaded code file gone after a new build: load the address afresh (once a minute at most).
window.addEventListener('vite:preloadError', (e) => { if (freshLoad(location.pathname + location.search + location.hash)) e.preventDefault(); });
