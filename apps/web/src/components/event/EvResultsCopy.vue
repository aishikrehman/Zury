<!-- The results page, for organizers and reviewers: the copy of the published results the public sees, what changed
     since in the live ranking (who moved, scores, added and removed), "Publish again" (a new copy) and the older copies.
     The data is the results page's own (copy, from lib/event-public/resultsCopy.ts); a copy opens from
     /api/events/:id/results/copy/:v. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, reactive, ref } from 'vue';
import { api, ApiError } from '@/lib/api';
import { zDialog } from '@/lib/dialog';
import { say } from '@/lib/toast';
import { evApi, evText } from '@/components/event/evKit';
import { post, sayReply } from '@/components/event/orgPost';

const props = defineProps<{ event: Record<string, any>; copy: Record<string, any>; reload: () => unknown }>();
const { t, fmt, fdt } = evText(props.event);

const diff = computed(() => props.copy.diff as any);
const current = computed(() => (props.copy.versions as any[]).find((x) => x.current) || null);
const r1 = (n: unknown) => (n == null ? '–' : fmt(Math.round(Number(n) * 10) / 10));
// The changes, one line per kind, each kept short.
const lines = computed(() => {
  const d = diff.value;
  if (!d || !d.count) return [] as { icon: string; label: string; text: string }[];
  const out: { icon: string; label: string; text: string }[] = [];
  if (d.basis) out.push({ icon: 'switch-horizontal', label: t('Ranked by'), text: d.byWords ? t('Words') : t('Points') });
  if (d.moved.length) out.push({ icon: 'arrows-sort', label: t('Moved'), text: d.moved.map((x: any) => `${x.name} ${fmt(x.from)} → ${fmt(x.to)}`).join(', ') });
  if (d.scores.length) out.push({ icon: 'calculator', label: d.byWords ? t('Words') : t('Points'), text: d.scores.map((x: any) => `${x.name} ${r1(x.from)} → ${r1(x.to)}${x.entriesFrom !== x.entriesTo ? ` (${t('Accepted')} ${fmt(x.entriesFrom)} → ${fmt(x.entriesTo)})` : ''}`).join(', ') });
  if (d.added.length) out.push({ icon: 'user-plus', label: t('Added'), text: d.added.map((x: any) => `${x.name} (${fmt(x.rank)})`).join(', ') });
  if (d.removed.length) out.push({ icon: 'user-minus', label: t('Removed'), text: d.removed.map((x: any) => `${x.name} (${fmt(x.rank)})`).join(', ') });
  if (d.photos.length) out.push({ icon: 'photo', label: t('Winning photos'), text: d.photos.map((x: any) => `${x.group ? x.group + ': ' : ''}${x.title} ${x.from == null ? '–' : fmt(x.from)} → ${x.to == null ? '–' : fmt(x.to)}`).join(', ') });
  return out;
});

const busy = ref(false);
async function publishAgain() {
  if (!(await zDialog.confirm(t('Publish the results again? The public will see them as they are now; the earlier copies are kept.')))) return;
  busy.value = true;
  const r = await post(props.event as any, '/results/publish', new URLSearchParams({ published: '1' }), true);
  busy.value = false;
  sayReply(r);
  if (r && r.ok !== false) await props.reload();
}

// The older copies, opened one at a time in place.
const open = reactive<Record<number, any>>({});
async function toggle(v: number) {
  if (open[v]) { delete open[v]; return; }
  try {
    open[v] = await api(evApi(props.event, `results/copy/${v}`));
  } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Not found.')); }
}
</script>

