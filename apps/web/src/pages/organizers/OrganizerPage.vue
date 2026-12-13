<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { setTitle } from '@/lib/title';
import NotFound from '@/pages/NotFound.vue';
import LevelHeader from '@/pages/series/parts/LevelHeader.vue';
import type { HeadTab } from '@/components/HeadTabs.vue';
import OrgEvents from './OrgEvents.vue';
import OrgSeries from './OrgSeries.vue';
import OrgPeople from './OrgPeople.vue';
import OrgStats from './OrgStats.vue';
import OrgSettings from './OrgSettings.vue';
import { t, tn, inPlaceLinks } from '../admin/kit';
import { KIND_ICON, KIND_NAME } from './kinds';

const props = defineProps<{ slug: string; tab: string }>();
const router = useRouter();
const onClick = inPlaceLinks(router, ['/organizers']);
const d = shallowRef<any | null>(null);
const missing = ref(false);
const gen = ref(0);
const TITLES: Record<string, string> = { series: 'Series', people: 'People', statistics: 'Statistics', settings: 'Settings' };

async function load() {
  const tab = props.tab;
  try {
    const r = await api(`/api/organizers/${encodeURIComponent(props.slug)}${tab === 'events' ? '' : `?tab=${tab}`}`);
    if (r.moved || r.redirect) { await router.replace(r.moved || r.redirect); return; }
    if (tab !== props.tab) return;
    missing.value = false;
    d.value = { ...r, tab: tab === 'events' ? 'events' : r.tab };
    gen.value++;
    setTitle(TITLES[tab] ? `${t(TITLES[tab])} · ${r.head.name} — Zury` : `${r.head.name} — Zury`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) { missing.value = true; d.value = null; } else throw e;
  }
}
watch(() => [props.slug, props.tab], load, { immediate: true });

const H = computed(() => d.value.head);
const p = computed<any>(() => H.value.profile || {});
const base = computed(() => d.value.base);
const tabs = computed<HeadTab[]>(() => {
  const b = base.value;
  return [
    { key: 'events', icon: 'calendar-event', label: 'Events', href: b },
    ...(H.value.places.length ? [{ key: 'series', icon: 'stack-3', label: 'Series', href: `${b}/series` }] : []),
    ...(H.value.members || H.value.events ? [{ key: 'people', icon: 'users', label: 'People', href: `${b}/people` }] : []),
    { key: 'statistics', icon: 'chart-bar', label: 'Statistics', href: `${b}/statistics` },
    ...(d.value.editable ? [{ key: 'settings', icon: 'settings', label: 'Settings', href: `${b}/settings` }] : []),
  ];
});
const site = (u: string) => u.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '');
</script>

<template>
<NotFound v-if="missing" />
<div v-else-if="d" @click="onClick">
<LevelHeader kind="org" :share-path="base" :crumbs="[[t('Organizations'), '/organizers']]" :heading="H.name" :logo="p.logoUrl || ''" :logo-icon="KIND_ICON[p.kind] || 'users-group'" :people="H.members" :dots="H.events" :tab="tab" :tabs="tabs">
  <span v-if="p.localName && p.localName !== H.name">{{ p.localName }}</span><span v-if="p.kind"><i :class="`ti ti-${KIND_ICON[p.kind]}`"></i>{{ t(KIND_NAME[p.kind]) }}</span><span><i class="ti ti-calendar-event"></i>{{ tn('{n} event', '{n} events', H.events) }}</span><span v-if="H.members"><i class="ti ti-users"></i>{{ tn('{n} member', '{n} members', H.members) }}</span><a v-if="p.website" :href="p.website" target="_blank" rel="noopener" :title="t('Website')"><i class="ti ti-world"></i>{{ site(p.website) }}</a><a v-if="p.wikiPage" :href="p.wikiPage" target="_blank" rel="noopener" :title="t('Wiki page')"><i class="ti ti-brand-wikipedia"></i></a>

  <template #actions>
    <a v-if="d.editable" class="btn btn-primary" href="/create/event"><i class="ti ti-plus"></i><span class="z-evhead-lbl">{{ t('New event') }}</span></a>
    <RouterLink v-if="d.editable" class="btn z-evhead-manage" :to="`${base}/settings`" :title="t('Manage')"><i class="ti ti-adjustments"></i><span class="z-evhead-lbl">{{ t('Manage') }}</span></RouterLink>
  </template>
  <template #more>
    <RouterLink class="dropdown-item" :to="`${base}/statistics`"><i class="ti ti-chart-bar me-2"></i>{{ t('Statistics') }}</RouterLink>
    <RouterLink v-if="d.editable" class="dropdown-item" :to="`${base}/settings`"><i class="ti ti-settings me-2"></i>{{ t('Settings') }}</RouterLink>
  </template>
</LevelHeader>
<OrgSeries v-if="d.tab === 'series'" :key="gen" :d="d" />
<OrgPeople v-else-if="d.tab === 'people'" :key="gen" :d="d" />
<OrgStats v-else-if="d.tab === 'statistics'" :key="gen" :d="d" />
<OrgSettings v-else-if="d.tab === 'settings'" :key="gen" :d="d" @reload="load" />
<OrgEvents v-else :d="d" />
</div>
</template>
