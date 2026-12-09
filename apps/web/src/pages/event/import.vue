<!-- Importing entries: a source (a wiki page, CSV or a plain list,
     Fountain; photo events also a Commons category and Montage), Check shows what would come in with the
     event's own checks, and Import saves the ready ones. The check comes back in place; nothing is saved
     until Import. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { submitter, apiFor, flashNext } from '@/components/event/orgPost';

const props = defineProps<{ event: Record<string, any> }>();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const n = (x: number) => text.value.formatNumber(x);
const base = props.event.base as string;
const d = ref<any | null>(null);
const failed = ref('');

// Photo events: a Commons category first; Fountain lists articles only.
const sourceTabs = computed<[string, string, string][]>(() => (d.value && d.value.photos
  ? [['category', 'category', 'From a Commons category'], ['wiki', 'brand-wikipedia', 'From a wiki page'], ['text', 'file-spreadsheet', 'CSV or plain text'], ['montage', 'gavel', 'From Montage']]
  : [['wiki', 'brand-wikipedia', 'From a wiki page'], ['text', 'file-spreadsheet', 'CSV or plain text'], ['fountain', 'droplet', 'From Fountain']]));
const KEEP = ['source', 'page', 'text', 'code', 'wiki', 'category', 'depth', 'montage', 'montageKind'];
const reviewsText = (r: any) => r.reviews.map((v: any) => v.reviewer + ' ' + (v.kind === 'rating' ? '★' + n(v.points) : v.kind === 'ranking' ? '#' + n(v.marks.rank) : v.decision === 'accept' ? '✓' : '✗')).join(', ');

async function load() {
  try {
    const r: any = await api(apiFor(props.event as any, '/org/import'));
    if (r.redirect) { flashNext(r); void router.replace(r.redirect); return; }
    d.value = r;
  } catch (e) { failed.value = e instanceof ApiError ? e.message : 'Could not load.'; }
}
// Check and Import answer with the form as sent, and the preview or what went wrong.
const onSubmit = submitter(() => props.event as any, (r: any) => {
  if (!d.value || !r || r.redirect) return;
  if (r.f) d.value.f = r.f;
  d.value.preview = r.preview || null;
  d.value.error = r.error || null;
});
onMounted(() => { setTitle(`Import — ${props.event.contest.title}`); void load(); });
</script>

