<!-- An address that is no event (EventPage sends it here): a series (/wam), an edition (/wam/2026), their
     statistics, settings and report, a person across a series or an edition, /wam/current, /series/wam/new-edition.
     The API says what the address is (/api/series-resolve); nothing found is the not-found page. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, defineAsyncComponent, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { setTitle } from '@/lib/title';
import { t } from './srcKit';
import NotFound from '@/pages/NotFound.vue';

const SeriesPage = defineAsyncComponent(() => import('./SeriesPage.vue'));
const SeriesStats = defineAsyncComponent(() => import('./SeriesStats.vue'));
const EditionPage = defineAsyncComponent(() => import('./EditionPage.vue'));
const EditionStats = defineAsyncComponent(() => import('./EditionStats.vue'));
const PersonGroup = defineAsyncComponent(() => import('./PersonGroup.vue'));
const EditionNew = defineAsyncComponent(() => import('./EditionNew.vue'));
const EditionReport = defineAsyncComponent(() => import('./EditionReport.vue'));

const route = useRoute();
const router = useRouter();
const v = ref<any>(null);
const missing = ref(false);
// A new key each time the data comes: the page is drawn afresh (scripts that changed its parts, pickers and the like, run again).
const gen = ref(0);

function titleOf(x: any) {
  if (x.kind === 'series') return x.tab === 'statistics' ? `${t('Statistics')} · ${x.series.title} — Zury` : `${x.series.title} — Zury`;
  if (x.kind === 'edition') return x.tab === 'statistics' ? `${t('Statistics')} · ${x.edition.title} — Zury` : `${x.edition.title} — Zury`;
  if (x.kind === 'report') return `${t('Report')} — ${x.r.c.title}`;
  if (x.kind === 'person') return `${x.person.username} — ${x.edition ? x.edition.title : x.series.title}`;
  return '';
}

/** Reads the page's data; quiet: after a change on the page, the page stays as it is meanwhile. */
async function load(quiet = false) {
  try {
    const x = await api(`/api/series-resolve?path=${encodeURIComponent(route.fullPath)}`);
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
// The same page shown for another address (links within /series): read again.
watch(() => route.path, () => { void load(); }, { immediate: true });
</script>

<template>
<NotFound v-if="missing" />
<template v-else-if="v">
  <SeriesStats v-if="v.kind === 'series' && v.tab === 'statistics'" :key="gen" :v="v" @reload="load(true)" />
  <SeriesPage v-else-if="v.kind === 'series'" :key="gen" :v="v" @reload="load(true)" />
  <EditionStats v-else-if="v.kind === 'edition' && v.tab === 'statistics'" :key="gen" :v="v" @reload="load(true)" />
  <EditionPage v-else-if="v.kind === 'edition'" :key="gen" :v="v" @reload="load(true)" />
  <PersonGroup v-else-if="v.kind === 'person'" :v="v" />
  <EditionNew v-else-if="v.kind === 'newEdition'" />
  <EditionReport v-else-if="v.kind === 'report'" :key="gen" :v="v" />
</template>
</template>
