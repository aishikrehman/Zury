<!-- Administration's first page: requests
     waiting for approval with the tools to decide them, wikis asking to join events, the latest decisions, and
     under them every event (searched, filtered, a page at a time). Decisions and filters work in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, watch } from 'vue';
import { can } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import AdminHeader from './AdminHeader.vue';
import ErrorPage from './ErrorPage.vue';
import { useAdmin } from './useAdmin';
import { t, tn, fmt, fd, submitter } from './kit';

const { data: d, error, load, route, router, go, onClick } = useAdmin((route) => `/api/admin?${new URLSearchParams(route.query as Record<string, string>).toString()}`);
setTitle(`${t('Administration')} — Zury`);
// The old address of the list goes to the same filters here.
if (route.path === '/admin/events') void router.replace({ path: '/admin', query: route.query, hash: '#events' });

const ap = computed<any>(() => (d.value && d.value.approvals) || { total: 0, events: [], series: [], editions: [], who: {} });
const wikiLocal = (w: string) => (d.value && d.value.wikiNames[w]) || w || '';
const days = (x: unknown) => Math.max(0, Math.floor((Date.now() - new Date(x as string).getTime()) / 86400000));
const rowsA = computed(() => {
  const who = ap.value.who || {};
  return [
    ...ap.value.events.map((e: any) => ({ kind: 'event', id: e.id, title: e.title, href: e.path, icon: 'calendar-event', wiki: wikiLocal(e.primaryWiki), src: e.wikis && e.wikis.some((w: any) => w.featherCode) ? 'Feather' : e.wikis && e.wikis.some((w: any) => w.fountainCode) ? 'Fountain' : '', start: e.startDate, end: e.endDate, tz: e.timezone, by: e.createdById, at: e.createdAt })),
    ...ap.value.series.map((x: any) => ({ kind: 'series', id: x.id, title: x.title, href: '/series/' + x.slug, icon: 'stack-2', wiki: t('Series'), by: x.createdById, at: x.createdAt })),
    ...ap.value.editions.map((x: any) => ({ kind: 'edition', id: x.id, title: x.title, href: x.series ? '/series/' + x.series.slug + '/' + x.slug : '#', icon: 'calendar-stats', wiki: x.series ? x.series.title : t('Edition'), by: x.createdById, at: x.createdAt })),
  ].map((r: any) => {
    const p = who[r.by];
    const chips = [r.kind];
    if (p && !p.approved) chips.push('new');
    if (days(r.at) >= 3) chips.push('old');
    return { ...r, person: p, wait: days(r.at), chips };
  });
});
const nOf = (k: string) => rowsA.value.filter((r) => r.chips.includes(k)).length;
const CHIPS: [string, string, string][] = [['event', 'calendar-event', 'Events'], ['series', 'stack-2', 'Series'], ['edition', 'calendar-stats', 'Editions'], ['new', 'user-plus', 'New organizer'], ['old', 'clock-exclamation', 'Waiting 3+ days']];

