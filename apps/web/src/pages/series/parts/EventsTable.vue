<!-- Events as a table: language (its own name and English), project, event,
     source, dates, numbers, status. Each heading's data-ic is its icon when the table turns into cards on a phone. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { text, zone } from '@/lib/shell';
import { t, fmt, srcKinds, evSync, evSrcBadge, lfEv, statusOf, badgeOf, PROJECT_LABELS } from '../srcKit';

const props = defineProps<{ events: any[]; listId: string; wikiName: (db: string) => string }>();
const SRC = srcKinds();
const stat = (c: any) => c.stats || {};
const hasWords = computed(() => props.events.some((c) => stat(c).approvedWords));
function langOf(db: string) {
  const code = String(db || '').replace(/(wiki|wikisource|wiktionary|wikibooks|wikiquote|wikivoyage|wikinews|wikiversity)$/, '').replace(/_/g, '-');
  if (!code || ['commons', 'wikidata', 'meta', 'species'].includes(code)) return null;
  const nm = (l: string) => { try { return new Intl.DisplayNames([l], { type: 'language' }).of(code) || code; } catch { return code; } };
  return { code, own: nm(code), en: nm('en') };
}
const sh = (d: unknown, tz: string) => new Date(d as string).toLocaleDateString(text.value.lang.locale || 'en', { day: 'numeric', month: 'short', timeZone: zone() || tz || 'UTC' });
const rows = computed(() => props.events.map((c) => {
  const sync = evSync(c);
  const L = langOf(c.primaryWiki);
  const P = c.proj || { key: 'wikimedia', color: '#595959' };
  const lf = lfEv(c, props.wikiName);
  lf['data-lf-text'] = [L && L.own, L && L.en, L && L.code, PROJECT_LABELS[P.key] || P.key].filter(Boolean).join(' ').toLowerCase() + ' ' + lf['data-lf-text'];
  const SK = SRC.findIndex(([k]) => k === sync.kind);
  return { c, sync, L, P, lf, SK, R: stat(c) };
}));
</script>

<template>
<div class="card">

  <div class="table-responsive"><table class="table table-vcenter card-table z-ed-table" data-sortable>
  <thead><tr>
    <th class="" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Language') }}<i class="ti ti-selector"></i></button></th>
    <th class="" data-ic="-" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Project') }}<i class="ti ti-selector"></i></button></th>
    <th class="" data-ic="calendar-event" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Event') }}<i class="ti ti-selector"></i></button></th>
    <th class="" data-ic="-" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Source') }}<i class="ti ti-selector"></i></button></th>
    <th class="" data-ic="calendar" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Dates') }}<i class="ti ti-selector"></i></button></th>
    <th class="text-end" data-ic="users" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Participants') }}<i class="ti ti-selector"></i></button></th>
    <th class="text-end" data-ic="files" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Entries') }}<i class="ti ti-selector"></i></button></th>
    <th class="text-end" data-ic="circle-check" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Accepted') }}<i class="ti ti-selector"></i></button></th>
    <th v-if="hasWords" class="text-end" data-ic="abc" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Words') }}<i class="ti ti-selector"></i></button></th>
    <th class="text-end" data-ic="-" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Status') }}<i class="ti ti-selector"></i></button></th>
  </tr></thead>
  <tbody :id="listId">
    <tr v-for="r in rows" :key="r.c.id" :class="`st-${r.c.status}`" :data-src="r.sync.kind" v-bind="r.lf">
      <td><template v-if="r.L"><b>{{ r.L.own }}</b><span v-if="r.L.en !== r.L.own" class="d-block text-secondary small fw-normal">{{ r.L.en }}</span></template><template v-else>—</template></td>
      <td class="text-nowrap" :data-v="t(PROJECT_LABELS[r.P.key] || r.P.key)"><span class="z-proj-name z-pc-ink" :style="`--z-proj: ${r.P.color}`">{{ t(PROJECT_LABELS[r.P.key] || r.P.key) }}</span></td>
      <td><a :href="r.c.path">{{ r.c.title }}</a></td>
      <td class="text-nowrap" :data-v="`${r.SK}${r.sync.site}`" v-html="evSrcBadge(r.c, true)"></td>
      <td class="text-nowrap text-secondary small" :data-v="r.c.startDate ? new Date(r.c.startDate).getTime() : 0">{{ r.c.startDate ? sh(r.c.startDate, r.c.timezone) : '' }}{{ r.c.endDate ? ' – ' + sh(r.c.endDate, r.c.timezone) : '' }}</td>
      <td class="text-end z-ed-n" :data-v="r.R.participants || 0">{{ fmt(r.R.participants || 0) }}</td>
      <td class="text-end z-ed-n" :data-v="r.R.entries || 0">{{ fmt(r.R.entries || 0) }}</td>
      <td class="text-end z-ed-n text-green" :data-v="r.R.approved || 0">{{ fmt(r.R.approved || 0) }}</td>
      <td v-if="hasWords" class="text-end z-ed-n" :data-v="r.R.approvedWords || 0">{{ fmt(r.R.approvedWords || 0) }}</td>
      <td class="text-end"><span :class="`badge bg-${badgeOf(r.c.status)}-lt`">{{ t(statusOf(r.c.status).label) }}</span></td>
    </tr>
  </tbody>
</table></div></div>
</template>
