<!-- The review view for a proofreading entry: the page's scan on the left, its text and the change the
     participant made on the right (stacked on phones), with the page as shown, its wikitext and the change from the
     event's start to now. If the organizers allow it, the reviewer can have the page
     set to validated on the wiki when they accept. Data from /api/events/:id/books/review/:sid. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, watch, computed } from 'vue';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { zDialog } from '@/lib/dialog';
import { proofAccept, qualityOf } from '@/lib/proofReview';
import { say } from '@/lib/toast';

const props = defineProps<{ contestId: number; sid: number; scope?: string | null }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);

const d = ref<any | null>(null);
const err = ref('');
const view = ref<'diff' | 'text' | 'rendered' | 'wikitext'>('diff');
const span = ref(false);
const spanD = ref<any | null>(null);
const raw = ref<string | null>(null);
const zoom = ref(false);
let seq = 0;

async function load() {
  const my = ++seq;
  d.value = null; err.value = ''; zoom.value = false; spanD.value = null; raw.value = null; span.value = false;
  proofAccept.validate = false; proofAccept.sid = props.sid;
  try {
    const r = await api<any>(`/api/events/${props.contestId}/books/review/${props.sid}${props.scope ? `?scope=${encodeURIComponent(props.scope)}` : ''}`);
    if (my !== seq) return;
    d.value = r;
    view.value = r.diff ? 'diff' : 'text';
  } catch (e) {
    if (my !== seq) return;
    err.value = e instanceof ApiError ? t(e.message) : t('Could not load.');
  }
}
watch(() => props.sid, load, { immediate: true });
const q = computed(() => (props.scope ? `?scope=${encodeURIComponent(props.scope)}` : ''));
const base = computed(() => `/api/events/${props.contestId}/review/${props.sid}`);
async function loadSpan() {
  if (spanD.value) return;
  const sid = props.sid;
  try { const r = await api<any>(`${base.value}/span${q.value}`); if (sid === props.sid) spanD.value = r; } catch { if (sid === props.sid) spanD.value = { diff: '', failed: true }; }
}
async function loadRaw() {
  if (raw.value != null) return;
  const sid = props.sid;
  try { const r = await api<any>(`${base.value}/raw${q.value}`); if (sid === props.sid) raw.value = r.text || ''; } catch { if (sid === props.sid) raw.value = ''; }
}
function setSpan(on: boolean) { span.value = on; view.value = 'diff'; if (on) void loadSpan(); }
function pick(v: 'diff' | 'text' | 'rendered' | 'wikitext') { view.value = v; if (v === 'wikitext') void loadRaw(); if (v === 'diff' && span.value) void loadSpan(); }
async function copyRaw() {
  await loadRaw();
  try { await navigator.clipboard.writeText(raw.value || ''); say('success', t('Copied')); } catch { say('error', t('Could not do that.')); }
}
const shownDiff = computed(() => (span.value ? (spanD.value ? spanD.value.diff : null) : d.value && d.value.diff));

const kindLabel = computed(() => (d.value && d.value.kind === 'va' ? 'Validation credit' : d.value && d.value.kind === 'pr' ? 'Proofread credit' : ''));
async function toggleValidate(ev: Event) {
  const box = ev.target as HTMLInputElement;
  if (!box.checked) { proofAccept.validate = false; return; }
  const ok = await zDialog.confirm(t('When you accept, Zury will edit “{title}” on the wiki with your account and set it to validated. Go on?', { title: d.value.title }));
  proofAccept.validate = !!ok;
  box.checked = !!ok;
}
</script>

