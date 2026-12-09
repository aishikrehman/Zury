<!-- Organizers: every group that runs events, as cards like the series list: logo, both names, its years,
     numbers. Filtered, sorted and switched to a table in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, reactive, ref, shallowRef } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/lib/api';
import { setTitle } from '@/lib/title';
import SpotArt from '@/components/SpotArt.vue';
import ListFilter, { lfApply, type LfState } from './ListFilter.vue';
import { t, tn, fmt, digits, inPlaceLinks, viewIsTable, setView } from '../admin/kit';
import { KIND_ICON, KIND_NAME } from './kinds';

const router = useRouter();
const onClick = inPlaceLinks(router, ['/organizers']);
const list = shallowRef<any[] | null>(null);
const asTable = ref(viewIsTable());
const state = reactive<LfState>({ q: '', picks: { kind: '' }, sort: '' });
setTitle(`${t('Organizations')} — Zury`);
api('/api/organizers').then((d) => { list.value = d.list; });

const kinds = computed(() => [...new Set((list.value || []).map((o) => (o.profile && o.profile.kind) || '').filter(Boolean))] as string[]);
const fields = computed(() => (kinds.value.length > 1 ? [{ key: 'kind', icon: 'category', label: 'Kind', all: 'All', opts: kinds.value.map((k) => [k, t(KIND_NAME[k])] as [string, string]) }] : []));
const local = (o: any) => (o.profile && o.profile.localName && o.profile.localName !== o.name ? o.profile.localName : '');
const lf = (o: any) => ({ text: [o.name, local(o)].join(' ').toLowerCase(), kind: (o.profile && o.profile.kind) || '', entries: o.entries, name: o.name.toLowerCase() });
const shown = computed(() => lfApply(list.value || [], lf, state));
const href = (o: any) => '/organizers/' + encodeURIComponent(o.slug);
function view(v: 'cards' | 'table') { setView(v); asTable.value = v === 'table'; }
const sth = (label: string, cls = '', ic = '') => ({ label, cls, ic });
const heads = computed(() => [sth(t('Name')), sth(t('Kind'), '', '-'), sth(t('Events'), 'text-end', 'calendar-event'), sth(t('Entries'), 'text-end', 'files'), sth(t('Participants'), 'text-end', 'users')]);
</script>

<template>
<div @click="onClick">
<div class="page-header d-print-none"><div class="container-xl">
  <h2 class="page-title"><i class="ti ti-users-group me-2"></i>{{ t('Organizations') }}</h2>
</div></div>
<div class="page-body"><div class="container-xl">
  <template v-if="list">
  <div v-if="!list.length" class="card"><div class="empty"><div class="empty-img"><SpotArt kind="contest" /></div><p class="empty-title">{{ t('No organizations yet. Name them in an event’s settings.') }}</p></div></div>
  <template v-else>
  <ListFilter :state="state" :fields="fields" :sorts="[['', 'Most events'], ['entries:desc', 'Most entries'], ['name:asc', 'Name']]" views :as-table="asTable" :shown="shown.length" @view="view" />
  <div v-if="asTable" class="card"><div class="table-responsive"><table class="table table-vcenter card-table" data-sortable>
    <thead><tr><th v-for="h in heads" :key="h.label" :class="h.cls" :data-ic="h.ic || undefined" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ h.label }}<i class="ti ti-selector"></i></button></th></tr></thead>
    <tbody id="org-list">
      <tr v-for="o in shown" :key="o.slug" :data-lf-text="lf(o).text" :data-lf-kind="lf(o).kind" :data-lf-entries="o.entries" :data-lf-name="lf(o).name">
        <td><a :href="href(o)">{{ o.name }}</a><span v-if="local(o)" class="d-block text-secondary small fw-normal">{{ local(o) }}</span></td>
        <td class="text-secondary small"><template v-if="o.profile && o.profile.kind"><i :class="`ti ti-${KIND_ICON[o.profile.kind] || 'users-group'} me-1`"></i>{{ t(KIND_NAME[o.profile.kind]) }}</template></td>
        <td class="text-end z-ed-n">{{ fmt(o.events) }}</td>
        <td class="text-end z-ed-n" :data-v="o.entries">{{ fmt(o.entries) }}</td>
        <td class="text-end z-ed-n" :data-v="o.people">{{ fmt(o.people) }}</td>
      </tr>
    </tbody>
  </table></div></div>
  <div v-else id="org-list" class="row row-cards">
    <div v-for="o in shown" :key="o.slug" class="col-md-6 col-lg-4" :data-lf-text="lf(o).text" :data-lf-kind="lf(o).kind" :data-lf-entries="o.entries" :data-lf-name="lf(o).name">
      <div class="card h-100 z-series-card">
        <a class="card-link-cover" :href="href(o)" :aria-label="o.name"></a>
        <div class="card-body d-flex flex-column">
          <div class="d-flex align-items-center gap-3">
            <img v-if="o.profile && o.profile.logoUrl" class="z-sr-logo" :src="o.profile.logoUrl" alt="" loading="lazy"><span v-else class="z-sr-logo z-sr-logo-ico"><i :class="`ti ti-${KIND_ICON[(o.profile && o.profile.kind) || ''] || 'users-group'}`"></i></span>
            <div class="min-w-0">
              <div class="z-sr-title text-truncate">{{ o.name }}</div>
              <div class="small text-secondary text-truncate">{{ local(o) || (o.profile && o.profile.kind ? t(KIND_NAME[o.profile.kind]) : tn('{n} event', '{n} events', o.events)) }}</div>
            </div>
          </div>
          <div v-if="o.places.length" class="z-org-eds">
            <a v-for="e in o.places" :key="e.href" :href="e.href" :title="e.title">{{ e.title }}</a>
            <a v-if="o.morePlaces" :href="href(o)" class="is-more">+{{ digits(String(o.morePlaces)) }}</a>
          </div>
          <div class="z-sr-figs">
            <span :title="t('Events')"><i class="ti ti-calendar-event"></i><b>{{ fmt(o.events) }}</b> {{ t('events') }}</span>
            <span :title="t('Entries')"><i class="ti ti-file-text"></i><b>{{ fmt(o.entries) }}</b> {{ t('entries') }}</span>
            <span :title="t('Participants')"><i class="ti ti-users"></i><b>{{ fmt(o.people) }}</b> {{ t('people') }}</span>
          </div>
          <div class="z-camp-cuts">
            <a class="z-camp-go" :href="href(o)">{{ t('View organization') }}<i class="ti ti-arrow-right"></i></a>
            <span class="z-camp-icons">
              <a class="z-camp-ico" :href="`${href(o)}/statistics`" :title="t('Statistics')" :aria-label="t('Statistics')"><i class="ti ti-chart-bar"></i></a>
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
  </template>
  </template>
</div></div>
</div>
</template>
