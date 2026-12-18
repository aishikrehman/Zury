<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref, watch } from 'vue';
import { setTitle } from '@/lib/title';
import { shell } from '@/lib/shell';
import ZChart from '@/pages/admin/ZChart.vue';
import { submitter } from '@/pages/admin/kit';
import { evApi, evText, useEvData } from '@/components/event/evKit';
import NotFound from '@/pages/NotFound.vue';

const props = defineProps<{ event: Record<string, any> }>();
const { t, fmt, fd } = evText(props.event);
const { data: d, missing, load } = useEvData<any>(props.event, 'review-stats');
const contest = computed(() => props.event.contest as any);
const base = computed(() => props.event.base as string);
const me = computed(() => shell.user);
watch(() => contest.value.title, (title) => setTitle(`Review statistics — ${title}`), { immediate: true });

const tab = ref<'load' | 'dec' | 'wiki'>('load');
const hub = computed(() => {
  const j = d.value && d.value.jury;
  if (!j) return null;
  const p = j.progress;
  const total = p.waiting + p.decided;
  const rows: any[] = j.activity;
  const hasAssigned = rows.some((x) => x.assigned);
  const top = rows.slice(0, 12);
  const names = top.map((x) => x.username);
  const sum = (k: string) => rows.reduce((n, x) => n + (x[k] || 0), 0);
  const wt = ['{| class="wikitable sortable"', '! ' + [t('Reviewer'), ...(hasAssigned ? [t('Assigned')] : []), t('Reviewed'), t('Accepted'), t('Not accepted')].join(' !! ')]
    .concat(...rows.map((x) => ['|-', '| [[User:' + x.username + '|' + x.username + ']] || ' + [...(hasAssigned ? [x.assigned || 0] : []), x.reviews, x.accepted, x.rejected].join(' || ')]))
    .concat(['|-', '! ' + t('Total') + ' !! ' + [...(hasAssigned ? [sum('assigned')] : []), sum('reviews'), sum('accepted'), sum('rejected')].join(' !! '), '|}']).join('\n');
  return {
    p, total, rows, hasAssigned, wt,
    pct: total ? Math.round((p.decided / total) * 100) : 0,
    rate: (n: number) => (p.decided ? Math.round((n / p.decided) * 100) : 0),
    done: (x: any) => (x.assigned ? Math.round(((x.assigned - (x.remaining || 0)) / x.assigned) * 100) : x.reviews ? 100 : 0),
    load: { type: 'bar', height: 220, stacked: true, legend: hasAssigned, labels: names, series: hasAssigned ? [{ name: t('Reviewed'), data: top.map((x) => x.reviews) }, { name: t('Remaining'), data: top.map((x) => x.remaining || 0) }] : [{ name: t('Reviews'), data: top.map((x) => x.reviews) }], colors: ['azure', 'orange'] },
    dec: { type: 'bar', height: 220, stacked: true, legend: true, labels: names, series: [{ name: t('Accepted'), data: top.map((x) => x.accepted) }, { name: t('Not accepted'), data: top.map((x) => x.rejected) }], colors: ['green', 'red'] },
  };
});
const reviewsOf = (x: any) => (me.value && x.id === me.value.id ? `${base.value}/review` : `${base.value}/patrol?view=log&kind=review&q=${encodeURIComponent(x.username)}`);

