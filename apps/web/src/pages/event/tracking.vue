<!-- An event's contributions found on the wikis: what is counted,
     when it was last checked (and Check now for organizers), the totals, found by, by wiki, every contributor ranked (sortable, a page at a time)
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
const tiles = computed(() => (d.value ? [['Contributions', d.value.summary.total, 'edit'], ['New pages', d.value.summary.newPages, 'file-plus'], ['Bytes added', d.value.summary.added ?? d.value.summary.bytes, 'plus'], ['Contributors', d.value.summary.contributors, 'users']] as [string, number, string][] : []));
const csvUrl = computed(() => apiFor(props.event as any, '/tracking/contributions.csv'));

// The whole ranking, a page at a time: sorted by a column (again: the other way), searched by name, one wiki or all.
const rk = ref<any | null>(null);
const rq = ref({ sort: 'edits', dir: 'desc', page: 1, q: '', wiki: '' });
const COLS: [string, string][] = [['edits', 'Edits'], ['added', 'Bytes added'], ['net', 'Net bytes'], ['newPages', 'New pages']];
let asked = 0;
async function loadRanking() {
  const mine = ++asked;
  const qs = new URLSearchParams(Object.entries(rq.value).filter(([, v]) => v !== '' && v !== 1).map(([k, v]) => [k, String(v)]));
  try { const r = await api(apiFor(props.event as any, `/org/tracking/people${qs.toString() ? '?' + qs : ''}`)); if (mine === asked) rk.value = r; } catch { /* the list stays as it was */ }
}
function sortBy(k: string) {
  rq.value = { ...rq.value, sort: k, dir: rq.value.sort === k ? (rq.value.dir === 'desc' ? 'asc' : 'desc') : k === 'username' ? 'asc' : 'desc', page: 1 };
  void loadRanking();
}
const go = (page: number) => { rq.value = { ...rq.value, page }; void loadRanking(); };
let typing: ReturnType<typeof setTimeout> | undefined;
const searched = () => { clearTimeout(typing); typing = setTimeout(() => { rq.value = { ...rq.value, page: 1 }; void loadRanking(); }, 300); };
const pickWiki = () => { rq.value = { ...rq.value, page: 1 }; void loadRanking(); };
const sortIcon = (k: string) => (rq.value.sort === k ? (rq.value.dir === 'desc' ? 'ti-sort-descending' : 'ti-sort-ascending') : 'ti-arrows-sort');
const span = computed(() => (rk.value && rk.value.total ? { a: (rk.value.page - 1) * rk.value.per + 1, b: Math.min(rk.value.total, rk.value.page * rk.value.per), n: rk.value.total } : null));
const showWikis = computed(() => !!(d.value && d.value.manyWikis && !rq.value.wiki));