<template>
  <div class="page-body"><div class="container-xl" @submit="onSubmit">
  <div class="d-flex align-items-center gap-2 mb-3">
    <h2 class="m-0"><i class="ti ti-file-import me-2"></i>{{ t('Import entries') }}</h2>
  </div>
  <p class="text-secondary">{{ t('Import from a wiki page, CSV, plain list or Fountain. Nothing is saved until you confirm.') }}</p>
  <div v-if="failed" class="alert alert-danger">{{ t(failed) }}</div>

  <template v-if="d">
  <form method="post" :action="`${base}/import/preview`" class="card z-imp">
    <input type="hidden" name="_csrf" :value="shell.csrfToken">
    <div class="card-header">
      <div class="nav nav-pills z-imp-tabs" role="tablist">
        <label v-for="[key, icon, label] in sourceTabs" :key="key" class="nav-link" :class="{ active: d.f.source === key }"><input type="radio" name="source" :value="key" class="visually-hidden" :checked="d.f.source === key" data-imp-tab><i class="ti me-1" :class="`ti-${icon}`"></i>{{ t(label) }}</label>
      </div>
    </div>
    <div class="card-body">
      <div v-if="d.error" class="alert alert-danger"><i class="ti ti-alert-circle me-1"></i>{{ t(d.error) }}</div>

      <div class="z-imp-pane" data-pane="wiki">
        <div class="row g-2">
          <div v-if="d.wikis.length > 1" class="col-md-3"><label class="form-label" for="imp-wiki">{{ t('Wiki') }}</label><select class="form-select" id="imp-wiki" name="wiki"><option v-for="w in d.wikis" :key="w.wiki" :value="w.wiki" :selected="d.f.wiki === w.wiki">{{ w.text }}</option></select></div>
          <input v-else type="hidden" name="wiki" :value="d.wikis[0] ? d.wikis[0].wiki : ''">
          <div class="col"><label class="form-label" for="imp-page">{{ t('Page with the list') }}</label><input class="form-control" id="imp-page" name="page" :value="d.f.page" :placeholder="t('Page name or address, e.g. Wikipedia:Event/List')"></div>
        </div>
        <div class="form-hint mt-1">{{ d.photos ? t('The files the page shows are read: [[File:…]] links and gallery lines.') : t('Plain titles and [[links]] are read. Files, categories and other namespaces are skipped.') }}</div>
      </div>

      <div class="z-imp-pane" data-pane="text">
        <label class="form-label" for="imp-text">{{ t('Paste CSV or a list') }}</label>
        <textarea class="form-control font-monospace" id="imp-text" name="text" rows="8" placeholder="article,participant,status,reviewer,note" :value="d.f.text"></textarea>
        <div class="form-hint mt-1">{{ t('Columns: article, participant, status, reviewer, note. Only article is required. Status: accepted or not accepted.') }}</div>
        <label class="btn btn-sm mt-2"><i class="ti ti-upload me-1"></i>{{ t('Load a file') }}<input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" class="visually-hidden" data-imp-file></label>
      </div>

      <div v-if="d.photos" class="z-imp-pane" data-pane="category">
        <div class="row g-2">
          <div class="col"><label class="form-label" for="imp-cat">{{ t('Commons category') }}</label><input class="form-control" id="imp-cat" name="category" :value="d.f.category || ''" :placeholder="t('Category name or address')"></div>
          <div class="col-auto"><label class="form-label" for="imp-depth">{{ t('Subcategories') }}</label><select class="form-select" id="imp-depth" name="depth"><option v-for="[v, l] in [['0', 'None'], ['1', '1 level'], ['2', '2 levels'], ['3', '3 levels']]" :key="v" :value="v" :selected="String(d.f.depth || '0') === v">{{ t(l) }}</option></select></div>
        </div>
        <div class="form-hint mt-1">{{ t('Every file in the category comes in, credited to its uploader.') }}</div>
      </div>

      <div v-if="d.photos" class="z-imp-pane" data-pane="montage">
        <label class="form-label" for="imp-montage">{{ t('A round downloaded from Montage') }}</label>
        <textarea class="form-control font-monospace" id="imp-montage" name="montage" rows="6" placeholder="filename,average,Juror1,Juror2" :value="d.f.montage || ''"></textarea>
        <div class="d-flex flex-wrap align-items-center gap-2 mt-2">
          <label class="btn btn-sm"><i class="ti ti-upload me-1"></i>{{ t('Load a file') }}<input type="file" accept=".csv,text/csv" class="visually-hidden" data-imp-file="imp-montage"></label>
          <select class="form-select form-select-sm w-auto" name="montageKind" :aria-label="t('Montage round type')"><option v-for="[v, l] in [['auto', 'Round type: find out'], ['yesno', 'Yes/No'], ['rating', 'Stars'], ['ranking', 'Ranking']]" :key="v" :value="v" :selected="(d.f.montageKind || 'auto') === v">{{ t(l) }}</option></select>
        </div>
        <div class="form-hint mt-1">{{ t('In Montage, open the round and download its results (every juror’s votes) or its entries (photos only). Jurors are matched by their wiki username.') }}</div>
      </div>
      <div class="z-imp-pane" data-pane="fountain">
        <label class="form-label" for="imp-code">{{ t('Fountain editathon') }}</label>
        <input class="form-control" id="imp-code" name="code" :value="d.f.code" :placeholder="t('Fountain editathon code or address')">
      </div>
    </div>
    <div class="card-footer text-end">
      <button class="btn btn-primary" type="submit"><i class="ti ti-search me-1"></i>{{ t('Check') }}</button>
    </div>
  </form>

  <div v-if="d.preview" class="card mt-3">
    <div class="card-header flex-wrap gap-2">
      <h3 class="card-title">{{ t('Before importing') }}</h3>
      <div class="d-flex flex-wrap gap-1 ms-auto z-imp-sum">
        <span class="badge bg-green-lt">{{ t('{n} ready', { n: n(d.preview.summary.ready) }) }}</span>
        <span v-if="d.preview.summary.duplicate" class="badge bg-secondary-lt">{{ t('{n} already in the event', { n: n(d.preview.summary.duplicate) }) }}</span>
        <span v-if="d.preview.summary.missing" class="badge bg-red-lt">{{ t('{n} not found', { n: n(d.preview.summary.missing) }) }}</span>
        <span v-if="d.preview.summary.problem" class="badge bg-yellow-lt">{{ t('{n} with problems', { n: n(d.preview.summary.problem) }) }}</span>
        <span v-if="d.preview.summary.noParticipant" class="badge bg-orange-lt">{{ t('{n} without a participant (credited to you)', { n: n(d.preview.summary.noParticipant) }) }}</span>
      </div>
    </div>
    <div class="table-responsive">
      <table class="table table-vcenter card-table z-imp-table">
        <thead><tr><th>{{ t('Entry') }}</th><th>{{ t('Participant') }}</th><th>{{ t('Status') }}</th><th>{{ t('Notes') }}</th></tr></thead>
        <tbody>
          <tr v-for="(r, i) in d.preview.rows" :key="i" :class="`is-${r.ok ? 'ok' : r.kind}`">
            <td class="z-imp-title">
              <i class="ti me-1" :class="r.ok ? 'ti-circle-check text-green' : r.kind === 'duplicate' ? 'ti-copy text-secondary' : 'ti-circle-x text-red'"></i>
              <template v-if="r.meta"><a :href="r.meta.url" target="_blank" rel="noopener">{{ r.meta.title }}</a><template v-if="r.meta.wordCount != null"> <span class="text-secondary small">· {{ t('{n} words', { n: n(r.meta.wordCount) }) }}</span></template></template>
              <span v-else class="font-monospace">{{ r.article }}</span>
            </td>
            <td class="z-imp-person">{{ r.participant || '—' }}<template v-if="r.participantFrom === 'creator'"> <span class="text-secondary small">({{ t('creator') }})</span></template></td>
            <td class="z-imp-status">
              <template v-if="r.status"><span v-if="r.status === 'approved'" class="badge bg-green-lt">{{ t('Accepted') }}</span><span v-else-if="r.status === 'rejected'" class="badge bg-red-lt">{{ t('Not accepted') }}</span> <span class="text-secondary small">{{ t('given') }}</span></template>
              <span v-else-if="r.ok" class="text-secondary small">{{ t('Waiting for review') }}</span>
            </td>
            <td class="z-imp-notes small">
              <div v-for="x in r.reasons || []" :key="'r' + x" class="text-red"><i class="ti ti-x me-1"></i>{{ t(x) }}</div>
              <div v-for="x in r.checks || []" :key="'c' + x" class="text-yellow"><i class="ti ti-alert-triangle me-1"></i>{{ t('Check') }}: {{ t(x) }}</div>
              <div v-if="r.reviews && r.reviews.length" class="text-secondary"><i class="ti ti-grid-scan me-1"></i>{{ reviewsText(r) }} <span class="badge bg-azure-lt">{{ r.source === 'montage' ? t('Montage') : t('Fountain') }}</span></div>
              <div v-if="!r.reviews && r.reviewer" class="text-secondary"><i class="ti ti-grid-scan me-1"></i>{{ r.reviewer }} <span class="badge bg-azure-lt">{{ t('reviewed elsewhere') }}</span></div>
              <div v-if="r.note" class="text-secondary"><i class="ti ti-message-2 me-1"></i>{{ r.note }}</div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <form v-if="d.preview.summary.ready" method="post" :action="`${base}/import`" class="card-footer d-flex align-items-center gap-2" data-once>
      <input type="hidden" name="_csrf" :value="shell.csrfToken">
      <input v-for="k in KEEP" :key="k" type="hidden" :name="k" :value="d.f[k]">
      <button class="btn btn-success ms-auto" type="submit"><i class="ti ti-file-import me-1"></i>{{ t('Import {n} entries', { n: n(d.preview.summary.ready) }) }}</button>
    </form>
  </div>
  </template>
  </div></div>
</template>
