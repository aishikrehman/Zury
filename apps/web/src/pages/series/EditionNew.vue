<!-- A new edition of a series (/series/wam/new-edition): blank, or a copy
     of an earlier one. The choices change the address' query in place; the form goes to the API. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { submitter } from '@/pages/admin/kit';
import NotFound from '@/pages/NotFound.vue';
import { t, tn, fmt } from './srcKit';

const route = useRoute();
const router = useRouter();
const slug = computed(() => decodeURIComponent(route.path.split('/')[2] || ''));
const d = ref<any>(null);
const missing = ref(false);
async function load() {
  const q = new URLSearchParams();
  if (route.query.method) q.set('method', String(route.query.method));
  if (route.query.from) q.set('from', String(route.query.from));
  try {
    d.value = await api(`/api/series/${encodeURIComponent(slug.value)}/new-edition?${q}`);
    setTitle(`${t('New edition')} — ${d.value.sr.title}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { location.replace('/login'); return; }
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) { missing.value = true; return; }
    throw e;
  }
}
watch(() => [route.path, route.query.method, route.query.from], () => { void load(); }, { immediate: true });
const go = (query: Record<string, string>) => { void router.replace({ path: route.path, query }); };
const pick = (e: MouseEvent, method: string) => {
  e.preventDefault();
  if (method === 'copy' && !d.value.list.length) return;
  go(method === 'copy' ? { method, ...(d.value.from ? { from: d.value.from.slug } : {}) } : { method });
};
const fromChanged = (e: Event) => go({ method: 'copy', from: (e.target as HTMLSelectElement).value });
const csrf = computed(() => shell.csrfToken || '');
const onSubmit = submitter(async (r) => {
  if (r && r.ok !== false && typeof r.to === 'string') await router.push(r.to);
});
</script>

<template>
<NotFound v-if="missing" />
<div v-else-if="d" @submit="onSubmit">
<div class="page-header d-print-none"><div class="container-xl">
  <ol class="breadcrumb mb-1"><li class="breadcrumb-item"><a href="/events">{{ t('Events') }}</a></li><li class="breadcrumb-item"><a :href="`/${d.sr.slug}`">{{ d.sr.title }}</a></li><li class="breadcrumb-item active">{{ t('New edition') }}</li></ol>
  <h2 class="page-title">{{ t('New edition') }}</h2>
</div></div>
<div class="page-body"><div class="container-xl">
  <div class="row row-cards mb-3">
    <div class="col-md-6"><a :class="`card card-link h-100${d.method === 'blank' ? ' border-primary' : ''}`" href="?method=blank" @click="pick($event, 'blank')">
      <div class="card-body"><div class="h3 mb-1"><i class="ti ti-file me-1"></i>{{ t('Blank') }}</div>
      <p class="text-secondary mb-0">{{ t('A blank edition. Nothing is copied.') }}</p></div>
    </a></div>
    <div class="col-md-6"><a :class="`card card-link h-100${d.method === 'copy' ? ' border-primary' : ''}${d.list.length ? '' : ' disabled opacity-50'}`" :href="d.list.length ? `?method=copy${d.from ? `&from=${d.from.slug}` : ''}` : '#'" @click="pick($event, 'copy')">
      <div class="card-body"><div class="h3 mb-1"><i class="ti ti-copy me-1"></i>{{ t('Copy an earlier edition') }}</div>
      <p class="text-secondary mb-0">{{ d.list.length ? t('Copy settings from an earlier edition. Participants, entries, reviews and results are not copied.') : t('This series has no edition to copy yet.') }}</p></div>
    </a></div>
  </div>

  <form :key="`${d.method}-${d.from ? d.from.id : 0}`" method="post" :action="`/series/${d.sr.slug}/new-edition`" class="card">
    <input type="hidden" name="_csrf" :value="csrf"><input type="hidden" name="method" :value="d.method">
    <div class="card-body">
      <div v-if="d.method === 'copy'" class="mb-3"><label class="form-label" for="ne-from">{{ t('Copy from') }}</label>
        <select class="form-select" id="ne-from" name="from" @change="fromChanged"><option v-for="e in d.list" :key="e.id" :value="e.slug" :selected="d.from && d.from.id === e.id">{{ e.identifier || e.slug }} — {{ e.title }} ({{ tn('{n} event', '{n} events', e._count.events) }})</option></select></div>
      <div class="row g-3 mb-3">
        <div class="col-6 col-md-3"><label class="form-label required" for="ne-edition">{{ t('Address') }}</label><div class="input-group"><span class="input-group-text">/{{ d.sr.slug }}/</span><input class="form-control" id="ne-edition" name="edition" :value="d.suggested" maxlength="20" required pattern="[a-z0-9][a-z0-9\-]{0,19}"></div></div>
        <div class="col-6 col-md-5"><label class="form-label" for="ne-title">{{ t('Title') }}</label><input class="form-control" id="ne-title" name="title" maxlength="200" :placeholder="`${d.sr.title} ${d.suggested}`"></div>
        <div v-if="d.method === 'copy'" class="col-6 col-md-4"><label class="form-label" for="ne-years">{{ t('Move dates by (years)') }}</label><input class="form-control" type="number" id="ne-years" name="years" min="0" max="10" value="1"></div>
        <template v-else>
          <div class="col-6 col-md-2"><label class="form-label" for="ne-start">{{ t('Starts') }}</label><input class="form-control" type="date" id="ne-start" name="startDate"></div>
          <div class="col-6 col-md-2"><label class="form-label" for="ne-end">{{ t('Ends') }}</label><input class="form-control" type="date" id="ne-end" name="endDate"></div>
        </template>
      </div>
      <label v-if="d.method !== 'copy' && d.directCount" class="form-check"><input class="form-check-input" type="checkbox" name="moveDirect" value="1" :checked="!d.list.length"><span class="form-check-label">{{ tn('Move the series’ {n} event into it', 'Move the series’ {n} events into it', d.directCount) }}</span></label>
      <template v-if="d.method === 'copy'">
        <div class="form-label">{{ t('What to copy') }}</div>
        <div class="row g-2 mb-3">
          <div v-for="(label, k) in d.COPY_PARTS" :key="k" class="col-md-6"><label class="form-check"><input class="form-check-input" type="checkbox" name="parts" :value="k" :data-needed-by="k === 'events' ? '' : undefined" :checked="k !== 'people'" :data-needs-event="k !== 'events' && k !== 'settings' && k !== 'people' ? '' : undefined"><span class="form-check-label">{{ t(label) }}</span></label></div>
        </div>
        <div v-if="d.fromEvents && d.fromEvents.length" class="z-copy-events" data-pick-events>
          <input type="hidden" name="eventPick" value="1">
          <div class="form-label">{{ t('Events to copy') }} <span class="text-secondary fw-normal">({{ fmt(d.fromEvents.length) }})</span></div>
          <label v-for="ev in d.fromEvents" :key="ev.id" class="form-check z-copy-ev w-100"><input class="form-check-input" type="checkbox" name="eventIds" :value="ev.id" checked><span class="form-check-label text-truncate">{{ ev.title }}</span><span v-for="w in ev.wikis || []" :key="w.wiki" class="z-copy-wiki">{{ w.wiki.replace(/wiki$/, '') }}</span></label>
        </div>
      </template>
    </div>
    <div class="card-footer text-end"><a class="btn btn-link" :href="`/${d.sr.slug}`">{{ t('Cancel') }}</a><button class="btn btn-primary" type="submit">{{ t('Create edition') }}</button></div>
  </form>
</div></div>
</div>
</template>
