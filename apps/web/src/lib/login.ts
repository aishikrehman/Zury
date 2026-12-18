import { ref } from 'vue';
import type { Router } from 'vue-router';

export const loginWall = ref<string | null>(null);
export const wallHosts = ref(0);

const here = (): string => location.pathname + location.search + location.hash;
const local = (to: unknown): string => (typeof to === 'string' && /^\/(?![/\\])/.test(to) && !/^\/login(?:[/?#]|$)/.test(to) && to.length < 1000 ? to : '');

export function needLogin(back: string = here()): void {
  loginWall.value = local(back) || '/';
}

export function startHref(back: string | null | undefined): string {
  const to = local(back);
  return '/login/start' + (to ? `?to=${encodeURIComponent(to)}` : '');
}

export function loginHref(back: string = here()): string {
  const to = local(back);
  return '/login' + (to ? `?to=${encodeURIComponent(to)}` : '');
}

export function watchWall(router: Router): void {
  router.afterEach((to) => {
    if (loginWall.value && to.fullPath !== loginWall.value) loginWall.value = null;
  });
}
