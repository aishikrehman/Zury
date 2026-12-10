<!-- An edition's statistics, its own page (/series/wam/2026/statistics):
     the analysis against the edition before, who came back, advice for the next one, impact and the numbers. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { shell } from '@/lib/shell';
import { submitter } from '@/pages/admin/kit';
import SpotArt from '@/components/SpotArt.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import { t, tn, fmt, fd, digits, userPath } from './srcKit';
import LevelHeader from './parts/LevelHeader.vue';
import Trackers from './parts/Trackers.vue';
import LevelAnalysis from './parts/LevelAnalysis.vue';
import LevelStats from './parts/LevelStats.vue';
import ImpactCard from './parts/ImpactCard.vue';

const props = defineProps<{ v: any }>();
const emit = defineEmits<{ (e: 'reload'): void }>();
const sr = computed(() => props.v.sr);
const ed = computed(() => props.v.edition);
const base = computed(() => `/series/${sr.value.slug}/${ed.value.slug}`);
const tabs = computed<[string, string, string, string?][]>(() => [
  ['overview', 'layout-dashboard', t('Overview')],
  ['statistics', 'chart-bar', t('Statistics'), `${base.value}/statistics`],
  ...(props.v.canRun ? [['settings', 'settings', t('Settings')] as [string, string, string]] : []),
]);
const events = computed<any[]>(() => props.v.events || []);
const wikiName = (db: string) => (props.v.wikiNames && props.v.wikiNames[db]) || db;
const cur = computed(() => ({ startDate: ed.value.startDate, endDate: ed.value.endDate, events: events.value, ...(props.v.totals || {}) }));
const carry = computed(() => props.v.carry);
const pct = computed(() => (carry.value && carry.value.before ? Math.round((carry.value.back / carry.value.before) * 100) : 0));
const tipParams = (a: any) => {
  const p = { ...a.params };
  if (a.wikis) p.wikis = p.wikis.map((w: string) => wikiName(w)).join(', ');
  if (p.n != null) p.n = fmt(p.n);
  if (p.pct != null) p.pct = digits(String(p.pct));
  if (p.days != null) p.days = digits(String(p.days));
  return p;
};
const csrf = computed(() => shell.csrfToken || '');
const onSubmit = submitter(async (r) => { if (r && r.ok !== false) emit('reload'); });
</script>

<template>
<div @submit="onSubmit">
<LevelHeader :crumbs="[[t('Events'), '/events'], [sr.title, `/${sr.slug}`]]" :heading="ed.title" :logo="ed.logoUrl || sr.logoUrl || ''" logo-icon="stack-2" :status="ed.status" :base="base" tab="statistics" :tabs="tabs">
  <span class="badge bg-primary-lt fs-4">{{ digits(ed.identifier || ed.slug) }}</span><span v-if="ed.startDate"><i class="ti ti-calendar"></i>{{ fd(ed.startDate) }}{{ ed.endDate ? ` – ${fd(ed.endDate)}` : '' }}</span><span><i class="ti ti-calendar-event"></i>{{ tn('{n} event', '{n} events', events.length) }}</span>
</LevelHeader>
<div class="page-body">
  <div class="container-xl">
    <div v-if="events.length" class="d-flex justify-content-end gap-2 mb-3">
      <form v-if="v.canRun && v.fountainCount" method="post" :action="`${base}/fountain-sync`"><input type="hidden" name="_csrf" :value="csrf"><button class="btn btn-sm" type="submit"><i class="ti ti-refresh me-1"></i>{{ t('Update all from Fountain') }} ({{ fmt(v.fountainCount) }})</button></form>
      <a class="btn btn-sm" :href="`${base}/report`" target="_blank" rel="noopener"><i class="ti ti-report-analytics me-1"></i>{{ t('Report') }}</a>
    </div>
    <Trackers :trackers="v.trackers || []" />
    <div v-if="!events.length" class="card"><div class="empty">
      <div class="empty-img"><SpotArt kind="contest" /></div>
      <p class="empty-title">{{ t('No events in this edition yet') }}</p>
    </div></div>
    <template v-else>
      <LevelAnalysis :cur="cur" :prev="v.nav.prev" />
      <div v-if="carry && carry.before" class="card mb-3 z-ed-carry"><div class="card-body">
        <div class="d-flex align-items-center gap-2"><i class="ti ti-repeat text-primary fs-2"></i><div><b>{{ fmt(carry.back) }}</b> <span class="text-secondary">{{ t('of {n} from the previous edition came back', { n: fmt(carry.before) }) }}</span> · <a :href="`/${sr.slug}/${v.nav.prev.slug}`">{{ digits(v.nav.prev.identifier || v.nav.prev.slug) }}</a></div></div>
        <div class="z-ks-bar"><i :style="`width: ${pct}%; background: var(--z-brand)`"></i></div>
        <details v-if="carry.backNames && carry.backNames.length" class="z-carry-names"><summary><i class="ti ti-users"></i>{{ t('Who came back') }}</summary><div><a v-for="n in carry.backNames" :key="n" class="z-cmpx-chip" :href="userPath(n)"><UserAvatar class="z-cmpx-av" :name="n" :url="carry.avatars?.[n]" />{{ n }}</a></div></details>
        <form v-if="v.canRun && !['completed', 'archived', 'cancelled'].includes(ed.status)" method="post" :action="`${base}/invite`" class="d-flex flex-wrap gap-2 mt-2" :data-confirm="t('Send a bell notification to the people from the previous edition?')">
          <input type="hidden" name="_csrf" :value="csrf">
          <select class="form-select form-select-sm w-auto" name="who" :aria-label="t('Who')"><option value="participants">{{ t('Participants') }}</option><option value="reviewers">{{ t('Reviewers') }}</option><option value="both">{{ t('Participants and reviewers') }}</option></select>
          <button class="btn btn-sm" type="submit"><i class="ti ti-bell me-1"></i>{{ t('Invite them back') }}</button>
        </form>
      </div></div>
      <div v-if="v.advice" class="card mb-3"><div class="card-header"><h3 class="card-title"><i class="ti ti-bulb me-2 text-yellow"></i>{{ t('For the next edition') }}</h3></div>
        <div v-if="!v.advice.length" class="card-body text-secondary">{{ t('Nothing stands out: it went well.') }}</div>
        <ul v-else class="z-advice"><li v-for="(a, i) in v.advice" :key="i" :class="`is-${a.tone}`"><i :class="`ti ti-${a.icon}`"></i><span>{{ t(a.text, tipParams(a)) }}</span></li></ul>
      </div>
      <ImpactCard :src="`${base}/statistics/impact`" />
      <LevelStats :totals="v.totals" :rows="v.rows || []" :wiki-rows="v.wikiRows || []" :top-people="v.topPeople || []" :row-title="t('Event')" :chart-title="t('Entries per event')" :wiki-name="wikiName" />
    </template>
  </div>
</div>
</div>
</template>
