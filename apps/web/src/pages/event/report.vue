<!-- An event's end report:
     its numbers, a day-by-day chart, the winners once results are open, some of the work and the wikis; to
     print or save as PDF, to copy as wikitext, or (organizers) to put on a wiki page with their own login (sent
     in place). Printing and copying are lib/ui.ts's [data-print] and [data-copy]. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, watch } from 'vue';
import { setTitle } from '@/lib/title';
import { submitter } from '@/pages/admin/kit';
import { evApi, evText, useEvData } from '@/components/event/evKit';
import NotFound from '@/pages/NotFound.vue';

const props = defineProps<{ event: Record<string, any> }>();
const { t, tn, fmt, fd } = evText(props.event);
const { data: d, missing, load } = useEvData<any>(props.event, 'report');
const contest = computed(() => props.event.contest as any);
const base = computed(() => props.event.base as string);
watch(() => contest.value.title, (title) => setTitle(`Report — ${title}`), { immediate: true });

const W = 720;
const H = 120;
const view = computed(() => {
  if (!d.value) return null;
  const r = d.value.r;
  const N = r.nums;
  const vals: number[] = (r.series && r.series.values) || [];
  const max = Math.max(1, ...vals);
  const bw = vals.length ? W / vals.length : W;
  const bars = vals.map((v, i) => { const h = Math.round((v / max) * H); return { x: (i * bw + bw * 0.12).toFixed(1), y: H - h, w: Math.max(1, bw * 0.76).toFixed(1), h, title: `${r.series.labels[i]}: ${v}` }; });
  const tiles: [string, number, string, string][] = [['users', N.participants, t('Participants'), 'blue'], ['files', N.entries, t('Entries'), 'azure'], ['circle-check', N.accepted, t('Accepted'), 'green'], ['letter-case', N.words, t('Accepted words'), 'purple'], ['grid-scan', N.reviews, t('Reviews'), 'orange'], ['gavel', N.reviewers, t('Reviewers'), 'yellow']];
  return { r, c: r.c, N, vals, bars, tiles };
});
const MEDAL = ['🥇', '🥈', '🥉'];
const postAt = computed(() => evApi(props.event, 'report/wiki').replace(/^\/api/, ''));
const onSubmit = submitter(async (r) => { if (r.ok !== false) await load(); });
</script>

