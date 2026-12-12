<!-- My review queue across events: my numbers, a card per event with what is waiting, my target and last 30 days, the
     Patrol room across my events, and finished events folded away. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, nextTick, shallowRef } from 'vue';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import SpotArt from '@/components/SpotArt.vue';
import { drawCharts } from '@/pages/tools/charts';
import ReviewCard from './ReviewCard.vue';
import { toLogin } from './signIn';

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number, v?: Record<string, unknown>) => text.value.tn(one, other, n, v);
const fmt = (n: unknown) => text.value.formatNumber(n);
const R = shallowRef<Record<string, any> | null>(null);
setTitle('Review — Zury');

const FL: Record<string, [string, string, string]> = { deleted: ['Deleted', 'trash', 'red'], redirect: ['Now a redirect', 'arrow-forward-up', 'orange'], moved: ['Moved', 'arrows-right-left', 'blue'], shrunk: ['Much shorter since the decision', 'trending-down', 'yellow'], grew: ['Much improved since it was rejected', 'trending-up', 'green'] };

(async () => {
  try {
    R.value = await api('/api/home/review');
    await nextTick();
    drawCharts();
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) toLogin(); else throw e;
  }
})();

const S = computed(() => R.value!.stats);
const decidedAll = computed(() => S.value.accepted + S.value.rejected + S.value.other);
const pct = (n: number) => (decidedAll.value ? Math.round((n / decidedAll.value) * 100) : 0);
const open = computed(() => (R.value?.events || []).filter((e: any) => e.remaining || !e.finished));
const done = computed(() => (R.value?.events || []).filter((e: any) => !e.remaining && e.finished));
const chartSpec = computed(() => JSON.stringify({ type: 'area', height: 150, series: [{ name: t('Reviews'), data: S.value.perDay.map((d: any) => d.n) }], labels: S.value.perDay.map((d: any) => d.at), colors: ['primary'] }));
const targetPct = (x: any) => (x.given ? Math.round((x.done / x.given) * 100) : 0);
const appealsN = computed(() => (R.value?.appealList || []).reduce((a: number, x: any) => a + x.n, 0));
</script>

