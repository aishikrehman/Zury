import type { RouteRecordRaw } from 'vue-router';

const routes: RouteRecordRaw[] = [
  {
    path: '/admin',
    component: () => import('./AdminLayout.vue'),
    children: [
      { path: '', component: () => import('./AdminApprovals.vue') },
      { path: 'events', component: () => import('./AdminEvents.vue') },
      { path: 'activity', component: () => import('./AdminActivity.vue') },
      { path: 'overview', component: () => import('./AdminApprovals.vue') },
      { path: 'users', component: () => import('./AdminUsers.vue') },
      { path: 'permissions', component: () => import('./AdminPermissions.vue') },
      { path: 'features', component: () => import('./AdminFeatures.vue') },
      { path: 'links', component: () => import('./AdminLinks.vue') },
      { path: 'database', component: () => import('./AdminDatabase.vue') },
      { path: 'speed', component: () => import('./AdminSpeed.vue') },
    ],
  },
];

export default routes;
