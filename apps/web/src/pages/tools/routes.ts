import type { RouteRecordRaw } from 'vue-router';

const One = () => import('./TrackingOne.vue');
const Go = () => import('./GoPage.vue');
const toApi = (to: { fullPath: string }) => { window.location.replace('/api' + to.fullPath); return false; };

const routes: RouteRecordRaw[] = [
  { path: '/events', component: () => import('./EventsPage.vue') },
  { path: '/events/:group(active|upcoming|completed)', component: () => import('./EventsPage.vue') },
  { path: '/tools/tracking', component: () => import('./TrackingPage.vue') },
  { path: '/tools/tracking/open', component: Go, props: { api: '/api/tools/tracking/go' } },
  { path: '/tools/tracking/:id(\\d{1,9})', component: One },
  { path: '/tools/tracking/dashboard/:school/:course', component: One },
  { path: '/tools/tracking/:kind(fountain|feather|ftn|ftr)/:code', component: One },
  { path: '/tools/tracking/:kind(fountain|feather|ftn|ftr)/:code/articles', component: Go, beforeEnter: toApi },
  { path: '/tools/tracking/campwiz/:id/info', component: Go, beforeEnter: toApi },
  { path: '/tools/copy', component: () => import('./CopyTool.vue') },
  { path: '/tools/mass', component: () => import('./MassPage.vue') },
  { path: '/tools/certificates', component: () => import('./CertificateTool.vue') },
  { path: '/series/:series/certificates', component: () => import('./CertificatesPage.vue') },
  { path: '/series/:series/:edition/certificates', component: () => import('./CertificatesPage.vue') },
];

export default routes;
