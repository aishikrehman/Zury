<!-- Administration › Overview: the site's figures, the last 30 days'
     activity, events by type and by status, and the wikis with the most entries. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { setTitle } from '@/lib/title';
import AdminHeader from './AdminHeader.vue';
import ErrorPage from './ErrorPage.vue';
import ZChart from './ZChart.vue';
import { useAdmin } from './useAdmin';
import { t, fmt } from './kit';

const { data: d, error, onClick } = useAdmin(() => '/api/admin/overview');
setTitle('Administration — Zury');

const tiles = computed(() => {
  const s = (d.value && d.value.stats) || {};
  return [
    ['hourglass', 'orange', 'Waiting for approval', (d.value && d.value.approvalsTotal) || 0, '/admin'],
    ['player-play', 'green', 'Active', s.active, '/events/active'],
    ['calendar-event', 'blue', 'Events', s.contests, '/admin#events'],
    ['files', 'purple', 'Entries', s.entries, '/admin#events'],
    ['users', 'primary', 'Users', s.users, '/admin/users'],
  ] as [string, string, string, number, string][];
});
const p = computed<any>(() => (d.value && d.value.platform) || {});
const S = computed<Record<string, any>>(() => (d.value && d.value.statuses) || {});
const typeKeys = computed(() => Object.keys(p.value.eventsByType || {}));
const statusKeys = computed(() => Object.keys(p.value.eventsByStatus || {}));
const statusLabel = (k: string) => (k === 'notApproved' ? t('Not approved') : k === 'deleted' ? t('Deleted') : t((S.value[k] || { label: k }).label));
const statusColor = (k: string) => { if (k === 'notApproved') return 'orange'; if (k === 'deleted') return 'red'; const b = (S.value[k] || {}).badge || 'secondary'; return b === 'dark' ? 'gray-500' : b === 'light' ? 'gray-300' : b; };
const wikis = computed(() => Object.entries(p.value.submissionsByWiki || {}) as [string, number][]);
const maxWiki = computed(() => Math.max(1, ...wikis.value.map((w) => w[1])));
const wikiLocal = (w: string) => (d.value && d.value.wikiNames[w]) || w;
const activitySpec = computed(() => ({ type: 'line', height: 260, legend: true, series: [{ name: 'Submissions', data: p.value.submissions.values }, { name: 'New users', data: p.value.signups.values }], labels: p.value.submissions.labels, colors: ['primary', 'green'] }));
const typeSpec = computed(() => ({ type: 'donut', height: 260, series: typeKeys.value.map((k) => p.value.eventsByType[k]), labels: typeKeys.value.map((k) => (d.value.types || {})[k] || k), colors: ['blue', 'green', 'purple', 'orange'], totalLabel: 'Events' }));
const statusSpec = computed(() => ({ type: 'bar', height: 220, distributed: true, series: [{ name: 'Events', data: statusKeys.value.map((k) => p.value.eventsByStatus[k]) }], labels: statusKeys.value.map(statusLabel), colors: statusKeys.value.map(statusColor) }));
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick">
<AdminHeader tab="overview" :pending-count="d.approvalsTotal" />
<div class="page-body">
  <div class="container-xl">
    <div class="row row-cards row-cols-2 row-cols-md-3 row-cols-xl-5 mb-4">
      <div v-for="[icon, color, label, value, href] in tiles" :key="icon" class="col">
        <a :href="href" class="card card-sm card-link h-100">
          <div class="card-body">
            <div class="d-flex align-items-center gap-3">
              <span :class="`bg-${color}-lt avatar`"><i :class="`ti ti-${icon}`"></i></span>
              <div class="min-w-0">
                <div class="h2 mb-0">{{ fmt(value) }}</div>
                <div class="text-secondary text-truncate">{{ t(label) }}</div>
              </div>
            </div>
          </div>
        </a>
      </div>
    </div>
    <div class="row row-cards mb-4">
      <div class="col-lg-8">
        <div class="card">
          <div class="card-header"><h3 class="card-title">{{ t("Activity, last 30 days") }}</h3></div>
          <div class="card-body"><ZChart :spec="activitySpec" :label="t('Submissions and new users per day')" /></div>
        </div>
      </div>
      <div class="col-lg-4">
        <div class="card">
          <div class="card-header"><h3 class="card-title">{{ t("Events by type") }}</h3></div>
          <div class="card-body"><ZChart :spec="typeSpec" :label="t('Events by type')" /></div>
        </div>
      </div>
      <div class="col-lg-6">
        <div class="card">
          <div class="card-header"><h3 class="card-title">{{ t("Events by status") }}</h3></div>
          <div class="card-body"><ZChart :spec="statusSpec" :label="t('Events by status')" /></div>
        </div>
      </div>
      <div class="col-lg-6">
        <div class="card">
          <div class="card-header"><h3 class="card-title">{{ t("Top wikis by submissions") }}</h3></div>
          <div class="card-body">
            <p v-if="!wikis.length" class="text-secondary mb-0">{{ t("No submissions yet.") }}</p>
            <div v-for="[wiki, n] in wikis" :key="wiki" class="mb-3">
              <div class="d-flex mb-1"><span>{{ wikiLocal(wiki) }}</span><span class="ms-auto text-secondary">{{ fmt(n) }}<template v-if="(p.eventsByWiki || {})[wiki]"> · <i class="ti ti-calendar-event"></i> {{ fmt(p.eventsByWiki[wiki]) }}</template></span></div>
              <div class="progress progress-sm"><div class="progress-bar" :style="`width: ${Math.round((n / maxWiki) * 100)}%`"></div></div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="row row-cards">
      <div class="col-12">
        <div class="card">
          <div class="card-header"><h3 class="card-title">{{ t("Zury administration") }}</h3></div>
          <div class="card-body text-secondary">{{ t("Only administrators and superusers can delete events, data and series.") }}</div>
        </div>
      </div>
    </div>
  </div>
</div>
</div>
</template>
