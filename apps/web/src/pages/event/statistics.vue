<!-- An event's statistics. Same markup and classes; the data comes from
     /api/events/:id/statistics, and the impact card's numbers from /statistics/impact once the page is up
     Copying the embed codes and the "since last time" tabs are lib/ui.ts's. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref, watch } from 'vue';
import { api } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import ZChart from '@/pages/admin/ZChart.vue';
import EvStats from '@/components/event/EvStats.vue';
import WordHistogram from '@/components/event/WordHistogram.vue';
import { evText, evApi, useEvData } from '@/components/event/evKit';
import NotFound from '@/pages/NotFound.vue';
import UserAvatar from '@/components/UserAvatar.vue';

const props = defineProps<{ event: Record<string, any> }>();
const { t, fmt, fd } = evText(props.event);
const { data: d, missing } = useEvData<any>(props.event, 'statistics');
const contest = computed(() => props.event.contest as any);
const base = computed(() => props.event.base as string);
watch(() => contest.value.title, (title) => setTitle(`Statistics — ${title}`), { immediate: true });
const digits = (s: unknown) => text.value.digits(s);

const copying = ref(false);
const copied = ref('');
async function copyWiki() {
  copying.value = true;
  try {
    const r = await api<{ wiki: string }>(evApi(props.event, 'report'));
    await navigator.clipboard.writeText(r.wiki || '');
    copied.value = 'check';
  } catch {
    copied.value = 'x';
  } finally {
    copying.value = false;
    setTimeout(() => { copied.value = ''; }, 1500);
  }
}

const cmp = computed(() => {
  const c = d.value && d.value.compare;
  if (!c) return null;
  const pct = (a: number, b: number) => (b ? Math.round(((a - b) / b) * 100) : null);
  const was = c.then.people || 0;
  const share = (n: number, of: number) => (of ? Math.max(0, Math.min(100, (n / of) * 100)) : 0);
  const tiles = ([['Participants', 'people', 'users'], ['Entries', 'entries', 'file-text'], ['Accepted', 'accepted', 'circle-check'], ['Words', 'words', 'align-justified']] as [string, string, string][]).map(([label, k, icon]) => {
    const a = c.now[k] || 0; const b = c.then[k] || 0; const dd = a - b; const p = pct(a, b); const top = Math.max(a, b, 1);
    return { label, icon, a, b, d: dd, p, tone: dd > 0 ? 'up' : dd < 0 ? 'down' : 'same', now: share(a, top).toFixed(1), then: share(b, top).toFixed(1) };
  });
  return { c, kept: was ? Math.round((c.back / was) * 100) : null, total: c.back + c.fresh + c.gone, tiles };
});

