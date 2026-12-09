<!-- Administration › Links: every Zury address in one list (the site's pages, an event's pages, the API),
     searched, narrowed to one kind and sorted; the well-known ones carry a name and an icon. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref } from 'vue';
import PillSelect from '@/components/PillSelect.vue';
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

type Row = { path: string; label: string; icon: string; kind: 'page' | 'event' | 'api'; methods: string[]; href: string };
const KINDS: [string, string, string][] = [['page', 'Pages', 'file'], ['event', 'An event’s pages', 'calendar-event'], ['api', 'API', 'api']];
const rows = computed<Row[]>(() => {
  const out = new Map<string, Row>();
  const add = (r: Row) => { const old = out.get(r.kind + r.path); if (!old || (!old.label && r.label)) out.set(r.kind + r.path, { ...r, methods: old && old.methods.length > r.methods.length ? old.methods : r.methods }); };
  for (const [path, label, icon] of [...pages, ...yours.value, ...tools.value]) add({ path, label, icon, kind: 'page', methods: ['GET'], href: path });
  const seen = new Set<string>();
  for (const r of router.getRoutes()) {
    const p = r.path.replace(/\([^)]*\)/g, '').replace(/\*$/, '');
    if (r.path.includes('(.*)') || seen.has(p)) continue;
    seen.add(p);
    add({ path: p, label: '', icon: 'file', kind: 'page', methods: ['GET'], href: p.includes(':') ? '' : p });
  }
  for (const [path, label, icon] of eventPats) add({ path, label, icon, kind: 'event', methods: ['GET'], href: '' });
  for (const n of Object.keys(import.meta.glob('../event/*.vue')).map((x) => x.replace(/^.*\/|\.vue$/g, ''))) {
    const p = n === 'index' ? '/wam/2026' : '…/' + n;
    add({ path: p, label: '', icon: 'calendar-event', kind: 'event', methods: ['GET'], href: '' });
  }
  for (const [path, label, icon] of apiGo) add({ path: path.split('?')[0], label, icon, kind: 'api', methods: ['GET'], href: path });
  for (const [path, label, icon] of apiPats) add({ path, label, icon, kind: 'api', methods: ['GET'], href: '' });
  for (const r of ((d.value && d.value.api) || []) as { path: string; methods: string[] }[]) if (r.path.startsWith('/api/')) add({ path: r.path, label: '', icon: 'api', kind: 'api', methods: r.methods, href: '' });
  return [...out.values()];
});
// Narrowing and order, kept on this page only.
const q = ref('');
const kind = ref('');
const sort = ref('path');
const shown = computed(() => {
  const w = q.value.trim().toLowerCase();
  const list = rows.value.filter((r) => (!kind.value || r.kind === kind.value) && (!w || r.path.toLowerCase().includes(w) || t(r.label || '').toLowerCase().includes(w)));
  const by = sort.value;
  return list.sort((a, b) => (by === 'name' ? (t(a.label) || '\uffff').localeCompare(t(b.label) || '\uffff') || a.path.localeCompare(b.path)
    : by === 'kind' ? KINDS.findIndex((k) => k[0] === a.kind) - KINDS.findIndex((k) => k[0] === b.kind) || a.path.localeCompare(b.path)
    : a.path.localeCompare(b.path)));
});
const count = (k: string) => rows.value.filter((r) => r.kind === k).length;
const kindOf = (k: string) => KINDS.find((x) => x[0] === k) || KINDS[0];
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick">
<AdminHeader tab="links">
  <div class="card">
    <div class="card-header flex-wrap gap-2">
      <div class="input-icon flex-fill" style="min-width: 12rem"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input v-model="q" class="form-control" type="search" :placeholder="t('Address or name')" :aria-label="t('Address or name')" autocomplete="off"></div>
      <nav class="z-msg-chips z-links-kinds" :aria-label="t('Show')">
        <button type="button" :class="!kind && 'is-on'" @click="kind = ''"><i class="ti ti-list"></i>{{ t('All') }}<b>{{ fmt(rows.length) }}</b></button>
        <button v-for="[k, label, icon] in KINDS" :key="k" type="button" :class="kind === k && 'is-on'" @click="kind = k"><i :class="`ti ti-${icon}`"></i>{{ t(label) }}<b>{{ fmt(count(k)) }}</b></button>
      </nav>
      <PillSelect icon="arrows-sort" :title="t('Sort')" :value="sort" :options="[['path', t('By address')], ['name', t('By name')], ['kind', t('By kind')]]" @change="(v) => { sort = v; }" />
    </div>
    <div v-if="kind === 'api'" class="card-body py-2 small text-secondary border-bottom">{{ t('Read only, JSON, no sign-in. Only what Zury’s pages already show: private and draft events never appear, anonymous participants stay anonymous, and results appear once they are open.') }} {{ t('At most 120 requests a minute. Entry status is one of: pending, accepted, not_accepted.') }}</div>
    <div v-else-if="kind === 'event'" class="card-body py-2 small text-secondary border-bottom">{{ t('After the event’s address; add a wiki code for one wiki (/wam/2026/bn).') }}</div>
    <div class="z-links-list">
      <component :is="r.href ? 'a' : 'div'" v-for="r in shown" :key="r.kind + r.path" :href="r.href || undefined" class="z-links-row">
        <i :class="`ti ti-${r.icon || kindOf(r.kind)[2]} z-links-ic is-${r.kind}`" :title="t(kindOf(r.kind)[1])"></i>
        <code class="z-links-path">{{ r.path }}</code>
        <span class="z-links-name">{{ r.label ? t(r.label) : '' }}</span>
        <span class="z-links-m"><span v-for="m in r.methods" :key="m" :class="`z-m is-${m.toLowerCase()}`">{{ m }}</span></span>
      </component>
      <div v-if="!shown.length" class="text-secondary text-center py-4">{{ t('Nothing matches these filters') }}</div>
    </div>
  </div>
</AdminHeader>
</div>
</template>
