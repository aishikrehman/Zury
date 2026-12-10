<!-- A level's numbers: surviving articles and number tiles (unless tiles is
     false), entries per row, entries by wiki, top people, by wiki, and the rows' table. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import ZChart from '@/pages/admin/ZChart.vue';
import Survival from './Survival.vue';
import { t, fmt, statusOf, badgeOf } from '../srcKit';

const props = withDefaults(defineProps<{ totals: any; rows: any[]; wikiRows?: any[]; topPeople?: any[]; rowTitle: string; chartTitle: string; tiles?: boolean; wikiName: (db: string) => string }>(), { tiles: true, wikiRows: () => [], topPeople: () => [] });
const TILES = computed(() => [[t('Participants'), props.totals.participants, 'users'], [t('Entries'), props.totals.entries, 'files'], [t('Approved'), props.totals.approved, 'circle-check'], [t('Words accepted'), props.totals.approvedWords, 'align-justified'], [t('Wikis'), (props.totals.wikis || []).length, 'world']] as [string, number, string][]);
// Tracked contributions of the events (only when one of them tracks them).
const CONTRIB = computed(() => { const c = props.totals.contributions; return c ? [[t('Edits'), c.edits, 'edit'], [t('Bytes added'), c.added, 'plus'], [t('New pages'), c.newPages, 'file-plus'], [t('Contributors'), c.contributors, 'user-edit']] as [string, number, string][] : []; });
const chartRows = computed(() => [...props.rows].reverse());
const perRow = computed(() => ({ type: 'bar', horizontal: chartRows.value.length > 6, height: chartRows.value.length > 6 ? Math.max(240, chartRows.value.length * 30 + 60) : 260, legend: true, series: [{ name: t('Entries'), data: chartRows.value.map((r) => r.stats.entries) }, { name: t('Approved'), data: chartRows.value.map((r) => r.stats.approved) }], labels: chartRows.value.map((r) => r.label), colors: ['primary', 'green'] }));
const byWiki = computed(() => ({ type: 'bar', horizontal: true, distributed: true, height: Math.max(160, props.wikiRows.length * 34 + 40), series: [{ name: t('Entries'), data: props.wikiRows.map((w) => w.entries) }], labels: props.wikiRows.map((w) => props.wikiName(w.wiki)), colors: ['blue', 'green', 'orange', 'purple', 'cyan', 'pink', 'yellow', 'teal', 'red', 'indigo', 'lime', 'azure'] }));
</script>

<template>
<template v-if="tiles">
  <Survival :sv="totals.survival" />
  <div class="row row-cards mb-3">
    <div v-for="[label, value, icon] in TILES" :key="icon" class="col-6 col-lg"><div class="card card-sm"><div class="card-body d-flex flex-wrap align-items-center">
      <span class="avatar bg-primary-lt me-3"><i :class="`ti ti-${icon}`"></i></span>
      <div><div class="h2 m-0">{{ fmt(value) }}</div><div class="text-secondary small">{{ label }}</div></div>
    </div></div></div>
  </div>
  <div v-if="CONTRIB.length" class="row row-cards mb-3">
    <div v-for="[label, value, icon] in CONTRIB" :key="icon" class="col-6 col-lg-3"><div class="card card-sm"><div class="card-body d-flex flex-wrap align-items-center">
      <span class="avatar bg-azure-lt me-3"><i :class="`ti ti-${icon}`"></i></span>
      <div><div class="h2 m-0">{{ fmt(value) }}</div><div class="text-secondary small">{{ label }}</div></div>
    </div></div></div>
  </div>
</template>
<div v-if="chartRows.length > 1" class="card mb-3">
  <div class="card-header"><h3 class="card-title">{{ chartTitle }}</h3></div>
  <div class="card-body"><ZChart :spec="perRow" :label="chartTitle" /></div>
</div>
<div v-if="wikiRows.length > 1" class="card mb-3">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-chart-bar me-2"></i>{{ t('Entries by wiki') }}</h3></div>
  <div class="card-body"><ZChart :spec="byWiki" :label="t('Entries by wiki')" /></div>
</div>
<div class="row row-cards mb-3 z-side-pair">
  <div v-if="topPeople.length" class="col-lg-6"><div class="card h-100">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-users me-2"></i>{{ t('Participants, all wikis together') }}</h3></div>
    <div class="table-responsive"><table class="table table-vcenter card-table">
      <thead><tr><th>{{ t('Participant') }}</th><th class="text-end">{{ t('Wikis') }}</th><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ t('Words') }}</th></tr></thead>
      <tbody><tr v-for="p in topPeople" :key="p.username"><td class="z-user-name">{{ p.username }}</td><td class="text-end">{{ fmt(p.wikis) }}</td><td class="text-end">{{ fmt(p.entries) }}</td><td class="text-end text-green">{{ fmt(p.accepted) }}</td><td class="text-end">{{ fmt(p.words) }}</td></tr></tbody>
    </table></div>
  </div></div>
  <div v-if="wikiRows.length" class="col-lg-6"><div class="card h-100">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-world me-2"></i>{{ t('By wiki') }}</h3></div>
    <div class="table-responsive"><table class="table table-vcenter card-table">
      <thead><tr><th>{{ t('Wiki') }}</th><th class="text-end">{{ t('Participants') }}</th><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Approved') }}</th></tr></thead>
      <tbody><tr v-for="w in wikiRows" :key="w.wiki"><td>{{ wikiName(w.wiki) }}</td><td class="text-end">{{ fmt(w.participants) }}</td><td class="text-end">{{ fmt(w.entries) }}</td><td class="text-end">{{ fmt(w.approved) }}</td></tr></tbody>
    </table></div>
  </div></div>
</div>
<div v-if="rows.length" class="card">
  <div class="table-responsive">
    <table class="table table-vcenter card-table">
      <thead><tr><th>{{ rowTitle }}</th><th>{{ t('Wikis') }}</th><th class="text-end">{{ t('Participants') }}</th><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Approved') }}</th><th class="text-end">{{ t('Words') }}</th><th>{{ t('Status') }}</th></tr></thead>
      <tbody>
        <tr v-for="r in rows" :key="r.href">
          <td><a :href="r.href" class="fw-bold">{{ r.label }}</a><div v-if="r.sub" class="text-secondary small">{{ r.sub }}</div></td>
          <td><div class="d-flex flex-wrap gap-1"><span v-for="w in r.stats.wikis" :key="w.wiki" class="badge bg-blue-lt" :title="wikiName(w.wiki)">{{ w.code }}</span></div></td>
          <td class="text-end">{{ fmt(r.stats.participants) }}</td>
          <td class="text-end">{{ fmt(r.stats.entries) }}</td>
          <td class="text-end">{{ fmt(r.stats.approved) }}</td>
          <td class="text-end">{{ fmt(r.stats.approvedWords) }}</td>
          <td><span :class="`badge bg-${badgeOf(r.status)}-lt`">{{ t(statusOf(r.status).label) }}</span></td>
        </tr>
      </tbody>
    </table>
  </div>
</div>
</template>
