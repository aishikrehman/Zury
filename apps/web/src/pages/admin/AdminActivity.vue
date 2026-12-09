<!-- Administration › Activity: the log of who did what, newest first; by kind of action or person, a page at a time.
     Filters work in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { setTitle } from '@/lib/title';
import PillSelect from '@/components/PillSelect.vue';
import AdminHeader from './AdminHeader.vue';
import ErrorPage from './ErrorPage.vue';
import { useAdmin } from './useAdmin';
import { t, fmt } from './kit';
import { text } from '@/lib/shell';

const { data: d, error, go, onClick } = useAdmin((route) => `/api/admin/activity?${new URLSearchParams(route.query as Record<string, string>).toString()}`);
setTitle(`${t('Activity')} — ${t('Administration')} — Zury`);

// What each kind of thing looks like.
const ICON: Record<string, string> = {
  contest: 'calendar-event', event: 'calendar-event', submission: 'file-text', review: 'eye-check', reminder: 'bell', user: 'user', series: 'stack-2',
  edition: 'calendar-stats', session: 'presentation', message: 'mail', site: 'settings', scopeRole: 'shield', assignments: 'arrows-shuffle', rounds: 'list-numbers',
  settings: 'adjustments', fountain: 'droplet', feather: 'feather', appeal: 'message-reply', certificate: 'certificate', team: 'users-group',
};
const kindOf = (a: string) => a.split('.')[0];
const iconOf = (a: string) => ICON[kindOf(a)] || 'point';
// The filter: every kind (submission.…), then each action, with how many.
const options = computed<[string, string][]>(() => {
  const kinds = new Map<string, number>();
  for (const [a, n] of (d.value?.kinds || []) as [string, number][]) kinds.set(kindOf(a) + '.', (kinds.get(kindOf(a) + '.') || 0) + n);
  return [['', t('All activity')] as [string, string],
    ...[...kinds].map(([k, n]) => [k, `${k}… (${fmt(n)})`] as [string, string]),
    ...((d.value?.kinds || []) as [string, number][]).map(([a, n]) => [a, `${a} (${fmt(n)})`] as [string, string])];
});
// A few words from the details: titles, notes, counts.
function gist(x: unknown): string {
  if (x == null) return '';
  if (typeof x !== 'object') return String(x).slice(0, 120);
  return Object.entries(x as Record<string, unknown>).filter(([, v]) => v !== '' && v != null && typeof v !== 'object').slice(0, 3).map(([k, v]) => `${k}: ${String(v).slice(0, 60)}`).join(' · ');
}
const when = (at: string) => text.value.formatDateTime(at);
let typing = 0;
function onWho(e: Event) { const v = (e.target as HTMLInputElement).value.trim(); clearTimeout(typing); typing = window.setTimeout(() => go({ action: d.value.action, who: v }), 350); }
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick">
<AdminHeader tab="activity">
  <div class="card">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-history me-2"></i>{{ t('Activity') }} <span class="badge bg-blue-lt ms-1">{{ fmt(d.total) }}</span></h3></div>
    <div class="card-body border-bottom py-2 d-flex flex-wrap gap-2">
      <div class="input-icon flex-fill" style="min-width: 12rem"><span class="input-icon-addon"><i class="ti ti-user-search"></i></span><input class="form-control" type="search" :value="d.who" :placeholder="t('Person')" :aria-label="t('Person')" autocomplete="off" @input="onWho"></div>
      <PillSelect icon="filter" :title="t('Activity')" :value="d.action" :options="options" :on="!!d.action" @change="(v) => go({ action: v, who: d.who })" />
      <button v-if="d.action || d.who" type="button" class="btn btn-icon btn-ghost-danger" :title="t('Reset filters')" :aria-label="t('Reset filters')" @click="go({})"><i class="ti ti-filter-off"></i></button>
    </div>
    <div class="list-group list-group-flush z-activity">
      <div v-for="r in d.list" :key="r.id" class="list-group-item d-flex gap-3 align-items-start">
        <span class="z-activity-ic"><i :class="`ti ti-${iconOf(r.action)}`"></i></span>
        <div class="min-w-0 flex-fill">
          <div class="d-flex flex-wrap align-items-baseline gap-2">
            <code class="z-activity-act" role="button" :title="t('Only this')" @click="go({ action: r.action, who: d.who })">{{ r.action }}</code>
            <a v-if="r.contest" :href="r.contest.path" class="text-truncate fw-medium">{{ r.contest.title }}</a>
            <span v-else-if="r.entityId" class="text-secondary small">{{ r.entityType }} #{{ r.entityId }}</span>
          </div>
          <div v-if="gist(r.details)" class="small text-secondary text-truncate">{{ gist(r.details) }}</div>
        </div>
        <div class="text-end small text-nowrap">
          <a v-if="r.actor" :href="`/users/${encodeURIComponent(r.actor.username)}`" class="d-block">{{ r.actor.username }}</a>
          <span v-else class="d-block text-secondary">{{ t('Zury') }}</span>
          <span class="text-secondary">{{ when(r.at) }}</span>
        </div>
      </div>
      <div v-if="!d.list.length" class="list-group-item text-secondary text-center py-4">{{ t('Nothing matches these filters') }}</div>
    </div>
    <div v-if="d.pages > 1" class="card-footer d-flex align-items-center"><span class="text-secondary">{{ t('Page {page} of {pages}', { page: fmt(d.page), pages: fmt(d.pages) }) }}</span>
      <div class="ms-auto btn-list">
        <button v-if="d.page > 1" type="button" class="btn btn-sm" @click="go({ action: d.action, who: d.who, page: d.page - 1 })">{{ t('Previous') }}</button>
        <button v-if="d.page < d.pages" type="button" class="btn btn-sm" @click="go({ action: d.action, who: d.who, page: d.page + 1 })">{{ t('Next') }}</button>
      </div>
    </div>
  </div>
</AdminHeader>
</div>
</template>
