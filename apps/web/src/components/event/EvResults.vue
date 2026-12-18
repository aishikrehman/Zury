<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, watch } from 'vue';
import SpotArt from '@/components/SpotArt.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import EvStats from '@/components/event/EvStats.vue';
import EvResultsCopy from '@/components/event/EvResultsCopy.vue';
import { evText, useEvData } from '@/components/event/evKit';
import { api, ApiError } from '@/lib/api';
import { zDialog } from '@/lib/dialog';
import { say } from '@/lib/toast';
import { apiFor } from '@/components/event/orgPost';

const props = defineProps<{ event: Record<string, any> }>();
const emit = defineEmits<{ missing: [boolean] }>();
const { t, tn, fmt, fdt } = evText(props.event);
const { data: d, missing, load } = useEvData<any>(props.event, 'results');
const contest = computed(() => props.event.contest as any);
const base = computed(() => props.event.base as string);
watch(missing, (m) => emit('missing', m), { immediate: true });


const medal: Record<number, string> = { 1: 'gold', 2: 'silver', 3: 'bronze' };
const podium = computed(() => { const rows: any[] = (d.value && d.value.showRanking && d.value.rows) || []; const top = rows.filter((r) => r.rank >= 1 && r.rank <= 3).slice(0, 3); return top.length >= 2 ? top : []; });
const SUMMARY: [string, string, string][] = [['wiki', 'Wikitext (for a wiki page)', 'brand-wikipedia'], ['md', 'Markdown', 'markdown'], ['csv', 'CSV', 'file-spreadsheet'], ['xls', 'Excel', 'file-spreadsheet']];
const EXPORTS = computed<[string, string, string][]>(() => [['csv', 'CSV', 'file-type-csv'], ['xls', 'Excel', 'file-spreadsheet'], ['wiki', t('Wikitext'), 'brand-wikipedia'], ['md', 'Markdown', 'markdown'], ['txt', 'TXT', 'file-text'], ['json', 'JSON', 'braces']]);
const allW = (r: any) => (d.value.withWordsBy && r.wordsBy ? (r.wordsBy.approved || 0) + (r.wordsBy.pending || 0) + (r.wordsBy.rejected || 0) : r.words);
const waitingFuture = computed(() => !!(d.value && d.value.waitUntil && new Date(d.value.waitUntil) > new Date()));
const iso = (x: unknown) => new Date(x as string).toISOString();
const r1 = (n: unknown) => fmt(Math.round(Number(n) * 10) / 10);
const handTitle = (h: any) => t('Set by hand by {name}: {reason}', { name: h.by, reason: h.reason });
async function sendHand(id: number, body: Record<string, unknown>) {
  try {
    const r: any = await api(apiFor(props.event as any, `/review/${id}/override`), { method: 'POST', body });
    if (r && r.ok === false) { say('error', t(r.message || 'Not saved.')); return; }
    await load();
  } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Not saved.')); }
}
async function setHand(w: any) {
  const score = await zDialog.prompt(t('Final score (set by hand)'), { min: 1 });
  if (score == null) return;
  const reason = await zDialog.prompt(t('Reason (needed)'), { min: 1 });
  if (reason == null) return;
  await sendHand(w.id, { score: String(score).trim(), reason: String(reason).trim().slice(0, 500) });
}
async function clearHand(w: any) {
  if (!(await zDialog.confirm(t('Remove what was set by hand? The jury’s value comes back.')))) return;
  await sendHand(w.id, { remove: true });
}
const commons = computed(() => {
  const w = d.value && d.value.winners;
  if (!w || !d.value.canManage) return null;
  const cat = t('{event} winners', { event: contest.value.title });
  const line = (x: any) => `${x.file}|${fmt(x.rank)}. ${x.title}${x.by ? ` — [[User:${x.by}|${x.by}]]` : ''}`;
  const gal = (head: string, list: any[]) => `== ${head} ==\n<gallery mode="packed" heights="220">\n${list.map(line).join('\n')}\n</gallery>`;
  const wt = [gal(t('Winning photos'), w.overall), ...w.awards.map((a: any) => gal(a.name, a.items)), '', `[[Category:${cat}]]`].join('\n\n');
  const files = [...new Set([...w.overall, ...w.awards.flatMap((a: any) => a.items)].map((x: any) => x.file as string))];
  return { cat, wt, files };
});
</script>

