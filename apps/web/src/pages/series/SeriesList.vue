<!-- Every series (/series): cards or a table, with a filter bar. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { api } from '@/lib/api';
import { setTitle } from '@/lib/title';
import SpotArt from '@/components/SpotArt.vue';
import { t, tn, fmt, digits, asTable } from './srcKit';
import ListFilter from './parts/ListFilter.vue';

const d = ref<any>(null);
const table = ref(asTable() || new URLSearchParams(location.search).get('view') === 'table');
onMounted(async () => {
  setTitle(`${t('Series')} — Zury`);
  d.value = await api('/api/series-list');
});
const list = computed<any[]>(() => (d.value ? d.value.list : []));
const allOrgs = computed(() => [...new Set(list.value.flatMap((sr) => sr.orgs as string[]))].sort());
const fields = computed(() => (allOrgs.value.length > 1 ? [{ key: 'org', icon: 'users-group', label: 'Organizers', all: 'All organizers', opts: allOrgs.value.map((n) => [n, n] as [string, string]) }] : []));
const SORTS: [string, string][] = [['', 'Sort'], ['entries:desc', 'Most entries'], ['title:asc', 'Title']];
const lf = (sr: any) => ({ 'data-lf-text': [sr.title, sr.shortDescription || '', ...sr.orgs].join(' ').toLowerCase(), 'data-lf-org': `|${sr.orgs.join('|')}|`, 'data-lf-title': sr.title.toLowerCase(), 'data-lf-entries': sr.entries || 0 });
const hidden = (sr: any) => d.value.manager && (sr.status === 'draft' || sr.visibility !== 'public');
const hiddenLabel = (sr: any) => t(sr.status === 'draft' ? 'Draft' : sr.visibility === 'private' ? 'Members only' : 'Link only');
const stateLabel = (s: string) => t(s === 'active' ? 'Running' : s === 'upcoming' ? 'Upcoming' : s === 'draft' ? 'Draft' : 'Completed');
const COLS: [string, string, string][] = [['Series', '', ''], ['Editions', '', 'calendar'], ['Organizers', '', 'users-group'], ['Entries', 'text-end', 'files'], ['Participants', 'text-end', 'users']];
</script>

<template>
<template v-if="d">
<div class="page-header d-print-none"><div class="container-xl">
  <div class="d-flex flex-wrap align-items-center gap-2">
    <div class="me-auto"><h2 class="page-title"><i class="ti ti-stack-2 me-2"></i>{{ t('Series') }}</h2><div class="text-secondary mt-1">{{ t('Events that come back every year.') }}</div></div>
    <a v-if="d.manager" class="btn btn-primary" href="/create/series"><i class="ti ti-plus me-1"></i>{{ t('New series') }}</a>
  </div>
</div></div>
<div class="page-body"><div class="container-xl">
  <div v-if="!list.length" class="card"><div class="empty">
    <div class="empty-img"><SpotArt kind="contest" /></div>
    <p class="empty-title">{{ t('No series yet.') }}</p>
  </div></div>
  <template v-else>
    <ListFilter target="#sr-list" views :fields="fields" :sorts="SORTS" @view="(x) => (table = x === 'table')" />
    <div v-if="table" class="card"><div class="table-responsive"><table class="table table-vcenter card-table" data-sortable>
      <thead><tr><th v-for="[label, cls, ic] in COLS" :key="label" :class="cls" :data-ic="ic || undefined" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t(label) }}<i class="ti ti-selector"></i></button></th></tr></thead>
      <tbody id="sr-list">
        <tr v-for="sr in list" :key="sr.slug" v-bind="lf(sr)">
          <td><a :href="`/${sr.slug}`">{{ sr.title }}</a><template v-if="hidden(sr)"> <span class="badge bg-secondary-lt">{{ hiddenLabel(sr) }}</span></template></td>
          <td><span class="z-org-eds m-0"><a v-for="y in [...sr.years].reverse()" :key="y.slug" :class="`is-${y.state}`" :href="`/${sr.slug}/${y.slug}`">{{ digits(y.label) }}</a><a v-if="sr.moreYears" class="is-more" :href="`/${sr.slug}`">+{{ digits(String(sr.moreYears)) }}</a></span></td>
          <td class="small text-secondary">{{ sr.orgs.join(', ') }}</td>
          <td class="text-end z-ed-n" :data-v="sr.entries || 0">{{ fmt(sr.entries || 0) }}</td>
          <td class="text-end z-ed-n" :data-v="sr.people || 0">{{ fmt(sr.people || 0) }}</td>
        </tr>
      </tbody>
    </table></div></div>
    <div v-else class="row row-cards" id="sr-list">
      <div v-for="sr in list" :key="sr.slug" class="col-md-6 col-lg-4" v-bind="lf(sr)">
        <div class="card h-100 z-series-card">
          <a class="card-link-cover" :href="`/${sr.slug}`" :aria-label="sr.title"></a>
          <div class="card-body d-flex flex-column">
            <div class="d-flex align-items-center gap-3">
              <img v-if="sr.logoUrl" class="z-sr-logo" :src="sr.logoUrl" alt="" loading="lazy"><span v-else class="z-sr-logo z-sr-logo-ico"><i class="ti ti-stack-2"></i></span>
              <div class="min-w-0">
                <div class="z-sr-title text-truncate">{{ sr.title }}</div>
                <div class="small text-secondary text-truncate">{{ sr.shortDescription || tn('{n} edition', '{n} editions', sr.editionCount) }}</div>
                <span v-if="hidden(sr)" class="badge bg-secondary-lt mt-1">{{ hiddenLabel(sr) }}</span>
              </div>
            </div>
            <div v-if="sr.years.length" class="z-org-eds">
              <a v-for="y in [...sr.years].reverse()" :key="y.slug" :class="`is-${y.state}`" :href="`/${sr.slug}/${y.slug}`" :title="stateLabel(y.state)">{{ digits(y.label) }}</a>
              <a v-if="sr.moreYears" class="is-more" :href="`/${sr.slug}`">+{{ digits(String(sr.moreYears)) }}</a>
            </div>
            <div class="z-sr-figs">
              <span :title="t('Entries')"><i class="ti ti-file-text"></i><b>{{ fmt(sr.entries) }}</b> {{ t('entries') }}</span>
              <span :title="t('Participants')"><i class="ti ti-users"></i><b>{{ fmt(sr.people) }}</b> {{ t('people') }}</span>
            </div>
            <div class="z-camp-cuts">
              <a class="z-camp-go" :href="`/${sr.slug}`">{{ t('View series') }}<i class="ti ti-arrow-right"></i></a>
              <span class="z-camp-icons">
                <a class="z-camp-ico" :href="`/${sr.slug}/statistics`" :title="t('Statistics')" :aria-label="t('Statistics')"><i class="ti ti-chart-bar"></i></a>
                <template v-if="d.manager">
                  <a class="z-camp-ico" :href="`/series/${sr.slug}/new-edition`" :title="t('New edition')" :aria-label="t('New edition')"><i class="ti ti-calendar-plus"></i></a>
                  <a class="z-camp-ico" :href="`/${sr.slug}/settings`" :title="t('Manage')" :aria-label="t('Manage')"><i class="ti ti-settings"></i></a>
                </template>
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  </template>
</div></div>
</template>
</template>
