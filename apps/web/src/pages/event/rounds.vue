<!-- Photo events judged in rounds: each round's counts and figures, closing, pausing or reopening the round
     under way, and the later rounds' settings. Every form answers in
     place and the page reads itself again. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { submitter, apiFor } from '@/components/event/orgPost';

const props = defineProps<{ event: Record<string, any> }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const d = ref<any | null>(null);
const list = (x: unknown) => (x || []) as any[]; // typed for v-for (numbered from 0)
const gen = ref(0);
const failed = ref('');
const base = props.event.base as string;

const methodLabel = (m: string) => ({ yesno: t('Yes / No'), stars: t('Stars'), number: t('Score'), rank: t('Ranking') } as Record<string, string>)[m];
const methodIcon: Record<string, string> = { yesno: 'thumb-up', stars: 'star', number: 'number', rank: 'list-numbers' };
const roundName = (r: any, i: number) => r.name || `${t('Round')} ${i + 1}`;
const pc = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const overdue = (due: string) => new Date(due + 'T23:59:59Z') < new Date();
const jurorNames = (ids: number[]) => d.value.jury.filter((j: any) => ids.includes(j.id)).map((j: any) => j.username).join(', ');
const advanceText = (r: any) => (r.advance === 'accepted' ? t('All accepted entries') : r.advance === 'score' ? t('Score at least {n}').replace('{n}', r.minScore) : t('Top {n}').replace('{n}', r.top));
// Which level of the cut the next round's rule falls on.
const cutOn = (fg: any, l: any) => (fg.next.advance === 'score' ? l.score === fg.next.minScore : l.count >= fg.next.top && fg.cut.find((x: any) => x.count >= fg.next.top) === l);
const csvHref = (file: string, n: number) => `${base}/rounds/${file}?round=${n}`;

async function load() {
  try { d.value = await api(apiFor(props.event as any, '/org/rounds', true)); gen.value += 1; } catch (e) { failed.value = e instanceof ApiError ? e.message : 'Could not load.'; }
}
const onSubmit = submitter(() => props.event as any, () => load());
const router = useRouter();
// Only photo events have rounds: elsewhere the address leads back to the event (as on the old site).
onMounted(() => {
  if (!['photo', 'photowalk'].includes(props.event.contest.type)) { void router.replace(base); return; }
  setTitle(`${t('Rounds')} — ${props.event.contest.title}`);
  void load();
});
</script>

