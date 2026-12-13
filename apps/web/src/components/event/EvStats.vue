<!-- An event's numbers and charts. part: '' (everything, on the
     statistics page), 'summary', 'tiles' (the overview), 'charts' or 'breakdown' (under the results). The
     charts are pages/admin/ZChart.vue. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import ZChart from '@/pages/admin/ZChart.vue';
import SpotArt from '@/components/SpotArt.vue';
import { evText } from '@/components/event/evKit';
import { entryUrl, SUBMISSION_STATUSES } from '@/lib/entries';
import { wikiLocal as wikiName } from '@/lib/reviewText';
import { text } from '@/lib/shell';

const props = withDefaults(defineProps<{ event: Record<string, any>; stats: Record<string, any>; part?: string; wide?: boolean; wordCount?: boolean }>(), { part: '', wide: false, wordCount: false });
const { t, tn, fmt, fd } = evText(props.event);
const wikiLocal = (db: string) => wikiName(db, text.value.lang.locale, (s) => t(s));
const s = computed(() => props.stats);
const statsPart = computed(() => props.part || '');
const statusKeys = computed(() => Object.keys(SUBMISSION_STATUSES).filter((k) => s.value.status[k]));
const participants = computed(() => s.value.roles.participant || 0);
const typeIcons: Record<string, string> = { file: 'photo', article: 'file-text', item: 'database', lexeme: 'language', property: 'tag', page: 'file' };
const sum7 = computed(() => (s.value.last7 || []).reduce((a: number, b: number) => a + b, 0));
const tilesOnly = computed(() => statsPart.value === 'tiles' && !props.wide);
const w3 = computed(() => s.value.wordStats || { accepted: { words: s.value.approvedWords }, pending: { words: 0 }, rejected: { words: 0 } });
const sGroups = computed(() => {
  const out: { label: string; color: string; n: number }[] = [];
  statusKeys.value.forEach((k) => { const st2 = SUBMISSION_STATUSES[k]; const g = out.find((x) => x.label === st2.label); if (g) g.n += s.value.status[k]; else out.push({ label: st2.label, color: st2.color, n: s.value.status[k] }); });
  return out;
});
const sTot = computed(() => sGroups.value.reduce((n, g) => n + g.n, 0) || 1);
const daySpec = computed(() => {
  const x = s.value;
  const withWords = props.wordCount && x.wordSeries && x.wordSeries.values.some((n: number) => n > 0);
  const hasRevs = x.reviewSeries && x.reviewSeries.values.some((n: number) => n > 0);
  return withWords
    ? { type: 'area', height: 280, dualAxis: true, series: [{ name: t('Submissions'), data: x.series.values }, { name: t('Words'), data: x.wordSeries.values }, ...(hasRevs ? [{ name: t('Reviews'), data: x.reviewSeries.values }] : [])], labels: x.series.labels, colors: ['primary', 'orange', 'green'] }
    : { type: 'area', height: 260, legend: hasRevs, series: [{ name: t('Submissions'), data: x.series.values }, ...(hasRevs ? [{ name: t('Reviews'), data: x.reviewSeries.values }] : [])], labels: x.series.labels, colors: ['primary', 'green'] };
});
const ins = computed(() => {
  const vals: number[] = s.value.series.values || []; const labs: string[] = s.value.series.labels || [];
  const maxN = Math.max(0, ...vals); const maxAt = vals.indexOf(maxN); const activeDays = vals.filter((n) => n > 0).length;
  const lastWeek = vals.slice(-14, -7).reduce((a, b) => a + b, 0); const thisWeek = vals.slice(-7).reduce((a, b) => a + b, 0);
  return { vals, labs, maxN, maxAt, activeDays, lastWeek, thisWeek };
});
const tp = computed(() => (s.value.topParticipants || []).slice(0, 10));
const wikis = computed(() => (Object.entries(s.value.byWiki) as [string, number][]).sort((a, b) => b[1] - a[1]));
const types = computed(() => Object.entries(s.value.byType) as [string, number][]);
const stColor = (st: string) => (SUBMISSION_STATUSES[st] || ({} as any)).color || 'secondary';
</script>

