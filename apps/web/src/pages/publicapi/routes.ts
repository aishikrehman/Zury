import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/api', component: () => import('./ApiDocs.vue') },
];

export default routes;
