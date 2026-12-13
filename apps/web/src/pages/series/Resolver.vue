<!-- An address that is no event (EventPage sends it here): a series (/wam), an edition (/wam/2026), their
     statistics, settings and report, a person across a series or an edition, /wam/current, /series/wam/new-edition.
     The API says what the address is (/api/series-resolve); nothing found is the not-found page. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, watch } from 'vue';
import { lazy, stubborn } from '@/lib/lazy';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { setTitle } from '@/lib/title';
import { t } from './srcKit';
const TAB_NAMES: Record<string, string> = { statistics: 'Statistics', settings: 'Settings' };
import NotFound from '@/pages/NotFound.vue';

const SeriesPage = lazy(() => import('./SeriesPage.vue'));
const SeriesStats = lazy(() => import('./SeriesStats.vue'));
const EditionPage = lazy(() => import('./EditionPage.vue'));
const EditionStats = lazy(() => import('./EditionStats.vue'));
const PersonGroup = lazy(() => import('./PersonGroup.vue'));
const EditionNew = lazy(() => import('./EditionNew.vue'));
const EditionReport = lazy(() => import('./EditionReport.vue'));
import LevelTop from './parts/LevelTop.vue';
import { inPlaceLinks } from '@/pages/admin/kit';

const route = useRoute();
const router = useRouter();
const v = ref<any>(null);
const missing = ref(false);
const gen = ref(0);

function titleOf(x: any) {
  if (x.kind === 'series') return x.tab === 'statistics' || x.tab === 'settings' ? `${t(TAB_NAMES[x.tab])} · ${x.series.title} — Zury` : `${x.series.title} — Zury`;
  if (x.kind === 'edition') return x.tab === 'statistics' || x.tab === 'settings' ? `${t(TAB_NAMES[x.tab])} · ${x.edition.title} — Zury` : `${x.edition.title} — Zury`;
  if (x.kind === 'report') return `${t('Report')} — ${x.r.c.title}`;
  if (x.kind === 'person') return `${x.person.username} — ${x.edition ? x.edition.title : x.series.title}`;
  return '';
}

async function load(quiet = false) {
  try {
    const x = await stubborn(() => api<any>(`/api/series-resolve?path=${encodeURIComponent(route.fullPath.split('#')[0])}`));
    if (x.kind === 'redirect') { await router.replace(x.to); return; }
    v.value = x;
    gen.value++;
    missing.value = false;
    if (x.kind !== 'newEdition') setTitle(titleOf(x));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { location.replace('/login'); return; }
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) { if (!quiet) { v.value = null; missing.value = true; } return; }
    throw e;
  }
}
watch(() => route.path, () => { void load(); }, { immediate: true });
// Links inside a series or an edition (its tabs, its editions) open in place: the header stays, the content changes.
const onLevelClick = (e: MouseEvent) => {
  const x = v.value;
  const slug = x && (x.kind === 'series' ? x.series.slug : x.kind === 'edition' ? x.sr.slug : null);
  if (slug) inPlaceLinks(router, [`/${slug}`, `/series/${slug}`])(e);
};
</script>

<template>
<NotFound v-if="missing" />
<div v-else-if="v" @click="onLevelClick">
  <LevelTop v-if="v.kind === 'series' || v.kind === 'edition'" :v="v" />
  <SeriesStats v-if="v.kind === 'series' && v.tab === 'statistics'" :key="gen" :v="v" @reload="load(true)" />
  <SeriesPage v-else-if="v.kind === 'series'" :key="gen" :v="v" @reload="load(true)" />
  <EditionStats v-else-if="v.kind === 'edition' && v.tab === 'statistics'" :key="gen" :v="v" @reload="load(true)" />
  <EditionPage v-else-if="v.kind === 'edition'" :key="gen" :v="v" @reload="load(true)" />
  <PersonGroup v-else-if="v.kind === 'person'" :v="v" />
  <EditionNew v-else-if="v.kind === 'newEdition'" />
  <EditionReport v-else-if="v.kind === 'report'" :key="gen" :v="v" />
</div>
</template>