<template>
  <div class="z-prv">
    <div v-if="err" class="z-prv-msg text-danger"><i class="ti ti-alert-circle me-1"></i>{{ err }}</div>
    <div v-else-if="!d" class="z-prv-msg"><span class="spinner-border spinner-border-sm"></span></div>
    <template v-else>
      <div class="z-prv-scan" :class="{ 'is-zoom': zoom }">
        <img v-if="d.scan && d.scan.thumb" :src="zoom && d.scan.full ? d.scan.full : d.scan.thumb" :alt="d.title" referrerpolicy="no-referrer" @click="zoom = !zoom">
        <div v-else class="z-prv-msg text-secondary"><i class="ti ti-photo-off me-1"></i>{{ t('No scan for this page.') }}</div>
        <button v-if="d.scan && d.scan.thumb" type="button" class="z-prv-zoom" :title="t('Zoom')" :aria-label="t('Zoom')" @click="zoom = !zoom"><i :class="`ti ti-zoom-${zoom ? 'out' : 'in'}`"></i></button>
      </div>
      <div class="z-prv-side">
        <div class="z-prv-chips">
          <span v-if="d.startLevel != null" class="z-pb-chip" :title="t('At the start of the event')"><i :style="`background:${qualityOf(d.startLevel).color}`" :class="{ 'is-none': d.startLevel < 0 }"></i>{{ t('At start') }}: {{ t(qualityOf(d.startLevel).label) }}</span>
          <span v-if="d.level != null" class="z-pb-chip" :title="t('Now')"><i :style="`background:${qualityOf(d.level).color}`"></i>{{ t('Now') }}: {{ t(qualityOf(d.level).label) }}</span>
          <span v-if="kindLabel" class="z-pb-chip is-strong"><i class="ti ti-award"></i>{{ t(kindLabel) }}</span>
          <span v-if="d.proofreader" class="z-pb-chip"><i class="ti ti-pencil"></i>{{ d.proofreader }}</span>
          <span v-if="d.validator" class="z-pb-chip"><i class="ti ti-checks"></i>{{ d.validator }}</span>
        </div>
        <div v-if="!d.kind" class="alert alert-warning py-2 small mb-2"><i class="ti ti-alert-triangle me-1"></i>{{ t('No proofreading or validation by the participant was found in the event’s dates.') }}</div>
        <div class="z-prv-tabs" role="tablist">
          <button type="button" role="tab" :class="{ 'is-on': view === 'diff' }" :aria-selected="view === 'diff'" @click="pick('diff')"><i class="ti ti-arrows-diff"></i><span class="z-prv-tl">{{ t('Changes') }}</span></button>
          <button type="button" role="tab" :class="{ 'is-on': view === 'text' }" :aria-selected="view === 'text'" @click="pick('text')"><i class="ti ti-file-text"></i><span class="z-prv-tl">{{ t('Text') }}</span></button>
          <button type="button" role="tab" :class="{ 'is-on': view === 'rendered' }" :aria-selected="view === 'rendered'" @click="pick('rendered')"><i class="ti ti-eye"></i><span class="z-prv-tl">{{ t('As shown') }}</span></button>
          <button type="button" role="tab" data-prv-tab="wikitext" :class="{ 'is-on': view === 'wikitext' }" :aria-selected="view === 'wikitext'" :title="`${t('Wikitext')} (W)`" @click="pick(view === 'wikitext' ? 'diff' : 'wikitext')"><i class="ti ti-code"></i><span class="z-prv-tl">{{ t('Wikitext') }}</span></button>
          <a v-if="d.url" class="ms-auto" :href="d.url" target="_blank" rel="noopener" :title="t('Open on wiki')"><i class="ti ti-external-link"></i></a>
        </div>
        <div v-if="view === 'diff'" class="z-prv-span" role="group" :aria-label="t('Changes')">
          <button type="button" :class="{ 'is-on': !span }" :aria-pressed="!span" @click="setSpan(false)">{{ t('Their edit') }}</button>
          <button type="button" :class="{ 'is-on': span }" :aria-pressed="span" :title="t('From the event’s start to the latest version')" @click="setSpan(true)">{{ t('Start → latest') }}</button>
        </div>
        <div v-if="view === 'diff'" class="z-prv-pane">
          <div v-if="shownDiff === null" class="z-prv-msg"><span class="spinner-border spinner-border-sm"></span></div>
          <table v-else-if="shownDiff" class="z-prv-diff"><colgroup><col class="z-prv-m"><col><col class="z-prv-m"><col></colgroup><tbody v-html="shownDiff"></tbody></table>
          <div v-else class="z-prv-msg text-secondary">{{ span && spanD && spanD.failed ? t('Could not load.') : t('No changes.') }}</div>
        </div>
        <div v-else-if="view === 'rendered'" class="z-prv-pane z-prv-render"><iframe data-own-frame class="is-sized" :src="`${base}/preview${q}`" :title="d.title" sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe></div>
        <div v-else-if="view === 'wikitext'" class="z-prv-pane z-prv-raw">
          <button type="button" class="btn btn-sm z-prv-copy" :disabled="raw == null" :title="t('Copy the wikitext')" :aria-label="t('Copy the wikitext')" @click="copyRaw"><i class="ti ti-copy"></i><span>{{ t('Copy') }}</span></button>
          <div v-if="raw == null" class="z-prv-msg"><span class="spinner-border spinner-border-sm"></span></div>
          <pre v-else class="z-prv-text z-prv-code" dir="auto">{{ raw }}</pre>
        </div>
        <div v-else class="z-prv-pane"><pre class="z-prv-text">{{ d.text || '' }}</pre></div>
        <label v-if="d.canValidate" class="z-prv-val">
          <input class="form-check-input m-0" type="checkbox" :checked="proofAccept.validate" @change="toggleValidate">
          <span><b>{{ t('Mark the page validated when I accept') }}</b><small class="d-block text-secondary">{{ t('An edit on the wiki with your account.') }}</small></span>
        </label>
        <div v-else-if="d.markOnAccept && d.youProofread" class="small text-secondary mt-2"><i class="ti ti-info-circle me-1"></i>{{ t('You proofread this page, so you cannot validate it.') }}</div>
      </div>
    </template>
  </div>