<template>
  <section v-if="d" data-live>

  <div class="d-flex flex-wrap align-items-center gap-2 mb-3 z-res-head">
    <div>
      <div class="h3 m-0">{{ t('Results') }}</div>
      <div class="text-secondary small">
        <template v-if="d.published"><i class="ti ti-world me-1"></i>{{ t('Published {date}', { date: fdt(d.published === true ? null : d.published) }) }}</template>
        <template v-else-if="d.waiting"><i class="ti ti-eye-off me-1"></i>{{ t('Hidden until the results are published') }}</template>
        <template v-else><i class="ti ti-lock me-1"></i>{{ t('Not published: only organizers and reviewers see this page.') }}</template>
      </div>
    </div>
    <div class="dropdown">
      <button class="btn btn-icon" type="button" data-bs-toggle="dropdown" aria-expanded="false" :title="t('More')" :aria-label="t('More')"><i class="ti ti-dots"></i></button>
      <div class="dropdown-menu">
        <a class="dropdown-item" :href="`${base}/submissions`"><i class="ti ti-files me-2"></i>{{ t('All entries') }}</a>
        <template v-if="d.canExport">
          <div class="dropdown-divider"></div>
          <h6 class="dropdown-header">{{ t('Summary report') }}</h6>
          <a v-for="[f, label, icon] in SUMMARY" :key="f" class="dropdown-item" :href="`${base}/export/summary.${f}`"><i :class="`ti ti-${icon} me-2`"></i>{{ t(label) }}</a>
        </template>
      </div>
    </div>
      <div v-if="d.progress" class="z-keystats z-res-ks">
        <div class="z-ks is-wait"><b>{{ fmt(d.progress.waiting) }}</b><span>{{ t('Waiting for review') }}</span></div>
        <div class="z-ks is-ok"><b>{{ fmt(d.progress.approved) }}</b><span>{{ t('Approved') }}</span></div>
        <div class="z-ks is-bad"><b>{{ fmt(d.progress.rejected) }}</b><span>{{ t('Rejected') }}</span></div>
        <div class="z-ks"><b>{{ fmt(d.progress.jurors) }}</b><span>{{ t('Reviewers') }}</span></div>
      </div>
  </div>

    <EvResultsCopy v-if="d.copy && d.copy.versions" :event="event" :copy="d.copy" :reload="load" />
    <div v-if="d.waiting" class="card"><div class="card-body text-center py-5">
      <i class="ti ti-hourglass-high text-secondary" style="font-size:2.5rem"></i>
      <template v-if="waitingFuture">
        <div class="text-secondary mt-2">{{ t('Results in') }}</div>
        <div class="z-res-wait mt-1"><span class="z-cdown-left" :data-countdown="iso(d.waitUntil)" :data-d="t('{n}d')" :data-h="t('{n}h')" :data-m="t('{n}m')"></span></div>
        <div class="text-secondary small mt-2"><i class="ti ti-calendar me-1"></i>{{ fdt(d.waitUntil) }}</div>
      </template>
        <div v-else class="text-secondary mt-2">{{ t('The results will appear here once the organizers publish them.') }}</div>
    </div></div>
    <div v-else-if="!d.showRanking" class="alert alert-info"><i class="ti ti-lock"></i><div>{{ t('The ranking is published when the reviewers has finished.') }}</div></div>
    <div v-else-if="!d.rows.length" class="card"><div class="empty">
  <div class="empty-img"><SpotArt kind="medal" /></div>
  <p class="empty-title">{{ t('No results yet') }}</p>
  <p class="empty-subtitle text-secondary">{{ t('The ranking fills in as entries are decided.') }}</p>