async function load() {
  try { d.value = await api(apiFor(props.event as any, '/org/tracking')); } catch (e) { failed.value = e instanceof ApiError ? e.message : 'Could not load.'; }
  void loadRanking();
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
        <div class="text-secondary small mt-1">{{ t('Last checked') }}: {{ d.trackedAt ? fdt(d.trackedAt) : t('never') }}</div>
      </div>
      <a v-if="d.canDownload && d.summary.total" class="btn" :href="csvUrl" download><i class="ti ti-download me-1"></i>{{ t('Download (CSV)') }}</a>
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
    <div :class="d.manyWikis ? 'col-lg-6' : 'col-12'">
      <div class="card h-100">
        <div class="card-header"><h3 class="card-title">{{ t('Found by') }}</h3></div>
        <div class="list-group list-group-flush">
          <div v-for="(label, k) in d.sources" :key="k" class="list-group-item d-flex justify-content-between"><span>{{ t(label) }}</span><strong>{{ n(d.summary.bySource[k] || 0) }}</strong></div>
        </div>
      </div>
    </div>
    <div v-if="d.manyWikis" class="col-lg-6">
      <div class="card h-100">
        <div class="card-header"><h3 class="card-title">{{ t('By wiki') }}</h3></div>
        <div class="list-group list-group-flush">
          <div v-if="!d.summary.byWiki.length" class="list-group-item text-secondary">{{ t('Nothing yet.') }}</div>
          <div v-for="w in d.summary.byWiki" :key="w.wiki" class="list-group-item d-flex justify-content-between"><span>{{ w.wikiText }}</span><span><strong>{{ n(w.count) }}</strong> <span class="text-secondary small">· {{ t('{n} bytes', { n: w.bytes }) }}</span></span></div>
        </div>
      </div>
    </div>
  </div>

  <div class="card mb-3">
    <div class="card-header flex-wrap gap-2">
      <h3 class="card-title me-auto"><i class="ti ti-trophy me-2"></i>{{ t('Contributors') }}<span v-if="rk" class="badge bg-secondary-lt ms-2">{{ n(rk.total) }}</span></h3>
      <div class="input-icon"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input v-model="rq.q" class="form-control form-control-sm" type="search" enterkeyhint="search" autocomplete="off" :placeholder="t('Find a person')" :aria-label="t('Find a person')" @input="searched"></div>
      <select v-if="d.manyWikis && d.summary.byWiki.length > 1" v-model="rq.wiki" class="form-select form-select-sm w-auto" :aria-label="t('Wiki')" @change="pickWiki">
        <option value="">{{ t('All wikis') }}</option>
        <option v-for="w in d.summary.byWiki" :key="w.wiki" :value="w.wiki">{{ w.wikiText }}</option>
      </select>
    </div>
    <div class="table-responsive">
      <table class="table table-vcenter card-table">
        <thead><tr>
          <th class="w-1">{{ t('Rank') }}</th>
          <th><button type="button" class="btn btn-link p-0 text-reset text-uppercase small fw-bold text-nowrap" @click="sortBy('username')">{{ t('User') }}<i class="ti ms-1" :class="sortIcon('username')"></i></button></th>
          <th v-for="[k, label] in COLS" :key="k" class="text-end"><button type="button" class="btn btn-link p-0 text-reset text-uppercase small fw-bold text-nowrap" :aria-sort="rq.sort === k ? (rq.dir === 'desc' ? 'descending' : 'ascending') : undefined" @click="sortBy(k)">{{ t(label) }}<i class="ti ms-1" :class="sortIcon(k)"></i></button></th>
          <th v-if="showWikis" class="text-end">{{ t('Wikis') }}</th>
        </tr></thead>
        <tbody>
          <tr v-if="rk && !rk.rows.length"><td :colspan="showWikis ? 7 : 6" class="text-secondary">{{ rq.q ? t('No matches') : t('Nothing yet.') }}</td></tr>
          <tr v-for="u in rk ? rk.rows : []" :key="u.username">
            <td class="text-secondary">{{ n(u.place) }}</td>
            <td><a :href="`/users/${encodeURIComponent(u.username)}`">{{ u.username }}</a></td>
            <td class="text-end fw-bold">{{ n(u.edits) }}</td>
            <td class="text-end">{{ n(u.added) }}</td>
            <td class="text-end" :class="{ 'text-danger': u.net < 0 }">{{ (u.net > 0 ? '+' : '') + n(u.net) }}</td>
            <td class="text-end">{{ n(u.newPages) }}</td>
            <td v-if="showWikis" class="text-end">{{ n(u.wikis) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <div v-if="span && rk.total > rk.per" class="card-footer d-flex flex-wrap align-items-center gap-2">
      <span class="text-secondary me-auto">{{ t('{a}–{b} of {n}', { a: n(span.a), b: n(span.b), n: n(span.n) }) }}</span>
      <button type="button" class="btn btn-sm" :disabled="rk.page <= 1" @click="go(rk.page - 1)"><i class="ti ti-chevron-left me-1"></i>{{ t('Previous') }}</button>
      <button type="button" class="btn btn-sm" :disabled="span.b >= rk.total" @click="go(rk.page + 1)">{{ t('Next') }}<i class="ti ti-chevron-right ms-1"></i></button>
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