const impact = ref<any>(null);
const impactState = ref<'wait' | 'done' | 'none' | 'fail'>('wait');
watch(() => d.value && d.value.stats, async (s) => {
  if (!s || ['photo', 'photowalk'].includes(contest.value.type) || impact.value) return;
  try {
    const x = await api(evApi(props.event, 'statistics/impact'));
    impact.value = x;
    impactState.value = x.articles ? 'done' : 'none';
  } catch { impactState.value = 'fail'; }
}, { immediate: true });
const reach = ref<any>(null);
const reachState = ref<'wait' | 'done' | 'none' | 'fail'>('wait');
watch(() => d.value && d.value.stats, async (s) => {
  if (!s || !['photo', 'photowalk'].includes(contest.value.type) || reach.value) return;
  try {
    const x = await api(evApi(props.event, 'statistics/reach'));
    reach.value = x;
    reachState.value = x.uploads ? 'done' : 'none';
  } catch { reachState.value = 'fail'; }
}, { immediate: true });
const share = (a: number, b: number) => (b ? ` (${fmt(Math.round((a / b) * 100))}%)` : '');
const g = computed(() => (impact.value && impact.value.gender) || { women: 0, men: 0, other: 0 });
const gAll = computed(() => g.value.women + g.value.men + g.value.other);
const growth = computed(() => { const s = d.value && d.value.stats; return !!(d.value && d.value.wordCount && s && s.wordGrowth && s.wordGrowth.values.some((n: number) => n > 0)); });
const sv = computed(() => d.value && d.value.stats && d.value.stats.survival);
const lens = computed(() => { const L = d.value && d.value.stats && d.value.stats.lengths; return L && L.some((b: any) => b.accepted + b.pending + b.rejected) ? L : null; });
const heat = computed(() => { const H: number[][] | undefined = d.value && d.value.stats && d.value.stats.heat; if (!H) return null; const max = Math.max(0, ...H.flat()); return max ? { H, max } : null; });
const dayNames = computed(() => { const f = new Intl.DateTimeFormat(text.value.lang.locale, { weekday: 'short', timeZone: 'UTC' }); return Array.from({ length: 7 }, (_, i) => f.format(new Date(Date.UTC(2023, 0, 1 + i)))); });
const heatLevel = (n: number) => (n && heat.value ? Math.max(1, Math.ceil((n / heat.value.max) * 4)) : 0);
const perms = computed(() => new Set<string>(props.event.permissions || []));
const runs = computed(() => perms.value.has('editEvent') || perms.value.has('manageEvent'));
const empty = computed(() => !!(d.value && d.value.stats && !d.value.stats.total));
const heatTable = ref(false);
const guideSteps = computed(() => {
  const g = (d.value && d.value.guide) || { rules: '', judging: '', reviewing: false, entries: true };
  const photo = ['photo', 'photowalk'].includes(contest.value.type);
  return [
    { key: 'rules', title: 'Rules', text: g.rules || 'What counts: dates, wikis and the other rules.', href: runs.value ? `${base.value}/config#rules` : `${base.value}/about`, link: runs.value ? 'Set the rules' : 'Read the rules' },
    { key: 'jury', title: g.reviewing ? 'Reviewers' : 'Results', text: g.judging || 'Reviewers decide which entries are accepted.', href: g.reviewing && runs.value ? `${base.value}/participants` : '', link: 'Add reviewers' },
    { key: 'charts', title: 'Charts', text: photo ? 'The charts here fill in as photos arrive.' : 'The charts here fill in as entries arrive.', href: g.entries ? `${base.value}/submit` : '', link: photo ? 'Submit photos' : 'Submit entries' },
  ];
});
const svPct = computed(() => (sv.value && sv.value.checked ? Math.round((sv.value.stand / sv.value.checked) * 100) : 0));
</script>

<template>
  <NotFound v-if="missing" />
  <div v-else-if="d" class="page-body"><div class="container-xl z-lazy z-sec-gap">
  <div class="d-flex justify-content-end mb-2">
    <button class="btn btn-sm" type="button" :disabled="copying" @click="copyWiki"><i :class="`ti ti-${copied || 'brand-wikipedia'} me-1`"></i>{{ t('Copy wikitext') }}</button>
  </div>

  <div class="row row-cards">
    <div class="col-12">
      <template v-if="d.stats">
<div v-if="empty" class="card mb-3 z-stat-guide">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-chart-dots-3 me-2"></i>{{ t('No numbers yet') }}</h3></div>
  <ol class="z-stat-steps">
    <li v-for="(s, i) in guideSteps" :key="s.key"><span class="z-stat-step-n">{{ fmt(i + 1) }}</span><div><b>{{ t(s.title) }}</b><p>{{ t(s.text) }}</p><a v-if="s.href" :href="s.href">{{ t(s.link) }} <i class="ti ti-chevron-right"></i></a></div></li>
  </ol>
