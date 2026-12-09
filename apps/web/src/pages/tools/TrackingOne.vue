<!-- One tracked editathon or campaign, laid out like an event page: the same header and tabs (overview, entries, results, statistics).
     Fountain, Feather and Dashboard pages are read in full on this device after the page shows (track.ts). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { shallowRef, computed, watch, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import { zDialog } from '@/lib/dialog';
import NotFound from '@/pages/NotFound.vue';
import { trackInit } from './track';

const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: unknown) => text.value.formatNumber(n);
const fd = (d: unknown) => text.value.formatDate(d);
const STATUSES: Record<string, { label: string; badge: string }> = { upcoming: { label: 'Upcoming', badge: 'info' }, active: { label: 'Active', badge: 'success' }, completed: { label: 'Completed', badge: 'dark' } };

const d = shallowRef<any | null>(null);
const missing = shallowRef(false);
async function load() {
  const p = route.params;
  const q = new URLSearchParams();
  if (p.school) { q.set('school', String(p.school)); q.set('course', String(p.course)); } else if (p.kind) { q.set('kind', String(p.kind)); q.set('code', String(p.code)); } else q.set('id', String(p.id));
  d.value = null; missing.value = false;
  try {
    const r = await api(`/api/tools/tracking/one?${q.toString()}`);
    if (r.go) { void router.replace(r.go); return; }
    d.value = r;
    setTitle('Tracking — Zury');
    await nextTick();
    trackInit();
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) missing.value = true; else throw e;
  }
}
watch(() => route.path, () => { if (route.path.startsWith('/tools/tracking/')) void load(); }, { immediate: true });

const V = computed(() => {
  const r = d.value;
  const tracker = r.tracker;
  const tr = r.trackers[0] || tracker;
  const data = tr.data || {};
  const isFe = tracker.kind === 'feather'; const isD = tracker.kind === 'dashboard'; const isF = tracker.kind === 'fountain' || isFe || isD;
  const dashUrl = isD ? 'https://outreachdashboard.wmflabs.org/courses/' + String(tracker.code).split('/').map(encodeURIComponent).join('/') : '';
  const name = isF ? (data.name || tracker.code) : ((data.info && data.info.name) || data.category || tracker.code);
  const start = isF ? data.start : data.info && data.info.start; const end = isF ? data.finish : data.info && data.info.end;
  const now = Date.now(); const tS = start ? new Date(start).getTime() : null; const tE = end ? new Date(end).getTime() : null;
  const state = tS && now < tS ? 'upcoming' : tE && now > tE ? 'completed' : tS ? 'active' : null;
  const st = state ? STATUSES[state] : null;
  const link = isD ? dashUrl : isFe ? (data.url || '#') : isF ? 'https://fountain.toolforge.org/editathons/' + encodeURIComponent(tracker.code) : (/^https?:/.test(tracker.code) ? tracker.code : 'https://commons.wikimedia.org/wiki/Category:' + encodeURIComponent((tracker.category || '').replace(/ /g, '_')));
  const tabs: [string, string][] = isF ? [['overview', t('Overview')], ['entries', t('Submissions')], ['results', t('Results')], ['statistics', t('Statistics')]] : [];
  return { tracker, data, isFe, isD, isF, dashUrl, name, start, end, state, st, stc: st ? (st.badge === 'dark' ? 'secondary' : st.badge) : '', tE, now, link, tabs, cw: r.trackers.filter((x: any) => x.kind === 'campwiz' || !['fountain', 'feather', 'dashboard'].includes(x.kind)) };
});

// Asked first (asked here: the site-wide question would come after this handler).
async function stop() {
  if (!(await zDialog.confirm(t('Stop tracking this?'), { danger: true }))) return;
  const r = await api(`/api/tools/tracking/${V.value.tracker.id}/remove`, { method: 'POST', body: {} });
  if (r.success) say('success', t(r.success.text));
  void router.push('/tools/tracking');
}
// The campaign's own address for a CampWiz tracker (the trackers partial's link).
const cwLink = (tr: any) => (/^https?:/.test(tr.code) ? tr.code : (tr.code ? 'https://campwiz.toolforge.org/campaign/' + encodeURIComponent(tr.code) : 'https://commons.wikimedia.org/wiki/Category:' + encodeURIComponent((tr.category || '').replace(/ /g, '_'))));
const cwName = (tr: any) => { const x = tr.data || {}; return (x.info && x.info.name) || x.category || tr.code; };
</script>

