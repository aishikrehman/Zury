// Pages by address. Event addresses are the event's own (/wam/2026/bn/review): the API resolves them.
// Each area of the site keeps its own addresses in src/pages/<area>/routes.ts (an array of routes),
// gathered here before the catch-all.
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { STALE, freshLoad } from '@/lib/lazy';

const areas = import.meta.glob<{ default: RouteRecordRaw[] }>('./pages/*/routes.ts', { eager: true });
const areaRoutes = Object.keys(areas).sort().flatMap((k) => areas[k].default);

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    // The chat page: the list, or one conversation open (/chat/@User_name, /chat/<event path>, or by id: /chat/e12, /chat/d1.5). An event's own /chat is EventPage's.
    { path: '/chat/:channel(.*)?', component: () => import('@/pages/chat/ChatPage.vue') },
    ...areaRoutes,
    { path: '/:path(.*)*', component: () => import('@/pages/EventPage.vue') },
  ],
  // Moving within the review window keeps the place on the page (Zury's "fewer reloads").
  scrollBehavior: (to, from, saved) => saved || (to.path === from.path ? false : { top: 0 }),
});

// After a new build (or a deploy) the old page-code files are gone: see lib/lazy.ts.
router.onError((err, to) => {
  if (STALE.test(String((err as Error)?.message || err))) freshLoad(to.fullPath);
});