</div>
<div v-if="cmp" class="card mb-3 z-cmpx">
  <div class="card-header">
    <h3 class="card-title"><i class="ti ti-arrows-diff me-2"></i>{{ t('Since last time') }}</h3>
    <div class="card-actions"><a v-if="cmp.c.previous.path" class="z-cmpx-prev" :href="cmp.c.previous.path"><i class="ti ti-history"></i>{{ digits(cmp.c.previous.label) }}</a><span v-else class="z-cmpx-prev"><i class="ti ti-history"></i>{{ digits(cmp.c.previous.label) }}</span></div>
  </div>
  <div class="card-body">
    <div class="z-cmpx-grid">
        <div v-for="x in cmp.tiles" :key="x.label" :class="`z-cmpx-tile is-${x.tone}`">
          <div class="z-cmpx-label"><i :class="`ti ti-${x.icon}`"></i>{{ t(x.label) }}</div>
          <div class="z-cmpx-n">{{ fmt(x.a) }}
            <span class="z-cmpx-delta"><i :class="`ti ti-${x.d > 0 ? 'trending-up' : x.d < 0 ? 'trending-down' : 'minus'}`"></i>{{ x.d ? (x.d > 0 ? '+' : '−') + fmt(Math.abs(x.d)) : '' }}<template v-if="x.p != null && x.d"> <small>({{ fmt(Math.abs(x.p)) }}%)</small></template></span>
          </div>
          <div class="z-cmpx-bars" aria-hidden="true">
            <span class="is-now" :style="`width: ${x.now}%`"></span>
            <span class="is-then" :style="`width: ${x.then}%`"></span>
          </div>
          <div class="z-cmpx-then">{{ digits(cmp.c.previous.label) }}: {{ fmt(x.b) }}</div>
        </div>
    </div>

    <div v-if="cmp.total" class="z-cmpx-people">
      <div class="z-cmpx-ph">
        <span class="fw-medium"><i class="ti ti-user-heart me-1"></i>{{ t('Participants') }}</span>
        <span v-if="cmp.kept != null" class="z-cmpx-kept" :title="`${t('Came back')} / ${digits(cmp.c.previous.label)}`"><b>{{ fmt(cmp.kept) }}%</b> {{ t('came back') }}</span>
      </div>
      <div class="z-cmpx-stack" role="img" :aria-label="`${t('Came back')} ${cmp.c.back}, ${t('New')} ${cmp.c.fresh}, ${t('Did not come back')} ${cmp.c.gone}`">
        <span v-if="cmp.c.back" class="is-back" :style="`flex: ${cmp.c.back}`"></span>
        <span v-if="cmp.c.fresh" class="is-new" :style="`flex: ${cmp.c.fresh}`"></span>
        <span v-if="cmp.c.gone" class="is-gone" :style="`flex: ${cmp.c.gone}`"></span>
      </div>
      <div class="z-cmpx-tabs" role="tablist" data-cmpx>
          <button v-for="[k, label, n, list] in ([['back', 'Came back', cmp.c.back, cmp.c.backNames], ['new', 'New', cmp.c.fresh, cmp.c.newNames], ['gone', 'Did not come back', cmp.c.gone, cmp.c.goneNames]] as [string, string, number, string[] | null][])" :key="k" type="button" :class="`z-cmpx-tab is-${k}`" role="tab" :data-cmpx-tab="k" aria-selected="false" :disabled="!(list && list.length)"><i></i>{{ t(label) }} <b>{{ fmt(n) }}</b></button>
      </div>
      <template v-for="[k, list] in ([['back', cmp.c.backNames], ['new', cmp.c.newNames || []], ['gone', cmp.c.goneNames]] as [string, string[]][])" :key="k">
        <div v-if="list.length" :class="`z-cmpx-names is-${k}`" :data-cmpx-list="k" hidden>
          <a v-for="n in list" :key="n" class="z-cmpx-chip" :href="`/users/${encodeURIComponent(n).replace(/%20/g, '_')}`"><UserAvatar class="z-cmpx-av" :name="n" :url="cmp.c.avatars?.[n]" />{{ n }}</a>
        </div>
      </template>
    </div>
  </div>
