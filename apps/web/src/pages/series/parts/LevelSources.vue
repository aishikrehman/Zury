<!-- Where an edition's or a series' events come from:
     Sync (events that come into Zury from Feather or Fountain and stay up to date) and Track (another site's
     numbers, only watched). Each has two sizes: an umbrella or a single contest. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { shell } from '@/lib/shell';
import { t, tn, fmt, fdt, NIB } from '../srcKit';
import { srcGo } from '../behave';

const props = defineProps<{ umbrellas: { title: string; code: string; auto: boolean; syncedAt: unknown; base: string }[]; events: any[]; trackers: any[]; trackAction: string; canRun: boolean; importable: boolean; importAction?: string; importType?: string | null }>();

const ownSync = (e: any): [string, boolean] | null => (e.wikis || []).map((w: any) => (w.featherCode && !w.featherTrackOnly ? ['feather', !!w.featherAuto] : w.fountainCode && !w.fountainTrackOnly ? ['fountain', !!w.fountainAuto] : null)).find(Boolean) || null;
// An edition that follows an umbrella: its Feather events came with it; the rest sync on their own.
const viaUmb = (x: { e: any; s: [string, boolean] }) => !!x.e._umb && x.s[0] === 'feather';
const synced = computed(() => (props.events || []).map((e) => ({ e, s: ownSync(e) })).filter((x): x is { e: any; s: [string, boolean] } => !!x.s));
const underOf = (code: string) => synced.value.filter((x) => viaUmb(x) && x.e._umb === code);
const single = computed(() => synced.value.filter((x) => !viaUmb(x)));
const icon = (k: string) => (k === 'feather' ? '<i class="ti ti-feather"></i>' : k === 'fountain' ? NIB : k === 'dashboard' ? '<i class="ti ti-school"></i>' : '<i class="ti ti-photo"></i>');
const SITE: Record<string, string> = { feather: 'Feather', fountain: 'Fountain', umbrella: 'Feather' };
const goes = computed(() => ['feather', 'fountain'].map((k) => { const of = single.value.filter((x) => x.s[0] === k); const on = of.filter((x) => x.s[1]).length; return { k, n: of.length, on }; }).filter((g) => g.n));
const nSync = computed(() => props.umbrellas.length + single.value.length);
const shown = computed(() => props.canRun || props.umbrellas.length || synced.value.length || props.trackers.length);

// Track: Feather, Fountain, Outreach Dashboard, CampWiz.
const SITES: Record<string, [string, string]> = { fountain: ['Fountain', 'Links or codes, one per line'], feather: ['Feather', 'Links or codes, one per line'], dashboard: ['Dashboard', 'Course or campaign links, one per line'], campwiz: ['CampWiz', 'Link | Commons category, one per line'] };
const hrefOf = (tr: any) => (tr.kind === 'dashboard' ? '/tools/tracking/dashboard/' + String(tr.code).split('/').map(encodeURIComponent).join('/') : ['fountain', 'feather'].includes(tr.kind) ? '/tools/tracking/' + tr.kind + '/' + encodeURIComponent(tr.code) : /^https?:/.test(tr.code) ? tr.code : '/tools/tracking');
const csrf = computed(() => shell.csrfToken || '');

