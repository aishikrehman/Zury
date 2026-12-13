import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/organizers', component: () => import('./OrganizersIndex.vue') },
  { path: '/organizers/:slug/:tab(series|people|statistics|settings)?', component: () => import('./OrganizerPage.vue'), props: (r) => ({ slug: String(r.params.slug), tab: String(r.params.tab || 'events') }) },
];

export default routes;
