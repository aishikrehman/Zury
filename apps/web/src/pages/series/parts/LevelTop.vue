<!-- The header of a series' or an edition's pages, made once from what the API sent (Resolver keeps it while the
     tabs change, so only the content under it is drawn again). It also puts the series' or the edition's chat
     bubble in the chat dock. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, onBeforeUnmount, watch } from 'vue';
import { useRoute } from 'vue-router';
import { levelHere } from '@/lib/chatDock';
import { t, tn, fd, digits, seriesTabs, editionTabs } from '../srcKit';
import LevelHeader from './LevelHeader.vue';

const props = defineProps<{ v: any }>();
const route = useRoute();
const isSeries = computed(() => props.v.kind === 'series');
const sr = computed(() => (isSeries.value ? props.v.series : props.v.sr));
const ed = computed(() => (isSeries.value ? null : props.v.edition));
const base = computed(() => `/${sr.value.slug}${isSeries.value ? '' : `/${ed.value.slug}`}`);
const tabs = computed(() => (isSeries.value ? seriesTabs(sr.value.slug, !!props.v.canRun) : editionTabs(base.value, !!props.v.canRun)));
// The open tab follows the address at once, before the new content has come.
const active = computed(() => {
  const last = route.path.replace(/\/+$/, '').split('/').pop() || '';
  return last === 'statistics' || last === 'settings' ? last : isSeries.value ? 'editions' : 'events';
});
const summary = computed<any[]>(() => props.v.summary || []);
const allEvents = computed(() => (props.v.directEvents || []).length + summary.value.reduce((n, e) => n + (e.events || []).length, 0));
const nEvents = computed(() => (props.v.events || []).length);
const CYCLES: Record<string, string> = { annual: 'Annual', season: 'Season', phase: 'Phase', special: 'Special', other: 'Other' };
const stepTitle = (e: any, dir: string) => `${t(dir === 'left' ? 'Previous edition' : 'Next edition')}: ${digits(e.identifier || e.slug)}`;
// Facts the cover drawing shows: the latest editions (series); how far the dates have gone and how many events (edition).
const newest = computed(() => [...summary.value].sort((a, b) => new Date(b.startDate || 0).getTime() - new Date(a.startDate || 0).getTime()));
const layers = computed(() => newest.value.map((e) => digits(e.identifier || e.slug)));
const progress = computed(() => {
  const e = ed.value;
  if (!e || !e.startDate || !e.endDate) return null;
  const a = new Date(e.startDate).getTime(); const b = new Date(e.endDate).getTime();
  return b > a ? (Date.now() - a) / (b - a) : null;
});
const span = computed<[string, string] | null>(() => { const e = ed.value; return e && e.startDate && e.endDate ? [fd(e.startDate), fd(e.endDate)] : null; });
const marks = computed(() => { const e = ed.value; if (!e || !e.startDate || !e.endDate) return []; const a = new Date(e.startDate).getTime(); const b = new Date(e.endDate).getTime(); if (b <= a) return []; return ((props.v.events || []) as any[]).filter((x) => x.startDate).map((x) => ({ at: Math.max(0, Math.min(1, (new Date(x.startDate).getTime() - a) / (b - a))), type: x.type })).sort((p, q) => p.at - q.at); });
const seriesStatus = computed(() => (['archived', 'draft', 'paused'].includes(sr.value.status) ? sr.value.status : ''));

watch(() => [props.v.kind, sr.value.id, ed.value && ed.value.id], () => {
  levelHere.value = isSeries.value
    ? { channel: `s${sr.value.id}`, title: sr.value.title, avatarUrl: sr.value.logoUrl || null }
    : { channel: `x${ed.value.id}`, title: ed.value.title, avatarUrl: ed.value.logoUrl || sr.value.logoUrl || null };
}, { immediate: true });
onBeforeUnmount(() => { levelHere.value = null; });
</script>

