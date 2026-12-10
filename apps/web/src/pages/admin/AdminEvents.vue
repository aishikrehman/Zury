<!-- Administration: every event, searched and filtered, a page at a time, with hold and delete. Filters work in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { can } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import AdminHeader from './AdminHeader.vue';
import ErrorPage from './ErrorPage.vue';
import { useAdmin } from './useAdmin';
import { t, fmt, fd, fdt, submitter } from './kit';

const { data: d, error, load, go, onClick } = useAdmin((route) => `/api/admin?${new URLSearchParams(route.query as Record<string, string>).toString()}`);
setTitle(`${t('All events')} — ${t('Administration')} — Zury`);
const wikiLocal = (w: string) => (d.value && d.value.wikiNames[w]) || w || '';
// ---- Every event
const E = computed<any>(() => (d.value && d.value.events) || { list: [], total: 0, page: 1, pages: 1, q: '', status: '', wiki: '', sort: 'newest', deleted: false });
const STATUSES = computed<Record<string, { label: string; badge: string }>>(() => (d.value && d.value.statuses) || {});
const qs = (o: Record<string, unknown>) => '/admin/events?' + new URLSearchParams(Object.entries({ q: E.value.q, status: E.value.status, wiki: E.value.wiki, sort: E.value.sort, deleted: E.value.deleted ? '1' : '', ...o }).filter(([, v]) => v) as [string, string][]).toString() + '#events';
function fromForm(form: HTMLFormElement) {
  const f = new FormData(form);
  return { q: String(f.get('q') || '').trim(), status: String(f.get('status') || ''), wiki: String(f.get('wiki') || '').trim(), sort: String(f.get('sort') || 'newest') === 'newest' ? '' : String(f.get('sort')), deleted: f.get('deleted') ? '1' : '' };
}
let typing = 0;
function onFilterInput(e: Event) {
  const el = e.target as HTMLElement;
  if (!el.matches('[data-live-search]')) return;
  clearTimeout(typing);
  typing = window.setTimeout(() => go(fromForm(el.closest('form')!)), 350);
}
function onFilterChange(e: Event) {
  const el = e.target as HTMLElement;
  if (el.matches('[data-autosubmit]')) void go(fromForm(el.closest('form')!));
}
function onFilterSubmit(e: Event) { e.preventDefault(); clearTimeout(typing); void go(fromForm(e.target as HTMLFormElement)); }
const onSubmit = submitter(async (_r, form) => {
  form.querySelectorAll<HTMLInputElement>('input[name="confirm"]').forEach((i) => { i.value = ''; });
  await load();
});
const levels = computed<any[]>(() => (E.value.levels ? [...E.value.levels.series, ...E.value.levels.editions].sort((a, b) => String(b.deletedAt).localeCompare(String(a.deletedAt))) : []));
const pendingCount =computed(() => (d.value && d.value.approvals && d.value.approvals.total) || 0);
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick" @submit="onSubmit">
<AdminHeader tab="events" :pending-count="pendingCount">
  <div id="events" class="card">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-event me-2"></i>{{ t('All events') }} <span class="badge bg-blue-lt ms-1">{{ fmt(E.total) }}</span></h3></div>
    <div class="card-body border-bottom py-2">
      <form method="get" action="/admin/events" class="d-flex flex-wrap gap-2 w-100" @input="onFilterInput" @change="onFilterChange" @submit="onFilterSubmit">
        <div class="input-icon flex-fill"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input class="form-control" type="search" name="q" :value="E.q" data-live-search enterkeyhint="search" autocomplete="off" :placeholder="t('Search titles')"></div>
        <select class="form-select w-auto" name="status" data-autosubmit :aria-label="t('Status')"><option value="">{{ t('All statuses') }}</option><option v-for="(v, k) in STATUSES" :key="k" :value="k" :selected="E.status === k">{{ t(v.label) }}</option></select>
        <input class="form-control w-auto" name="wiki" :value="E.wiki" data-live-search enterkeyhint="search" autocomplete="off" :placeholder="t('Wiki')" :aria-label="t('Wiki')" style="max-width:9rem">
        <label class="form-check form-switch m-0 align-self-center"><input class="form-check-input" type="checkbox" name="deleted" value="1" :checked="E.deleted" data-autosubmit><span class="form-check-label">{{ t('Deleted') }}</span></label>
        <a v-if="E.q || E.status || E.wiki || E.deleted" class="btn btn-sm btn-icon btn-ghost-danger z-f-reset" href="/admin/events" :title="t('Reset filters')" :aria-label="t('Reset filters')"><i class="ti ti-filter-off"></i></a>
        <select class="form-select w-auto" name="sort" data-autosubmit :aria-label="t('Sort')">
          <option v-for="[k, l] in [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['title', 'By name'], ['entries', 'Most entries']]" :key="k" :value="k" :selected="E.sort === k">{{ t(l) }}</option>
        </select>
      </form>
    </div>
    <div class="table-responsive">
      <table class="table table-sm table-vcenter card-table z-compact">
        <thead><tr><th>{{ t('Event') }}</th><th>{{ t('Wiki') }}</th><th>{{ t('Status') }}</th><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('People') }}</th><th>{{ E.deleted ? t('Deleted') : t('Created') }}</th><th class="w-1"></th></tr></thead>
        <tbody>
          <tr v-for="c in E.list" :key="c.id">
            <td><a :href="c.path || `/contest/${c.id}`" class="fw-medium">{{ c.title }}</a><template v-if="c.approval && c.approval !== 'approved'"> <span class="badge bg-yellow-lt">{{ t('Waiting for approval') }}</span></template></td>
            <td class="text-secondary small">{{ wikiLocal(c.primaryWiki) }}</td>
            <td><span :class="`badge bg-${(STATUSES[c.status] || { badge: 'secondary' }).badge === 'dark' ? 'secondary' : (STATUSES[c.status] || { badge: 'secondary' }).badge}-lt`">{{ t((STATUSES[c.status] || { label: c.status }).label) }}</span></td>
            <td class="text-end">{{ fmt(c._count.submissions) }}</td>
            <td class="text-end">{{ fmt(c._count.memberships) }}</td>
            <td v-if="E.deleted" class="text-secondary small text-nowrap">{{ fdt(c.deletedAt) }}<template v-if="c.deletedBy"><br><a :href="`/users/${encodeURIComponent(c.deletedBy.username)}`" class="text-reset">{{ c.deletedBy.username }}</a></template></td>
            <td v-else class="text-secondary small text-nowrap">{{ fd(c.createdAt) }}</td>
            <td class="text-nowrap">
              <template v-if="can('deleteAnything')">
                <form v-if="c.deletedAt && !c.mergedIntoId" method="post" :action="`/admin/events/${c.id}/restore`" class="d-inline"><button class="btn btn-sm btn-ghost-success" type="submit" :title="t('Restore')"><i class="ti ti-restore me-1"></i>{{ t('Restore') }}</button></form>
                <form v-if="!c.deletedAt" method="post" :action="`/admin/events/${c.id}/hold`" class="d-inline"><button class="btn btn-sm btn-ghost-warning btn-icon" type="submit" :title="c.status === 'paused' ? t('Resume') : t('Hold')" :aria-label="c.status === 'paused' ? t('Resume') : t('Hold')"><i :class="`ti ti-player-${c.status === 'paused' ? 'play' : 'pause'}`"></i></button></form>
                <form method="post" :action="`/admin/events/${c.id}/purge`" class="d-inline" data-ask="confirm" :data-ask-text="t('Delete permanently? This cannot be undone. Type {slug} to confirm.', { slug: c.slug })"><input type="hidden" name="confirm"><button class="btn btn-sm btn-ghost-danger btn-icon" type="submit" :title="t('Delete for good')" :aria-label="t('Delete for good')"><i class="ti ti-trash-x"></i></button></form>
                <form v-if="!c.deletedAt" method="post" :action="`/admin/events/${c.id}/delete`" class="d-inline" :data-confirm="t('Delete this event? It stays in the database.')"><button class="btn btn-sm btn-ghost-danger btn-icon" type="submit" :title="t('Delete')" :aria-label="t('Delete')"><i class="ti ti-trash"></i></button></form>
              </template>
            </td>
          </tr>
          <tr v-if="!E.list.length"><td colspan="7" class="text-secondary text-center py-4">{{ t('Nothing matches these filters') }}</td></tr>
        </tbody>
      </table>
    </div>
    <div v-if="E.pages > 1" class="card-footer d-flex align-items-center"><span class="text-secondary">{{ t('Page {page} of {pages}', { page: E.page, pages: E.pages }) }}</span>
      <div class="ms-auto btn-list"><a v-if="E.page > 1" class="btn btn-sm" :href="qs({ page: E.page - 1 })">{{ t('Previous') }}</a><a v-if="E.page < E.pages" class="btn btn-sm" :href="qs({ page: E.page + 1 })">{{ t('Next') }}</a></div>
    </div>
  </div>
  <!-- Deleted series and editions, with the Deleted filter on -->
  <div v-if="E.deleted && E.levels" id="deleted-levels" class="card mt-3">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-stack-2 me-2"></i>{{ t('Deleted series and editions') }} <span class="badge bg-blue-lt ms-1">{{ fmt(levels.length) }}</span></h3></div>
    <div class="table-responsive">
      <table class="table table-sm table-vcenter card-table z-compact">
        <thead><tr><th>{{ t('Title') }}</th><th>{{ t('Address') }}</th><th>{{ t('Deleted') }}</th><th class="w-1"></th></tr></thead>
        <tbody>
          <tr v-for="l in levels" :key="`${l.kind}-${l.id}`">
            <td><span class="badge bg-secondary-lt me-1">{{ l.kind === 'series' ? t('Series') : t('Edition') }}</span><span class="fw-medium">{{ l.title }}</span><div v-if="l.kind === 'edition'" class="text-secondary small">{{ l.seriesTitle }}<template v-if="l.seriesDeleted"> · {{ t('series deleted') }}</template></div></td>
            <td class="text-secondary small text-break">{{ l.path }}</td>
            <td class="text-secondary small text-nowrap">{{ fdt(l.deletedAt) }}<template v-if="l.by"><br><a :href="`/users/${encodeURIComponent(l.by)}`" class="text-reset">{{ l.by }}</a></template></td>
            <td class="text-nowrap"><form v-if="can('deleteAnything')" method="post" :action="`/admin/${l.kind === 'series' ? 'series' : 'editions'}/${l.id}/restore`" class="d-inline"><button class="btn btn-sm btn-ghost-success" type="submit" :title="t('Restore')"><i class="ti ti-restore me-1"></i>{{ t('Restore') }}</button></form></td>
          </tr>
          <tr v-if="!levels.length"><td colspan="4" class="text-secondary text-center py-4">{{ t('Nothing matches these filters') }}</td></tr>
        </tbody>
      </table>
    </div>
  </div>
</AdminHeader>
</div>
</template>
