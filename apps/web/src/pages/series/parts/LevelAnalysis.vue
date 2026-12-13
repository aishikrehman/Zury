<!-- Analysis for an edition or a series. Editions often run for
     different lengths, so they are compared per day: a running edition counts the days so far. Either cur (this
     edition) with prev (the one before), or eds (a series' editions, any order). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import ZChart from '@/pages/admin/ZChart.vue';
import { t, tn, fmt, digits } from '../srcKit';
import Delta from './Delta.vue';

const props = defineProps<{ cur?: any; prev?: any; eds?: any[] }>();
const DAY = 86400000;
const daysOf = (o: any): number | null => {
  if (!o) return null;
  const evs = o.events || [];
  const starts = (o.startDate ? [o.startDate] : evs.map((e: any) => e.startDate)).filter(Boolean).map((d: any) => +new Date(d));
  const ends = (o.endDate ? [o.endDate] : evs.map((e: any) => e.endDate)).filter(Boolean).map((d: any) => +new Date(d));
  if (!starts.length || !ends.length) return null;
  const a = Math.min(...starts); const b = Math.min(Math.max(...ends), Date.now());
  if (b <= a) return null;
  return Math.max(1, Math.round((b - a) / DAY) + 1);
};
const running = (o: any) => { const ends = (o.endDate ? [o.endDate] : (o.events || []).map((e: any) => e.endDate)).filter(Boolean).map((d: any) => +new Date(d)); return ends.length > 0 && Math.max(...ends) > Date.now(); };
const M = (o: any) => {
  const d = daysOf(o); const e = o.entries || 0; const a = o.approved || 0; const w = o.approvedWords || 0; const p = o.participants || 0;
  return { days: d, running: running(o), entries: e, approved: a, words: w, people: p, ePD: d ? e / d : null, aPD: d ? a / d : null, wPD: d ? w / d : null, rate: e ? a / e : null, wPP: p ? w / p : null, ePP: p ? e / p : null } as Record<string, any>;
};
const f1 = (v: number | null) => (v == null ? '—' : fmt(v >= 100 ? Math.round(v) : Math.round(v * 10) / 10));
const pc = (v: number | null) => (v == null ? '—' : fmt(Math.round(v * 100)) + '%');

const C = computed(() => (props.cur ? M(props.cur) : null));
const P = computed(() => (props.prev ? M(props.prev) : null));
const curTiles = computed(() => {
  if (!C.value) return [];
  const c = C.value; const p = P.value;
  return ([['Entries per day', c.ePD, p && p.ePD, 'files'], ['Accepted per day', c.aPD, p && p.aPD, 'circle-check'], ['Words per day', c.wPD, p && p.wPD, 'align-justified'], ['Acceptance rate', c.rate, p && p.rate, 'percentage', true], ['Entries per participant', c.ePP, p && p.ePP, 'user'], ['Words per participant', c.wPP, p && p.wPP, 'user-edit']] as [string, number | null, number | null, string, boolean?][])
    .filter(([, v, was]) => !(v == null && was == null));
});

const rowsA = computed(() => {
  if (!props.eds || props.eds.length < 2) return [];
  const list = props.eds.map((e) => ({ e, m: M(e) })).filter((r) => r.m.entries || r.m.days);
  if (list.length < 2) return [];
  const whenOf = (e: any) => +new Date(e.startDate || (e.events || []).map((x: any) => x.startDate).filter(Boolean).sort()[0] || 0);
  return list.sort((x, y) => whenOf(x.e) - whenOf(y.e));
});
const all = computed(() => rowsA.value.reduce((s, r) => { s.days += r.m.days || 0; s.e += r.m.entries; s.a += r.m.approved; s.w += r.m.words; return s; }, { days: 0, e: 0, a: 0, w: 0 }));
const best = (k: string) => rowsA.value.reduce<any>((b, r) => (r.m[k] != null && (!b || r.m[k] > b.m[k]) ? r : b), null);
const bE = computed(() => best('ePD')); const bW = computed(() => best('wPD')); const bR = computed(() => best('rate'));
const edLabel = (e: any) => digits(e.identifier || e.slug);
const spec = computed(() => ({ type: 'bar', height: 240, legend: true, series: [{ name: t('Entries per day'), data: rowsA.value.map((r) => (r.m.ePD == null ? 0 : Math.round(r.m.ePD * 10) / 10)) }, { name: t('Accepted per day'), data: rowsA.value.map((r) => (r.m.aPD == null ? 0 : Math.round(r.m.aPD * 10) / 10)) }], labels: rowsA.value.map((r) => r.e.identifier || r.e.slug), colors: ['primary', 'green'] }));
const cols = ['ePD', 'aPD', 'wPD'];
</script>

<template>
<div v-if="C" class="card mb-3 z-an" id="ed-stats">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-chart-dots me-2"></i>{{ t('Analysis') }}</h3>
    <span v-if="C.days" class="ms-auto small text-secondary"><i class="ti ti-calendar me-1"></i>{{ tn('{n} day', '{n} days', C.days) }}{{ C.running ? ' · ' + t('so far') : '' }}</span></div>
  <div class="card-body">
    <div class="z-an-tiles">
      <div v-for="[label, val, was, icon, isPc] in curTiles" :key="label" class="z-an-tile"><i :class="`ti ti-${icon}`"></i><div><b>{{ isPc ? pc(val) : f1(val) }}</b><Delta v-if="P" :now="val" :was="was" /><span>{{ t(label) }}</span><small v-if="P">{{ t('Previous edition') }}: {{ isPc ? pc(was) : f1(was) }}</small></div></div>
    </div>
    <p v-if="P && P.days && C.days && P.days !== C.days" class="small text-secondary mt-3 mb-0"><i class="ti ti-info-circle me-1"></i>{{ t('The previous edition ran {a} days, this one {b}; the figures are per day so the two compare fairly.', { a: fmt(P.days), b: fmt(C.days) }) }}</p>
  </div>
</div>

<div v-if="rowsA.length > 1" class="card mb-3 z-an">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-chart-dots me-2"></i>{{ t('Editions side by side, per day') }}</h3></div>
  <div class="card-body">
    <div class="z-an-tiles">
      <div class="z-an-tile"><i class="ti ti-calendar"></i><div><b>{{ fmt(all.days) }}</b><span>{{ t('Days in all') }}</span></div></div>
      <div class="z-an-tile"><i class="ti ti-files"></i><div><b>{{ f1(all.days ? all.e / all.days : null) }}</b><span>{{ t('Entries per day') }}</span><small>{{ t('All editions') }}</small></div></div>
      <div class="z-an-tile"><i class="ti ti-percentage"></i><div><b>{{ pc(all.e ? all.a / all.e : null) }}</b><span>{{ t('Acceptance rate') }}</span><small>{{ t('All editions') }}</small></div></div>
      <div v-if="bE" class="z-an-tile"><i class="ti ti-flame"></i><div><b>{{ edLabel(bE.e) }}</b><span>{{ t('Busiest per day') }}</span><small>{{ f1(bE.m.ePD) }} · {{ t('Entries per day') }}</small></div></div>
      <div v-if="bW && bW.m.wPD" class="z-an-tile"><i class="ti ti-align-justified"></i><div><b>{{ edLabel(bW.e) }}</b><span>{{ t('Most words per day') }}</span><small>{{ f1(bW.m.wPD) }}</small></div></div>
      <div v-if="bR" class="z-an-tile"><i class="ti ti-circle-check"></i><div><b>{{ edLabel(bR.e) }}</b><span>{{ t('Highest acceptance') }}</span><small>{{ pc(bR.m.rate) }}</small></div></div>
    </div>
    <div class="mt-3"><ZChart tools :spec="spec" :label="t('Editions side by side, per day')" /></div>
  </div>
  <div class="table-responsive"><table class="table table-vcenter card-table z-an-table">
    <thead><tr><th>{{ t('Edition') }}</th><th class="text-end">{{ t('Days') }}</th><th class="text-end">{{ t('Participants') }}</th><th class="text-end">{{ t('Entries per day') }}</th><th class="text-end">{{ t('Accepted per day') }}</th><th class="text-end">{{ t('Words per day') }}</th><th class="text-end">{{ t('Acceptance rate') }}</th><th class="text-end">{{ t('Words per participant') }}</th></tr></thead>
    <tbody>
      <tr v-for="(r, i) in rowsA" :key="r.e.id">
        <td><b>{{ edLabel(r.e) }}</b><template v-if="r.m.running"> <span class="badge bg-green-lt">{{ t('so far') }}</span></template></td>
        <td class="text-end">{{ r.m.days ? fmt(r.m.days) : '—' }}</td>
        <td class="text-end">{{ fmt(r.m.people) }}<Delta v-if="i" :now="r.m.people" :was="rowsA[i - 1].m.people" /></td>
        <td v-for="k in cols" :key="k" class="text-end">{{ f1(r.m[k]) }}<Delta v-if="i" :now="r.m[k]" :was="rowsA[i - 1].m[k]" /></td>
        <td class="text-end">{{ pc(r.m.rate) }}</td>
        <td class="text-end">{{ f1(r.m.wPP) }}</td>
      </tr>
    </tbody>
  </table></div>
</div>
</template>
