/* eslint-disable @typescript-eslint/no-explicit-any */
import { needLogin } from '@/lib/login';
import { ref, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { RouteLocationNormalizedLoaded } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { inPlaceLinks } from './kit';

export function useAdmin<T = any>(apiPath: (route: RouteLocationNormalizedLoaded) => string) {
  const route = useRoute();
  const router = useRouter();
  const data = shallowRef<T | null>(null);
  const error = ref<{ status: number; message: string } | null>(null);
  async function load() {
    try {
      data.value = await api<T>(apiPath(route));
      error.value = null;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) { needLogin(); return; }
      error.value = { status: e instanceof ApiError ? e.status : 500, message: e instanceof ApiError ? e.message : 'An unexpected error occurred.' };
    }
  }
  const page = route.matched[route.matched.length - 1]?.components?.default;
  watch(() => route.fullPath.split('#')[0], () => { if (route.matched[route.matched.length - 1]?.components?.default === page) void load(); }, { immediate: true });
  const go = (query: Record<string, unknown>, hash = '') => {
    const q = Object.fromEntries(Object.entries(query).filter(([, v]) => v !== '' && v !== null && v !== undefined && v !== false).map(([k, v]) => [k, String(v)]));
    return router.replace({ path: route.path, query: q, hash });
  };
  return { data, error, load, route, router, go, onClick: inPlaceLinks(router, ['/admin']) };
}