<template>
  <div :class="`card mb-3 z-rcopy${diff && diff.count ? ' border-warning' : ''}`">
    <div class="card-body">
      <div class="z-rcopy-top">
        <template v-if="!copy.saved">
          <i class="ti ti-world text-secondary z-rcopy-ic"></i>
          <div class="z-rcopy-text">{{ t('The public sees these results live: no copy was kept when they were published.') }}</div>
        </template>
        <template v-else-if="diff && diff.count">
          <i class="ti ti-alert-triangle text-orange z-rcopy-ic"></i>
          <div class="z-rcopy-text">
            <div class="fw-bold">{{ t('Results have changed since they were published') }}</div>
            <div class="small text-secondary">{{ t('The public sees copy {v}, published {date} by {name}.', { v: fmt(copy.v), date: fdt(copy.at), name: copy.byName }) }}</div>
          </div>
        </template>
        <template v-else>
          <i class="ti ti-circle-check text-green z-rcopy-ic"></i>
          <div class="z-rcopy-text small text-secondary">{{ t('The public sees copy {v}, published {date} by {name}: the same as now.', { v: fmt(copy.v), date: fdt(copy.at), name: copy.byName }) }}</div>
        </template>
        <button v-if="copy.canPublish && (!copy.saved || (diff && diff.count))" type="button" class="btn btn-warning z-rcopy-btn" :disabled="busy" @click="publishAgain"><i class="ti ti-speakerphone me-1"></i>{{ t('Publish again') }}</button>
      </div>
      <ul v-if="lines.length" class="z-rcopy-diff">
        <li v-for="l in lines" :key="l.icon"><i :class="`ti ti-${l.icon}`"></i><b>{{ l.label }}:</b> {{ l.text }}</li>
        <li v-if="diff.more" class="text-secondary"><i class="ti ti-dots"></i>{{ t('and {n} more', { n: fmt(diff.more) }) }}</li>
      </ul>
      <details v-if="copy.versions.length" class="z-rcopy-old">
        <summary><i class="ti ti-history me-1"></i>{{ t('Published copies') }} ({{ fmt(copy.versions.length) }})</summary>
        <div v-for="x in copy.versions" :key="x.v" class="z-rcopy-v">
          <div class="z-rcopy-vhead">
            <span><b>{{ t('Copy {v}', { v: fmt(x.v) }) }}</b> · {{ fdt(x.at) }} · {{ x.byName }}<span v-if="x === current" class="badge bg-green-lt ms-1">{{ t('Public') }}</span></span>
            <button type="button" class="btn btn-sm" @click="toggle(x.v)"><i :class="`ti ti-${open[x.v] ? 'chevron-up' : 'eye'} me-1`"></i>{{ open[x.v] ? t('Hide') : t('Show') }}</button>
          </div>
          <template v-if="open[x.v]">
            <ol v-if="open[x.v].winners && open[x.v].winners.overall.length" class="z-rcopy-photos">
              <li v-for="w in open[x.v].winners.overall" :key="w.id">{{ fmt(w.rank) }}. {{ w.title }}<template v-if="w.by"> — {{ w.by }}</template><template v-if="w.score != null"> ({{ r1(w.score) }})</template></li>
            </ol>
            <div class="table-responsive">
              <table class="table table-sm table-vcenter mb-0">
                <thead><tr><th class="w-1">{{ t('Rank') }}</th><th>{{ t('Participant') }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ open[x.v].byWords ? t('Words') : t('Points') }}</th></tr></thead>
                <tbody>
                  <tr v-for="(r, i) in open[x.v].rows" :key="i"><td>{{ fmt(r.rank) }}</td><td>{{ r.username || t('Participant') }}</td><td class="text-end">{{ fmt(r.entries) }}</td><td class="text-end">{{ fmt(open[x.v].byWords ? r.words : r.points) }}</td></tr>
                  <tr v-if="!open[x.v].rows.length"><td colspan="4" class="text-secondary">{{ t('No results yet') }}</td></tr>
                </tbody>
              </table>
            </div>
          </template>
        </div>
      </details>
    </div>
  </div>
</template>

<style>
.z-rcopy-top { display: flex; flex-wrap: wrap; align-items: flex-start; gap: .5rem .75rem; }
.z-rcopy-ic { font-size: 1.25rem; line-height: 1.3; flex: none; }
.z-rcopy-text { flex: 1 1 14rem; min-width: 0; overflow-wrap: anywhere; }
.z-rcopy-btn { flex: none; margin-left: auto; }
.z-rcopy-diff { list-style: none; padding: 0; margin: .75rem 0 0; font-size: .875rem; }
.z-rcopy-diff li { display: flex; gap: .4rem; align-items: baseline; padding: .15rem 0; overflow-wrap: anywhere; }
.z-rcopy-diff li .ti { flex: none; color: var(--tblr-secondary); }
.z-rcopy-diff b { flex: none; }
.z-rcopy-old { margin-top: .75rem; }
.z-rcopy-old summary { cursor: pointer; color: var(--tblr-secondary); font-size: .875rem; }
.z-rcopy-v { border-top: 1px solid var(--tblr-border-color); padding: .5rem 0; margin-top: .5rem; }
.z-rcopy-vhead { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: .5rem; font-size: .875rem; }
.z-rcopy-photos { margin: .5rem 0; padding-left: 0; list-style: none; font-size: .875rem; }
@media (max-width: 575.98px) { .z-rcopy-btn { margin-left: 0; width: 100%; } }
</style>