</div>
        <div v-if="d.stats.kinds && d.stats.kinds.improved.count" class="card mb-3 z-kinds"><div class="card-body">
          <div class="z-kinds-bar" aria-hidden="true"><span class="is-new" :style="`flex: ${d.stats.kinds.new.count}`"></span><span class="is-improved" :style="`flex: ${d.stats.kinds.improved.count}`"></span></div>
          <div class="z-kinds-grid">
              <a v-for="[k, label, icon] in ([['new', 'New', 'file-plus'], ['improved', 'Improved', 'trending-up']] as [string, string, string][])" :key="k" class="z-kinds-cell" :href="`${base}/submissions?kind=${k}&view=list`"><span :class="`z-kind is-${k}`"><i :class="`ti ti-${icon}`"></i></span><div><div class="fw-bold">{{ fmt(d.stats.kinds[k].count) }} <small class="text-secondary fw-normal">{{ t(label) }} · {{ fmt(d.stats.kinds.new.count + d.stats.kinds.improved.count ? Math.round((d.stats.kinds[k].count / (d.stats.kinds.new.count + d.stats.kinds.improved.count)) * 100) : 0) }}%</small></div><div class="small text-secondary"><i class="ti ti-circle-check"></i> {{ fmt(d.stats.kinds[k].accepted) }} · {{ t('{n} words', { n: fmt(d.stats.kinds[k].words) }) }}{{ k === 'improved' ? ' (' + t('added') + ')' : '' }}</div></div></a>
          </div>
        </div></div>
<div v-if="!['photo', 'photowalk'].includes(contest.type)" class="card mb-3 z-impact">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-world-heart me-2 text-pink"></i>{{ t('Impact') }}</h3><span class="card-actions small text-secondary" data-im="note">{{ impactState === 'done' ? t('{n} articles', { n: fmt(impact.articles) }) : '' }}</span></div>
  <div class="card-body">
    <div v-if="impactState !== 'done'" class="z-impact-wait text-secondary small" data-im="wait"><template v-if="impactState === 'wait'"><span class="spinner-border spinner-border-sm me-2"></span>{{ t('Reading the wikis…') }}</template><template v-else-if="impactState === 'none'">{{ t('No accepted articles yet.') }}</template><template v-else>{{ t('Could not read it now. Try again later.') }}</template></div>
    <div v-else class="z-impact-grid" data-im="body">
      <section class="z-impact-views">
        <div class="z-impact-k"><i class="ti ti-eye"></i>{{ t('Read') }}</div>
        <div class="z-impact-big" data-im="views">{{ impact.views ? fmt(impact.views.total) : '—' }}</div>
        <div class="small text-secondary" data-im="viewsNote">{{ impact.views ? t('times, the {n} biggest articles, since the event began', { n: fmt(impact.views.of) }) : t('Not yet: the event has only begun.') }}</div>
        <ol class="z-impact-top" data-im="top"><li v-for="(x, i) in (impact.views ? impact.views.top : [])" :key="i"><a :href="x.url" target="_blank" rel="noopener">{{ x.title }}</a><b>{{ fmt(x.n) }}</b></li></ol>
      </section>
      <section class="z-impact-gender">
        <div class="z-impact-k"><i class="ti ti-gender-bigender"></i>{{ t('Biographies') }}</div>
        <div :class="`z-impact-bar${gAll ? '' : ' is-empty'}`" data-im="bar"><i class="is-w" :style="`flex: ${g.women || 0}`"></i><i class="is-m" :style="`flex: ${g.men || 0}`"></i><i class="is-o" :style="`flex: ${g.other || 0}`"></i></div>
        <div class="z-impact-legend small">
          <span><i class="is-w"></i>{{ t('Women') }} <b data-im="w">{{ fmt(g.women) + (gAll ? ` (${fmt(Math.round((g.women / gAll) * 100))}%)` : '') }}</b></span>
          <span><i class="is-m"></i>{{ t('Men') }} <b data-im="m">{{ fmt(g.men) + (gAll ? ` (${fmt(Math.round((g.men / gAll) * 100))}%)` : '') }}</b></span>
          <span><i class="is-o"></i>{{ t('Other') }} <b data-im="o">{{ fmt(g.other) }}</b></span>
        </div>
      </section>
    </div>
  </div>
