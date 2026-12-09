// Administration. Every page asks the API, which checks the permissions.
import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  { path: '/admin', component: () => import('./AdminApprovals.vue') },
  { path: '/admin/events', component: () => import('./AdminEvents.vue') },
  { path: '/admin/activity', component: () => import('./AdminActivity.vue') },
  { path: '/admin/overview', component: () => import('./AdminApprovals.vue') },
  { path: '/admin/users', component: () => import('./AdminUsers.vue') },
  { path: '/admin/permissions', component: () => import('./AdminPermissions.vue') },
  { path: '/admin/features', component: () => import('./AdminFeatures.vue') },
  { path: '/admin/links', component: () => import('./AdminLinks.vue') },
  { path: '/admin/database', component: () => import('./AdminDatabase.vue') },
];

export default routes;