<template>
<LevelHeader v-if="isSeries" kind="series" :share-path="base" :crumbs="[[t('Events'), '/events']]" :heading="sr.title" :logo="sr.logoUrl || ''" logo-icon="stack-3" :banner="sr.bannerUrl || ''" :layers="layers" :status="seriesStatus" :tab="active" :tabs="tabs">
  <span><i class="ti ti-calendar"></i>{{ tn('{n} edition', '{n} editions', summary.length) }}</span><span v-if="allEvents"><i class="ti ti-calendar-event"></i>{{ tn('{n} event', '{n} events', allEvents) }}</span><span v-if="sr.visibility && sr.visibility !== 'public'"><i class="ti ti-eye-off"></i>{{ t(sr.visibility === 'private' ? 'Members only' : 'Link only') }}</span>

  <template #actions>
    <div v-if="v.canRun" class="dropdown"><button class="btn btn-primary dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false"><i class="ti ti-plus"></i><span class="z-evhead-lbl">{{ t('New') }}</span></button><div class="dropdown-menu dropdown-menu-end"><a class="dropdown-item" :href="`/series/${sr.slug}/new-edition`"><i class="ti ti-calendar-plus me-2"></i>{{ t('New edition') }}</a><a v-if="summary.length" class="dropdown-item" :href="`/series/${sr.slug}/new-edition?method=copy`"><i class="ti ti-copy me-2"></i>{{ t('Copy an earlier edition') }}</a><a class="dropdown-item" :href="`/create/event?series=${sr.slug}`"><i class="ti ti-file-plus me-2"></i>{{ t('New event') }}</a><button v-if="active === 'editions' && (v.directEvents || []).length" class="dropdown-item" type="button" data-bs-toggle="collapse" data-bs-target="#add-clone"><i class="ti ti-copy me-2"></i>{{ t('Clone an event') }}</button><button v-if="active === 'editions'" class="dropdown-item" type="button" data-bs-toggle="collapse" data-bs-target="#lvl-sources" aria-controls="lvl-sources"><i class="ti ti-refresh me-2"></i>{{ t('Sync and tracking') }}</button></div></div>
    <RouterLink v-if="v.canRun" class="btn z-evhead-manage" :to="`${base}/settings`" :title="t('Manage')"><i class="ti ti-adjustments"></i><span class="z-evhead-lbl">{{ t('Manage') }}</span></RouterLink>
  </template>
  <template #more>
    <RouterLink class="dropdown-item" :to="`${base}/statistics`"><i class="ti ti-chart-bar me-2"></i>{{ t('Statistics') }}</RouterLink>
    <RouterLink v-if="v.canRun" class="dropdown-item" :to="`${base}/settings`"><i class="ti ti-settings me-2"></i>{{ t('Settings') }}</RouterLink>
  </template>
</LevelHeader>
<LevelHeader v-else kind="edition" :share-path="base" :mark="digits(ed.identifier || ed.slug)" :crumbs="[[t('Events'), '/events'], [sr.title, `/${sr.slug}`]]" :heading="ed.title" :logo="ed.logoUrl || sr.logoUrl || ''" logo-icon="stack-2" :banner="ed.bannerUrl || sr.bannerUrl || ''" :progress="progress" :dots="nEvents" :span="span" :marks="marks" :status="ed.status" :tab="active" :tabs="tabs">
  <span class="z-ed-name"><a v-if="v.nav && v.nav.prev" class="z-ed-step" :href="`/${sr.slug}/${v.nav.prev.slug}`" :title="stepTitle(v.nav.prev, 'left')" :aria-label="t('Previous edition')"><i class="ti ti-chevron-left"></i></a><span class="badge bg-primary-lt fs-4">{{ digits(ed.identifier || ed.slug) }}</span><a v-if="v.nav && v.nav.next" class="z-ed-step" :href="`/${sr.slug}/${v.nav.next.slug}`" :title="stepTitle(v.nav.next, 'right')" :aria-label="t('Next edition')"><i class="ti ti-chevron-right"></i></a></span><span v-if="ed.cycleType">{{ t(CYCLES[ed.cycleType] || ed.cycleType) }}</span><span v-if="ed.startDate"><i class="ti ti-calendar"></i>{{ fd(ed.startDate) }}{{ ed.endDate ? ` – ${fd(ed.endDate)}` : '' }}</span><span><i class="ti ti-calendar-event"></i>{{ tn('{n} event', '{n} events', nEvents) }}</span>

  <template #actions>
    <div v-if="v.canRun" class="dropdown"><button class="btn btn-primary dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false"><i class="ti ti-plus"></i><span class="z-evhead-lbl">{{ t('New event') }}</span></button><div class="dropdown-menu dropdown-menu-end"><a class="dropdown-item" :href="`/create/event?series=${sr.slug}&edition=${ed.slug}`"><i class="ti ti-file-plus me-2"></i>{{ t('New event') }}</a><button v-if="active === 'events' && (v.events || []).length" class="dropdown-item" type="button" data-bs-toggle="collapse" data-bs-target="#add-clone"><i class="ti ti-copy me-2"></i>{{ t('Clone an event') }}</button><button v-if="active === 'events'" class="dropdown-item" type="button" data-bs-toggle="collapse" data-bs-target="#lvl-sources" aria-controls="lvl-sources"><i class="ti ti-refresh me-2"></i>{{ t('Sync and tracking') }}</button></div></div>
    <RouterLink v-if="v.canRun" class="btn z-evhead-manage" :to="`${base}/settings`" :title="t('Manage')"><i class="ti ti-adjustments"></i><span class="z-evhead-lbl">{{ t('Manage') }}</span></RouterLink>
  </template>
  <template #more>
    <RouterLink class="dropdown-item" :to="`${base}/statistics`"><i class="ti ti-chart-bar me-2"></i>{{ t('Statistics') }}</RouterLink>
    <RouterLink v-if="v.canRun" class="dropdown-item" :to="`${base}/settings`"><i class="ti ti-settings me-2"></i>{{ t('Settings') }}</RouterLink>
  </template>
</LevelHeader>
</template>