<template>
  <div class="page-body"><div class="container-xl" @submit="onSubmit">
  <div v-if="failed" class="alert alert-danger">{{ t(failed) }}</div>
  <template v-if="d">
  <h2 class="mb-3"><i class="ti ti-stairs me-2"></i>{{ t('Rounds') }}</h2>

  <div class="z-rounds">
    <div v-for="(r, i) in list(d.overview.rounds)" :key="`${gen}-${i}`" :class="`z-round card${i + 1 === d.overview.current ? ' is-current' : i + 1 < d.overview.current ? ' is-done' : ''}`">
      <div class="z-round-n">{{ i + 1 }}</div>
      <div class="z-round-body">
        <div class="z-round-title">
          <strong>{{ roundName(r, i) }}</strong>
          <span class="badge bg-secondary-lt"><i :class="`ti ti-${methodIcon[r.method]} me-1`"></i>{{ methodLabel(r.method) }}</span>
          <span class="text-secondary small" :title="t('Reviews each entry needs')"><i class="ti ti-users"></i> {{ r.requiredReviews }}</span>
          <span v-if="r.due" :class="`small${i + 1 === d.overview.current && overdue(r.due) ? ' text-red' : ' text-secondary'}`" :title="t('Judging due')"><i class="ti ti-calendar-due"></i> {{ text.formatDate(r.due) }}</span>
          <template v-if="i + 1 <= d.overview.current && d.overview.counts[i].total"><a class="small text-secondary" :href="csvHref('votes.csv', i + 1)" :title="t('Every vote of this round (CSV)')"><i class="ti ti-file-spreadsheet"></i></a><a class="small text-secondary" :href="csvHref('photos.csv', i + 1)" :title="t('The photos of this round and their results (CSV)')"><i class="ti ti-photo-down"></i></a></template>
          <span v-if="(d.roundMeta[i] || {}).jurors && d.roundMeta[i].jurors.length" class="small text-secondary" :title="jurorNames(d.roundMeta[i].jurors)"><i class="ti ti-gavel"></i> {{ d.roundMeta[i].jurors.length }}</span>
          <span v-if="i + 1 === d.overview.current && (d.roundMeta[i] || {}).paused" class="badge bg-orange-lt"><i class="ti ti-player-pause me-1"></i>{{ t('Paused') }}</span>
          <span v-if="i > 0" class="text-secondary small"><i class="ti ti-arrow-big-right-lines"></i> {{ advanceText(r) }}</span>
          <span v-if="i + 1 === d.overview.current" class="badge bg-green-lt ms-auto">{{ t('Under way') }}</span><span v-else-if="i + 1 === d.overview.current + 1" class="badge bg-blue-lt ms-auto"><i class="ti ti-arrow-right me-1"></i>{{ t('Next') }}</span><span v-else-if="i + 1 < d.overview.current" class="badge bg-secondary-lt ms-auto"><i class="ti ti-check"></i></span>
        </div>
        <div class="z-round-counts">
          <span :title="t('Entries')"><i class="ti ti-photo"></i> {{ d.overview.counts[i].total }}</span>
          <span class="text-orange" :title="t('Waiting for review')"><i class="ti ti-hourglass"></i> {{ d.overview.counts[i].open }}</span>
          <span class="text-green" :title="t('Accepted')"><i class="ti ti-circle-check"></i> {{ d.overview.counts[i].approved }}</span>
          <span class="text-red" :title="t('Not accepted')"><i class="ti ti-circle-x"></i> {{ d.overview.counts[i].rejected }}</span>
        </div>
        <details v-if="d.figures[i] && (d.figures[i].dist.votes || d.figures[i].jurors.length)" class="z-round-figs"><summary><i class="ti ti-chart-bar me-1"></i>{{ t('Jury and votes') }} · {{ d.figures[i].dist.votes }}</summary>
          <div class="z-figs-votes">
            <template v-if="d.figures[i].method === 'stars'">
              <div v-for="(k, j) in list(d.figures[i].dist.stars).slice().reverse()" :key="j" class="z-figs-row"><span class="z-figs-k">{{ 5 - j }} <i class="ti ti-star"></i></span><span class="z-figs-bar"><span :style="`width:${pc(k, Math.max(1, ...d.figures[i].dist.stars))}%`"></span></span><span class="z-figs-v">{{ k }}</span></div>
            </template>
            <template v-else-if="d.figures[i].method === 'number'">
              <span :title="t('Lowest score')"><i class="ti ti-arrow-down"></i> {{ d.figures[i].dist.min }}</span> <span :title="t('Average')"><i class="ti ti-math-avg"></i> {{ d.figures[i].dist.avg }}</span> <span :title="t('Highest score')"><i class="ti ti-arrow-up"></i> {{ d.figures[i].dist.max }}</span>
            </template>
            <template v-else-if="d.figures[i].method !== 'rank'">
              <span class="text-green" :title="t('Accept')"><i class="ti ti-check"></i> {{ d.figures[i].dist.accept }} ({{ pc(d.figures[i].dist.accept, d.figures[i].dist.votes) }}%)</span> <span class="text-red" :title="t('Reject')"><i class="ti ti-x"></i> {{ d.figures[i].dist.reject }} ({{ pc(d.figures[i].dist.reject, d.figures[i].dist.votes) }}%)</span>
            </template>
          </div>
          <div v-if="d.figures[i].jurors.length" class="z-figs-jury">
            <div v-for="j in d.figures[i].jurors" :key="j.id" class="z-figs-row"><span class="z-figs-k" :title="j.username">{{ j.username }}</span><span :class="`z-figs-bar${j.total && j.done >= j.total ? ' is-done' : ''}`"><span :style="`width:${pc(j.done, j.total)}%`"></span></span><span class="z-figs-v">{{ j.done }}/{{ j.total }}</span></div>
          </div>
          <div v-if="d.figures[i].cut.length && d.figures[i].next && d.figures[i].next.advance !== 'accepted'" class="z-figs-cut" :title="t('How many photos go on at each score')"><i class="ti ti-scissors"></i>
            <span v-for="l in d.figures[i].cut" :key="l.score" :class="`z-figs-lvl${cutOn(d.figures[i], l) ? ' is-on' : ''}`">≥ {{ l.score }} → {{ l.count }}</span>
          </div>
        </details>
        <form v-if="i + 1 === d.overview.current && d.overview.next" method="post" :action="`${base}/rounds/close`" class="z-round-act" :data-confirm="t('Close this round? {count} photos by {people} photographers go to the next round.', { count: d.overview.going, people: d.overview.goingPeople })">
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <button class="btn btn-primary btn-sm" type="submit" :disabled="!!d.overview.counts[i].open"><i class="ti ti-player-track-next me-1"></i>{{ t('Close round, {count} go on').replace('{count}', d.overview.going) }}</button>
          <span class="text-secondary small" :title="t('Photographers who go on')"><i class="ti ti-camera"></i> {{ d.overview.goingPeople }}</span>
          <span v-if="d.overview.counts[i].open" class="text-secondary small">{{ t('Finish reviewing this round first.') }}</span>
        </form>
        <form v-if="i + 1 === d.overview.current" method="post" :action="`${base}/rounds/pause`" class="z-round-act">
          <input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="paused" :value="(d.roundMeta[i] || {}).paused ? '0' : '1'">
          <button class="btn btn-sm" type="submit"><i :class="`ti ti-player-${(d.roundMeta[i] || {}).paused ? 'play' : 'pause'} me-1`"></i>{{ (d.roundMeta[i] || {}).paused ? t('Go on') : t('Pause') }}</button>
        </form>
        <form v-if="i + 1 === d.overview.current && d.overview.canReopen" method="post" :action="`${base}/rounds/reopen`" class="z-round-act" :data-confirm="t('Go back to the previous round?')">
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <button class="btn btn-sm" type="submit"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Back to round {n}').replace('{n}', String(i)) }}</button>
        </form>
        <a v-if="i === 0" class="small" :href="`${base}/config`"><i class="ti ti-settings me-1"></i>{{ t('Set in the review settings') }}</a>
      </div>
    </div>
  </div>

  <form :key="`edit${gen}`" method="post" :action="`${base}/rounds`" class="card mt-3">
    <input type="hidden" name="_csrf" :value="shell.csrfToken">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-adjustments me-2"></i>{{ t('Next rounds') }}</h3></div>
    <div class="card-body z-round-edit">
      <div class="z-round-row"><span class="z-round-n">1</span><span class="text-secondary small">{{ t('Round {n}', { n: 1 }) }}</span><label class="z-round-f" :title="t('Judging due')"><i class="ti ti-calendar-due"></i><input class="form-control" type="date" name="round1Due" :value="d.overview.rounds[0].due || ''"></label></div>
      <details class="z-round-more"><summary><i class="ti ti-gavel me-1"></i>{{ t('Jury and directions') }}<template v-if="(d.roundMeta[0] || {}).jurors && d.roundMeta[0].jurors.length"> · {{ d.roundMeta[0].jurors.length }}</template></summary>
        <div class="z-round-jury"><span v-if="!d.jury.length" class="small text-secondary">{{ t('Add jury members to the event first.') }}</span><label v-for="j in d.jury" :key="j.id" class="form-check form-check-inline"><input class="form-check-input" type="checkbox" name="jurors_1" :value="j.id" :checked="((d.roundMeta[0] || {}).jurors || []).includes(j.id)"><span class="form-check-label">{{ j.username }}</span></label></div>
        <div class="small text-secondary mb-1">{{ t('None ticked: the whole jury.') }}</div>
        <textarea class="form-control" name="note_1" rows="2" maxlength="2000" :placeholder="t('Directions for the jury in this round')" :value="(d.roundMeta[0] || {}).note || ''"></textarea>
      </details>
      <p v-if="!d.later.length" class="text-secondary m-0">{{ t('One round only. Add a round to judge the best entries again.') }}</p>
      <template v-for="(r, i) in list(d.later)" :key="i">
        <fieldset :class="`z-round-row${i + 2 < d.overview.current ? ' is-locked' : ''}`">
          <span class="z-round-n">{{ i + 2 }}</span>
          <input class="form-control" name="name" :value="r.name" :placeholder="`${t('Round')} ${i + 2}`" :aria-label="t('Name')">
          <select class="form-select" name="method" :aria-label="t('Marking')">
            <option v-for="m in ['yesno', 'stars', 'number', 'rank']" :key="m" :value="m" :selected="r.method === m">{{ methodLabel(m) }}</option>
          </select>
          <label class="z-round-f" :title="t('Reviews each entry needs')"><i class="ti ti-users"></i><input class="form-control" type="number" min="1" max="20" name="requiredReviews" :value="r.requiredReviews"></label>
          <span class="z-round-f" data-round-range :hidden="r.method !== 'number'"><input class="form-control" type="number" step="any" name="scoreMin" :value="r.scoreMin == null ? 0 : r.scoreMin" :aria-label="t('Lowest score')">–<input class="form-control" type="number" step="any" name="scoreMax" :value="r.scoreMax == null ? 10 : r.scoreMax" :aria-label="t('Highest score')"></span>
          <label class="z-round-f" :title="t('Which entries go on to this round')"><i class="ti ti-arrow-big-right-lines"></i>
            <select class="form-select" name="advance">
              <option value="top" :selected="r.advance === 'top'">{{ t('Top') }}</option>
              <option value="score" :selected="r.advance === 'score'">{{ t('Score at least') }}</option>
              <option value="accepted" :selected="r.advance === 'accepted'">{{ t('All accepted entries') }}</option>
            </select>
          </label>
          <input class="form-control z-round-num" type="number" min="1" name="top" :value="r.top" :aria-label="t('Top')" data-adv="top" :hidden="r.advance !== 'top'">
          <input class="form-control z-round-num" type="number" step="any" name="minScore" :value="r.minScore" :aria-label="t('Score at least')" data-adv="score" :hidden="r.advance !== 'score'">
          <label class="z-round-f" :title="t('Judging due')"><i class="ti ti-calendar-due"></i><input class="form-control" type="date" name="due" :value="r.due || ''"></label>
          <label v-if="!(i + 2 <= d.overview.current)" class="btn btn-sm btn-ghost-danger z-round-rm" :title="t('Remove')"><input type="checkbox" name="remove" :value="i" class="visually-hidden"><i class="ti ti-trash"></i></label>
        </fieldset>
        <details class="z-round-more"><summary><i class="ti ti-gavel me-1"></i>{{ t('Jury and directions') }}<template v-if="(d.roundMeta[i + 1] || {}).jurors && d.roundMeta[i + 1].jurors.length"> · {{ d.roundMeta[i + 1].jurors.length }}</template></summary>
          <div class="z-round-jury"><span v-if="!d.jury.length" class="small text-secondary">{{ t('Add jury members to the event first.') }}</span><label v-for="j in d.jury" :key="j.id" class="form-check form-check-inline"><input class="form-check-input" type="checkbox" :name="`jurors_${i + 2}`" :value="j.id" :checked="((d.roundMeta[i + 1] || {}).jurors || []).includes(j.id)"><span class="form-check-label">{{ j.username }}</span></label></div>
          <div class="small text-secondary mb-1">{{ t('None ticked: the whole jury.') }}</div>
          <textarea class="form-control" :name="`note_${i + 2}`" rows="2" maxlength="2000" :placeholder="t('Directions for the jury in this round')" :value="(d.roundMeta[i + 1] || {}).note || ''"></textarea>
        </details>
      </template>
      <p class="small text-secondary mb-0"><i class="ti ti-list-numbers me-1"></i>{{ t('Ranking: each juror puts all the round’s photos in order; the first gets the most points. Best for a last round of up to 100 photos.') }}</p>
    </div>
    <div class="card-footer d-flex gap-2">
      <button class="btn btn-primary" type="submit"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
      <button class="btn" type="submit" name="add" value="1"><i class="ti ti-plus me-1"></i>{{ t('Add a round') }}</button>
    </div>
  </form>
  </template>
</div></div>
</template>

<style scoped>
/* A fieldset is as wide as its content unless told otherwise: let the row scroll inside the card instead of widening the page. */
fieldset.z-round-row { min-width: 0; position: relative; } /* and holds its hidden labels (position: absolute) inside */
</style>