function csv() {
  if (!hub.value) return;
  const cell = (v: unknown) => { const s = v === null || v === undefined ? '' : String(v); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
  const lines = [['reviewer', 'assigned', 'remaining', 'reviews', 'accepted', 'not_accepted', 'agreement_percent', 'days', 'under_consideration', 'last_review'].join(',')]
    .concat(hub.value.rows.map((x) => [x.username, x.assigned ?? '', x.remaining ?? '', x.reviews, x.accepted, x.rejected, x.agreement ?? '', x.days || 0, x.holding || 0, x.lastAt ? new Date(x.lastAt).toISOString() : ''].map(cell).join(',')));
  save(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }), 'csv');
}
function save(blob: Blob, ext: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${contest.value.slug || 'event'}-reviewers.${ext}`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function json() {
  if (!hub.value) return;
  const reviewers = hub.value.rows.map((x) => ({ reviewer: x.username, assigned: x.assigned ?? null, remaining: x.remaining ?? null, reviews: x.reviews, accepted: x.accepted, notAccepted: x.rejected, agreementPercent: x.agreement ?? null, days: x.days || 0, underConsideration: x.holding || 0, lastReview: x.lastAt ? new Date(x.lastAt).toISOString() : null }));
  const body = { event: { id: contest.value.id, slug: contest.value.slug, title: contest.value.title, type: contest.value.type }, generated: new Date().toISOString(), progress: hub.value.p, reviewers };
  save(new Blob([JSON.stringify(body, null, 2)], { type: 'application/json;charset=utf-8' }), 'json');
}
function wikiFile() {
  if (hub.value) save(new Blob([hub.value.wt + '\n'], { type: 'text/plain;charset=utf-8' }), 'wiki.txt');
}

const rebalanceAt = computed(() => evApi(props.event, 'review-stats/rebalance').replace(/^\/api/, ''));
const onSubmit = submitter(async () => { await load(); });
const avgRate = computed(() => { const rows: any[] = hub.value ? hub.value.rows : []; const n = rows.reduce((a, x) => a + (x.reviews || 0), 0); return n ? Math.round((rows.reduce((a, x) => a + (x.accepted || 0), 0) / n) * 100) : 0; });
const lean = (x: any): '' | 'strict' | 'soft' => { if (!x.reviews || x.reviews < 5) return ''; const r = Math.round((x.accepted / x.reviews) * 100); return r <= avgRate.value - 15 ? 'strict' : r >= avgRate.value + 15 ? 'soft' : ''; };
</script>

<template>
  <NotFound v-if="missing" />
  <div v-else-if="d" class="page-body" @submit="onSubmit"><div class="container-xl">
    <div v-if="d.canRebalance" class="d-flex justify-content-end mb-2"><a class="btn btn-sm" :href="`${base}/assignments`"><i class="ti ti-arrows-split me-1"></i>{{ t('Assignments') }}</a></div>
    <div v-if="hub" id="jury-progress" class="z-hub mb-3">
      <div class="z-hub-head">
        <h3 class="m-0"><i class="ti ti-gavel me-2"></i>{{ t("Reviewers' progress") }}</h3>
        <div class="z-hub-acts">
          <div v-if="d.canRebalance" class="dropdown">
            <button class="btn btn-sm" type="button" data-bs-toggle="dropdown" aria-expanded="false" :title="t('Rebalance')" :aria-label="t('Rebalance')"><i class="ti ti-scale"></i></button>
            <form method="post" :action="rebalanceAt" class="dropdown-menu dropdown-menu-end" :data-confirm="t('Share out every waiting entry again? Reviews already given stay.')">
              <button class="dropdown-item z-rebal" type="submit" name="mode" value="share"><i class="ti ti-chart-pie"></i><span><b>{{ t('Proportional') }}</b><small>{{ t('Whoever has reviewed more gets fewer') }}</small></span></button>
              <button class="dropdown-item z-rebal" type="submit" name="mode" value="equal"><i class="ti ti-equal"></i><span><b>{{ t('Equally') }}</b><small>{{ t('The waiting entries split evenly') }}</small></span></button>
            </form>
          </div>
          <div class="dropdown">
            <button class="btn btn-sm" type="button" data-bs-toggle="dropdown" aria-expanded="false" :title="t('Download')" :aria-label="t('Download')"><i class="ti ti-download"></i></button>
            <div class="dropdown-menu dropdown-menu-end">
              <button class="dropdown-item" type="button" @click="csv"><i class="ti ti-file-spreadsheet me-2"></i>CSV</button>
              <button class="dropdown-item" type="button" @click="json"><i class="ti ti-braces me-2"></i>JSON</button>
              <button class="dropdown-item" type="button" @click="wikiFile"><i class="ti ti-table me-2"></i>{{ t('Wikitable') }}</button>
            </div>
          </div>
          <a v-if="d.canReviewHere" class="btn btn-sm btn-dark" :href="`${base}/review`"><i class="ti ti-player-play me-1"></i>{{ t('Review') }}</a>
        </div>
      </div>

      <div class="z-hub-tiles">
        <div class="z-hub-tile"><span><i class="ti ti-files"></i>{{ t('Entries') }}</span><b>{{ fmt(hub.total) }}</b></div>
        <div class="z-hub-tile is-wait"><span><i class="ti ti-clock"></i>{{ t('Waiting') }}</span><b>{{ fmt(hub.p.waiting) }}</b><a v-if="d.canReviewHere && hub.p.waiting" :href="`${base}/review`">{{ t('Review') }} <i class="ti ti-chevron-right"></i></a></div>
        <div class="z-hub-tile is-ok"><span><i class="ti ti-circle-check"></i>{{ t('Accepted') }}</span><b>{{ fmt(hub.p.approved) }}</b><em>{{ fmt(hub.rate(hub.p.approved)) }}%</em></div>
        <div class="z-hub-tile is-no"><span><i class="ti ti-circle-x"></i>{{ t('Not accepted') }}</span><b>{{ fmt(hub.p.rejected) }}</b><em>{{ fmt(hub.rate(hub.p.rejected)) }}%</em></div>
      </div>

      <div class="card z-hub-progress">
        <div class="card-body">
          <div class="d-flex justify-content-between small mb-2"><span><i class="ti ti-trending-up me-1"></i>{{ t('{a} of {b}', { a: fmt(hub.p.decided), b: fmt(hub.total) }) }}</span><span class="text-secondary">{{ fmt(hub.pct) }}%</span></div>
          <div class="progress progress-sm"><div class="progress-bar bg-dark" :style="`width: ${hub.pct}%`"></div></div>
        </div>
      </div>

      <template v-if="hub.rows.length">
        <div class="row g-3 mb-3">
          <div class="col-lg-6"><div class="card h-100"><div class="card-header"><h3 class="card-title"><i class="ti ti-users me-2"></i>{{ hub.hasAssigned ? t('Reviewed and remaining') : t('Reviews') }}</h3></div><div class="card-body">
            <ZChart tools :spec="hub.load" :label="t('Reviews')" />
          </div></div></div>
          <div class="col-lg-6"><div class="card h-100"><div class="card-header"><h3 class="card-title"><i class="ti ti-scale me-2"></i>{{ t('Decisions') }}</h3></div><div class="card-body">
            <ZChart tools :spec="hub.dec" :label="t('Decisions')" />
          </div></div></div>
        </div>

        <div class="card">
          <div class="card-header">
            <ul class="nav nav-tabs card-header-tabs" role="tablist">
              <li class="nav-item"><a :class="['nav-link', { active: tab === 'load' }]" href="#hub-load" role="tab" :aria-selected="tab === 'load'" :title="t('Workload')" @click.prevent="tab = 'load'"><i class="ti ti-users me-1"></i><span class="z-hub-tab-l">{{ t('Workload') }}</span></a></li>
              <li class="nav-item"><a :class="['nav-link', { active: tab === 'dec' }]" href="#hub-dec" role="tab" :aria-selected="tab === 'dec'" :title="t('Decisions')" @click.prevent="tab = 'dec'"><i class="ti ti-scale me-1"></i><span class="z-hub-tab-l">{{ t('Decisions') }}</span></a></li>
              <li class="nav-item"><a :class="['nav-link', { active: tab === 'wiki' }]" href="#hub-wiki" role="tab" :aria-selected="tab === 'wiki'" :title="t('Wikitable')" @click.prevent="tab = 'wiki'"><i class="ti ti-table me-1"></i><span class="z-hub-tab-l">{{ t('Wikitable') }}</span></a></li>
            </ul>
          </div>
          <div class="tab-content">
            <div v-if="tab === 'load'" id="hub-load" class="tab-pane active show" role="tabpanel">
              <div class="table-responsive"><table class="table table-vcenter card-table z-hub-table">
                <thead><tr><th>{{ t('Reviewer') }}</th><th v-if="hub.hasAssigned" class="text-end">{{ t('Assigned') }}</th><th class="text-end">{{ t('Reviewed') }}</th><th v-if="hub.hasAssigned" class="text-end">{{ t('Remaining') }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ t('Not accepted') }}</th><th>{{ t('Progress') }}</th><th></th></tr></thead>
                <tbody>
                  <tr v-for="x in hub.rows" :key="x.id">
                    <td class="text-nowrap"><span :class="['fw-medium', { 'text-primary': me && x.id === me.id }]">{{ x.username }}</span><template v-if="x.busy">{{ ' ' }}<span class="badge bg-orange-lt">{{ t('Busy now') }}</span></template><template v-for="r in x.roles" :key="r.key">{{ ' ' }}<span :class="`badge bg-${r.key === 'organizer' ? 'purple' : 'secondary'}-lt`">{{ t(r.label) }}</span></template></td>
                    <td v-if="hub.hasAssigned" class="text-end">{{ x.assigned ? fmt(x.assigned) : '—' }}</td>
                    <td class="text-end">{{ fmt(x.reviews) }}</td>
                    <td v-if="hub.hasAssigned" :class="['text-end', x.remaining ? 'text-orange' : 'text-secondary']">{{ x.assigned ? fmt(x.remaining) : '—' }}<div v-if="x.overdue" class="small text-red fw-bold text-nowrap"><i class="ti ti-alarm"></i> {{ t('{n} overdue', { n: fmt(x.overdue) }) }}</div></td>
                    <td class="text-end text-green">{{ fmt(x.accepted) }}</td>
                    <td class="text-end text-red">{{ fmt(x.rejected) }}</td>
                    <td style="min-width: 8rem"><div class="d-flex align-items-center gap-2"><div class="progress progress-sm flex-fill"><div class="progress-bar bg-dark" :style="`width: ${hub.done(x)}%`"></div></div><span class="small text-secondary">{{ fmt(hub.done(x)) }}%</span></div></td>
                    <td class="text-end"><a class="btn btn-sm btn-ghost-secondary" :href="reviewsOf(x)" :title="t('Reviews')" :aria-label="t('Reviews')"><i class="ti ti-chevron-right"></i></a></td>
                  </tr>
                </tbody>
              </table></div>
            </div>
            <div v-if="tab === 'dec'" id="hub-dec" class="tab-pane active show" role="tabpanel">
              <div class="table-responsive"><table class="table table-vcenter card-table z-hub-table">
                <thead><tr><th>{{ t('Reviewer') }}</th><th class="text-end">{{ t('Reviews') }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ t('Not accepted') }}</th><th class="text-end">{{ t('Acceptance rate') }}</th><th class="text-end" :title="t('Agreement')">{{ t('Agreement') }}</th><th v-if="hub.rows.some((x) => x.holding)" class="text-end" :title="t('Under consideration')"><i class="ti ti-hourglass"></i></th><th class="text-end" :title="t('Days with reviews')"><i class="ti ti-calendar-check"></i></th><th>{{ t('Last review') }}</th></tr></thead>
                <tbody>
                  <tr v-for="x in hub.rows" :key="x.id">
                    <td class="fw-medium text-nowrap">{{ x.username }}</td>
                    <td class="text-end">{{ fmt(x.reviews) }}</td>
                    <td class="text-end text-green">{{ fmt(x.accepted) }}</td>
                    <td class="text-end text-red">{{ fmt(x.rejected) }}</td>
                    <td class="text-end text-nowrap">{{ x.reviews ? fmt(Math.round((x.accepted / x.reviews) * 100)) + '%' : '—' }}<span v-if="d.compare && lean(x)" :class="`badge ms-1 ${lean(x) === 'strict' ? 'bg-orange-lt' : 'bg-blue-lt'}`" :title="t('Average {n}%', { n: fmt(avgRate) })">{{ lean(x) === 'strict' ? t('Stricter') : t('Softer') }}</span></td>
                    <td class="text-end">{{ x.agreement === null || x.agreement === undefined ? '—' : fmt(x.agreement) + '%' }}</td>
                    <td v-if="hub.rows.some((y) => y.holding)" class="text-end text-yellow">{{ x.holding ? fmt(x.holding) : '—' }}</td>
                    <td class="text-end">{{ x.days ? fmt(x.days) : '—' }}</td>
                    <td class="text-secondary small text-nowrap">{{ x.lastAt ? fd(x.lastAt) : '—' }}</td>
                  </tr>
                </tbody>
              </table></div>
            </div>
            <div v-if="tab === 'wiki'" id="hub-wiki" class="tab-pane active show" role="tabpanel">
              <div class="card-body">
                <textarea id="hub-wikitext" class="form-control font-monospace small" rows="10" readonly :value="hub.wt"></textarea>
                <button class="btn btn-sm mt-2" type="button" :data-copy="hub.wt"><i class="ti ti-copy me-1"></i>{{ t('Copy') }}</button>
              </div>
            </div>
          </div>
        </div>
        <div v-if="d.reasons && d.reasons.list.length" class="card mt-3 z-reasons-card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-list-check me-2"></i>{{ t('Why entries were not accepted') }}</h3><span class="ms-auto small text-secondary">{{ t('{n} not accepted', { n: fmt(d.reasons.rejected) }) }}</span></div>
          <div class="card-body">
            <div v-for="r in d.reasons.list" :key="r.reason" class="z-rsn-row">
              <span class="z-rsn-t" dir="auto" :title="r.reason">{{ r.reason }}</span>
              <span class="z-rsn-bar"><span :style="`width: ${Math.round((r.n / d.reasons.list[0].n) * 100)}%`"></span></span>
              <b>{{ fmt(r.n) }}</b>
            </div>
          </div>
        </div>
        <div v-if="d.pairs && d.pairs.length" class="card mt-3 z-pairs">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-users-group me-2"></i>{{ t('Which reviewers agree') }}</h3></div>
          <div class="card-body pb-1 small text-secondary">{{ t('Entries two reviewers both decided, and how often they made the same decision.') }}</div>
          <div class="table-responsive"><table class="table table-vcenter card-table">
            <thead><tr><th>{{ t('Reviewers') }}</th><th class="text-end">{{ t('Both reviewed') }}</th><th class="text-end">{{ t('Same decision') }}</th><th class="w-25">{{ t('Agreement') }}</th></tr></thead>
            <tbody>
              <tr v-for="p in d.pairs" :key="p.a + '|' + p.b">
                <td class="z-pairs-who"><span dir="auto">{{ p.a }}</span><i class="ti ti-arrows-exchange text-secondary"></i><span dir="auto">{{ p.b }}</span></td>
                <td class="text-end">{{ fmt(p.n) }}</td>
                <td class="text-end">{{ fmt(p.agree) }}</td>
                <td><div class="z-pairs-bar"><span :class="p.pct >= 80 ? 'is-hi' : p.pct >= 60 ? 'is-mid' : 'is-lo'" :style="`width: calc((100% - 3rem) * ${p.pct / 100})`"></span><b>{{ fmt(p.pct) }}%</b></div></td>
              </tr>
            </tbody>
          </table></div>
        </div>
      </template>
    </div>
    <div v-else class="empty"><p class="empty-title">{{ t('No reviews yet.') }}</p></div>
  </div></div>
</template>

<style>
@media (max-width: 419.98px) { .z-hub-tab-l { display: none; } }
</style>