<template>
  <NotFound v-if="missing" />
  <div v-else-if="d && view" class="z-report" @submit="onSubmit">
    <div class="z-report-bar d-print-none">
      <a class="btn btn-ghost-secondary" :href="base"><i class="ti ti-arrow-left me-1"></i>{{ t('Back') }}</a>
      <button class="btn btn-primary ms-auto" type="button" data-print><i class="ti ti-file-type-pdf me-1"></i>{{ t('Print or save as PDF') }}</button>
      <button class="btn" type="button" :data-copy="d.wiki"><i class="ti ti-brand-wikipedia me-1"></i>{{ t('Copy wikitext') }}</button>
    </div>

    <header class="z-report-head">
      <span class="z-report-logo"><img v-if="view.c.logoUrl" :src="view.c.logoUrl" alt=""><i v-else class="ti ti-report-analytics"></i></span>
      <div class="min-w-0">
        <div class="z-report-kicker">{{ t('Report') }}<template v-if="!view.r.final"> · {{ t('not final') }}</template></div>
        <h1>{{ view.c.title }}</h1>
        <div class="z-report-meta">
          <span><i class="ti ti-calendar"></i>{{ view.c.startDate ? fd(view.c.startDate, view.c.timezone) : '' }} – {{ view.c.endDate ? fd(view.c.endDate, view.c.timezone) : '' }}</span>
          <span v-if="view.c.primaryWiki"><i class="ti ti-world"></i>{{ d.primaryWikiName }}{{ view.r.wikis.length > 1 ? ' +' + fmt(view.r.wikis.length - 1) : '' }}</span>
          <span v-else><i class="ti ti-world"></i>{{ tn('{n} wiki', '{n} wikis', view.r.wikis.length) }}</span>
        </div>
      </div>
    </header>

    <section class="z-report-tiles">
      <div v-for="[icon, n, label, color] in view.tiles" :key="icon" class="z-report-tile"><i :class="`ti ti-${icon} text-${color}`"></i><b>{{ fmt(n || 0) }}</b><small>{{ label }}</small></div>
    </section>
    <p v-if="view.N.stand != null || view.N.withAccepted" class="z-report-note"><template v-if="view.N.withAccepted"><i class="ti ti-user-check"></i>{{ t('{n} people had something accepted', { n: fmt(view.N.withAccepted) }) }}</template><template v-if="view.N.stand != null"> · <i class="ti ti-shield-check"></i>{{ t('{n}% of accepted articles still stand', { n: fmt(view.N.stand) }) }}</template></p>

    <section v-if="view.vals.length > 1" class="z-report-sec">
      <h2>{{ t('Entries per day') }}</h2>
      <svg class="z-report-chart" :viewBox="`0 0 ${W} ${H + 18}`" role="img" :aria-label="t('Entries per day')">
        <rect v-for="(b, i) in view.bars" :key="i" :x="b.x" :y="b.y" :width="b.w" :height="b.h" rx="2"><title>{{ b.title }}</title></rect>
        <line x1="0" :y1="H + 0.5" :x2="W" :y2="H + 0.5" />
        <text x="0" :y="H + 14">{{ view.r.series.labels[0] }}</text><text :x="W" :y="H + 14" text-anchor="end">{{ view.r.series.labels[view.vals.length - 1] }}</text>
      </svg>
    </section>

    <section class="z-report-sec">
      <h2>{{ t('Results') }}</h2>
      <p v-if="!view.r.open" class="text-secondary"><i class="ti ti-lock me-1"></i>{{ t('The results are not open yet.') }}</p>
      <p v-else-if="!view.r.winners.length" class="text-secondary">{{ t('No results yet.') }}</p>
      <ol v-else class="z-report-podium">
        <li v-for="w in view.r.winners" :key="w.rank + (w.name || '')" :class="w.rank <= 3 ? `is-top is-${w.rank}` : ''"><span class="z-report-rank">{{ w.rank <= 3 ? MEDAL[w.rank - 1] : fmt(w.rank) }}</span><span class="z-report-name">{{ w.name || '—' }}</span><span class="z-report-fig"><i class="ti ti-circle-check"></i>{{ fmt(w.accepted) }}</span><span v-if="w.words" class="z-report-fig"><i class="ti ti-letter-case"></i>{{ fmt(w.words) }}</span></li>
      </ol>
    </section>

    <section v-if="view.r.pictures && view.r.pictures.length" class="z-report-sec">
      <h2>{{ t('Some of the work') }}</h2>
      <div class="z-report-pics">
        <a v-for="p in view.r.pictures" :key="p.url" class="z-report-pic" :href="p.url" target="_blank" rel="noopener">
          <span class="z-report-pic-img"><img v-if="p.thumb" :src="p.thumb" alt="" loading="lazy"><i v-else class="ti ti-file-text"></i></span>
          <b>{{ p.title }}</b>
          <small>{{ p.wikiName }}<template v-if="p.words"> · {{ t('{n} words', { n: fmt(p.words) }) }}</template><template v-if="p.by"> · {{ p.by }}</template></small>
        </a>
      </div>
    </section>

    <section v-if="view.r.wikis.length" class="z-report-sec">
      <h2>{{ t('Wikis') }}</h2>
      <table class="table table-sm z-report-table"><thead><tr><th>{{ t('Wiki') }}</th><th class="text-end">{{ t('Participants') }}</th><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Accepted') }}</th></tr></thead>
        <tbody><tr v-for="w in view.r.wikis" :key="w.wiki"><td>{{ w.name }}</td><td class="text-end">{{ fmt(w.participants) }}</td><td class="text-end">{{ fmt(w.entries) }}</td><td class="text-end">{{ fmt(w.approved) }}</td></tr></tbody>
      </table>
    </section>

    <section v-if="d.canPost" class="z-report-sec d-print-none">
      <h2><i class="ti ti-upload me-1"></i>{{ t('Put it on a wiki page') }}</h2>
      <p v-if="!d.hasToken" class="text-secondary small">{{ t('Log in with your Wikimedia account to send messages.') }}</p>
      <template v-else>
        <form method="post" :action="postAt" class="d-flex gap-2" :data-confirm="t('This replaces the whole page with the report. Go on?')">
          <input class="form-control" name="page" required maxlength="250" :placeholder="t('e.g. Wikipedia:Event/2026/Report')" :aria-label="t('Page')">
          <button class="btn btn-primary" type="submit" :title="t('Put it on a wiki page')" :aria-label="t('Put it on a wiki page')"><i class="ti ti-send"></i></button>
        </form>
        <div class="form-hint">{{ t('Posted with your own account on {wiki}.', { wiki: d.primaryWikiName }) }}</div>
      </template>
    </section>

    <footer class="z-report-foot">{{ t('Made with Zury') }} · {{ fd(new Date(), view.c.timezone) }}</footer>
  </div>
</template>
