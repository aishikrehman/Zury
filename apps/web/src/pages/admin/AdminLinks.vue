<!-- Administration › Links: every kind of Zury address, then the full list:
     the site's pages (from this app's router, an event's pages after an event's address) and the API's addresses
     (from the API's own table, hidden and form-only ones too). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { can, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import AdminHeader from './AdminHeader.vue';
import ErrorPage from './ErrorPage.vue';
import { useAdmin } from './useAdmin';
import { t, fmt } from './kit';

const { data: d, error, router, onClick } = useAdmin(() => '/api/admin/links');
setTitle('Links — Zury');
const me = computed(() => shell.user);
type Go = [string, string, string];
const pages: Go[] = [['/', 'Home', 'home'], ['/events', 'All events', 'calendar-event'], ['/events/active', 'Running', 'player-play'], ['/events/upcoming', 'Upcoming', 'calendar'], ['/events/completed', 'Finished', 'flag-check'], ['/series', 'Series', 'stack-2']];
const yours = computed<Go[]>(() => (me.value ? [['/dashboard', 'Dashboard', 'layout-dashboard'], ['/review', 'Review', 'grid-scan'], ['/chat', 'Messages', 'messages'], ['/notifications', 'Notifications', 'bell'], ['/user/settings', 'Settings', 'settings'], ['/users/' + encodeURIComponent(me.value.username), 'Profile', 'id-badge']] : []));
const tools = computed<Go[]>(() => [['/tools/tracking', 'Tracking', 'radar'], ['/tools/copy', 'Copy check', 'copy-check'], ...(me.value ? [['/create/event', 'New event', 'plus'], ['/create/series', 'New series', 'stack-push'], ['/create/import', 'Import or track', 'download']] as Go[] : []), ...(me.value && can('accessAdmin') ? [['/tools/mass', 'Mass message', 'speakerphone'], ['/admin', 'Admin', 'shield']] as Go[] : [])]);
const eventPats: Go[] = [['/wam/2026', 'Event', 'calendar-event'], ['…/submissions', 'Entries', 'list'], ['…/submit', 'Submit', 'upload'], ['…/results', 'Results', 'trophy'], ['…/statistics', 'Statistics', 'chart-bar'], ['…/participants', 'Participants', 'users'], ['…/review', 'Review', 'grid-scan'], ['…/patrol', 'Patrol room', 'shield-search'], ['…/config', 'Settings', 'settings']];
const apiGo: Go[] = [['/api/v1/events?status=active', 'Listed events (status, wiki, type, page)', 'list'], ['/api/v1/series/wam', 'A series: editions, events, totals', 'stack-2'], ['/api/v1/series/wam/2026', 'An edition: events, totals', 'calendar']];
const apiPats: Go[] = [['…/api.json', 'One event: details, wikis, totals', 'braces'], ['…/entries.json', 'Its entries (500 a page, ?page=2)', 'list-details'], ['…/results.json', 'Its ranking, once results are open', 'trophy']];

// The full list: the site's pages by their first part, an event's own pages, and the API's addresses.
const group = (list: { path: string; methods: string[]; open: boolean }[]) => {
  const g = new Map<string, typeof list>();
  for (const x of list) { const k = x.path.split('/')[1] || '/'; if (!g.has(k)) g.set(k, []); g.get(k)!.push(x); }
  return [...g.entries()];
};
const site = computed(() => {
  const seen = new Set<string>();
  const list = router.getRoutes().map((r) => r.path).filter((p) => !p.includes('(.*)') && !seen.has(p) && seen.add(p)).map((p) => p.replace(/\([^)]*\)/g, '').replace(/\*$/, ''));
  return group([...new Set(list)].sort((a, b) => a.localeCompare(b)).map((p) => ({ path: p, methods: ['GET'], open: !p.includes(':') })));
});
const eventFiles = Object.keys(import.meta.glob('../event/*.vue')).map((f) => f.replace(/^.*\/|\.vue$/g, '')).map((n) => (n === 'index' ? '/' : '/' + n)).sort();
const apiGroups = computed(() => {
  const g = new Map<string, { path: string; methods: string[] }[]>();
  for (const r of ((d.value && d.value.api) || []) as { path: string; methods: string[] }[]) { if (!r.path.startsWith('/api/')) continue; const k = r.path.split('/').slice(0, 3).join('/'); if (!g.has(k)) g.set(k, []); g.get(k)!.push(r); }
  return [...g.entries()];
});
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick">
<AdminHeader tab="links" />
<div class="page-body"><div class="container-xl">
  <div class="z-links">
    <div class="card"><div class="card-header"><h3 class="card-title"><i class="ti ti-home me-2"></i>{{ t('Pages') }}</h3></div><div class="card-body">
      <a v-for="[path, label, icon] in pages" :key="path" class="z-link-row" :href="path"><i :class="`ti ti-${icon}`"></i><span>{{ t(label) }}</span><code>{{ path }}</code></a>
    </div></div>
    <div v-if="me" class="card"><div class="card-header"><h3 class="card-title"><i class="ti ti-user me-2"></i>{{ t('Yours') }}</h3></div><div class="card-body">
      <a v-for="[path, label, icon] in yours" :key="path" class="z-link-row" :href="path"><i :class="`ti ti-${icon}`"></i><span>{{ t(label) }}</span><code>{{ path }}</code></a>
    </div></div>
    <div class="card"><div class="card-header"><h3 class="card-title"><i class="ti ti-tools me-2"></i>{{ t('Tools') }}</h3></div><div class="card-body">
      <a v-for="[path, label, icon] in tools" :key="path" class="z-link-row" :href="path"><i :class="`ti ti-${icon}`"></i><span>{{ t(label) }}</span><code>{{ path }}</code></a>
    </div></div>
    <div class="card"><div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-event me-2"></i>{{ t('An event’s pages') }}</h3></div><div class="card-body">
      <div class="text-secondary small mb-2">{{ t('After the event’s address; add a wiki code for one wiki (/wam/2026/bn).') }}</div>
      <div v-for="[path, label, icon] in eventPats" :key="path" class="z-link-row is-pattern"><i :class="`ti ti-${icon}`"></i><span>{{ t(label) }}</span><code>{{ path }}</code></div>
    </div></div>
    <div id="api" class="card"><div class="card-header"><h3 class="card-title"><i class="ti ti-api me-2"></i>{{ t('Public API') }}</h3></div><div class="card-body">
      <div class="text-secondary small mb-2">{{ t('Read only, JSON, no sign-in. Only what Zury’s pages already show: private and draft events never appear, anonymous participants stay anonymous, and results appear once they are open.') }}</div>
      <a v-for="[path, label, icon] in apiGo" :key="path" class="z-link-row" :href="path"><i :class="`ti ti-${icon}`"></i><span>{{ t(label) }}</span><code>{{ path }}</code></a>
      <div v-for="[path, label, icon] in apiPats" :key="path" class="z-link-row is-pattern"><i :class="`ti ti-${icon}`"></i><span>{{ t(label) }}</span><code>{{ path }}</code></div>
      <div class="text-secondary small mt-2">{{ t('At most 120 requests a minute. Entry status is one of: pending, accepted, not_accepted.') }}</div>
    </div></div>
  </div>

  <h2 class="h3 mt-4 mb-2"><i class="ti ti-list-tree me-1"></i>{{ t('Every address') }}</h2>
  <div class="z-links">
    <div v-for="[area, list] in site" :key="area" class="card"><div class="card-header"><h3 class="card-title"><code>/{{ area === '/' ? '' : area }}</code></h3><span class="badge bg-secondary-lt ms-auto">{{ fmt(list.length) }}</span></div><div class="card-body">
      <div v-for="r in list" :key="r.path" class="z-route"><a v-if="r.open" :href="r.path"><code>{{ r.path }}</code></a><code v-else>{{ r.path }}</code><span><span v-for="m in r.methods" :key="m" :class="`z-m is-${m.toLowerCase()}`">{{ m }}</span></span></div>
    </div></div>
    <div class="card"><div class="card-header"><h3 class="card-title"><code>&lt;{{ t('event address') }}&gt;</code></h3><span class="badge bg-secondary-lt ms-auto">{{ fmt(eventFiles.length) }}</span></div><div class="card-body">
      <div v-for="p in eventFiles" :key="p" class="z-route"><code>…{{ p }}</code><span><span class="z-m is-get">GET</span></span></div>
    </div></div>
    <div v-for="[area, list] in apiGroups" :key="`api-${area}`" class="card"><div class="card-header"><h3 class="card-title"><code>{{ area }}</code></h3><span class="badge bg-secondary-lt ms-auto">{{ fmt(list.length) }}</span></div><div class="card-body">
      <div v-for="r in list" :key="r.path" class="z-route"><code>{{ r.path }}</code><span><span v-for="m in r.methods" :key="m" :class="`z-m is-${m.toLowerCase()}`">{{ m }}</span></span></div>
    </div></div>
  </div>
</div></div>
</div>
</template>
