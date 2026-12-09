<!-- Administration's first page, the overview: the site's figures (OverviewPanel), requests
     waiting for approval with the tools to decide them and
     Decisions work in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, watch } from 'vue';
import { can } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import AdminHeader from './AdminHeader.vue';
import OverviewPanel from './OverviewPanel.vue';
import ErrorPage from './ErrorPage.vue';
import { useAdmin } from './useAdmin';
import { t, tn, fmt, fd, submitter } from './kit';

const { data: d, error, load, route, router, go, onClick } = useAdmin((route) => `/api/admin?${new URLSearchParams(route.query as Record<string, string>).toString()}`);
setTitle(`${t('Administration')} — Zury`);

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

const onSubmit = submitter(async (r, form) => {
  // A typed confirmation is asked again next time; ticked requests are cleared once decided.
  form.querySelectorAll<HTMLInputElement>('input[name="confirm"]').forEach((i) => { i.value = ''; });
  if (r.ok !== false && form.id === 'appr-bulk') document.querySelectorAll<HTMLInputElement>('input[form="appr-bulk"]').forEach((b) => { b.checked = false; });
  await load();
  document.querySelector('input[form="appr-bulk"]')?.dispatchEvent(new Event('change', { bubbles: true }));
});
const pendingCount = computed(() => ap.value.total);
</script>

<template>
<ErrorPage v-if="error" :status="error.status" :message="error.message" />
<div v-else-if="d" @click="onClick" @submit="onSubmit">
<AdminHeader tab="approvals" :pending-count="pendingCount">
<OverviewPanel>
    <div class="row row-cards">
      <div class="col-12">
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
    </div>
</OverviewPanel>
</AdminHeader>
</div>
</template>
