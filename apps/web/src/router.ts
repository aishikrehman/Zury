import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { STALE, freshLoad } from '@/lib/lazy';
import { CSS_PARTS, withCss } from '@/lib/css';

const areas = import.meta.glob<{ default: RouteRecordRaw[] }>('./pages/*/routes.ts', { eager: true });
type Lazy = () => Promise<unknown>;
const styled = (records: RouteRecordRaw[], part: string): RouteRecordRaw[] => (CSS_PARTS.includes(part) ? records.map((r) => ({
  ...r,
  ...(typeof r.component === 'function' ? { component: withCss(part, r.component as Lazy) } : {}),
  ...(r.children ? { children: styled(r.children, part) } : {}),
}) as RouteRecordRaw) : records);
const areaRoutes = Object.keys(areas).sort().flatMap((k) => styled(areas[k].default, k.split('/')[2]));

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/chat/:channel(.*)?', component: () => import('@/pages/chat/ChatPage.vue') },
    ...areaRoutes,
    { path: '/:path(.*)*', component: withCss('event', () => import('@/pages/EventPage.vue')) },
  ],
  scrollBehavior: (to, from, saved) => saved || (to.path === from.path ? false : { top: 0 }),
});

router.onError((err, to) => {
  if (STALE.test(String((err as Error)?.message || err))) freshLoad(to.fullPath);
});