<template>
<NotFound v-if="missing" />
<template v-else-if="d">
<header class="z-evhead d-print-none has-proj" :style="`--z-proj: ${d.proj.color}`">
  <div class="container-xl">
    <div class="z-evhead-main">
      <span class="z-evhead-logo is-proj" :style="`background-image: url('${d.proj.logo}')`"></span>
      <div class="z-evhead-text">
        <nav class="z-evhead-path" :aria-label="t('Breadcrumb')"><RouterLink to="/tools/tracking"><i class="ti ti-radar" aria-hidden="true"></i>{{ t('Tracking') }}</RouterLink></nav>
        <h1 class="z-evhead-title" :data-cw-name="V.isF ? undefined : ''">{{ V.name }}</h1>
        <div class="z-evhead-meta">
          <template v-if="V.st"><span :class="`z-evhead-status is-${V.stc}`"><i></i><span class="z-status-word">{{ t(V.st.label) }}</span></span>
            <span v-if="V.state === 'active' && V.tE" class="text-secondary small"><i class="ti ti-hourglass me-1"></i>{{ tn('{n} day left', '{n} days left', Math.max(0, Math.ceil((V.tE - V.now) / 86400000))) }}</span></template>
          <span class="badge bg-azure-lt"><i :class="`ti ti-${V.isD ? 'school' : V.isFe ? 'feather' : V.isF ? 'droplet' : 'photo'} me-1`"></i>{{ V.isD ? t('Tracked on Dashboard') : V.isFe ? t('Tracked on Feather') : V.isF ? t('Tracked on Fountain') : t('Tracked on CampWiz') }}</span>
        </div>
        <div class="z-evhead-facts">
          <span v-if="V.start" class="z-evhead-dates"><i class="ti ti-calendar"></i>{{ fd(V.start) }}{{ V.end ? ' – ' + fd(V.end) : '' }}</span>
          <span v-if="V.data.wiki"><i class="ti ti-world"></i>{{ d.wikiName }}</span>
          <span v-if="V.data.jury"><i class="ti ti-gavel"></i>{{ tn('{n} reviewer', '{n} reviewers', V.data.jury) }}</span>
        </div>
      </div>
      <div class="z-evhead-actions">
        <a class="btn btn-ghost-secondary" :href="V.link" target="_blank" rel="noopener"><i class="ti ti-world me-1"></i>{{ t('Open') }}</a>
        <form v-if="d.mine" method="post" :action="`/tools/tracking/${V.tracker.id}/remove`" @submit.prevent="stop"><button class="btn btn-icon btn-ghost-danger" type="submit" :title="t('Stop')" :aria-label="t('Stop')"><i class="ti ti-trash"></i></button></form>
      </div>
    </div>
    <nav v-if="V.tabs.length" class="z-evhead-tabs" :aria-label="t('Event')">
      <a v-for="([key, label], i) in V.tabs" :key="key" :class="i ? '' : 'active'" :href="`#${key}`" :data-pane-link="key" :aria-current="i ? undefined : 'page'">{{ label }}</a>
    </nav>
  </div>
</header>
<div class="page-body"><div class="container-xl">
  <template v-if="V.isF">
    <div v-if="V.isD" v-once :data-track-dash="V.dashUrl" :data-track-key="`${V.tracker.kind}:${V.tracker.code}`">
      <div class="card" data-track-wait><div class="card-body text-secondary"><span class="spinner-border spinner-border-sm me-2"></span><span data-track-state>{{ t('Reading every article…') }}</span></div></div>
    </div>
    <div v-else v-once :data-track="`/api/tools/tracking/${V.tracker.kind}/${encodeURIComponent(V.tracker.code)}/articles`" :data-track-key="`${V.tracker.kind}:${V.tracker.code}`">
      <div class="card" data-track-wait><div class="card-body text-secondary"><span class="spinner-border spinner-border-sm me-2"></span><span data-track-state>{{ t('Reading every article…') }}</span></div></div>
    </div>
  </template>
  <section v-else-if="V.cw.length" class="z-trackers mb-3">
    <div v-for="tr in V.cw" :key="tr.id || tr.code" class="card mb-3 z-tracked">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-photo me-2"></i><span data-cw-name>{{ cwName(tr) }}</span> <span class="badge bg-azure-lt ms-2">{{ t('Tracked on CampWiz') }}</span></h3>
        <div class="card-actions d-flex align-items-center gap-2"><a :href="cwLink(tr)" target="_blank" rel="noopener">{{ t('Open') }} <i class="ti ti-external-link"></i></a></div></div>
      <div class="card-body">
        <div v-if="tr.pending" class="text-secondary"><i class="ti ti-hourglass me-2"></i>{{ t('Counting; refresh in a minute.') }}</div>
        <div v-else-if="tr.failed" class="text-secondary">{{ t('Could not read it now. Try again later.') }}</div>
        <div v-else v-once :data-track-cw="tr.data && tr.data.id ? '/api/tools/tracking/campwiz/' + encodeURIComponent(tr.data.id) + '/info' : ''" :data-cw-cat="(tr.data && tr.data.category) || ''">
          <div class="small text-secondary mb-2" data-cw-dates hidden><i class="ti ti-calendar me-1"></i><span></span></div>
          <template v-if="tr.data && tr.data.category">
            <div class="z-cmp"><div><div class="z-cmp-n" data-cw-n="files"><span class="spinner-border spinner-border-sm"></span></div><div class="text-secondary small">{{ t('Files') }}</div></div><div><div class="z-cmp-n" data-cw-n="uploaders">–</div><div class="text-secondary small">{{ t('Uploaders') }}</div></div></div>
            <div data-cw-top hidden><div class="z-set-head mt-3">{{ t('Most files') }}</div><ol class="z-tracked-top"></ol></div>
          </template>
          <div v-else class="text-secondary small">{{ t('Add the campaign’s Commons category to see its numbers.') }}</div>
          <div class="small text-secondary mt-2 d-flex align-items-center gap-2"><i class="ti ti-device-laptop" :title="t('Kept on this device')"></i><span data-cw-state></span></div>
        </div>
      </div>
    </div>
  </section>
</div></div>
</template>
</template>