<template>
<section id="statistics" :aria-label="t('Statistics')">
  <div v-if="['', 'summary', 'tiles'].includes(statsPart)" class="row row-deck row-cards mb-3">
    <div class="col-sm-6 col-xl">
      <div class="card">
        <div class="card-body">
          <div class="d-flex align-items-center"><div class="subheader">{{ t('Submissions') }}</div><div class="ms-auto text-secondary small">{{ t('all time') }}</div></div>
          <div class="d-flex align-items-baseline">
            <div class="h1 mb-0 me-2">{{ fmt(s.active) }}</div>
            <div class="me-auto"><span :class="`text-${sum7 ? 'green' : 'secondary'} d-inline-flex align-items-center lh-1`">{{ t('{n} this week', { n: sum7 }) }} <i class="ti ti-trending-up ms-1"></i></span></div>
          </div>
        </div>
          <div v-if="wordCount" class="card-body pt-0 pb-2 small">
            <div class="d-flex mb-1"><span><i class="ti ti-align-justified me-1"></i>{{ t('{n} words', { n: fmt(s.words) }) }}</span></div>
            <div class="d-flex flex-wrap gap-2"><span class="text-green">{{ t('{n} words accepted', { n: fmt(w3.accepted.words || 0) }) }}</span><span class="text-yellow">{{ t('{n} words pending', { n: fmt(Math.max(0, w3.pending.words || 0)) }) }}</span><span class="text-red">{{ t('{n} words not accepted', { n: fmt(w3.rejected.words || 0) }) }}</span></div>
          </div>
        <ZChart :spec="{ type: 'area', sparkline: true, height: 40, series: [{ name: t('Submissions'), data: s.series.values }], labels: s.series.labels, colors: ['primary'] }" :label="t('Daily submissions')" />
      </div>
    </div>
    <div class="col-sm-6 col-xl">
      <div class="card">
        <div class="card-body">
          <div class="subheader">{{ t('Participants') }}</div>
          <div class="h1 mb-3">{{ fmt(participants) }}</div>
          <div class="d-flex mb-1"><div>{{ t('With an accepted entry') }}</div><div class="ms-auto text-green fw-medium">{{ fmt(s.peopleAccepted || 0) }}</div></div>
          <div class="d-flex mb-1"><div>{{ t('Reviewers') }}</div><div class="ms-auto text-secondary">{{ fmt(s.reviewersActive || 0) }} / {{ fmt(s.roles.jury || 0) }} <small>{{ t('active') }}</small></div></div>
          <div class="d-flex mb-1"><div>{{ t('Reviews given') }}</div><div class="ms-auto text-secondary">{{ fmt(s.reviewsGiven || 0) }}</div></div>
          <div class="d-flex"><div>{{ t('Organizers') }}</div><div class="ms-auto text-secondary">{{ fmt(s.roles.organizer || 0) }}</div></div>
        </div>
      </div>
    </div>
    <div v-if="event.contest.type !== 'writing'" class="col-sm-6 col-xl">
      <div class="card">
        <div class="card-body">
          <div class="subheader">{{ t('Valid entries') }}</div>
          <div class="h1 mb-3">{{ fmt(s.validRate) }}%</div>
          <div class="d-flex mb-2"><div>{{ t('Passed automatic checks') }}</div><div class="ms-auto"><span class="text-green d-inline-flex align-items-center lh-1">{{ fmt(s.active - (s.status.invalid || 0)) }} / {{ fmt(s.active) }}</span></div></div>
          <div class="progress progress-sm"><div class="progress-bar bg-green" :style="`width: ${s.validRate}%`" role="progressbar" :aria-valuenow="s.validRate" aria-valuemin="0" aria-valuemax="100" :aria-label="t('{n}% valid', { n: s.validRate })"></div></div>
        </div>
      </div>
    </div>
    <div class="col-sm-6 col-xl">
      <div class="card">
        <div class="card-body">
          <div class="subheader">{{ t('Review progress') }}</div>
          <div class="h1 mb-3">{{ fmt(s.reviewProgress) }}%</div>
          <div class="d-flex mb-2"><div>{{ t('Decided') }}</div><div class="ms-auto"><span class="text-secondary">{{ t('{a} of {b}', { a: s.decided, b: s.active }) }}</span></div></div>
          <div class="progress progress-sm"><div class="progress-bar bg-primary" :style="`width: ${s.reviewProgress}%`" role="progressbar" :aria-valuenow="s.reviewProgress" aria-valuemin="0" aria-valuemax="100" :aria-label="t('{n}% decided', { n: s.reviewProgress })"></div></div>
        </div>
      </div>
    </div>
    <div v-if="statsPart === 'tiles' && s.total" class="col-sm-6 col-xl">
      <div class="card">
        <div class="card-body">
          <div class="subheader mb-1">{{ t('By status') }}</div>
          <div class="z-stack"><i v-for="g in sGroups" :key="g.label" :class="`bg-${g.color}`" :style="`width: ${(g.n / sTot) * 100}%`" :title="`${t(g.label)}: ${fmt(g.n)}`"></i></div>
          <div class="z-stack-legend"><div v-for="g in sGroups" :key="g.label"><span :class="`z-sw bg-${g.color}`"></span><span class="flex-fill">{{ t(g.label) }}</span><b>{{ fmt(g.n) }}</b></div></div>
        </div>
      </div>
    </div>
  </div>
  <div v-if="!tilesOnly && ['', 'summary', 'charts'].includes(statsPart) && !(statsPart === 'charts' && !s.total)" class="row row-cards mb-3">
    <div :class="statsPart === 'charts' || statsPart === 'tiles' ? 'col-12' : 'col-lg-8'">
      <div class="card">
        <div class="card-header"><h3 class="card-title">{{ t('Submissions per day') }}</h3><div class="card-actions text-secondary small">{{ event.contest.timezone }}</div></div>
        <div class="card-body">
          <div v-if="!s.total" class="empty">
  <div class="empty-img"><SpotArt kind="chart" /></div>
  <p class="empty-title">{{ t('No submissions yet') }}</p>
  <p class="empty-subtitle text-secondary">{{ t('The chart fills in as entries arrive.') }}</p>
