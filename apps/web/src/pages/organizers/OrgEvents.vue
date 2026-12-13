<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, reactive, ref } from 'vue';
import SpotArt from '@/components/SpotArt.vue';
import ContestCard from '@/pages/home/ContestCard.vue';
import ListFilter, { lfApply, type LfState } from './ListFilter.vue';
import { t, fmt, viewIsTable, setView } from '../admin/kit';

const props = defineProps<{ d: any }>();
const asTable = ref(viewIsTable());
const state = reactive<LfState>({ q: '', picks: {}, sort: '' });
const p = computed<any>(() => props.d.head.profile || {});

const ROLE: Record<string, string> = { organizer: 'Organizer', partner: 'Partners', sponsor: 'Sponsors', supporter: 'Supported by' };
const events = computed<any[]>(() => props.d.events || []);
const roleSet = computed(() => [...new Set(events.value.flatMap((e) => e.roles as string[]))]);
const fields = computed(() => {
  const f = [...(props.d.fields || [])];
  if (roleSet.value.length > 1) f.unshift({ key: 'role', icon: 'id-badge', label: 'Role', all: 'All', opts: roleSet.value.map((r) => [r, t(ROLE[r])]) });
  return f;
});
const lf = (e: any) => ({ ...e.lf, role: '|' + e.roles.join('|') + '|' });
const shownEvents = computed(() => lfApply(events.value, lf, state));
const lfAttrs = (e: any) => Object.fromEntries(Object.entries(lf(e)).map(([k, v]) => [`data-lf-${k}`, String(v)]));
function view(v: 'cards' | 'table') { setView(v); asTable.value = v === 'table'; }
const evHeads = computed(() => [[t('Language'), '', ''], [t('Project'), '', '-'], [t('Event'), '', 'calendar-event'], [t('Source'), '', '-'], [t('Dates'), '', 'calendar'], [t('Participants'), 'text-end', 'users'], [t('Entries'), 'text-end', 'files'], [t('Accepted'), 'text-end', 'circle-check'], [t('Status'), 'text-end', '-']]);
</script>

<template>
<div class="page-body"><div class="container-xl">
  <p v-if="p.description" class="text-secondary z-org-about mb-3">{{ p.description }}</p>
  <h2 class="z-ev-section-head z-sr-head"><span class="z-ev-ico"><i class="ti ti-calendar-event"></i></span><span class="z-ev-ht"><span class="z-ev-title">{{ t('Events') }}<span class="z-ev-count">{{ fmt(events.length) }}</span></span></span><span class="z-ev-rule"></span></h2>
  <div v-if="!events.length" class="card"><div class="empty"><div class="empty-img"><SpotArt kind="contest" /></div><p class="empty-title">{{ t('No public events yet.') }}</p></div></div>
  <template v-else>
  <ListFilter :state="state" :fields="fields" :sorts="[['', 'Newest first'], ['date:asc', 'Oldest first'], ['title:asc', 'Title']]" views :as-table="asTable" :shown="shownEvents.length" @view="view" />
  <div v-if="asTable" class="card">
    <div class="table-responsive"><table class="table table-vcenter card-table z-ed-table" data-sortable>
    <thead><tr><th v-for="[label, cls, ic] in evHeads" :key="label" :class="cls" :data-ic="ic || undefined" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ label }}<i class="ti ti-selector"></i></button></th></tr></thead>
    <tbody id="org-events">
      <tr v-for="e in shownEvents" :key="e.card.id" :class="`st-${e.row.status}`" :data-src="e.row.src" v-bind="lfAttrs(e)" :data-lf-text="e.row.langText + ' ' + e.lf.text">
        <td><template v-if="e.row.lang"><b>{{ e.row.lang.own }}</b><span v-if="e.row.lang.en !== e.row.lang.own" class="d-block text-secondary small fw-normal">{{ e.row.lang.en }}</span></template><template v-else>—</template></td>
        <td class="text-nowrap" :data-v="t(e.row.projLabel)"><span class="z-proj-name z-pc-ink" :style="`--z-proj: ${e.row.projColor}`">{{ t(e.row.projLabel) }}</span></td>
        <td><a :href="e.row.path">{{ e.row.title }}</a></td>
        <td class="text-nowrap" :data-v="e.row.srcOrder" v-html="e.row.srcBadge"></td>
        <td class="text-nowrap text-secondary small" :data-v="e.row.start">{{ e.row.dates }}</td>
        <td class="text-end z-ed-n" :data-v="e.row.participants">{{ fmt(e.row.participants) }}</td>
        <td class="text-end z-ed-n" :data-v="e.row.entries">{{ fmt(e.row.entries) }}</td>
        <td class="text-end z-ed-n text-green" :data-v="e.row.approved">{{ fmt(e.row.approved) }}</td>
        <td class="text-end"><span :class="`badge bg-${e.row.stBadge}-lt`">{{ t(e.row.stLabel) }}</span></td>
      </tr>
    </tbody>
  </table></div></div>
  <div v-else id="org-events" class="row row-cards">
    <div v-for="e in shownEvents" :key="e.card.id" class="col-md-6 col-xl-4" v-bind="lfAttrs(e)"><ContestCard :c="e.card" /></div>
  </div>
  </template>
</div></div>
</template>
