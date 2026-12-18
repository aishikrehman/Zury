<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type Component } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError, onForget, setGuess } from '@/lib/api';
import { lazy, stubborn } from '@/lib/lazy';
import { withCss } from '@/lib/css';
import { setTitle } from '@/lib/title';
import { takeEvent } from '@/lib/boot';
import { prefetchEv, evApi } from '@/components/event/evKit';
import { eventHere } from '@/lib/eventHead';
import { shell } from '@/lib/shell';
import EventHeader from '@/components/EventHeader.vue';
import NotFound from '@/pages/NotFound.vue';
import LoginWall from '@/components/LoginWall.vue';
import { loginWall, wallHosts } from '@/lib/login';
const ReviewWindow = lazy(withCss('review', () => import('@/pages/ReviewWindow.vue')));
const SubmissionsPage = lazy(() => import('@/pages/SubmissionsPage.vue'));

const files = import.meta.glob<{ default: Component }>('./event/*.vue');
const pages: Record<string, Component> = {};
for (const [file, load] of Object.entries(files)) pages[file.replace(/^.*\/|\.vue$/g, '')] = lazy(load);
const resolverFile = import.meta.glob<{ default: Component }>('./series/Resolver.vue');
const Resolver = Object.values(resolverFile)[0] ? lazy(Object.values(resolverFile)[0]) : null;
const DATA: Record<string, string> = { index: 'front', list: 'list', report: 'report', results: 'results', 'review-others': 'review/others', 'review-stats': 'review-stats', statistics: 'statistics' };
const NO_HEADER = new Set(['certificate', 'certificates', 'clone', 'join', 'move', 'message', 'report']);
const TAB: Record<string, string> = { '': 'overview', participants: 'people', patrol: 'appeals', 'review-stats': 'reviewstats', config: 'configuration', 'talk-jobs': 'configuration', import: 'configuration', assignments: 'configuration', user: 'submissions', 'review-others': 'review' };
const BARE = new Set(['report']);
const OWN_QUERY = new Set(['participants']);

const route = useRoute();
const reviewMode = computed(() => String(shell.ui?.reviewMode || 'full'));
const event = ref<Record<string, any> | null>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
const page = ref('');
const missing = ref(false);
const other = computed(() => (event.value ? pages[page.value || 'index'] || null : null));
watch(() => !!event.value && !missing.value && BARE.has(page.value), (bare) => document.documentElement.classList.toggle('z-bare', bare), { immediate: true });
onBeforeUnmount(() => document.documentElement.classList.remove('z-bare'));
watch(() => (event.value && !missing.value ? event.value : null), (e) => { eventHere.value = e; }, { immediate: true });
onBeforeUnmount(() => { eventHere.value = null; });
const hosting = computed(() => !!event.value && !missing.value);
watch(hosting, (on, was) => { if (on !== !!was) wallHosts.value += on ? 1 : -1; }, { immediate: true });
onBeforeUnmount(() => { if (hosting.value) wallHosts.value -= 1; });

const resolverKey = computed(() => { const p = route.path.split('/').filter(Boolean); return p[0] === 'series' ? p[1] || '' : p[0] || ''; });
let known: Record<string, any> | null = null; // eslint-disable-line @typescript-eslint/no-explicit-any
onForget(() => { known = null; });
const PAGE_NAMES = new Set([...Object.keys(pages), 'review', 'submissions']);
function fromKnown(path: string): Record<string, any> | null { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!known) return null;
  const base = String(known.base || '').replace(/\/+$/, '');
  if (!base || (path !== base && !path.startsWith(base + '/'))) return null;
  const rest = path.slice(base.length);
  const first = rest.replace(/^\/+/, '').split('/')[0];
  if (first && !PAGE_NAMES.has(first)) return null;
  const q = route.fullPath.includes('?') ? route.fullPath.slice(route.fullPath.indexOf('?')) : '';
  return { ...known, page: (rest || '/') + q };
}

const tabOf = (page: string) => { const segs = String(page || '').split('?')[0].replace(/^\/+|\/+$/g, '').split('/'); return segs[0] === 'review' && segs[1] === 'others' ? 'review-others' : segs[0]; };
setGuess((path) => { const k = fromKnown(path); const d = k && DATA[tabOf(k.page) || 'index']; return k && d ? [evApi(k, d)] : []; });
onBeforeUnmount(() => setGuess(null));

watch(() => route.path, async (path) => {
  try {
    const given = takeEvent(path);
    if (given === null) { missing.value = true; event.value = null; return; }
    const cached = given ? null : fromKnown(path);
    const found = (given as Record<string, any>) || cached || await stubborn(() => api(`/api/resolve?path=${encodeURIComponent(path)}`)); // eslint-disable-line @typescript-eslint/no-explicit-any
    if (cached) api(`/api/resolve?path=${encodeURIComponent(path)}`).then((x) => { if (known && x && x.contest && x.contest.id === known.contest.id) known = x; }).catch(() => undefined);
    else if (found && found.contest) known = found;
    const name = tabOf(found.page);
    if (DATA[name || 'index']) prefetchEv(found, DATA[name || 'index'], route.query as Record<string, unknown>);
    missing.value = false;
    event.value = found;
    page.value = name;
    if (page.value === 'review') setTitle(`Review — ${found.contest.title}`);
    else if (page.value === 'submissions') setTitle(`Submissions — ${found.contest.title}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) { missing.value = true; event.value = null; } else throw e;
  }
}, { immediate: true });
</script>

<template>
  <template v-if="missing">
    <component :is="Resolver" v-if="Resolver" :key="resolverKey" />
    <NotFound v-else />
  </template>
  <template v-else-if="event && page === 'review'">
    <EventHeader v-if="reviewMode !== 'full'" :key="`head-${event.contest.id}`" :event="event" :active="'review'" />
    <LoginWall v-if="loginWall" :back="loginWall" />
    <ReviewWindow v-else :key="`${event.contest.id}-${reviewMode}`" :event="event" />
  </template>
  <template v-else-if="event && page === 'submissions'">
    <EventHeader :key="`head-${event.contest.id}`" :event="event" :active="'submissions'" />
    <LoginWall v-if="loginWall" :back="loginWall" />
    <SubmissionsPage v-else :key="event.contest.id" :event="event" />
  </template>
  <template v-else-if="event && other">
    <EventHeader v-if="!NO_HEADER.has(page)" :key="`head-${event.contest.id}`" :event="event" :active="TAB[page] || page" />
    <LoginWall v-if="loginWall" :back="loginWall" />
    <component :is="other" v-else :key="`${event.contest.id}-${OWN_QUERY.has(page) ? route.path : route.fullPath}`" :event="event" />
  </template>
  <NotFound v-else-if="event" />
</template>