</div>
          <template v-else>
            <ZChart tools :spec="daySpec" :label="t('Submissions per day')" />
            <div class="z-insights">
              <div><span>{{ t('Busiest day') }}</span><b>{{ ins.maxN ? fmt(ins.maxN) : '—' }}</b><small>{{ ins.maxN && ins.labs[ins.maxAt] ? fd(new Date(ins.labs[ins.maxAt]), 'UTC') : '' }}</small></div>
              <div><span>{{ t('Average per day') }}</span><b>{{ ins.vals.length ? fmt(Math.round((ins.vals.reduce((a, b) => a + b, 0) / ins.vals.length) * 10) / 10) : '—' }}</b><small>{{ tn('{n} day', '{n} days', ins.vals.length) }}</small></div>
              <div><span>{{ t('Days with entries') }}</span><b>{{ fmt(ins.activeDays) }}</b><small>{{ ins.vals.length ? fmt(Math.round((ins.activeDays / ins.vals.length) * 100)) + '%' : '' }}</small></div>
              <div><span>{{ t('This week') }}</span><b>{{ fmt(ins.thisWeek) }}</b><small :class="ins.thisWeek >= ins.lastWeek ? 'text-green' : 'text-red'">{{ ins.lastWeek ? (ins.thisWeek >= ins.lastWeek ? '▲ ' : '▼ ') + fmt(Math.abs(Math.round(((ins.thisWeek - ins.lastWeek) / ins.lastWeek) * 100))) + '%' : t('No entries last week') }}</small></div>
            </div>
          </template>
        </div>
      </div>
      <div v-if="tp.length > 1" class="card mt-3">
        <div class="card-header"><h3 class="card-title">{{ t('By participant') }}</h3><div class="card-actions text-secondary small">{{ t('Top {n}', { n: fmt(tp.length) }) }}</div></div>
        <div class="card-body">
          <ZChart tools :spec="{ type: 'bar', height: Math.max(200, tp.length * 34), horizontal: true, stacked: true, legend: true, series: [{ name: t('Accepted'), data: tp.map((p: any) => p.approved) }, { name: t('Pending'), data: tp.map((p: any) => Math.max(0, p.count - p.approved - p.rejected)) }, { name: t('Not accepted'), data: tp.map((p: any) => p.rejected) }], labels: tp.map((p: any) => p.username), colors: ['green', 'yellow', 'red'] }" :label="t('By participant')" />
        </div>
      </div>
    </div>
    <div v-if="statsPart !== 'charts'" class="col-lg-4">
      <div class="card">
        <div class="card-header"><h3 class="card-title">{{ t('By status') }}</h3></div>
        <div class="card-body">
            <p v-if="!s.total" class="text-secondary mb-0">{{ t('No entries yet.') }}</p>
            <ZChart v-else tools :spec="{ type: 'donut', height: 260, series: statusKeys.map((k) => s.status[k]), labels: statusKeys.map((k) => t(SUBMISSION_STATUSES[k].label)), colors: statusKeys.map((k) => SUBMISSION_STATUSES[k].color), totalLabel: t('Entries') }" :label="t('Submissions by status')" />
        </div>
      </div>
      <div v-if="s.wordStats && statsPart === ''" class="card mt-3 z-words-mini">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-align-justified me-1"></i>{{ t('Word statistics') }}</h3></div>
        <div class="list-group list-group-flush">
            <div v-for="[label, x, cls] in ([['All entries', s.wordStats.all, ''], ['Accepted', s.wordStats.accepted, 'text-green'], ['Pending', s.wordStats.pending, 'text-yellow'], ['Not accepted', s.wordStats.rejected, 'text-red']] as [string, any, string][])" :key="label" class="list-group-item d-flex align-items-baseline gap-2 py-2"><span class="flex-fill">{{ t(label) }} <span class="text-secondary small">· {{ tn('{n} article', '{n} articles', x.count) }}</span></span><b :class="cls">{{ fmt(x.words) }}</b></div>
          <div class="list-group-item small text-secondary py-2">{{ t('Average per article: {n} words', { n: fmt(s.wordStats.average) }) }}</div>
            <div v-if="s.wordStats.biggest.length" class="list-group-item py-2"><div class="subheader mb-1">{{ t('Longest articles') }}</div>
              <div v-for="x in s.wordStats.biggest.slice(0, 5)" :key="x.id" class="d-flex gap-2 small py-1"><span class="z-st-dot" :style="`background: var(--zury-${stColor(x.status)})`" :title="SUBMISSION_STATUSES[x.status] ? t(SUBMISSION_STATUSES[x.status].label) : x.status"></span><span class="flex-fill min-w-0"><a class="d-block text-truncate" :href="entryUrl(x)" target="_blank" rel="noopener">{{ x.title }}</a><span class="text-secondary">{{ x.username }}</span></span><span class="text-secondary">{{ fmt(x.words) }}</span></div>
            </div>
        </div>
      </div>
    </div>
  </div>

  <template v-if="!['summary', 'tiles', 'charts'].includes(statsPart)">
      <div v-if="wikis.length > 1 || types.length > 1" class="row row-cards">
          <div v-if="wikis.length > 1" :class="`col-lg-${types.length > 1 ? 7 : 12}`">
            <div class="card">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-world me-2"></i>{{ t('By wiki') }}</h3></div>
              <div class="card-body"><ZChart tools :spec="{ type: 'bar', height: 240, distributed: true, series: [{ name: t('Entries'), data: wikis.map((w) => w[1]) }], labels: wikis.map((w) => wikiLocal(w[0])), colors: ['primary', 'green', 'orange', 'purple', 'azure', 'pink'] }" :label="t('Entries by wiki')" /></div>
            </div>
          </div>
          <div v-if="types.length > 1" :class="`col-lg-${wikis.length > 1 ? 5 : 12}`">
            <div class="card">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-category me-2"></i>{{ t('By type') }}</h3></div>
              <div class="card-body">
                <template v-for="[type, n] in types" :key="type">
                  <div class="d-flex mb-1"><span class="text-capitalize"><i :class="`ti ti-${typeIcons[type] || 'file'} me-1`"></i>{{ type }}</span><span class="ms-auto text-secondary">{{ fmt(n) }} · {{ fmt(Math.round((n / Math.max(1, s.active)) * 100)) }}%</span></div>
                  <div class="progress progress-sm mb-3"><div class="progress-bar" :style="`width: ${Math.round((n / Math.max(1, s.active)) * 100)}%`"></div></div>
                </template>
              </div>
            </div>
          </div>
      </div>
  </template>
    <div v-if="s.wordStats && statsPart === 'breakdown'" class="card mt-3">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-align-justified me-1"></i>{{ t('Word statistics') }}</h3></div>
      <div class="card-body">
        <div class="row g-2 mb-3">
            <div v-for="x in [{ label: 'All entries', x: s.wordStats.all, color: '' }, { label: 'Accepted', x: s.wordStats.accepted, color: 'green' }, { label: 'Pending', x: s.wordStats.pending, color: 'yellow' }, { label: 'Not accepted', x: s.wordStats.rejected, color: 'red' }]" :key="x.label" class="col-6 col-lg-3"><div class="border rounded p-2">
              <div class="subheader">{{ t(x.label) }}</div>
              <div :class="`h2 mb-0${x.color ? ' text-' + x.color : ''}`">{{ fmt(x.x.words) }}</div>
              <div class="small text-secondary">{{ tn('{n} article', '{n} articles', x.x.count) }}</div>
            </div></div>
        </div>
        <div class="small text-secondary mb-3">{{ t('Average per article: {n} words', { n: fmt(s.wordStats.average) }) }} · {{ t('Average per accepted article: {n} words', { n: fmt(s.wordStats.averageAccepted) }) }}</div>
        <div class="row g-3">
          <div class="col-12">
            <h4 class="mb-2">{{ t('Longest articles') }}</h4>
            <div class="table-responsive"><table class="table table-sm table-vcenter mb-0"><thead><tr><th>{{ t('Article') }}</th><th class="text-end">{{ t('Words') }}</th><th>{{ t('Status') }}</th></tr></thead><tbody>
              <tr v-for="x in s.wordStats.biggest" :key="x.id"><td><a :href="entryUrl(x)" target="_blank" rel="noopener">{{ x.title }}</a><div class="small text-secondary">{{ x.username }}</div></td><td class="text-end">{{ fmt(x.words) }}</td><td><span :class="`badge bg-${stColor(x.status)}-lt`">{{ t((SUBMISSION_STATUSES[x.status] || {}).label || x.status) }}</span></td></tr>
              <tr v-if="!s.wordStats.biggest.length"><td colspan="3" class="text-secondary">{{ t('No entries yet.') }}</td></tr>
            </tbody></table></div>
          </div>
        </div>
      </div>
    </div>
</section>
</template>