// ---- Every event
const E = computed<any>(() => (d.value && d.value.events) || { list: [], total: 0, page: 1, pages: 1, q: '', status: '', wiki: '', sort: 'newest', deleted: false });
const STATUSES = computed<Record<string, { label: string; badge: string }>>(() => (d.value && d.value.statuses) || {});
const qs = (o: Record<string, unknown>) => '/admin?' + new URLSearchParams(Object.entries({ q: E.value.q, status: E.value.status, wiki: E.value.wiki, sort: E.value.sort, deleted: E.value.deleted ? '1' : '', ...o }).filter(([, v]) => v) as [string, string][]).toString() + '#events';
function fromForm(form: HTMLFormElement) {
  const f = new FormData(form);
  return { q: String(f.get('q') || '').trim(), status: String(f.get('status') || ''), wiki: String(f.get('wiki') || '').trim(), sort: String(f.get('sort') || 'newest') === 'newest' ? '' : String(f.get('sort')), deleted: f.get('deleted') ? '1' : '' };
}
let typing = 0;
function onFilterInput(e: Event) {
  const el = e.target as HTMLElement;
  if (!el.matches('[data-live-search]')) return;
  clearTimeout(typing);
  typing = window.setTimeout(() => go(fromForm(el.closest('form')!), '#events'), 350);
}
function onFilterChange(e: Event) {
  const el = e.target as HTMLElement;
  if (el.matches('[data-autosubmit]')) void go(fromForm(el.closest('form')!), '#events');
}
function onFilterSubmit(e: Event) { e.preventDefault(); clearTimeout(typing); void go(fromForm(e.target as HTMLFormElement), '#events'); }
const onSubmit = submitter(async (r, form) => {
  // A typed confirmation is asked again next time; ticked requests are cleared once decided.
  form.querySelectorAll<HTMLInputElement>('input[name="confirm"]').forEach((i) => { i.value = ''; });
  if (r.ok !== false && form.id === 'appr-bulk') document.querySelectorAll<HTMLInputElement>('input[form="appr-bulk"]').forEach((b) => { b.checked = false; });
  await load();
  document.querySelector('input[form="appr-bulk"]')?.dispatchEvent(new Event('change', { bubbles: true }));
});
const pendingCount = computed(() => ap.value.total);
watch(() => d.value, () => { if (location.hash === '#events') setTimeout(() => document.getElementById('events')?.scrollIntoView(), 0); }, { once: true });
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick" @submit="onSubmit">
<AdminHeader tab="approvals" :pending-count="pendingCount" />
<div class="page-body">
  <div class="container-xl">
    <div class="row row-cards">
      <div class="col-lg-8">
        <div id="approvals" class="card z-appr">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-hourglass me-2 text-orange"></i>{{ t('Waiting for approval') }}</h3><span class="badge bg-orange text-white ms-auto">{{ fmt(ap.total) }}</span></div>
          <div v-if="!ap.total" class="card-body z-appr-empty"><i class="ti ti-circle-check"></i><span>{{ t('No new requests. Every event has been approved.') }}</span></div>
          <template v-else>
            <div class="card-body border-bottom py-2"><nav class="z-msg-chips z-src-chips" data-chip-filter="#approvals tbody" :aria-label="t('Show')">
              <button type="button" class="is-on" data-chip="all"><i class="ti ti-list"></i>{{ t('All') }}<b>{{ fmt(ap.total) }}</b></button>
              <template v-for="[k, icon, label] in CHIPS" :key="k"><button v-if="nOf(k)" type="button" :data-chip="k"><i :class="`ti ti-${icon}`"></i>{{ t(label) }}<b>{{ fmt(nOf(k)) }}</b></button></template>
            </nav></div>
            <div class="table-responsive"><table class="table table-vcenter card-table z-prof-table z-appr-table">
              <thead><tr>
                <th class="w-1"><input class="form-check-input m-0" type="checkbox" data-check-all="appr-bulk" :aria-label="t('Select all')"></th>
                <th>{{ t('Request') }}</th><th>{{ t('Asked by') }}</th><th class="text-end">{{ t('Waiting') }}</th><th class="w-1"></th>
              </tr></thead>
              <tbody>
                <tr v-for="r in rowsA" :key="`${r.kind}:${r.id}`" :data-chips="r.chips.join(' ')">
                  <td class="z-appr-tick"><input class="form-check-input m-0" type="checkbox" name="items" :value="`${r.kind}:${r.id}`" form="appr-bulk" :aria-label="r.title"></td>
                  <td class="z-pt-title" :data-v="r.title">
                    <a class="fw-medium" :href="r.href">{{ r.title }}</a>
                    <div class="text-secondary small text-truncate"><i :class="`ti ti-${r.icon} me-1`"></i>{{ r.wiki }}<template v-if="r.src"> · <span class="z-appr-src">{{ t(r.src) }}</span></template><template v-if="r.start"> · {{ fd(r.start, r.tz) }}<template v-if="r.end"> – {{ fd(r.end, r.tz) }}</template></template></div>
                  </td>
                  <td class="z-appr-who" :data-v="r.person ? r.person.username : ''"><template v-if="r.person"><a :href="`/users/${encodeURIComponent(r.person.username)}`">{{ r.person.username }}</a><span v-if="r.person.approved" class="z-appr-trust" :title="t('Events of theirs approved before')"><i class="ti ti-circle-check"></i>{{ fmt(r.person.approved) }}</span><span v-else class="z-appr-new" :title="t('No event of theirs approved yet')">{{ t('New') }}</span></template><span v-else class="text-secondary">—</span></td>
                  <td :class="`z-pt-n text-end${r.wait >= 3 ? ' text-orange' : ''}`" :data-v="r.wait" :title="fd(r.at)"><i class="ti ti-clock"></i>{{ r.wait ? tn('{n} day', '{n} days', r.wait) : t('Today') }}</td>
                  <td class="z-appr-act text-nowrap">
                    <form method="post" :action="`/approvals/${r.kind}/${r.id}/approve`" class="d-inline"><input type="hidden" name="back" value="/admin"><button class="btn btn-sm btn-success btn-icon" type="submit" :title="t('Approve')" :aria-label="t('Approve')"><i class="ti ti-check"></i></button></form>
                    <div class="dropdown d-inline-block">
                      <button class="btn btn-sm btn-icon" type="button" data-bs-toggle="dropdown" data-bs-auto-close="outside" :title="t('Reject')" :aria-label="t('Reject')"><i class="ti ti-x"></i></button>
                      <form method="post" :action="`/approvals/${r.kind}/${r.id}/reject`" class="dropdown-menu dropdown-menu-end p-2 z-appr-why"><input type="hidden" name="back" value="/admin">
                        <textarea class="form-control form-control-sm mb-2" name="reason" rows="2" maxlength="500" :placeholder="t('Why? (sent to them)')" :aria-label="t('Reason')"></textarea>
                        <button class="btn btn-sm btn-danger w-100" type="submit"><i class="ti ti-x me-1"></i>{{ t('Reject') }}</button>
                      </form>
                    </div>
                  </td>
                </tr>
              </tbody>
            </table></div>
            <form id="appr-bulk" method="post" action="/admin/approvals/bulk" class="card-footer z-appr-bulk">
              <span class="z-appr-picked"><i class="ti ti-checkbox"></i><b data-check-count="appr-bulk">{{ fmt(0) }}</b></span>
              <input class="form-control form-control-sm" name="reason" maxlength="500" :placeholder="t('Reason, if turning down (sent to them)')" :aria-label="t('Reason')">
              <button class="btn btn-sm btn-success" type="submit" name="action" value="approve" data-needs-check="appr-bulk" disabled><i class="ti ti-checks me-1"></i>{{ t('Approve') }}</button>
              <button class="btn btn-sm" type="submit" name="action" value="reject" data-needs-check="appr-bulk" :data-confirm="t('Turn these down?')" disabled><i class="ti ti-x me-1"></i>{{ t('Reject') }}</button>
            </form>
          </template>
        </div>
      </div>

      <div class="col-lg-4">
        <div class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-world-plus me-2 text-blue"></i>{{ t('Wikis asking to join') }}</h3><span class="badge bg-blue-lt ms-auto">{{ fmt(d.joining.length) }}</span></div>
          <div v-if="!d.joining.length" class="card-body small text-secondary">{{ t('None.') }}</div>
          <div v-else class="list-group list-group-flush">
            <a v-for="w in d.joining" :key="w.id" class="list-group-item list-group-item-action z-appr-line" :href="`${w.contest.path}/config#wikis`"><span class="text-truncate"><b>{{ wikiLocal(w.wiki) }}</b> <span class="text-secondary">→ {{ w.contest.title }}</span></span><small class="text-secondary">{{ tn('{n} day', '{n} days', days(w.createdAt)) }}</small></a>
          </div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-gavel me-2"></i>{{ t('Latest decisions') }}</h3></div>
          <div v-if="!d.recent.length" class="card-body small text-secondary">{{ t('None.') }}</div>
          <div v-else class="list-group list-group-flush">
            <div v-for="x in d.recent" :key="`${x.kind}:${x.id}`" class="list-group-item z-appr-line">
              <i :class="`ti ti-${x.value === 'approved' ? 'circle-check text-green' : 'circle-x text-red'}`" :title="t(x.value === 'approved' ? 'Approved' : 'Not approved')"></i>
              <span class="min-w-0 flex-fill"><a class="d-block text-truncate" :href="x.href">{{ x.title }}</a><small class="text-secondary">{{ x.by || '' }} · {{ fd(x.at) }}</small></span>
              <form method="post" :action="`/approvals/${x.kind}/${x.id}/${x.value === 'approved' ? 'reject' : 'approve'}`" :data-confirm="x.value === 'approved' ? t('Turn this down?') : undefined"><input type="hidden" name="back" value="/admin"><button class="btn btn-sm btn-ghost-secondary btn-icon" type="submit" :title="t(x.value === 'approved' ? 'Reject' : 'Approve')" :aria-label="t(x.value === 'approved' ? 'Reject' : 'Approve')"><i class="ti ti-arrow-back-up"></i></button></form>
            </div>
          </div>
        </div>
      </div>

      <div class="col-12">
  <div id="events" class="card">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-event me-2"></i>{{ t('All events') }} <span class="badge bg-blue-lt ms-1">{{ fmt(E.total) }}</span></h3></div>
    <div class="card-body border-bottom py-2">
      <form method="get" action="/admin#events" class="d-flex flex-wrap gap-2 w-100" @input="onFilterInput" @change="onFilterChange" @submit="onFilterSubmit">
        <div class="input-icon flex-fill"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input class="form-control" type="search" name="q" :value="E.q" data-live-search enterkeyhint="search" autocomplete="off" :placeholder="t('Search titles')"></div>
        <select class="form-select w-auto" name="status" data-autosubmit :aria-label="t('Status')"><option value="">{{ t('All statuses') }}</option><option v-for="(v, k) in STATUSES" :key="k" :value="k" :selected="E.status === k">{{ t(v.label) }}</option></select>
        <input class="form-control w-auto" name="wiki" :value="E.wiki" data-live-search enterkeyhint="search" autocomplete="off" placeholder="bnwiki" :aria-label="t('Wiki')" style="max-width:9rem">
        <label class="form-check form-switch m-0 align-self-center"><input class="form-check-input" type="checkbox" name="deleted" value="1" :checked="E.deleted" data-autosubmit><span class="form-check-label">{{ t('Deleted') }}</span></label>
        <a v-if="E.q || E.status || E.wiki || E.deleted" class="btn btn-sm btn-icon btn-ghost-danger z-f-reset" href="/admin#events" :title="t('Reset filters')" :aria-label="t('Reset filters')"><i class="ti ti-filter-off"></i></a>
        <select class="form-select w-auto" name="sort" data-autosubmit :aria-label="t('Sort')">
          <option v-for="[k, l] in [['newest', 'Newest first'], ['oldest', 'Oldest first'], ['title', 'By name'], ['entries', 'Most entries']]" :key="k" :value="k" :selected="E.sort === k">{{ t(l) }}</option>
        </select>
      </form>
    </div>
    <div class="table-responsive">
      <table class="table table-sm table-vcenter card-table z-compact">
        <thead><tr><th>{{ t('Event') }}</th><th>{{ t('Wiki') }}</th><th>{{ t('Status') }}</th><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('People') }}</th><th>{{ t('Created') }}</th><th class="w-1"></th></tr></thead>
        <tbody>
          <tr v-for="c in E.list" :key="c.id">
            <td><a :href="c.path || `/contest/${c.id}`" class="fw-medium">{{ c.title }}</a><template v-if="c.approval && c.approval !== 'approved'"> <span class="badge bg-yellow-lt">{{ t('Waiting for approval') }}</span></template></td>
            <td class="text-secondary small">{{ wikiLocal(c.primaryWiki) }}</td>
            <td><span :class="`badge bg-${(STATUSES[c.status] || { badge: 'secondary' }).badge === 'dark' ? 'secondary' : (STATUSES[c.status] || { badge: 'secondary' }).badge}-lt`">{{ t((STATUSES[c.status] || { label: c.status }).label) }}</span></td>
            <td class="text-end">{{ fmt(c._count.submissions) }}</td>
            <td class="text-end">{{ fmt(c._count.memberships) }}</td>
            <td class="text-secondary small text-nowrap">{{ fd(c.createdAt) }}</td>
            <td class="text-nowrap">
              <template v-if="can('deleteAnything')">
                <form method="post" :action="`/admin/events/${c.id}/hold`" class="d-inline"><button class="btn btn-sm btn-ghost-warning btn-icon" type="submit" :title="c.status === 'paused' ? t('Resume') : t('Hold')" :aria-label="c.status === 'paused' ? t('Resume') : t('Hold')"><i :class="`ti ti-player-${c.status === 'paused' ? 'play' : 'pause'}`"></i></button></form>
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
      </div>
    </div>
  </div>
</div>
</div>
</template>