</div></div>
  <template v-else>
    <div v-if="d.winners && d.winners.overall.length" class="card mb-3 z-wins" data-view-set>
      <div class="card-header"><h3 class="card-title"><i class="ti ti-trophy me-2"></i>{{ t('Winning photos') }}</h3><span v-if="d.winners.round" class="text-secondary small ms-2">{{ t('Round {n}', { n: fmt(d.winners.round) }) }}</span></div>
      <div class="card-body">
        <template v-for="(grid, gi) in [{ name: '', items: d.winners.overall }, ...d.winners.awards]" :key="gi">
          <div v-if="gi" class="z-win-head"><i class="ti ti-award"></i>{{ grid.name }}</div>
          <div :class="gi ? 'z-win-grid is-small' : 'z-win-grid'">
        <figure v-for="w in grid.items" :key="w.id" class="z-win" :data-view="w.big" :data-view-title="w.title">
          <a :href="`${base}/submissions/${w.id}`" class="z-win-img"><img v-if="w.th" :src="w.th" :alt="w.title" loading="lazy" referrerpolicy="no-referrer"><i v-else class="ti ti-photo"></i></a>
          <span :class="`z-rank z-win-rank${medal[w.rank] ? ' z-' + medal[w.rank] : ''}`">{{ fmt(w.rank) }}</span>
          <button v-if="w.big" type="button" class="z-win-view" data-view-open :title="t('View large')" :aria-label="t('View large')"><i class="ti ti-arrows-maximize"></i></button>
          <figcaption><span class="z-win-t" :title="w.title">{{ w.title }}</span><a v-if="d.showNames && w.by" class="z-win-by" :href="`/users/${encodeURIComponent(w.by).replace(/%20/g, '_')}`"><i class="ti ti-camera"></i>{{ w.by }}</a><span v-if="w.score != null" class="z-win-s"><i class="ti ti-star"></i>{{ r1(w.score) }}</span><span v-if="w.hand" class="z-win-hand" tabindex="0" :title="handTitle(w.hand)" :aria-label="handTitle(w.hand)">({{ t('jury: {v}', { v: w.hand.jury != null ? r1(w.hand.jury) : '–' }) }})<i class="ti ti-pencil"></i></span><span v-if="d.canManage" class="z-win-handbtns"><button type="button" class="btn btn-sm btn-ghost-secondary" :title="t('Set by hand')" @click="setHand(w)"><i class="ti ti-pencil me-1"></i>{{ t('Set by hand') }}</button><button v-if="w.hand" type="button" class="btn btn-sm btn-ghost-danger" :title="t('Back to the jury’s value')" @click="clearHand(w)"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Jury’s value') }}</button></span></figcaption>
        </figure>
          </div>
        </template>
          <details v-if="commons" class="z-win-commons mt-3">
            <summary><i class="ti ti-brand-wikipedia me-1"></i>{{ t('For Commons') }}</summary>
            <div class="row g-2 mt-1">
              <div class="col-md-8"><label class="form-label small">{{ t('Winners gallery (wikitext)') }}</label><textarea id="z-win-wt" class="form-control font-monospace small" rows="9" readonly :value="commons.wt"></textarea><button type="button" class="btn btn-sm mt-1" data-copy-from="#z-win-wt"><i class="ti ti-copy me-1"></i>{{ t('Copy') }}</button></div>
              <div class="col-md-4"><label class="form-label small">{{ t('Add to each winning file') }}</label><input id="z-win-cat" class="form-control font-monospace small" readonly :value="`[[Category:${commons.cat}]]`"><button type="button" class="btn btn-sm mt-1" data-copy-from="#z-win-cat"><i class="ti ti-copy me-1"></i>{{ t('Copy') }}</button>
                <div class="small text-secondary mt-2">{{ t('{n} files', { n: fmt(commons.files.length) }) }}: <template v-for="(f, i) in commons.files.slice(0, 30)" :key="f">{{ i ? ', ' : '' }}<a :href="`https://commons.wikimedia.org/wiki/${encodeURIComponent(f.replace(/ /g, '_'))}`" target="_blank" rel="noopener">{{ f.replace(/^File:/, '') }}</a></template></div>
              </div>
            </div>
          </details>
      </div>
    </div>
    <div v-if="podium.length" class="z-podium mb-3" :aria-label="t('Top three')">
      <div v-for="r in podium" :key="r.rank + (r.username || '')" :class="`card z-pod is-${r.rank}`">
        <div class="card-body">
          <div class="z-pod-av"><UserAvatar class="avatar avatar-lg rounded-circle" :name="d.showNames ? r.username : '?'" /><span class="z-medal">{{ fmt(r.rank) }}</span></div>
          <a v-if="d.showNames" class="z-pod-name" :href="`/users/${encodeURIComponent(r.username).replace(/%20/g, '_')}`">{{ r.username }}</a><span v-else class="z-pod-name text-secondary">{{ t('Participant') }}</span>
          <div class="z-pod-score"><b>{{ fmt(d.withWordsBy && r.wordsBy ? r.wordsBy.approved : d.byWords ? allW(r) : r.points) }}</b><span>{{ d.withWordsBy ? t('Accepted words') : d.byWords ? t('Words') : t('Points') }}</span></div>
        </div>
      </div>
    </div>
    <div class="card">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-list-numbers me-2"></i>{{ t('Leaderboard') }}</h3><div v-if="d.canExport" class="card-actions">
<div class="dropdown">
  <button class="btn  dropdown-toggle" data-bs-toggle="dropdown" aria-expanded="false"><i class="ti ti-download me-1"></i>{{ t('Download') }}</button>
  <div class="dropdown-menu dropdown-menu-end">
    <a v-for="[f, name, icon] in EXPORTS" :key="f" class="dropdown-item" :href="`${base}/export/results.${f}`"><i :class="`ti ti-${icon} me-2`"></i>{{ name }}</a>
  </div>