</div>
<div v-else class="card mb-3 z-reach">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-world-heart me-2 text-pink"></i>{{ t('Reach') }}</h3><span class="card-actions small text-secondary"></span></div>
  <div class="card-body">
    <div v-if="reachState !== 'done'" class="text-secondary small"><template v-if="reachState === 'wait'"><span class="spinner-border spinner-border-sm me-2"></span>{{ t('Reading Commons…') }}</template><template v-else-if="reachState === 'none'">{{ t('No photos yet.') }}</template><template v-else>{{ t('Commons could not be read just now.') }}</template></div>
    <div v-else>
      <div class="z-reach-figs">
        <div><div class="z-impact-k"><i class="ti ti-photo"></i>{{ t('Photos') }}</div><div class="z-impact-big">{{ fmt(reach.uploads) }}</div></div>
        <div><div class="z-impact-k"><i class="ti ti-world"></i>{{ t('Used in the wikis') }}</div><div class="z-impact-big">{{ fmt(reach.used) + share(reach.used, reach.uploads) }}</div><div class="small text-secondary">{{ t('on {n} pages', { n: fmt(reach.pages) }) }}</div></div>
        <div><div class="z-impact-k"><i class="ti ti-users"></i>{{ t('Photographers') }}</div><div class="z-impact-big">{{ fmt(reach.uploaders) }}</div></div>
        <div><div class="z-impact-k"><i class="ti ti-user-plus"></i>{{ t('New to Commons') }}</div><div class="z-impact-big">{{ fmt(reach.newcomers) + share(reach.newcomers, reach.uploaders) }}</div><div v-if="reach.since" class="small text-secondary">{{ t('joined since {date}', { date: fd(reach.since) }) }}</div></div>
      </div>
      <ol class="z-impact-top"><li v-for="x in reach.top" :key="x.title"><a :href="x.url" target="_blank" rel="noopener">{{ x.title.replace(/^File:/, '') }}</a><b>{{ fmt(x.pages) }}</b></li></ol>
      <details class="mt-2"><summary class="small text-secondary"><i class="ti ti-list me-1"></i>{{ t('Each photographer') }}</summary>
        <div class="table-responsive"><table class="table table-sm mb-0"><thead><tr><th>{{ t('Photographer') }}</th><th class="text-end"><i class="ti ti-photo" :title="t('Photos')"></i></th><th class="text-end"><i class="ti ti-world" :title="t('Used in the wikis')"></i></th><th><i class="ti ti-calendar-user" :title="t('Joined Commons')"></i></th></tr></thead>
          <tbody><tr v-for="p in reach.people" :key="p.name"><td><a :href="`https://commons.wikimedia.org/wiki/Special:ListFiles/${encodeURIComponent(p.name.replace(/ /g, '_'))}`" target="_blank" rel="noopener">{{ p.name }}</a><template v-if="p.isNew">{{ ' ' }}<span class="badge bg-green-lt">{{ t('New') }}</span></template></td><td class="text-end"><a :href="`${base}/submissions?q=${encodeURIComponent(p.name)}`">{{ fmt(p.images) }}</a></td><td class="text-end">{{ fmt(p.used) }}</td><td class="text-secondary">{{ p.registered ? fd(p.registered) : '—' }}</td></tr></tbody>
        </table></div>
      </details>
    </div>
  </div>
</div>
  <div v-if="sv && sv.checked" class="card card-sm mb-3 z-survival">
    <div class="card-body d-flex flex-wrap align-items-center gap-3">
      <span class="avatar bg-green-lt"><i class="ti ti-building-lighthouse"></i></span>
      <div class="flex-fill min-w-0">
        <div class="fw-medium">{{ t('Articles still standing') }} · {{ fmt(svPct) }}%</div>
        <div class="small text-secondary">{{ t('{n} of {m} accepted articles still stand', { n: fmt(sv.stand), m: fmt(sv.checked) }) }}<template v-if="sv.accepted > sv.checked"> · {{ t('{n} not checked yet', { n: fmt(sv.accepted - sv.checked) }) }}</template><template v-if="sv.deleted"> · <span class="text-red">{{ t('{n} deleted', { n: fmt(sv.deleted) }) }}</span></template><template v-if="sv.redirect"> · <span class="text-orange">{{ t('{n} redirected', { n: fmt(sv.redirect) }) }}</span></template></div>
        <div class="z-sv-bar" aria-hidden="true"><i class="is-ok" :style="`width:${svPct}%`"></i><i class="is-bad" :style="`width:${Math.round((sv.deleted / sv.checked) * 100)}%`"></i><i class="is-wait" :style="`width:${Math.round((sv.redirect / sv.checked) * 100)}%`"></i></div>
      </div>
    </div>
  </div>
        <EvStats :event="event" :stats="d.stats" :word-count="d.wordCount" />
