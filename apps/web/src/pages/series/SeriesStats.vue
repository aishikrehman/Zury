<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { shell } from '@/lib/shell';
import { submitter } from '@/pages/admin/kit';
import ZChart from '@/pages/admin/ZChart.vue';
import SpotArt from '@/components/SpotArt.vue';
import { t, tn, fmt, digits, userPath } from './srcKit';
import Survival from './parts/Survival.vue';
import Delta from './parts/Delta.vue';
import Trackers from './parts/Trackers.vue';
import SeriesInsights from './parts/SeriesInsights.vue';
import LevelAnalysis from './parts/LevelAnalysis.vue';
import LevelStats from './parts/LevelStats.vue';
import SeriesAbout from './parts/SeriesAbout.vue';

const props = defineProps<{ v: any }>();
const emit = defineEmits<{ (e: 'reload'): void }>();
const sr = computed(() => props.v.series);
const base = computed(() => `/${sr.value.slug}`);
const summary = computed<any[]>(() => props.v.summary || []);
const totals = computed(() => props.v.totals);
const insights = computed(() => props.v.insights);
const wikiName = (db: string) => (props.v.wikiNames && props.v.wikiNames[db]) || db;
const R = computed<Record<string, any>[]>(() => {
  const byId = new Map(summary.value.map((e) => [e.id, e]));
  const trendOf = new Map((insights.value.trend || []).map((x: any) => [x.id, x]));
  const eds = insights.value.chrono.length ? insights.value.chrono.map((c: any) => byId.get(c.id)).filter(Boolean) : [...summary.value].reverse();
  return eds.map((e: any) => {
    const tr: any = trendOf.get(e.id) || {};
    return {
      e, label: digits(e.identifier || e.slug), href: `/${sr.value.slug}/${e.slug}`,
      events: e.events.length, wikis: new Set((e.wikis || []).map((w: any) => w.wiki)).size,
      people: e.participants || 0, entries: e.entries || 0, approved: e.approved || 0, words: e.approvedWords || 0,
      rate: e.entries ? e.approved / e.entries : null,
      fresh: tr.fresh || 0, back: tr.returning || 0, kept: tr.before ? tr.retained / tr.before : null,
    } as Record<string, any>;
  });
});
const pc = (x: number | null) => (x == null ? '—' : fmt(Math.round(x * 100)) + '%');
const first = computed(() => R.value[0]);
const last = computed(() => R.value[R.value.length - 1]);
const grow = (k: string) => (R.value.length > 1 && first.value[k] ? (last.value[k] - first.value[k]) / first.value[k] : null);
const contrib = computed(() => { const c = totals.value.contributions; return c ? [[t('Edits'), c.edits, 'edit'], [t('Bytes added'), c.added, 'plus'], [t('New pages'), c.newPages, 'file-plus'], [t('Contributors'), c.contributors, 'user-edit']] : []; });
const FIGS = computed(() => [[t('Editions'), R.value.length, 'calendar'], [t('Participants'), totals.value.participants, 'users'], [t('Came back'), insights.value.repeaters, 'repeat', insights.value.people ? pc(insights.value.repeaters / insights.value.people) : ''], [t('Entries'), totals.value.entries, 'files'], [t('Accepted'), totals.value.approved, 'circle-check', pc(totals.value.entries ? totals.value.approved / totals.value.entries : null)], [t('Words accepted'), totals.value.approvedWords, 'align-justified'], [t('Wikis'), totals.value.wikis.length, 'world'], ...contrib.value] as [string, number, string, string?][]);
const GROW: [string, string, string][] = [['Participants', 'people', 'users'], ['Entries', 'entries', 'files'], ['Accepted', 'approved', 'circle-check'], ['Words accepted', 'words', 'align-justified']];
const lineSpec = computed(() => ({ type: 'line', steps: true, height: 260, legend: true, series: [{ name: t('Participants'), data: R.value.map((r) => r.people) }, { name: t('Entries'), data: R.value.map((r) => r.entries) }, { name: t('Accepted'), data: R.value.map((r) => r.approved) }], labels: R.value.map((r) => r.label), colors: ['purple', 'primary', 'green'] }));
const peopleSpec = computed(() => ({ type: 'bar', stacked: true, height: 240, legend: true, labels: R.value.map((r) => r.label), series: [{ name: t('New'), data: R.value.map((r) => r.fresh) }, { name: t('Came back'), data: R.value.map((r) => r.back) }], colors: ['blue', 'green'] }));
const wordSpec = computed(() => ({ type: 'bar', height: 240, labels: R.value.map((r) => r.label), series: [{ name: t('Words accepted'), data: R.value.map((r) => r.words) }], colors: ['purple'] }));
const showYears = computed(() => R.value.length > 1 && R.value.some((r) => r.fresh || r.back));
const matrix = computed(() => props.v.wikiMatrix || { wikis: [], cells: {} });
const maxCell = computed(() => Math.max(1, ...Object.values(matrix.value.cells as Record<string, number>)));
const cell = (w: string, r: any) => matrix.value.cells[`${w}|${r.e.id}`] || 0;
const csrf = computed(() => shell.csrfToken || '');
const onSubmit = submitter(async (r) => { if (r && r.ok !== false) emit('reload'); });
</script>

