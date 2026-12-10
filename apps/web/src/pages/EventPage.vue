<!-- An event's page by its address: resolved by the API, then the page its last part names (the review
     window, the entries list, …). Each other event page is its own file in pages/event/<name>.vue (the event's
     front page is pages/event/index.vue), with the prop `event` and, if it wants the event header, `headless`
     left false. An address that is no event goes to pages/series/Resolver.vue (series, editions, people). -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type Component } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError, onForget } from '@/lib/api';
import { lazy, stubborn } from '@/lib/lazy';
import { setTitle } from '@/lib/title';
import { takeEvent } from '@/lib/boot';
import { prefetchEv } from '@/components/event/evKit';
import { eventHere } from '@/lib/eventHead';
import { shell } from '@/lib/shell';
import ReviewWindow from '@/pages/ReviewWindow.vue';
import SubmissionsPage from '@/pages/SubmissionsPage.vue';
import EventHeader from '@/components/EventHeader.vue';
import NotFound from '@/pages/NotFound.vue';

// Event pages by name, and whether each draws the event header itself (export const ownHeader = true).
const files = import.meta.glob<{ default: Component }>('./event/*.vue');
const pages: Record<string, Component> = {};
for (const [file, load] of Object.entries(files)) pages[file.replace(/^.*\/|\.vue$/g, '')] = lazy(load);
const resolverFile = import.meta.glob<{ default: Component }>('./series/Resolver.vue');
const Resolver = Object.values(resolverFile)[0] ? lazy(Object.values(resolverFile)[0]) : null;
// Each page's data, asked for at once while its code loads (the same address its useEvData asks).
const DATA: Record<string, string> = { index: 'front', list: 'list', report: 'report', results: 'results', 'review-others': 'review/others', 'review-stats': 'review-stats', statistics: 'statistics' };
// Pages that come without the event header (as on the old site).
const NO_HEADER = new Set(['certificate', 'certificates', 'clone', 'join', 'move', 'message', 'report']);
// The header's tab for each page (the tab's key is not always the address's last part).
const TAB: Record<string, string> = { '': 'overview', participants: 'people', patrol: 'appeals', 'review-stats': 'reviewstats', config: 'configuration', 'talk-jobs': 'configuration', import: 'configuration', assignments: 'configuration', user: 'submissions', 'review-others': 'review' };
// The report is a sheet of its own (to print or save): without the site's bars.
const BARE = new Set(['report']);
// Pages that follow their own filters in the address (the list stays, only its rows change); the rest are made anew.
const OWN_QUERY = new Set(['participants']);

const route = useRoute();
// The review page's mode (display choices): full screen only (the default; its own rail of the header's tabs),
// both, or normal only. A change remounts the review.
const reviewMode = computed(() => String(shell.ui?.reviewMode || 'full'));
const event = ref<Record<string, any> | null>(null); // eslint-disable-line @typescript-eslint/no-explicit-any
const page = ref('');
const missing = ref(false);
const other = computed(() => (event.value ? pages[page.value || 'index'] || null : null));
watch(() => !!event.value && !missing.value && BARE.has(page.value), (bare) => document.documentElement.classList.toggle('z-bare', bare), { immediate: true });
onBeforeUnmount(() => document.documentElement.classList.remove('z-bare'));
// The event on screen, for the floating chat (it opens this event's room).
watch(() => (event.value && !missing.value ? event.value : null), (e) => { eventHere.value = e; }, { immediate: true });
onBeforeUnmount(() => { eventHere.value = null; });

// The event last opened, kept to move between its own pages without asking the server where an address leads
// (one round trip less on every tab). Only for an address under its base whose next part is one of its pages;
// asked again quietly behind, and forgotten after any change (a POST).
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

watch(() => route.path, async (path) => {
  missing.value = false;
  try {
    // The page's first answer may already say what is at this address (lib/boot.ts).
    const given = takeEvent(path);
    if (given === null) { missing.value = true; event.value = null; return; }
    const cached = given ? null : fromKnown(path);
    const found = (given as Record<string, any>) || cached || await stubborn(() => api(`/api/resolve?path=${encodeURIComponent(path)}`)); // eslint-disable-line @typescript-eslint/no-explicit-any
    if (cached) api(`/api/resolve?path=${encodeURIComponent(path)}`).then((x) => { if (known && x && x.contest && x.contest.id === known.contest.id) known = x; }).catch(() => undefined);
    else if (found && found.contest) known = found;
    // The API answers the rest of the address ("/review", "/review?entry=5"): its first part names the page
    // (/review/others is a page of its own).
    const segs = String(found.page || '').split('?')[0].replace(/^\/+|\/+$/g, '').split('/');
    const name = segs[0] === 'review' && segs[1] === 'others' ? 'review-others' : segs[0];
    if (DATA[name || 'index']) prefetchEv(found, DATA[name || 'index'], route.query as Record<string, unknown>);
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
    <component :is="Resolver" v-if="Resolver" :key="route.path" />
    <NotFound v-else />
  </template>
  <template v-else-if="event && page === 'review'">
    <EventHeader v-if="reviewMode !== 'full'" :key="`head-${event.contest.id}`" :event="event" :active="'review'" />
    <ReviewWindow :key="`${event.contest.id}-${reviewMode}`" :event="event" />
  </template>
  <template v-else-if="event && page === 'submissions'">
    <EventHeader :key="`head-${event.contest.id}`" :event="event" :active="'submissions'" />
    <SubmissionsPage :key="event.contest.id" :event="event" />
  </template>
  <template v-else-if="event && other">
    <EventHeader v-if="!NO_HEADER.has(page)" :key="`head-${event.contest.id}`" :event="event" :active="TAB[page] || page" />
    <component :is="other" :key="`${event.contest.id}-${OWN_QUERY.has(page) ? route.path : route.fullPath}`" :event="event" />
  </template>
  <NotFound v-else-if="event" />
</template>