</div>
</div></div>
      <div class="table-responsive">
        <table class="table table-vcenter card-table z-lb z-no-stack" data-sortable :data-rank-key="d.showNames ? contest.id : undefined">
          <thead><tr>
            <th class="w-1" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Rank') }}<i class="ti ti-selector"></i></button></th><th class="" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Participant') }}<i class="ti ti-selector"></i></button></th><template v-if="d.proof"><th class="text-end" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Proofread') }}<i class="ti ti-selector"></i></button></th><th class="text-end" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Accepted') }}<i class="ti ti-selector"></i></button></th><th class="text-end" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Pending') }}<i class="ti ti-selector"></i></button></th><th class="text-end" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Validated') }}<i class="ti ti-selector"></i></button></th><th class="text-end" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Reverted') }}<i class="ti ti-selector"></i></button></th></template><template v-else><th class="text-end" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Submitted') }}<i class="ti ti-selector"></i></button></th><th class="text-end" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Accepted') }}<i class="ti ti-selector"></i></button></th></template>
            <template v-if="d.withWordsBy"><th class="text-end text-green" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Accepted words') }}<i class="ti ti-selector"></i></button></th><th class="text-end text-yellow" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Pending words') }}<i class="ti ti-selector"></i></button></th><th class="text-end text-red" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Not accepted words') }}<i class="ti ti-selector"></i></button></th></template>
            <th class="text-end" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ d.byWords ? (d.withWordsBy ? t('All words') : t('Words')) : t('Points') }}<i class="ti ti-selector"></i></button></th>
          </tr></thead>
          <tbody>
              <tr v-for="(r, i) in d.rows" :key="i">
                <td class="z-lb-rank" :data-v="r.rank" :data-rank-user="d.showNames ? r.username : undefined" :data-rank="d.showNames ? r.rank : undefined"><span :class="`z-rank${medal[r.rank] ? ' z-' + medal[r.rank] : ''}`">{{ fmt(r.rank) }}</span></td>
                <td class="z-lb-name" :data-v="d.showNames ? r.username : ''"><a v-if="d.showNames" :href="`/users/${encodeURIComponent(r.username).replace(/%20/g, '_')}`">{{ r.username }}</a><span v-else class="text-secondary">{{ t('Participant') }}</span></td>
                <template v-if="d.proof && r.proof"><td class="text-end z-lb-stat" :data-v="r.proof.proofread" :data-label="t('Proofread')">{{ fmt(r.proof.proofread) }}</td><td class="text-end z-lb-stat" :data-v="r.proof.accepted" :data-label="t('Accepted')">{{ fmt(r.proof.accepted) }}</td><td class="text-end z-lb-stat text-secondary" :data-v="r.proof.pending" :data-label="t('Pending')">{{ fmt(r.proof.pending) }}</td><td class="text-end z-lb-stat" :data-v="r.proof.validated" :data-label="t('Validated')">{{ fmt(r.proof.validated) }}</td><td class="text-end z-lb-stat text-secondary" :data-v="r.proof.reverted" :data-label="t('Reverted')">{{ fmt(r.proof.reverted) }}</td></template><template v-else><td class="text-end text-secondary z-lb-stat" :data-v="r.submitted" :data-label="t('Submitted')">{{ fmt(r.submitted) }}</td>
                <td class="text-end z-lb-stat" :data-v="r.entries" :data-label="t('Accepted')">{{ fmt(r.entries) }}</td></template>
                <template v-if="d.withWordsBy"><td class="text-end text-green z-lb-stat" :data-v="r.wordsBy.approved" :data-label="t('Accepted words')">{{ fmt(r.wordsBy.approved) }}</td><td class="text-end text-yellow z-lb-stat" :data-v="r.wordsBy.pending" :data-label="t('Pending words')">{{ fmt(r.wordsBy.pending) }}</td><td class="text-end text-red z-lb-stat" :data-v="r.wordsBy.rejected" :data-label="t('Not accepted words')">{{ fmt(r.wordsBy.rejected) }}</td></template>
                <td class="text-end fw-bold z-lb-score" :data-v="d.byWords ? allW(r) : r.points">{{ fmt(d.byWords ? allW(r) : r.points) }}<i v-if="r.hand" class="ti ti-pencil ms-1 text-orange" tabindex="0" :title="tn('{n} entry set by hand', '{n} entries set by hand', r.hand)" :aria-label="tn('{n} entry set by hand', '{n} entries set by hand', r.hand)"></i></td>
              </tr>
          </tbody>
        </table>
      </div>
    </div>
  </template>

  <div v-if="d.stats && d.stats.wordStats" class="mt-3"><EvStats :event="event" :stats="d.stats" part="breakdown" /></div>
  </section>
</template>

<style>
.z-win-hand { display: inline-flex; align-items: center; gap: .15rem; color: var(--zury-orange, #3366cc); cursor: help; font-size: .8em; }
.z-win-handbtns { display: flex; flex-wrap: wrap; gap: .25rem; width: 100%; }
.z-win figcaption:has(.z-win-hand, .z-win-handbtns) { flex-wrap: wrap; }
.z-win-hand { white-space: nowrap; }
</style>
