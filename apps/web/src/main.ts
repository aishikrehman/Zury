// Starts the app: the frame's data and the language first, then the pages. Tabler's script gives the
// dropdowns, collapses and the like their behaviour.
import '@tabler/core/dist/js/tabler.min.js';
import './styles/app.css';
import { createApp } from 'vue';
import App from './App.vue';
import { router } from './router';
import { loadShell, text } from './lib/shell';
import { ApiError } from './lib/api';
import { say } from './lib/toast';
import { installUi } from './lib/ui';
import { startHeartbeat } from './lib/presence';
import { installLinks } from './lib/links';

// Inside another page's frame: the site's own bars step aside.
if (window.self !== window.top) document.documentElement.classList.add('z-embed');

// An action the API refused that its page did not answer itself: the reason in the corner, not only in the console.
const told = (err: unknown): boolean => { if (!(err instanceof ApiError)) return false; say('error', text.value.t(err.message)); return true; };
window.addEventListener('unhandledrejection', (e) => { if (told(e.reason)) e.preventDefault(); });

// The site-wide behaviours once the page's language and display classes are set.
loadShell().finally(() => {
  installUi(); installLinks(router); startHeartbeat();
  const app = createApp(App);
  app.config.errorHandler = (err) => { if (!told(err)) console.error(err); };
  app.use(router).mount('#app');
});
