<!-- An event's contributions found on the wikis: what is counted,
     when it was last checked (and Check now for organizers), the totals, found by, by wiki, top contributors
     and the latest contributions. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { submitter, apiFor } from '@/components/event/orgPost';

const props = defineProps<{ event: Record<string, any> }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const n = (x: number) => text.value.formatNumber(x);
const fdt = (x: unknown) => text.value.formatDateTime(x, d.value ? d.value.tz : undefined);
const base = props.event.base as string;
const d = ref<any | null>(null);
const failed = ref('');

const on = computed<string[]>(() => (d.value ? [d.value.tracking.participants && t("participants' edits"), ...d.value.tracking.hashtags.map((h: string) => '#' + h), ...d.value.tracking.categories.map((c: string) => 'Category:' + c)].filter(Boolean) : []));
const tiles = computed(() => (d.value ? [['Contributions', d.value.summary.total, 'edit'], ['New pages', d.value.summary.newPages, 'file-plus'], ['Bytes added', d.value.summary.bytes, 'plus'], ['Contributors', d.value.summary.contributors, 'users']] as [string, number, string][] : []));

async function load() {
  try { d.value = await api(apiFor(props.event as any, '/org/tracking')); } catch (e) { failed.value = e instanceof ApiError ? e.message : 'Could not load.'; }
}
const onSubmit = submitter(() => props.event as any, () => load());
onMounted(() => { setTitle(`Contributions — ${props.event.contest.title}`); void load(); });
</script>

<template>
  <div class="page-body"><div class="container-xl" @submit="onSubmit">
  <div v-if="failed" class="alert alert-danger">{{ t(failed) }}</div>
  <template v-if="d">
  <div class="card mb-3">
    <div class="card-body d-flex flex-wrap align-items-center gap-2">
      <div class="flex-fill">
        <template v-if="on.length">
          <span class="text-secondary me-1">{{ t('Counting') }}</span>
          <span v-for="x in on" :key="x" class="badge bg-azure-lt me-1">{{ x }}</span>
        </template>
        <span v-else class="text-secondary">{{ t("Tracking is off. Turn it on in the configuration: participants' edits, hashtags or categories.") }}</span>
        <div class="text-secondary small mt-1">{{ t('Last checked') }}: {{ d.trackedAt ? fdt(d.trackedAt) : t('never') }} · {{ t('checked again every hour while the event runs') }}</div>
      </div>
      <form v-if="d.canRefresh && on.length" method="post" :action="`${base}/tracking/refresh`">
        <input type="hidden" name="_csrf" :value="shell.csrfToken">
        <button class="btn btn-primary" type="submit"><i class="ti ti-refresh me-1"></i>{{ t('Check now') }}</button>
      </form>
    </div>
  </div>

  <div class="row row-cards mb-3">
    <div v-for="[label, value, icon] in tiles" :key="label" class="col-6 col-lg-3">
      <div class="card card-sm"><div class="card-body d-flex align-items-center">
        <span class="avatar bg-primary-lt me-3"><i class="ti" :class="`ti-${icon}`"></i></span>
        <div><div class="h2 m-0">{{ n(value) }}</div><div class="text-secondary">{{ t(label) }}</div></div>
      </div></div>
    </div>
  </div>

  <div class="row row-cards mb-3">
    <div class="col-lg-4">
      <div class="card h-100">
        <div class="card-header"><h3 class="card-title">{{ t('Found by') }}</h3></div>
        <div class="list-group list-group-flush">
          <div v-for="(label, k) in d.sources" :key="k" class="list-group-item d-flex justify-content-between"><span>{{ t(label) }}</span><strong>{{ n(d.summary.bySource[k] || 0) }}</strong></div>
        </div>
      </div>
    </div>
    <div v-if="d.manyWikis" class="col-lg-4">
      <div class="card h-100">
        <div class="card-header"><h3 class="card-title">{{ t('By wiki') }}</h3></div>
        <div class="list-group list-group-flush">
          <div v-if="!d.summary.byWiki.length" class="list-group-item text-secondary">{{ t('Nothing yet.') }}</div>
          <div v-for="w in d.summary.byWiki" :key="w.wiki" class="list-group-item d-flex justify-content-between"><span>{{ w.wikiText }}</span><span><strong>{{ n(w.count) }}</strong> <span class="text-secondary small">· {{ t('{n} bytes', { n: w.bytes }) }}</span></span></div>
        </div>
      </div>
    </div>
    <div :class="`col-lg-${d.manyWikis ? 4 : 8}`">
      <div class="card h-100">
        <div class="card-header"><h3 class="card-title">{{ t('Top contributors') }}</h3></div>
        <div class="list-group list-group-flush">
          <div v-if="!d.summary.byUser.length" class="list-group-item text-secondary">{{ t('Nothing yet.') }}</div>
          <div v-for="u in d.summary.byUser" :key="u.username" class="list-group-item d-flex justify-content-between"><a :href="`/users/${encodeURIComponent(u.username)}`">{{ u.username }}</a><strong>{{ n(u.count) }}</strong></div>
        </div>
      </div>
    </div>
  </div>

  <div class="card">
    <div class="card-header"><h3 class="card-title">{{ t('Latest') }}</h3></div>
    <div class="table-responsive">
      <table class="table table-vcenter card-table">
        <thead><tr><th>{{ t('Page') }}</th><th>{{ t('User') }}</th><th v-if="d.manyWikis">{{ t('Wiki') }}</th><th>{{ t('Found by') }}</th><th class="text-end">{{ t('Bytes') }}</th><th>{{ t('When') }}</th></tr></thead>
        <tbody>
          <tr v-if="!d.summary.recent.length"><td :colspan="d.manyWikis ? 6 : 5" class="text-secondary">{{ t('No contributions found yet.') }}</td></tr>
          <tr v-for="c in d.summary.recent" :key="c.id">
            <td>{{ c.pageTitle }}<template v-if="c.isNew"> <span class="badge bg-green-lt">{{ t('new') }}</span></template></td>
            <td>{{ c.username || '—' }}</td>
            <td v-if="d.manyWikis" class="text-secondary">{{ c.wikiText }}</td>
            <td><span class="badge bg-secondary-lt">{{ t(d.sources[c.source]) }}</span></td>
            <td class="text-end" :class="{ 'text-danger': c.sizeDiff < 0 }">{{ c.revId ? (c.sizeDiff > 0 ? '+' : '') + n(c.sizeDiff) : '—' }}</td>
            <td class="text-secondary text-nowrap">{{ fdt(c.timestamp) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
  </template>
  </div></div>
</template>
