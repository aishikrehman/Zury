// Series, editions and creating. A series or an
// edition at the top (/wam, /wam/2026) comes through EventPage, which hands addresses it does not know to Resolver.
import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/series', component: () => import('./SeriesList.vue') },
  { path: '/create/series', component: () => import('./SeriesNew.vue') },
  { path: '/create/event', component: () => import('./EventNew.vue') },
  { path: '/create/import', component: () => import('./ImportNew.vue') },
  { path: '/series/:series/new-edition', component: () => import('./EditionNew.vue') },
  // The rest under /series: a series' settings (/series/wam), an edition with its tabs, a person across them.
  { path: '/series/:rest(.*)+', component: () => import('./Resolver.vue') },
];

export default routes;