<template>
  <div class="page-header d-print-none">
    <div class="container-xl">
      <div class="row g-2 align-items-center">
        <div class="col">
          <div class="page-pretitle">{{ t('Reviewers') }}</div>
          <h1 class="page-title">{{ t('Review') }}</h1>
        </div>
      </div>
    </div>
  </div>
  <div class="page-body"><div class="container-xl" data-live>
    <template v-if="R">
      <div v-if="!R.events.length" class="card">
        <div class="empty">
          <div class="empty-img"><SpotArt kind="people" /></div>
          <p class="empty-title">{{ t('You are not on any reviewers') }}</p>
          <p class="empty-subtitle text-secondary">{{ t('Organizers add reviewers on the People page of their event.') }}</p>
        </div>
      </div>
      <template v-else>
        <div class="z-rv-tiles mb-3">
          <div class="z-rv-tile"><span><i class="ti ti-hourglass"></i>{{ t('Waiting for you') }}</span><b :class="S.waiting ? 'text-primary' : 'text-success'">{{ fmt(S.waiting) }}</b><small>{{ tn('in {n} event', 'in {n} events', R.events.filter((e: any) => e.remaining).length) }}</small></div>
          <div class="z-rv-tile"><span><i class="ti ti-calendar-check"></i>{{ t('Today') }}</span><b>{{ fmt(S.today) }}</b><small>{{ S.streak > 1 ? t('{n} days in a row', { n: fmt(S.streak) }) : t('reviews') }}</small></div>
          <div class="z-rv-tile"><span><i class="ti ti-calendar-week"></i>{{ t('Last 7 days') }}</span><b>{{ fmt(S.week) }}</b><small>{{ t('{n} a day on average', { n: fmt(Math.round((S.week / 7) * 10) / 10) }) }}</small></div>
          <div class="z-rv-tile"><span><i class="ti ti-grid-scan"></i>{{ t('All my reviews') }}</span><b>{{ fmt(decidedAll) }}</b>
            <template v-if="decidedAll">
              <div class="z-stack mt-1" :title="`${t('Accepted')} ${pct(S.accepted)}% · ${t('Not accepted')} ${pct(S.rejected)}%`"><i class="bg-green" :style="`width: ${pct(S.accepted)}%`"></i><i class="bg-red" :style="`width: ${pct(S.rejected)}%`"></i><i class="bg-secondary" :style="`width: ${pct(S.other)}%`"></i></div>
              <small><span class="text-green">✓ {{ fmt(S.accepted) }}</span> · <span class="text-red">✗ {{ fmt(S.rejected) }}</span></small>
            </template>
          </div>
        </div>

        <div v-if="R.held && R.held.length" class="card mb-3 z-rv-held">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-clock-pause me-2"></i>{{ t('Considering') }}</h3><span class="badge z-hold-tag ms-auto">{{ fmt(R.held.length) }}</span></div>
          <div class="list-group list-group-flush">
            <RouterLink v-for="x in R.held" :key="x.id" class="list-group-item list-group-item-action d-flex align-items-center gap-2" :to="`${x.path}/review?entry=${x.id}`">
              <i class="ti ti-clock-pause z-rv-held-i"></i>
              <span class="flex-fill min-w-0"><span class="d-block text-truncate">{{ x.title }}</span><span class="d-block text-truncate small text-secondary">{{ x.eventTitle }}<template v-if="x.until"> · {{ t('until {date}', { date: text.formatDate(x.until) }) }}</template></span></span>
              <i class="ti ti-chevron-right text-secondary"></i>
            </RouterLink>
          </div>
        </div>
        <div v-if="open.length" class="z-rv-grid"><ReviewCard v-for="e in open" :key="e.id" :e="e" /></div>

        <div class="z-rv-pair mt-3">
          <div v-if="R.reviewing && R.reviewing.targets.length" class="card mb-3 z-target">
            <div class="card-header"><h3 class="card-title"><i class="ti ti-target-arrow me-2 text-purple"></i>{{ t('My review target') }}</h3>
              <span class="small text-secondary ms-auto d-flex align-items-center gap-2">
                <span class="z-goal" data-goal :data-today="S.today" :title="t('My daily goal (click to change)')" role="button" tabindex="0" :data-ask="t('Reviews a day:')"><i class="ti ti-flame"></i> <b data-goal-n>{{ fmt(S.today) }}</b>/<span data-goal-of>—</span></span>
                <span :title="t('Reviews in the last 7 days')"><i class="ti ti-gauge"></i> {{ t('{n} a day', { n: fmt(R.reviewing.perDay) }) }}</span>
              </span></div>
            <div class="card-body">
              <RouterLink v-for="x in R.reviewing.targets" :key="x.path" class="z-target-row" :to="`${x.path}/review`">
                <div class="d-flex align-items-baseline gap-2"><span class="text-truncate flex-fill fw-medium">{{ x.title }}</span><span class="small text-nowrap"><b>{{ fmt(x.left) }}</b> <span class="text-secondary">{{ t('of {n} left', { n: fmt(x.given) }) }}</span></span></div>
                <div class="z-target-bar"><span :style="`width: ${targetPct(x)}%`"></span></div>
                <div v-if="x.left && x.need" :class="['small', x.behind ? 'text-orange' : 'text-green']"><i :class="`ti ti-${x.behind ? 'alert-triangle' : 'circle-check'}`"></i> {{ x.behind ? t('Behind: {n} a day needed to finish in time', { n: fmt(x.need) }) : t('On track to finish in time') }}<span class="text-secondary"> · {{ tn('{n} day left', '{n} days left', x.daysLeft) }}</span></div>
                <div v-else-if="x.left && x.days != null" class="small text-secondary"><i class="ti ti-flag"></i> {{ tn('About {n} day at this pace', 'About {n} days at this pace', x.days) }}</div>
                <div v-else-if="!x.left" class="small text-green"><i class="ti ti-circle-check"></i> {{ t('All done') }}</div>
              </RouterLink>
            </div>
          </div>
          <div v-if="S.perDay.some((d: any) => d.n)" class="card">
            <div class="card-header"><h3 class="card-title">{{ t('My reviews, last 30 days') }}</h3></div>
            <div class="card-body py-2">
              <div class="position-relative" :data-chart="chartSpec" role="img" :aria-label="t('My reviews, last 30 days')" style="min-height: 150px"></div>
            </div>
          </div>
        </div>

        <div v-if="R.patrol.length || R.appealList.length" class="card mt-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-shield-search me-2"></i>{{ t('Patrol room') }}</h3><span class="badge bg-red-lt ms-auto">{{ fmt(R.patrol.length + appealsN) }}</span></div>
          <div class="list-group list-group-flush">
            <RouterLink v-for="x in R.appealList" :key="'a' + x.path" class="list-group-item list-group-item-action d-flex align-items-center gap-2" :to="`${x.path}/patrol?show=appeals`"><i class="ti ti-scale text-orange"></i><span class="flex-fill min-w-0 text-truncate">{{ x.eventTitle }}</span><span class="badge bg-orange-lt">{{ tn('{n} appeal', '{n} appeals', x.n) }}</span></RouterLink>
            <RouterLink v-for="x in R.patrol" :key="x.id" class="list-group-item list-group-item-action d-flex align-items-center gap-2" :to="`${x.path}/review?entry=${x.id}`">
              <i :class="`ti ti-${(FL[x.flags[0]] || ['Changed', 'alert-circle', 'secondary'])[1]} text-${(FL[x.flags[0]] || ['Changed', 'alert-circle', 'secondary'])[2]}`"></i>
              <span class="flex-fill min-w-0"><span class="d-block text-truncate">{{ x.title }}</span><span class="d-block text-truncate small text-secondary">{{ x.flags.map((k: string) => t((FL[k] || [k])[0])).join(' · ') }} · {{ x.eventTitle }}</span></span>
            </RouterLink>
          </div>
        </div>

        <details v-if="done.length" class="mt-3 z-rv-done">
          <summary class="text-secondary">{{ tn('{n} finished event', '{n} finished events', done.length) }}</summary>
          <div class="z-rv-grid mt-2"><ReviewCard v-for="e in done" :key="e.id" :e="e" /></div>
        </details>
      </template>
    </template>
  </div></div>
</template>