<div v-if="lens || heat" class="row row-cards mb-3">
  <div v-if="lens" :class="heat ? 'col-lg-5' : 'col-12'">
    <div class="card h-100">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-ruler-measure me-2"></i>{{ t('Article length') }}</h3><div class="card-actions text-secondary small">{{ t('Words') }}</div></div>
      <div class="card-body"><WordHistogram :event="event" :bands="lens" :min-words="d.stats.lengthMin" :below="d.stats.lengthBelow" /></div>
    </div>
  </div>
  <div v-if="heat" :class="lens ? 'col-lg-7' : 'col-12'">
    <div class="card h-100">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-time me-2"></i>{{ t('When entries come in') }}</h3><div class="card-actions text-secondary small">{{ contest.timezone || 'UTC' }}</div></div>
      <div class="card-body">
        <div class="z-chart-tools"><button type="button" :class="['z-chart-btn', { 'is-on': heatTable }]" :aria-pressed="heatTable" @click="heatTable = !heatTable"><i class="ti ti-table" aria-hidden="true"></i>{{ t('Show as table') }}</button></div>
        <div v-if="heatTable" class="table-responsive z-chart-table"><table class="table table-sm mb-0"><caption class="visually-hidden">{{ t('When entries come in') }}</caption>
          <thead><tr><th scope="col"></th><th v-for="h in 24" :key="h" scope="col" class="text-end">{{ digits(String(h - 1).padStart(2, '0')) }}</th></tr></thead>
          <tbody><tr v-for="(row, wd) in heat.H" :key="wd"><th scope="row" class="fw-normal">{{ dayNames[wd] }}</th><td v-for="(n, h) in row" :key="h" class="text-end">{{ fmt(n) }}</td></tr></tbody>
        </table></div>
        <template v-else>
        <div class="z-wkh" role="img" :aria-label="t('When entries come in')">
          <template v-for="(row, wd) in heat.H" :key="wd">
            <span class="z-wkh-day">{{ dayNames[wd] }}</span>
            <i v-for="(n, h) in row" :key="h" :class="`z-wkh-c is-${heatLevel(n)}`" :title="`${dayNames[wd]} ${digits(String(h).padStart(2, '0'))}:00 · ${fmt(n)}`"></i>
          </template>
          <span></span><span v-for="h in 24" :key="'h' + h" class="z-wkh-hr">{{ (h - 1) % 6 === 0 ? digits(h - 1) : '' }}</span>
        </div>
        <div class="z-wkh-key small text-secondary"><span>{{ t('Fewer') }}</span><i v-for="l in 5" :key="l" :class="`z-wkh-c is-${l - 1}`"></i><span>{{ t('More') }}</span></div>
        </template>
      </div>
    </div>
  </div>
</div>
<div v-if="growth" class="row row-cards mb-3">
  <div class="col-12">
    <div class="card">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-trending-up me-2"></i>{{ t('Words over time') }}</h3><div class="card-actions text-secondary small">{{ t('{n} words in all', { n: fmt(d.stats.wordGrowth.values[d.stats.wordGrowth.values.length - 1] || 0) }) }}</div></div>
      <div class="card-body"><ZChart tools :spec="{ type: 'area', height: 260, legend: true, dualAxis: true, series: [{ name: t('Words in all'), data: d.stats.wordGrowth.values }, { name: t('Entries in all'), data: d.stats.wordGrowth.entries }], labels: d.stats.wordGrowth.labels, colors: ['orange', 'primary'] }" :label="t('Words over time')" /></div>
    </div>
  </div>
</div>
      </template>
    </div>
  </div>
</div>
</div>
</template>
