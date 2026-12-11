import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { STALE, freshLoad } from '@/lib/lazy';

const areas = import.meta.glob<{ default: RouteRecordRaw[] }>('./pages/*/routes.ts', { eager: true });
const areaRoutes = Object.keys(areas).sort().flatMap((k) => areas[k].default);

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/chat/:channel(.*)?', component: () => import('@/pages/chat/ChatPage.vue') },
    ...areaRoutes,
    { path: '/:path(.*)*', component: () => import('@/pages/EventPage.vue') },
  ],
  scrollBehavior: (to, from, saved) => saved || (to.path === from.path ? false : { top: 0 }),
});

router.onError((err, to) => {
  if (STALE.test(String((err as Error)?.message || err))) freshLoad(to.fullPath);
});
