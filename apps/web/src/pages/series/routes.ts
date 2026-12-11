import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/series', component: () => import('./SeriesList.vue') },
  { path: '/create/series', component: () => import('./SeriesNew.vue') },
  { path: '/create/event', component: () => import('./EventNew.vue') },
  { path: '/create/import', component: () => import('./ImportNew.vue') },
  { path: '/series/:series/new-edition', component: () => import('./EditionNew.vue') },
  { path: '/series/:rest(.*)+', component: () => import('./Resolver.vue') },
];

export default routes;
