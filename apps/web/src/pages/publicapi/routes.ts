// The public API's page. Programs get the same list as JSON from the API.
import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/api', component: () => import('./ApiDocs.vue') },
];

export default routes;
