// Pages by address. Event addresses are the event's own (/wam/2026/bn/review): the API resolves them.
// Each area of the site keeps its own addresses in src/pages/<area>/routes.ts (an array of routes),
// gathered here before the catch-all.
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';

const areas = import.meta.glob<{ default: RouteRecordRaw[] }>('./pages/*/routes.ts', { eager: true });
const areaRoutes = Object.keys(areas).sort().flatMap((k) => areas[k].default);

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // The chat page: the list, or one conversation open (/chat/e12, /chat/d1.5). An event's own /chat is EventPage's.
    { path: '/chat/:channel?', component: () => import('@/pages/chat/ChatPage.vue') },
    ...areaRoutes,
    { path: '/:path(.*)*', component: () => import('@/pages/EventPage.vue') },
  ],
  // Moving within the review window keeps the place on the page (Zury's "fewer reloads").
  scrollBehavior: (to, from, saved) => saved || (to.path === from.path ? false : { top: 0 }),
});

// After a new build (or a deploy) the old page-code files are gone: a page already open that follows a link
// asks for one of them and gets nothing. Then go to that link with a full load, which brings the new files.
// Once per address a minute, so a real failure cannot loop.
function freshLoad(to: string): boolean {
  const key = `z-fresh:${to}`;
  const last = Number(sessionStorage.getItem(key) || 0);
  if (Date.now() - last < 60_000) return false;
  sessionStorage.setItem(key, String(Date.now()));
  location.assign(to);
  return true;
}
const STALE = /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch|Unable to preload CSS|ChunkLoadError/i;
router.onError((err, to) => {
  if (STALE.test(String((err as Error)?.message || err))) freshLoad(to.fullPath);
});
