<!-- Across a series' editions: newcomers and returning people per
     edition, the hall of fame, the all-time leaderboard; show picks which. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { t, tn, fmt, digits } from '../srcKit';

const props = defineProps<{ insights: any; show: string[]; seriesSlug: string }>();
const tr = computed<any[]>(() => (props.insights.trend || []).filter((x: any) => x.total));
const max = computed(() => Math.max(...tr.value.map((x) => x.total), 1));
const pct = (x: any) => (x.total ? Math.round((x.returning / x.total) * 100) : 0);
</script>

<template>
<div v-if="show.includes('trend') && tr.length > 1" class="card mb-3">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-users-plus me-2"></i>{{ t('New and returning participants') }}</h3>
    <div class="card-actions z-legend"><span><i class="is-new"></i>{{ t('New') }}</span><span><i class="is-back"></i>{{ t('Came back') }}</span></div>
  </div>
  <div class="card-body">
    <div class="z-trend">
      <div v-for="x in tr" :key="x.id" class="z-trend-row">
        <span class="z-trend-label" :title="x.label">{{ digits(x.label) }}</span>
        <span class="z-trend-bar" :style="`width: ${Math.max(4, Math.round((x.total / max) * 100))}%`"><i class="is-back" :style="`flex: ${x.returning}`"></i><i class="is-new" :style="`flex: ${x.fresh}`"></i></span>
        <span class="z-trend-num"><b>{{ fmt(x.total) }}</b> <small class="text-secondary">{{ t('{n}% came back', { n: fmt(pct(x)) }) }}</small></span>
      </div>
    </div>
  </div>
</div>

<div v-if="show.includes('fame') && insights.fame.length" class="card mb-3">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-trophy me-2"></i>{{ t('Hall of fame') }}</h3></div>
  <div class="z-fame">
    <div v-for="f in insights.fame" :key="f.slug" class="z-fame-ed">
      <a class="z-fame-title" :href="`/${seriesSlug}/${f.slug}`">{{ digits(f.label) }}</a>
      <ol class="z-fame-list">
        <li v-for="(p, i) in f.top" :key="p.username" :class="`is-${Number(i) + 1}`"><span class="z-medal">{{ fmt(Number(i) + 1) }}</span><span class="z-user-name">{{ p.username }}</span><small class="text-secondary ms-auto">{{ p.words ? t('{n} words', { n: fmt(p.words) }) : tn('{n} accepted', '{n} accepted', p.accepted) }}</small></li>
      </ol>
    </div>
  </div>
</div>

<div v-if="show.includes('leaders') && insights.leaders.length" class="card mb-3">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-medal me-2"></i>{{ t('All editions together') }}</h3></div>
  <div class="table-responsive"><table class="table table-vcenter card-table z-sortable">
    <thead><tr><th class="w-1">#</th><th>{{ t('Participant') }}</th><th class="text-end">{{ t('Editions') }}</th><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ t('Words') }}</th></tr></thead>
    <tbody><tr v-for="(p, i) in insights.leaders" :key="p.username"><td class="text-secondary">{{ fmt(Number(i) + 1) }}</td><td class="z-user-name">{{ p.username }}</td><td class="text-end">{{ fmt(p.editions) }}</td><td class="text-end">{{ fmt(p.entries) }}</td><td class="text-end text-green">{{ fmt(p.accepted) }}</td><td class="text-end">{{ fmt(p.words) }}</td></tr></tbody>
  </table></div>
</div>
</template>