// Each tracked item's numbers (and whether it is a bundle), read after the page; organizers only.
const nums = ref<Record<string, any>>({});
let alive = true;
let again: ReturnType<typeof setTimeout> | null = null;
async function readNums(retry: boolean) {
  if (!props.canRun || !props.trackers.length) return;
  const all = await fetch(`/api${props.trackAction}/numbers`, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  if (!alive) return;
  nums.value = all || {};
  if (retry && Object.values(nums.value).some((d: any) => d && d.pending)) again = setTimeout(() => { void readNums(false); }, 6000);
}
const numText = (d: any) => {
  if (!d || d.pending || d.failed) return '';
  const parts: string[] = [];
  if (d.participants != null) parts.push(t('{n} people', { n: fmt(d.participants) }));
  if (d.articles != null) parts.push(t('{n} articles', { n: fmt(d.articles) }));
  if (d.accepted != null) parts.push(t('{n} accepted', { n: fmt(d.accepted) }));
  return parts.length ? ' · ' + parts.join(' · ') : '';
};
onMounted(() => { void readNums(true); });
watch(() => props.trackers.map((x) => x.id).join(','), () => { void readNums(true); });
onBeforeUnmount(() => { alive = false; if (again) clearTimeout(again); });
</script>

<template>
<section v-if="shown" class="z-src2 mb-3" @click="srcGo">
  <div class="z-src2-col">
    <div class="z-src2-head">
      <span class="z-src2-ic"><i class="ti ti-refresh"></i></span>
      <div class="min-w-0"><b>{{ t('Sync') }}<span v-if="synced.length" class="z-src2-n">{{ fmt(synced.length) }}</span></b></div>
      <button v-if="canRun && importable && nSync" class="z-chat2-icon ms-auto" type="button" data-bs-toggle="collapse" data-bs-target="#add-fountain" :title="t('Add')" :aria-label="t('Add')"><i class="ti ti-plus"></i></button>
    </div>
    <div v-if="!nSync && !(canRun && importable && importAction)" class="z-src2-blank"><i class="ti ti-refresh"></i><span>{{ t('Nothing yet.') }}</span></div>
    <div v-for="u in umbrellas" :key="u.code" class="z-src2-row">
      <span class="z-src2-site" v-html="icon('feather')"></span>
      <div class="min-w-0 flex-fill">
        <a class="fw-semibold text-truncate d-block" :href="`https://feather.toolforge.org/contests/${encodeURIComponent(u.code)}`" target="_blank" rel="noopener">{{ u.title || u.code }}</a>
        <small class="text-secondary"><span :class="`z-src2-state${u.auto ? ' is-on' : ''}`" :title="u.auto ? t('Sync on') : t('Sync off')"><i></i>{{ u.auto ? t('Turned on') : t('Turned off') }}</span><template v-if="u.syncedAt"> · <i class="ti ti-clock"></i> {{ fdt(u.syncedAt) }}</template><template v-if="underOf(u.code).length"> · {{ tn('{n} event', '{n} events', underOf(u.code).length) }}</template></small>
      </div>
      <div class="z-src2-acts">
        <template v-if="canRun && u.base">
          <form v-if="u.auto" method="post" :action="`${u.base}/feather/sync`"><input type="hidden" name="_csrf" :value="csrf"><button class="z-chat2-icon" type="submit" :title="t('Sync now')" :aria-label="t('Sync now')"><i class="ti ti-refresh"></i></button></form>
          <form method="post" :action="`${u.base}/feather/auto`"><input type="hidden" name="_csrf" :value="csrf"><input type="hidden" name="on" :value="u.auto ? '' : '1'"><button class="z-chat2-icon" type="submit" :title="u.auto ? t('Turn sync off') : t('Turn sync on')" :aria-label="u.auto ? t('Turn sync off') : t('Turn sync on')"><i :class="`ti ti-${u.auto ? 'player-pause' : 'player-play'}`"></i></button></form>
          <form method="post" :action="`${u.base}/feather/unlink`" :data-confirm="t('Stop following this umbrella? The events it brought stay, and stop syncing.')"><input type="hidden" name="_csrf" :value="csrf"><button class="z-chat2-icon" type="submit" :title="t('Unlink')" :aria-label="t('Unlink')"><i class="ti ti-link-off"></i></button></form>
        </template>
        <button v-if="underOf(u.code).length" class="z-chat2-icon" type="button" data-src-go="umbrella" :title="t('Show them in the list below')" :aria-label="t('Show them in the list below')"><i class="ti ti-filter"></i></button>
      </div>
    </div>
    <button v-for="g in goes" :key="g.k" type="button" class="z-src2-go" :data-src-go="g.k" :title="t('Show them in the list below')"><span class="z-src2-site" v-html="icon(g.k)"></span><span class="z-src2-go-t"><b>{{ t(SITE[g.k] || g.k) }}</b><small>{{ tn('{n} event', '{n} events', g.n) }}</small></span><span class="z-src2-pills"><span v-if="g.on" class="z-src2-pill is-on"><i></i>{{ t('Turned on') }} {{ fmt(g.on) }}</span><span v-if="g.n - g.on" class="z-src2-pill"><i></i>{{ t('Turned off') }} {{ fmt(g.n - g.on) }}</span></span><i class="ti ti-filter z-src2-show"></i></button>
    <form v-if="canRun && importable && importAction" method="post" :action="importAction" :class="`z-trk-form${nSync ? ' collapse' : ' is-first'}`" id="add-fountain">
      <input type="hidden" name="_csrf" :value="csrf">
      <input type="hidden" name="mode" value="import">
      <textarea class="form-control" name="code" rows="2" required placeholder="https://feather.toolforge.org/contests/…&#10;https://fountain.toolforge.org/editathons/…"></textarea>
      <div class="d-flex align-items-center gap-2 mt-2">
        <input v-if="importType" type="hidden" name="type" :value="importType">
        <select v-else class="form-select form-select-sm w-auto" name="type" :aria-label="t('Type')"><option value="writing">{{ t('Writing contest') }}</option><option value="editathon">{{ t('Edit-a-thon') }}</option></select>
        <button class="btn btn-primary ms-auto" type="submit">{{ t('Add') }}</button>
      </div>
    </form>
  </div>

  <div class="z-src2-col">
    <div class="z-src2-head">
      <span class="z-src2-ic"><i class="ti ti-radar"></i></span>
      <div class="min-w-0"><b>{{ t('Tracking') }}<span v-if="trackers.length" class="z-src2-n">{{ fmt(trackers.length) }}</span></b></div>
      <button v-if="canRun && trackers.length" class="z-chat2-icon ms-auto" type="button" data-bs-toggle="collapse" data-bs-target="#add-track" aria-expanded="false" :title="t('Add')" :aria-label="t('Add')"><i class="ti ti-plus"></i></button>
    </div>
    <div v-if="!trackers.length && !canRun" class="z-src2-blank"><i class="ti ti-radar"></i><span>{{ t('Nothing yet.') }}</span></div>
    <ul v-if="trackers.length" class="z-src2-trk" :data-src-nums="`${trackAction}/numbers`">
      <li v-for="tr in trackers" :key="tr.id" :data-trk="tr.id">
        <span class="z-src2-site" v-html="icon(tr.kind)"></span>
        <div class="min-w-0 flex-fill">
          <a class="fw-semibold text-truncate d-block" :href="hrefOf(tr)" data-trk-name>{{ nums[tr.id]?.name || `${tr.code}${tr.category ? ' · ' + tr.category : ''}` }}</a>
          <small class="text-secondary"><span data-trk-size>{{ nums[tr.id]?.umbrella ? t('Feather bundle') : t((SITES[tr.kind] || SITES.fountain)[0]) }}</span><span data-trk-n>{{ numText(nums[tr.id]) }}<template v-if="nums[tr.id]?.failed"> · <span class="text-danger" :title="t('Could not read it now. Try again later.')" :aria-label="t('Could not read it now. Try again later.')" role="img"><i class="ti ti-alert-triangle"></i></span></template></span></small>
        </div>
        <div v-if="canRun" class="z-src2-acts">
          <a v-if="tr.kind === 'fountain' || tr.kind === 'feather'" class="z-chat2-icon" :href="hrefOf(tr)" :title="t('Words, people, quality')" :aria-label="t('Analysis')"><i class="ti ti-chart-dots"></i></a>
          <form v-if="tr.kind === 'fountain'" method="post" :action="`${trackAction}/${tr.id}/import`" :data-confirm="t('Copy its entries and reviews into Zury now?')"><input type="hidden" name="_csrf" :value="csrf"><button class="z-chat2-icon" type="submit" :title="t('Import into Zury (then it syncs)')" :aria-label="t('Import')"><i class="ti ti-download"></i></button></form>
          <form method="post" :action="`${trackAction}/${tr.id}/remove`" :data-confirm="t('Stop tracking this?')"><input type="hidden" name="_csrf" :value="csrf"><button class="z-chat2-icon" type="submit" :title="t('Stop tracking')" :aria-label="t('Stop tracking')"><i class="ti ti-link-off"></i></button></form>
        </div>
      </li>
    </ul>
    <form v-if="canRun" method="post" :action="trackAction" :class="`z-trk-form${trackers.length ? ' collapse' : ' is-first'}`" id="add-track">
      <input type="hidden" name="_csrf" :value="csrf">
      <textarea class="form-control" name="code" rows="2" required :aria-label="t('Track')" placeholder="https://feather.toolforge.org/contests/…&#10;https://fountain.toolforge.org/editathons/…"></textarea>
      <div class="d-flex align-items-center gap-2 mt-2"><button class="btn btn-primary ms-auto" type="submit">{{ t('Add') }}</button></div>
    </form>
  </div>
</section>
</template>
