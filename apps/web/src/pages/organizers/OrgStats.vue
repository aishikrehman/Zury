<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import SpotArt from '@/components/SpotArt.vue';
import ZChart from '../admin/ZChart.vue';
import { t, fmt, digits } from '../admin/kit';

const props = defineProps<{ d: any }>();
const pc = (a: number, b: number) => (b ? fmt(Math.round((a / b) * 100)) + '%' : '—');
const Y = computed<any[]>(() => (props.d.years || []).filter((y: any) => y.y));
const statFigs = computed(() => { const T = props.d.totals || {}; return [[t('Events'), T.events, 'calendar-event', ''], [t('Participants'), T.participants, 'users', ''], [t('Entries'), T.entries, 'files', ''], [t('Accepted'), T.approved, 'circle-check', pc(T.approved, T.entries)], [t('Accepted words'), T.words, 'abc', ''], [t('Wikis'), T.wikis, 'world', '']]; });
const yearSpec = computed(() => ({ type: 'line', steps: true, height: 240, legend: true, series: [{ name: t('Participants'), data: Y.value.map((y) => y.people) }, { name: t('Entries'), data: Y.value.map((y) => y.entries) }, { name: t('Accepted'), data: Y.value.map((y) => y.approved) }], labels: Y.value.map((y) => digits(String(y.y))), colors: ['purple', 'primary', 'green'] }));
const yearOf = (e: any) => (e.startDate ? new Date(e.startDate).getUTCFullYear() : 0);
</script>

<template>
<div class="page-body"><div class="container-xl">
  <div v-if="!d.totals.entries && !d.totals.participants" class="card"><div class="empty"><div class="empty-img"><SpotArt kind="contest" /></div><p class="empty-title">{{ t('No numbers yet') }}</p></div></div>
  <template v-else>
  <div class="z-ss-figs mb-3">
    <div v-for="[label, v, icon, sub] in statFigs" :key="icon" class="card card-sm"><div class="card-body"><i :class="`ti ti-${icon}`"></i><b>{{ fmt(v || 0) }}</b><span>{{ label }}<template v-if="sub"> · {{ sub }}</template></span></div></div>
  </div>
  <div v-if="Y.length > 1" class="card mb-3">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-trending-up me-2"></i>{{ t('Year') }}</h3></div>
    <div class="card-body"><ZChart :spec="yearSpec" :label="t('Year')" /></div>
    <div class="table-responsive"><table class="table table-vcenter card-table z-an-table">
      <thead><tr><th>{{ t('Year') }}</th><th class="text-end" :title="t('Events')"><i class="ti ti-calendar-event"></i></th><th class="text-end">{{ t('Participants') }}</th><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ t('Words') }}</th></tr></thead>
      <tbody><tr v-for="y in [...Y].reverse()" :key="y.y"><td class="fw-semibold">{{ digits(String(y.y)) }}</td><td class="text-end">{{ fmt(y.events) }}</td><td class="text-end">{{ fmt(y.people) }}</td><td class="text-end">{{ fmt(y.entries) }}</td><td class="text-end text-green">{{ fmt(y.approved) }}</td><td class="text-end">{{ fmt(y.words) }}</td></tr></tbody>
    </table></div>
  </div>
  <div class="card">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-event me-2"></i>{{ t('Events') }}</h3></div>
    <div class="table-responsive"><table class="table table-vcenter card-table z-an-table" data-sortable>
      <thead><tr><th v-for="[label, cls] in [[t('Event'), ''], [t('Year'), ''], [t('Participants'), 'text-end'], [t('Entries'), 'text-end'], [t('Accepted'), 'text-end'], [t('Words'), 'text-end']]" :key="label" :class="cls" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ label }}<i class="ti ti-selector"></i></button></th></tr></thead>
      <tbody><tr v-for="e in d.events" :key="e.id">
        <td><a :href="e.path || '/contest/' + e.id">{{ e.title }}</a></td>
        <td :data-v="yearOf(e)">{{ yearOf(e) ? digits(String(yearOf(e))) : '—' }}</td>
        <td class="text-end" :data-v="e.people">{{ fmt(e.people) }}</td>
        <td class="text-end" :data-v="e.entries">{{ fmt(e.entries) }}</td>
        <td class="text-end text-green" :data-v="e.approved">{{ fmt(e.approved) }}</td>
        <td class="text-end" :data-v="e.words">{{ fmt(e.words) }}</td>
      </tr></tbody>
    </table></div>
  </div>
  </template>
</div></div>
</template>