</template>

<style>
.z-prv { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: .75rem; padding: .75rem; font-family: var(--z-font); background: var(--z-surface); }
.z-prv-msg { grid-column: 1 / -1; padding: 1.5rem; text-align: center; }
.z-prv-scan { position: relative; border: 1px solid var(--z-border); border-radius: .5rem; background: #fff; height: 75vh; overflow: auto; }
.z-prv-scan img { display: block; width: 100%; height: auto; cursor: zoom-in; }
.z-prv-scan.is-zoom img { width: 200%; max-width: none; cursor: zoom-out; }
.z-prv-zoom { position: sticky; float: right; top: .5rem; right: .5rem; margin: .5rem .5rem -2.5rem 0; width: 2rem; height: 2rem; border-radius: .5rem; border: 1px solid var(--z-border); background: #fff; z-index: 1; }
.z-prv-side { display: flex; flex-direction: column; min-width: 0; height: 75vh; }
.z-prv-chips { display: flex; flex-wrap: wrap; gap: .3rem; margin-bottom: .5rem; }
.z-prv .z-pb-chip { display: inline-flex; align-items: center; gap: .35rem; padding: .15rem .5rem; border: 1px solid var(--z-border); border-radius: 999px; background: var(--z-surface); font-size: .78rem; white-space: nowrap; }
.z-prv .z-pb-chip i:not(.ti) { width: .8rem; height: .8rem; border-radius: 3px; border: 1px solid rgba(0, 0, 0, .18); }
.z-prv .z-pb-chip i.is-none { border-style: dashed; }
.z-prv .z-pb-chip.is-strong { font-weight: 600; border-color: var(--z-border-strong); }
.z-prv-tabs { display: flex; align-items: center; gap: .25rem; border-bottom: 1px solid var(--z-border); margin-bottom: .5rem; }
.z-prv-tabs button { border: 0; background: none; padding: .35rem .6rem; font-size: .85rem; color: var(--z-fg-muted); border-bottom: 2px solid transparent; display: inline-flex; gap: .3rem; align-items: center; }
.z-prv-tabs button.is-on { color: var(--z-fg); border-bottom-color: var(--z-brand); font-weight: 600; }
.z-prv-tabs button:disabled { opacity: .4; }
.z-prv-pane { flex: 1; min-height: 0; overflow: auto; border: 1px solid var(--z-border); border-radius: .5rem; background: #fff; }
.z-prv-text { margin: 0; padding: .75rem; white-space: pre-wrap; word-break: break-word; font-family: var(--z-font); font-size: .9rem; line-height: 1.6; background: none; border: 0; color: var(--z-fg); }
.z-prv-diff { width: 100%; table-layout: fixed; border-collapse: collapse; font-size: .82rem; }
.z-prv-diff .z-prv-m { width: 1.2rem; }
.z-prv-diff td { padding: .2rem .35rem; vertical-align: top; word-break: break-word; white-space: pre-wrap; }
.z-prv-diff td.diff-lineno { font-weight: 600; color: var(--z-fg-muted); background: var(--z-surface-2); }
.z-prv-diff td.diff-marker { text-align: center; color: var(--z-fg-muted); }
.z-prv-diff td.diff-deletedline { background: #fff3e0; border-left: 3px solid #ffe49c; }
.z-prv-diff td.diff-addedline { background: #eaf3ff; border-left: 3px solid #a3d3ff; }
.z-prv-diff td.diff-context { background: #f8f9fa; color: var(--z-fg-muted); }
.z-prv-diff del { background: #feeec8; text-decoration: none; font-weight: 600; }
.z-prv-diff ins { background: #d8ecff; text-decoration: none; font-weight: 600; }
.z-prv-val { display: flex; gap: .6rem; align-items: flex-start; margin-top: .6rem; padding: .6rem .75rem; border: 1px solid var(--z-border); border-radius: .5rem; background: var(--z-surface); cursor: pointer; }
.z-prv-val .form-check-input { margin-top: .2rem !important; flex: none; }
@media (max-width: 767.98px) {
  .z-prv { grid-template-columns: minmax(0, 1fr); padding: .5rem; }
  .z-prv-scan { height: 55vh; }
  .z-prv-side { height: auto; }
  .z-prv-pane { max-height: 60vh; }
}
</style>
