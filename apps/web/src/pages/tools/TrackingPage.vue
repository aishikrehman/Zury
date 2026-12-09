<!-- The tracking tool: everything followed elsewhere (series, editions,
     events, on its own), and the form: an event on Fountain, Feather or the Dashboard opens its own page; articles by
     title, a category or a user's new articles are counted here, on this device (track.ts). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { shallowRef, nextTick, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import { trackInit } from './track';

const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const fmt = (n: unknown) => text.value.formatNumber(n);
const d = shallowRef<any | null>(null);
const KINDS: Record<string, string> = { series: 'Series', edition: 'Edition', event: 'Event', none: 'On its own' };
const SOURCES: [string, string][] = [['fountain', 'Fountain'], ['feather', 'Feather'], ['dashboard', 'Dashboard'], ['titles', 'Articles'], ['category', 'Category'], ['user', 'User']];
const nOf = (it: any, kind: string) => it.trackers.filter((x: any) => x.kind === kind).length;

onMounted(async () => {
  setTitle('Tracking — Zury');
  d.value = await api('/api/tools/tracking');
  await nextTick();
  trackInit();
});

// "Open" for an event elsewhere: its page (a count is made here by track.ts, which takes those submits first).
async function onSubmit(e: Event) {
  const form = e.target as HTMLFormElement;
  const source = (form.elements.namedItem('source') as HTMLSelectElement).value;
  if (['titles', 'category', 'user'].includes(source)) return;
  const link = (form.elements.namedItem('link') as HTMLInputElement).value;
  const r = await api(`/api/tools/tracking/go?${new URLSearchParams({ source, link }).toString()}`);
  if (r.go) void router.push(r.go);
  else if (r.danger) say('error', t(r.danger.text, r.danger.params));
}
</script>

<template>
<div class="page-body"><div class="container-xl">
  <div class="z-events-head"><div><h1 class="page-title m-0"><i class="ti ti-radar me-1"></i>{{ t('Tracking') }}</h1><div class="text-secondary small">{{ d ? fmt(d.items.length) : '' }}</div></div></div>
  <div class="z-wt-recent mb-3" data-track-recent hidden><i class="ti ti-history text-secondary" :title="t('On this device')"></i><span class="z-wt-recent-list"></span><button type="button" class="btn btn-sm btn-icon btn-ghost-secondary" data-track-recent-clear :title="t('Clear')" :aria-label="t('Clear')"><i class="ti ti-trash"></i></button></div>
  <form method="post" action="/tools/tracking" class="card mb-3 z-wt-form" data-track-form @submit.prevent="onSubmit"><div class="card-body">
    <div class="d-flex flex-wrap gap-2 align-items-start">
      <select class="form-select z-trk-src" name="source" :aria-label="t('From')">
        <option v-for="[v, l] in SOURCES" :key="v" :value="v">{{ t(l) }}</option>
      </select>
      <input class="form-control z-wt-f z-wt-titles z-wt-category z-wt-user z-trk-wiki" name="wiki" value="bnwiki" placeholder="bnwiki" :aria-label="t('Wiki')">
      <input class="form-control z-wt-f z-wt-fountain z-wt-feather z-wt-dashboard z-trk-link" name="link" :placeholder="t('Link or code')" :aria-label="t('Link or code')">
      <input class="form-control z-wt-f z-wt-category z-trk-link" name="category" :placeholder="t('Category')" :aria-label="t('Category')">
      <input class="form-control z-wt-f z-wt-user z-trk-link" name="user" :placeholder="t('Username')" :aria-label="t('Username')">
      <input class="form-control z-wt-f z-wt-user z-trk-date" type="date" name="from" :title="t('From')" :aria-label="t('From')">
      <input class="form-control z-wt-f z-wt-user z-trk-date" type="date" name="to" :title="t('To')" :aria-label="t('To')">
      <textarea class="form-control z-wt-f z-wt-titles z-trk-titles" name="titles" rows="4" :placeholder="t('Articles, one per line')" :aria-label="t('Articles, one per line')"></textarea>
      <label class="form-check form-switch m-0 small align-self-center text-nowrap z-wt-f z-wt-titles z-wt-category z-wt-user"><input class="form-check-input" type="checkbox" name="views" value="1"><span class="form-check-label"><i class="ti ti-eye me-1"></i>{{ t('Pageviews') }}</span></label>
      <button class="btn btn-primary ms-auto" type="submit"><i class="ti ti-arrow-right me-1"></i>{{ t('Open') }}</button>
    </div>
  </div></form>
  <div class="mb-3" data-track-words hidden></div>
  <template v-if="d">
  <div v-if="!d.items.length" class="card"><div class="card-body text-secondary text-center py-5"><i class="ti ti-radar d-block mb-2" style="font-size: 2rem"></i>{{ t('Nothing is tracked yet.') }}</div></div>
  <div class="z-track-grid">
    <a v-for="(it, i) in d.items" :key="i" class="card card-link z-track-card" :href="it.href">
      <div class="card-body">
        <div class="d-flex align-items-center gap-2 mb-1">
          <span class="badge bg-secondary-lt">{{ t(KINDS[it.kind]) }}</span>
          <span v-if="it.onlyTracking" class="badge bg-azure-lt">{{ t('Tracking only') }}</span>
        </div>
        <div class="fw-semibold">{{ it.title }}</div>
        <div v-if="it.sub" class="small text-secondary">{{ it.sub }}</div>
        <div class="small text-secondary mt-2 d-flex gap-3">
          <span v-if="nOf(it, 'fountain')" title="Fountain"><i class="ti ti-droplet me-1"></i>{{ fmt(nOf(it, 'fountain')) }}</span>
          <span v-if="nOf(it, 'campwiz')" title="CampWiz"><i class="ti ti-photo me-1"></i>{{ fmt(nOf(it, 'campwiz')) }}</span>
        </div>
      </div>
    </a>
  </div>
  </template>
</div></div>
</template>
