// Home, account and people.
import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/', component: () => import('./HomePage.vue') },
  { path: '/home', component: () => import('./HomePage.vue'), props: { own: true } },
  { path: '/dashboard', component: () => import('./DashboardPage.vue') },
  { path: '/user/settings', component: () => import('./SettingsPage.vue') },
  { path: '/users/:username', component: () => import('./ProfilePage.vue') },
  { path: '/review', component: () => import('./ReviewIndex.vue') },
  { path: '/notifications', component: () => import('./NotificationsPage.vue') },
  { path: '/notifications/:id(\\d{1,9})', component: () => import('./Go.vue'), props: (r) => ({ api: `/api/notifications/${r.params.id}/open`, note: Number(r.params.id) }) },
  { path: '/preferences/display', component: () => import('./Go.vue'), props: (r) => ({ api: `/api/preferences/display?${new URLSearchParams(r.query as Record<string, string>).toString()}` }) },
  { path: '/preferences/language/:code', component: () => import('./Go.vue'), props: (r) => ({ api: `/api/preferences/language/${encodeURIComponent(String(r.params.code))}?${new URLSearchParams(r.query as Record<string, string>).toString()}` }) },
  { path: '/verify', component: () => import('./VerifyPage.vue') },
  { path: '/verify/:id', component: () => import('./VerifyPage.vue') },
  // Chats now live on /chat (an old /inbox link goes there).
  { path: '/inbox/:rest(.*)*', redirect: '/chat' },
];

export default routes;