<template>
<div @submit="onSubmit">
<div class="page-body">
  <div class="container-xl z-sec-gap">
    <SeriesAbout :v="v" />
    <form v-if="v.canRun && v.fountainCount" method="post" :action="`/series/${sr.slug}/fountain-sync`" class="d-flex justify-content-end mb-3"><input type="hidden" name="_csrf" :value="csrf"><button class="btn btn-outline-primary" type="submit"><i class="ti ti-refresh me-1"></i>{{ t('Update all from Fountain') }} ({{ fmt(v.fountainCount) }})</button></form>
    <Trackers :trackers="v.trackers || []" />

    <div v-if="!totals.entries && !totals.participants" class="card"><div class="empty">
      <div class="empty-img"><SpotArt kind="contest" /></div>
      <p class="empty-title">{{ t('No numbers yet') }}</p>
    </div></div>
    <template v-else>
      <div class="z-ss-figs mb-3">
        <div v-for="[label, val, icon, sub] in FIGS" :key="icon" class="card card-sm"><div class="card-body"><i :class="`ti ti-${icon}`"></i><b>{{ fmt(val || 0) }}</b><span>{{ label }}<template v-if="sub"> · {{ sub }}</template></span></div></div>
      </div>
      <Survival :sv="totals.survival" />

      <template v-if="R.length > 1">
        <div class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-trending-up me-2"></i>{{ t('Edition over edition') }}</h3>
            <span class="ms-auto small text-secondary">{{ first.label }} → {{ last.label }}</span></div>
          <div class="card-body">
            <div class="z-an-tiles mb-3">
              <template v-for="[label, k, icon] in GROW" :key="k"><div v-if="grow(k) != null" class="z-an-tile"><i :class="`ti ti-${icon}`"></i><div><b>{{ fmt(last[k]) }}</b><Delta :now="last[k]" :was="first[k]" /><span>{{ t(label) }}</span><small>{{ first.label }}: {{ fmt(first[k]) }}</small></div></div></template>
            </div>
            <ZChart tools :spec="lineSpec" :label="t('Edition over edition')" />
            <div v-if="showYears" class="row g-3 mt-1">
              <div class="col-md-6"><div class="small fw-medium mb-1">{{ t('New and returning people') }}</div><ZChart tools :spec="peopleSpec" :label="t('New and returning people')" /></div>
              <div class="col-md-6"><div class="small fw-medium mb-1">{{ t('Words accepted') }}</div><ZChart tools :spec="wordSpec" :label="t('Words accepted')" /></div>
            </div>
          </div>
          <div class="table-responsive"><table class="table table-vcenter card-table z-an-table">
            <thead><tr><th>{{ t('Edition') }}</th><th class="text-end" :title="t('Events')"><i class="ti ti-calendar-event"></i></th><th class="text-end" :title="t('Wikis')"><i class="ti ti-world"></i></th><th class="text-end">{{ t('Participants') }}</th><th class="text-end">{{ t('New') }}</th><th class="text-end">{{ t('Came back') }}</th><th class="text-end" :title="t('Of the edition before, how many took part again')">{{ t('Stayed') }}</th><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ t('Acceptance rate') }}</th><th class="text-end">{{ t('Words') }}</th></tr></thead>
            <tbody>
              <tr v-for="(r, i) in R" :key="r.e.id">
                <td><a class="fw-bold" :href="r.href">{{ r.label }}</a></td>
                <td class="text-end">{{ fmt(r.events) }}</td>
                <td class="text-end">{{ fmt(r.wikis) }}</td>
                <td class="text-end">{{ fmt(r.people) }}<Delta v-if="i" :now="r.people" :was="R[i - 1].people" /></td>
                <td class="text-end">{{ fmt(r.fresh) }}</td>
                <td class="text-end">{{ fmt(r.back) }}</td>
                <td class="text-end">{{ i ? pc(r.kept) : '—' }}</td>
                <td class="text-end">{{ fmt(r.entries) }}<Delta v-if="i" :now="r.entries" :was="R[i - 1].entries" /></td>
                <td class="text-end text-green">{{ fmt(r.approved) }}<Delta v-if="i" :now="r.approved" :was="R[i - 1].approved" /></td>
                <td class="text-end">{{ pc(r.rate) }}</td>
                <td class="text-end">{{ fmt(r.words) }}<Delta v-if="i" :now="r.words" :was="R[i - 1].words" /></td>
              </tr>
            </tbody>
          </table></div>
        </div>

        <SeriesInsights :insights="insights" :show="['trend']" :series-slug="sr.slug" />

        <div v-if="matrix.wikis.length" class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-world me-2"></i>{{ t('Wikis in each edition') }}</h3></div>
          <div class="table-responsive"><table class="table table-vcenter card-table z-ss-matrix">
            <thead><tr><th>{{ t('Wiki') }}</th><th v-for="r in R" :key="r.e.id" class="text-center">{{ r.label }}</th><th class="text-end" :title="t('Editions')"><i class="ti ti-calendar"></i></th></tr></thead>
            <tbody>
              <tr v-for="w in matrix.wikis" :key="w"><td>{{ wikiName(w) }}</td>
                <td v-for="r in R" :key="r.e.id" class="text-center"><span v-if="cell(w, r)" class="z-ss-cell" :style="`--z-heat: ${Math.round(12 + (cell(w, r) / maxCell) * 70)}%`">{{ fmt(cell(w, r)) }}</span><span v-else class="text-secondary">·</span></td>
                <td class="text-end">{{ fmt(R.filter((r) => cell(w, r)).length) }}</td></tr>
            </tbody>
          </table></div>
        </div>

        <div v-if="insights.leaders.length" class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-medal me-2"></i>{{ t('Top contributors across editions') }}</h3></div>
          <div class="table-responsive"><table class="table table-vcenter card-table z-ss-matrix">
            <thead><tr><th class="w-1">#</th><th>{{ t('Participant') }}</th><th v-for="c in insights.chrono" :key="c.id" class="text-center">{{ digits(c.label) }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ t('Words') }}</th></tr></thead>
            <tbody>
              <tr v-for="(p, i) in insights.leaders.slice(0, 15)" :key="p.username"><td class="text-secondary">{{ fmt(Number(i) + 1) }}</td><td><a class="z-user-name" :href="userPath(p.username)">{{ p.username }}</a></td>
                <td v-for="(x, j) in p.per" :key="j" class="text-center"><span v-if="x == null" class="text-secondary">·</span><span v-else :class="`z-ss-dot${x ? '' : ' is-zero'}`">{{ fmt(x) }}</span></td>
                <td class="text-end text-green">{{ fmt(p.accepted) }}</td><td class="text-end">{{ fmt(p.words) }}</td></tr>
            </tbody>
          </table></div>
        </div>

        <LevelAnalysis :eds="summary" />
        <SeriesInsights :insights="insights" :show="['fame']" :series-slug="sr.slug" />
      </template>

      <LevelStats :totals="totals" :rows="v.rows || []" :wiki-rows="v.wikiRows || []" :row-title="t('Edition')" :chart-title="t('Entries per edition')" :tiles="false" :wiki-name="wikiName" />
    </template>
  </div>
</div>
</div>
</template>
