// Organizers: the list, and one group's three tabs.
import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/organizers', component: () => import('./OrganizersIndex.vue') },
  { path: '/organizers/:slug', component: () => import('./OrganizerPage.vue'), props: (r) => ({ slug: String(r.params.slug), tab: 'overview' }) },
  { path: '/organizers/:slug/:tab(statistics|settings)', component: () => import('./OrganizerPage.vue'), props: (r) => ({ slug: String(r.params.slug), tab: String(r.params.tab) }) },
];

export default routes;
