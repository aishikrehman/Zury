<!-- A proofreading event's books: each Index page as a grid of its scanned pages, coloured by proofreading
     level, with progress per book. Participants pick pages from the grids and submit them here; organizers set
     points, left-out pages and dates per book. Data from /api/events/:id/books. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, reactive, ref, watch, onMounted } from 'vue';
import { api, ApiError } from '@/lib/api';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import { shell } from '@/lib/shell';
import { evText } from '@/components/event/evKit';
import { QUALITY, qualityOf } from '@/lib/proofReview';
import NotFound from '@/pages/NotFound.vue';

const props = defineProps<{ event: Record<string, any> }>();
const { t, tn, fmt, fd } = evText(props.event);
const contest = computed(() => props.event.contest as any);
const scopeQ = computed(() => (props.event.wikiScope && props.event.wikiScope.code ? `scope=${encodeURIComponent(props.event.wikiScope.code)}` : ''));
const url = (path: string, q = '') => { const qs = [scopeQ.value, q].filter(Boolean).join('&'); return `/api/events/${contest.value.id}${path}${qs ? '?' + qs : ''}`; };
watch(() => contest.value.title, (title) => setTitle(`Books — ${title}`), { immediate: true });

interface Cell { n: number; label: string; title: string; level: number; ex?: 1; pr?: 1; va?: 1; mine?: 1; rv?: 1; hold?: 1 | 2 }
interface BookState { key: string; title: string; url: string; setting: any; pages: Cell[] | null; error: string; missing: boolean; open: boolean; editing: boolean }

const d = ref<any | null>(null);
const missing = ref(false);
const books = ref<BookState[]>([]);
const MAX = 50;
const picked = reactive(new Map<string, { book: string; cell: Cell }>());

async function loadPages(b: BookState) {
  try {
    const r = await api<any>(url('/books/pages', `book=${encodeURIComponent(b.key)}`));
    b.pages = r.pages || [];
    b.missing = !!r.missing;
    b.error = r.error || '';
    if (r.title) b.title = r.title;
  } catch (e) {
    b.pages = [];
    b.error = e instanceof ApiError ? e.message : 'Could not load.';
  }
}
async function loadAll() {
  const queue = [...books.value];
  const run = async () => { while (queue.length) await loadPages(queue.shift() as BookState); };
  await Promise.all([run(), run()]);
}
onMounted(async () => {
  try {
    d.value = await api<any>(url('/books'));
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) { missing.value = true; return; }
    say('error', t('Could not load.'));
    return;
  }
  books.value = (d.value.books || []).map((b: any) => reactive({ ...b, pages: null, error: '', missing: false, open: true, editing: false }));
  void loadAll();
});

const counts = (b: BookState) => {
  const c: Record<number, number> = { [-1]: 0, 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 };
  for (const p of b.pages || []) if (!p.ex) c[p.level] = (c[p.level] || 0) + 1;
  return c;
};
const counted = (b: BookState) => (b.pages || []).filter((p) => !p.ex).length;
const pct = (n: number, all: number) => (all ? Math.round((n * 1000) / all) / 10 : 0);
const done = (b: BookState) => { const c = counts(b); return { pr: pct(c[3] + c[4], counted(b)), va: pct(c[4], counted(b)) }; };
const total = computed(() => {
  let all = 0; let pr = 0; let va = 0;
  for (const b of books.value) { const c = counts(b); all += counted(b); pr += c[3] + c[4]; va += c[4]; }
  return { all, pr, va };
});

const canSubmit = computed(() => !!(d.value && d.value.canSubmit));
const keyOf = (c: Cell) => c.title;
function toggle(b: BookState, c: Cell) {
  if (!canSubmit.value || c.ex || c.level < 0) return;
  const k = keyOf(c);
  if (picked.has(k)) picked.delete(k);
  else if (picked.size >= MAX) say('warn', t('At most {max} at a time · {n} picked', { max: fmt(MAX), n: fmt(picked.size) }));
  else picked.set(k, { book: b.key, cell: c });
  result.value = null;
}
function pickRange(b: BookState, level: number) {
  for (const c of b.pages || []) {
    if (picked.size >= MAX) break;
    if (!c.ex && c.level === level && !c.pr && !c.mine) picked.set(keyOf(c), { book: b.key, cell: c });
  }
  result.value = null;
}
function clearPick() { picked.clear(); result.value = null; }
const pageUrl = (title: string) => `https://${d.value.host}/wiki/${encodeURIComponent(title.replace(/ /g, '_')).replace(/%3A/g, ':').replace(/%2F/g, '/')}`;
const cellTitle = (c: Cell) => [`${c.label !== String(c.n) ? c.label + ' · ' : ''}${fmt(c.n)}`, t(qualityOf(c.level).label), c.ex ? t('Left out of the event') : '', c.mine ? t('Yours') : c.pr || c.va ? t('Already submitted') : '', c.rv ? t('Reverted') : '', c.hold === 2 ? t('Held for you') : c.hold ? t('Held for someone') : ''].filter(Boolean).join(' · ');

const checking = ref(false);
const sending = ref(false);
const result = ref<any | null>(null);
const errorText = ref('');
const msg = (m: any) => (typeof m === 'string' ? t(m) : m ? t(m.text, m.params || {}) : '');
const entries = () => [...picked.values()].map((p) => pageUrl(p.cell.title)).join('\n');
async function check() {
  if (!picked.size || checking.value) return;
  checking.value = true; errorText.value = ''; result.value = null;
  try {
    const r = await api<any>(url('/submit/preview'), { method: 'POST', body: { entries: entries(), pick: [] } });
    if (r.error) errorText.value = msg(r.error);
    else result.value = r;
  } catch (e) { errorText.value = e instanceof ApiError ? t(e.message) : t('Could not load.'); }
  checking.value = false;
}
const okItems = computed<any[]>(() => (result.value ? result.value.items.filter((i: any) => i.ok) : []));
async function submit() {
  if (!okItems.value.length || sending.value) return;
  sending.value = true; errorText.value = '';
  try {
    const r = await api<any>(url('/submit'), { method: 'POST', body: { entries: okItems.value.map((i) => i.input).join('\n') } });
    if (r.ok) {
      if (r.success) say('success', msg(r.success));
      const touched = new Set([...picked.values()].map((p) => p.book));
      clearPick();
      for (const b of books.value) if (touched.has(b.key)) void loadPages(b);
    } else errorText.value = msg(r.error);
  } catch (e) { errorText.value = e instanceof ApiError ? t(e.message) : t('Not saved.'); }
  sending.value = false;
}
const nameOf = (i: any) => String((i.meta && i.meta.title) || i.input).replace(/^[^:]*:/, '');

const form = reactive<Record<string, { pr: string; va: string; ex: string; from: string; to: string }>>({});
const formErr = ref<Record<string, string>>({});
function edit(b: BookState) {
  const s = b.setting || {};
  form[b.key] = { pr: s.pr == null ? '' : String(s.pr), va: s.va == null ? '' : String(s.va), ex: s.ex || '', from: s.from ? String(s.from).slice(0, 10) : '', to: s.to ? String(s.to).slice(0, 10) : '' };
  b.editing = !b.editing;
}
async function saveSettings(extra: Record<string, unknown> = {}, b?: BookState) {
  const body: any = { ...extra };
  if (b) {
    const f = form[b.key];
    body.books = { [b.key]: { pr: f.pr, va: f.va, ex: f.ex, from: f.from || '', to: f.to ? `${f.to}T23:59:59Z` : '' } };
  }
  try {
    const r = await api<any>(url('/books/settings'), { method: 'POST', body });
    if (!r.ok) { formErr.value = r.errors || {}; return false; }
    formErr.value = {};
    say('success', t('Saved.'));
    return true;
  } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Not saved.')); return false; }
}
async function saveBook(b: BookState) {
  if (!(await saveSettings({}, b))) return;
  const f = form[b.key];
  b.setting = { pr: f.pr === '' ? null : Number(f.pr), va: f.va === '' ? null : Number(f.va), ex: f.ex, from: f.from || null, to: f.to || null };
  b.editing = false;
  void loadPages(b);
}
async function setMark(on: boolean) {
  if (!d.value) return;
  const was = d.value.markOnAccept;
  d.value.markOnAccept = on;
  if (!(await saveSettings({ markOnAccept: on }))) d.value.markOnAccept = was;
}
const pointsText = (b: BookState) => {
  const s = b.setting || {};
  const pr = s.pr != null ? s.pr : d.value.points.pr;
  const va = s.va != null ? s.va : d.value.points.va;
  return `${t('Proofread page')} ${fmt(pr)} · ${t('Validated page')} ${fmt(va)}`;
};
const signedIn = computed(() => !!shell.user);

async function setTrack(on: boolean) {
  if (!d.value) return;
  const was = d.value.autoTrack;
  d.value.autoTrack = on;
  if (!(await saveSettings({ autoTrack: on }))) d.value.autoTrack = was;
}
const checkingNow = ref(false);
async function checkNow() {
  if (checkingNow.value) return;
  checkingNow.value = true;
  try {
    const r = await api<any>(url('/books/check'), { method: 'POST', body: {} });
    say('success', t('{made} new entries · {reverted} changed', { made: fmt(r.made || 0), reverted: fmt(r.reverted || 0) }));
    void loadAll();
    d.value = { ...d.value, ...(await api<any>(url('/books'))) };
  } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Could not load.')); }
  checkingNow.value = false;
}

const onlyRev = ref(false);
const revCount = computed(() => books.value.reduce((n, b) => n + (b.pages || []).filter((p) => p.rv).length, 0));

const randomBusy = ref(false);
async function randomPage(book = '') {
  if (randomBusy.value) return;
  randomBusy.value = true;
  const win = window.open('', '_blank');
  try {
    const r = await api<any>(url('/books/random'), { method: 'POST', body: { book } });
    if (!r.ok) { if (win) win.close(); say('warn', t(r.error)); }
    else {
      if (win) win.location.href = r.edit; else window.open(r.edit, '_blank', 'noopener');
      say('success', t('{page} is held for you for 20 minutes.', { page: r.title.replace(/^[^:]*:/, '') }));
      const b = books.value.find((x) => x.key === r.book);
      if (b && b.pages) { const c = b.pages.find((p) => p.title === r.title); if (c) c.hold = 2; }
    }
  } catch (e) { if (win) win.close(); say('error', e instanceof ApiError ? t(e.message) : t('Could not load.')); }
  randomBusy.value = false;
}

const mine = ref<any | null>(null);
const mineBusy = ref(false);
async function loadMine() {
  mineBusy.value = true;
  try { mine.value = await api<any>(url('/books/mine')); } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Could not load.')); }
  mineBusy.value = false;
}
const claiming = ref('');
async function claimPage(i: any) {
  if (claiming.value) return;
  claiming.value = i.title;
  try {
    const r = await api<any>(url('/books/claim'), { method: 'POST', body: { title: i.title } });
    if (!r.ok) say('error', t(r.error));
    else {
      say('success', t(r.outcome === 'held' ? 'Someone else has this page; the organizers will decide.' : r.outcome === 'have' ? 'Already submitted to this event.' : 'Submitted.'));
      mine.value.items = mine.value.items.filter((x: any) => x !== i);
      const b = books.value.find((x) => x.key === i.book);
      if (b) void loadPages(b);
    }
  } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Not saved.')); }
  claiming.value = '';
}

const deciding = ref('');
async function decide(h: any, give: 'a' | 'b' | 'none') {
  if (deciding.value) return;
  deciding.value = h.key;
  try {
    const r = await api<any>(url('/books/held'), { method: 'POST', body: { key: h.key, give } });
    if (!r.ok) say('error', t(r.error));
    else { d.value.held = d.value.held.filter((x: any) => x.key !== h.key); say('success', t('Saved.')); const b = books.value.find((x) => x.key === h.book); if (b) void loadPages(b); }
  } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Not saved.')); }
  deciding.value = '';
}

const rej = ref<any | null>(null);
const rejPick = reactive(new Set<number>());
const plan = ref<any[] | null>(null);
const restoring = ref(false);
async function loadRejected() {
  if (rej.value) { rej.value = null; plan.value = null; rejPick.clear(); return; }
  try { rej.value = await api<any>(url('/books/rejected')); } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Could not load.')); }
}
async function previewRestore(ids: number[]) {
  if (restoring.value || !ids.length) return;
  restoring.value = true;
  try {
    const r = await api<any>(url('/books/restore'), { method: 'POST', body: { ids } });
    if (!r.ok) say('error', t(r.error)); else plan.value = r.items;
  } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Could not load.')); }
  restoring.value = false;
}
async function doRestore() {
  const ids = (plan.value || []).filter((p) => p.ok).map((p) => p.id);
  if (restoring.value || !ids.length) return;
  restoring.value = true;
  try {
    const r = await api<any>(url('/books/restore'), { method: 'POST', body: { ids, confirm: true } });
    if (!r.ok) say('error', t(r.error));
    else {
      const good = r.done.filter((x: any) => x.ok).length;
      say(good ? 'success' : 'warn', t('{n} pages restored on the wiki.', { n: fmt(good) }));
      plan.value = null; rejPick.clear(); rej.value = null; await loadRejected();
    }
  } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Not saved.')); }
  restoring.value = false;
}
const bare = (s: string) => String(s || '').replace(/^[^:]*:/, '');
</script>

<template>
  <NotFound v-if="missing" />
  <div v-else-if="d" class="page-body z-pb"><div class="container-xl">
    <div class="z-pb-top">
      <div class="z-pb-sum">
        <span class="z-pb-big">{{ fmt(total.pr) }}<small> / {{ fmt(total.all) }}</small></span>
        <span class="text-secondary">{{ t('pages proofread') }} · {{ fmt(total.va) }} {{ t('validated') }}</span>
      </div>
      <div class="z-pb-legend" :aria-label="t('Proofreading level')">
        <span v-for="q in QUALITY" :key="q.level" class="z-pb-chip"><i :style="`background:${q.color}`" :class="{ 'is-none': q.level < 0 }"></i>{{ t(q.label) }}</span>
      </div>
    </div>

    <label v-if="d.canEdit && d.jury" class="z-pb-switch card">
      <span class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" :checked="d.markOnAccept" @change="setMark(($event.target as HTMLInputElement).checked)"></span>
      <span><b>{{ t('Mark the page validated on accept') }}</b><small class="d-block text-secondary">{{ t('When a reviewer accepts a proofread page, Zury can set it to validated on the wiki with the reviewer’s own account. Never for their own proofreading; they confirm each time.') }}</small></span>
    </label>

    <div v-if="d.canEdit" class="z-pt-switch card">
      <label class="z-pt-sw"><span class="form-check form-switch m-0"><input class="form-check-input" type="checkbox" :checked="d.autoTrack" @change="setTrack(($event.target as HTMLInputElement).checked)"></span>
        <span><b>{{ t('Track pages automatically') }}</b><small class="d-block text-secondary">{{ t('Every 15 minutes Zury checks the books on the wiki and adds pages that joined participants proofread or validated during the event. Pages that go back below their level lose their points.') }}</small></span></label>
      <button type="button" class="btn btn-sm" :disabled="checkingNow" @click="checkNow"><span v-if="checkingNow" class="spinner-border spinner-border-sm me-1"></span><i v-else class="ti ti-refresh me-1"></i>{{ t('Check now') }}</button>
    </div>

    <div v-if="books.length" class="z-pt-bar">
      <button v-if="canSubmit" type="button" class="btn btn-sm btn-primary" :disabled="randomBusy" @click="randomPage()"><i class="ti ti-dice-5 me-1"></i>{{ t('Random page') }}</button>
      <button v-if="signedIn" type="button" :class="['btn btn-sm', { 'is-on': mine }]" :disabled="mineBusy" @click="mine ? (mine = null) : loadMine()"><span v-if="mineBusy" class="spinner-border spinner-border-sm me-1"></span><i v-else class="ti ti-list-check me-1"></i>{{ t('My eligible pages') }}</button>
      <button v-if="revCount" type="button" :class="['btn btn-sm', { 'is-on': onlyRev }]" :aria-pressed="onlyRev" @click="onlyRev = !onlyRev"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Reverted') }} <span class="z-pt-n">{{ fmt(revCount) }}</span></button>
      <button v-if="d.canEdit" type="button" :class="['btn btn-sm', { 'is-on': rej }]" @click="loadRejected"><i class="ti ti-circle-x me-1"></i>{{ t('Rejected pages') }}</button>
    </div>

    <section v-if="mine" class="card z-pt-card">
      <h3 class="z-pt-h"><i class="ti ti-list-check"></i>{{ t('My eligible pages') }}</h3>
      <p v-if="!mine.items.length" class="text-secondary small m-0">{{ t('No pages to submit: none of your proofreading in the event’s books is waiting.') }}</p>
      <ul v-else class="z-pt-list">
        <li v-for="i in mine.items" :key="i.title">
          <i class="z-pt-dot" :style="`background:${qualityOf(i.level).color}`"></i>
          <a :href="i.url" target="_blank" rel="noopener" class="z-pt-t">{{ bare(i.title) }}</a>
          <span class="z-pb-chip">{{ i.kind === 'va' ? t('Validation credit') : t('Proofread credit') }}</span>
          <button v-if="mine.open" type="button" class="btn btn-sm ms-auto" :disabled="!!claiming" @click="claimPage(i)"><i :class="`ti ti-${i.taken ? 'scale' : 'send'} me-1`"></i>{{ i.taken ? t('Ask the organizers') : t('Submit') }}</button>
        </li>
      </ul>
      <small v-if="mine.more" class="text-secondary">{{ t('Only the first 60 pages are shown.') }}</small>
    </section>

    <section v-if="d.canEdit && d.held && d.held.length" class="card z-pt-card">
      <h3 class="z-pt-h"><i class="ti ti-scale"></i>{{ t('Awaiting decision') }} <span class="z-pt-n">{{ fmt(d.held.length) }}</span></h3>
      <ul class="z-pt-list">
        <li v-for="h in d.held" :key="h.key" class="is-wrap">
          <a :href="pageUrl(h.title)" target="_blank" rel="noopener" class="z-pt-t">{{ bare(h.title) }}</a>
          <small class="text-secondary">{{ h.kind === 'va' ? t('validated') : t('proofread') }}<template v-if="h.reopenedBy"> · {{ t('reopened by {name}', { name: h.reopenedBy }) }}</template></small>
          <span class="z-pt-go">
            <button type="button" class="btn btn-sm" :disabled="!!deciding" @click="decide(h, 'a')">{{ t('Give to {name}', { name: h.a.name }) }}</button>
            <button type="button" class="btn btn-sm" :disabled="!!deciding" @click="decide(h, 'b')">{{ t('Give to {name}', { name: h.b.name }) }}</button>
            <button type="button" class="btn btn-sm btn-ghost-secondary" :disabled="!!deciding" @click="decide(h, 'none')">{{ t('Nobody') }}</button>
          </span>
        </li>
      </ul>
    </section>

    <section v-if="rej" class="card z-pt-card">
      <h3 class="z-pt-h"><i class="ti ti-circle-x"></i>{{ t('Rejected pages') }}</h3>
      <p class="text-secondary small">{{ t('Restore a rejected page on the wiki to the revision before the participant’s edit, with your own account. Pages changed by others since are left for you to fix by hand.') }}</p>
      <p v-if="!rej.items.length" class="text-secondary small m-0">{{ t('No rejected pages.') }}</p>
      <template v-else-if="!plan">
        <ul class="z-pt-list">
          <li v-for="i in rej.items" :key="i.id">
            <input v-if="!i.restored" class="form-check-input m-0" type="checkbox" :checked="rejPick.has(i.id)" :aria-label="bare(i.title)" @change="rejPick.has(i.id) ? rejPick.delete(i.id) : rejPick.add(i.id)">
            <i v-else class="ti ti-check text-green"></i>
            <a :href="i.url" target="_blank" rel="noopener" class="z-pt-t">{{ bare(i.title) }}</a>
            <small class="text-secondary">{{ i.participant }}</small>
            <button v-if="!i.restored && rej.canWikiEdit" type="button" class="btn btn-sm ms-auto" :disabled="restoring" @click="previewRestore([i.id])"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Restore') }}</button>
          </li>
        </ul>
        <div v-if="rej.canWikiEdit" class="z-pt-foot">
          <small v-if="!rej.ended" class="text-secondary">{{ t('Pages can be restored all together once the event has ended.') }}</small>
          <button v-else type="button" class="btn btn-sm btn-primary ms-auto" :disabled="restoring || !rejPick.size" @click="previewRestore([...rejPick])"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Restore {n} pages', { n: fmt(rejPick.size) }) }}</button>
        </div>
        <small v-else class="text-secondary">{{ t('Log in with your Wikimedia account to edit the page.') }}</small>
      </template>
      <div v-else class="z-pt-confirm" role="dialog" aria-modal="false" :aria-label="t('Restore on the wiki')">
        <b>{{ t('These pages will be edited on the wiki with your account:') }}</b>
        <ul class="z-pt-list">
          <li v-for="p in plan" :key="p.id">
            <i :class="`ti ti-${p.ok ? 'arrow-back-up text-blue' : 'ban text-secondary'}`"></i>
            <a :href="p.url" target="_blank" rel="noopener" class="z-pt-t">{{ bare(p.title) }}</a>
            <small class="text-secondary">{{ p.ok ? t('back to revision {rev}', { rev: p.parent }) : t(p.why) }}</small>
          </li>
        </ul>
        <div class="z-pt-foot">
          <button type="button" class="btn btn-sm btn-ghost-secondary ms-auto" @click="plan = null">{{ t('Cancel') }}</button>
          <button type="button" class="btn btn-sm btn-danger" :disabled="restoring || !plan.some((p) => p.ok)" @click="doRestore"><span v-if="restoring" class="spinner-border spinner-border-sm me-1"></span>{{ t('Restore {n} pages', { n: fmt(plan.filter((p) => p.ok).length) }) }}</button>
        </div>
      </div>
    </section>

    <div v-if="!books.length" class="card card-body text-secondary"><i class="ti ti-books me-1"></i>{{ t('No books are set for this event; pages from any book are accepted.') }}</div>

    <section v-for="b in books" :key="b.key" class="card z-pb-book">
      <div class="z-pb-head">
        <span class="z-pb-ic"><i class="ti ti-book-2"></i></span>
        <div class="min-w-0 flex-fill">
          <a class="z-pb-name" :href="b.url" target="_blank" rel="noopener" :title="b.title">{{ b.key }}</a>
          <div class="z-pb-meta">
            <span v-if="b.pages"><i class="ti ti-file"></i>{{ tn('{n} page', '{n} pages', counted(b), { n: fmt(counted(b)) }) }}</span>
            <span><i class="ti ti-star"></i>{{ pointsText(b) }}</span>
            <span v-if="b.setting && (b.setting.from || b.setting.to)"><i class="ti ti-calendar"></i>{{ b.setting.from ? fd(b.setting.from) : fd(d.start) }} – {{ b.setting.to ? fd(b.setting.to) : fd(d.end) }}</span>
            <span v-if="b.setting && b.setting.ex"><i class="ti ti-cut"></i>{{ t('Left out of the event') }}: {{ b.setting.ex }}</span>
          </div>
        </div>
        <button v-if="d.canEdit" type="button" :class="['btn btn-sm', { 'is-on': b.editing }]" :aria-expanded="b.editing" :title="t('Book settings')" @click="edit(b)"><i class="ti ti-settings"></i><span class="z-pb-lbl">{{ t('Settings') }}</span></button>
        <button type="button" class="btn btn-sm btn-icon" :aria-expanded="b.open" :title="b.open ? t('Hide') : t('Show')" :aria-label="b.open ? t('Hide') : t('Show')" @click="b.open = !b.open"><i :class="`ti ti-chevron-${b.open ? 'up' : 'down'}`"></i></button>
      </div>

      <div v-if="b.pages && counted(b)" class="z-pb-bar" role="img" :aria-label="`${t('proofread')} ${done(b).pr}% · ${t('validated')} ${done(b).va}%`">
        <i v-for="q in [...QUALITY].reverse()" :key="q.level" :class="{ 'is-none': q.level < 0 }" :style="`width:${pct(counts(b)[q.level], counted(b))}%;background:${q.color}`" :title="`${t(q.label)}: ${fmt(counts(b)[q.level])}`"></i>
      </div>
      <div v-if="b.pages && counted(b)" class="z-pb-pct"><span>{{ t('proofread') }} <b>{{ fmt(done(b).pr) }}%</b></span><span>{{ t('validated') }} <b>{{ fmt(done(b).va) }}%</b></span></div>

      <form v-if="b.editing && form[b.key]" class="z-pb-form" @submit.prevent="saveBook(b)">
        <label><span>{{ t('Points per proofread page') }}</span><input v-model="form[b.key].pr" class="form-control form-control-sm" type="number" min="0" max="1000" step="any" :placeholder="fmt(d.points.pr)"></label>
        <label><span>{{ t('Points per validated page') }}</span><input v-model="form[b.key].va" class="form-control form-control-sm" type="number" min="0" max="1000" step="any" :placeholder="fmt(d.points.va)"></label>
        <label class="is-wide"><span>{{ t('Pages left out') }}</span><input v-model="form[b.key].ex" class="form-control form-control-sm" spellcheck="false" placeholder="1-5, 12"></label>
        <label><span>{{ t('Starts') }}</span><input v-model="form[b.key].from" class="form-control form-control-sm" type="date"></label>
        <label><span>{{ t('Ends') }}</span><input v-model="form[b.key].to" class="form-control form-control-sm" type="date"></label>
        <div class="z-pb-form-go"><small class="text-secondary">{{ t('Blank: the event’s own points and dates.') }}</small><button class="btn btn-primary btn-sm" type="submit"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button></div>
        <div v-if="formErr[b.key]" class="text-danger small is-wide"><i class="ti ti-alert-circle me-1"></i>{{ t(formErr[b.key]) }}</div>
      </form>

      <div v-show="b.open" class="z-pb-body">
        <div v-if="!b.pages" class="z-pb-wait"><span class="spinner-border spinner-border-sm me-2"></span></div>
        <div v-else-if="b.error" class="text-danger small">{{ t(b.error) }}</div>
        <div v-else-if="b.missing" class="text-secondary small"><i class="ti ti-alert-triangle me-1"></i>{{ t('This book’s Index page was not found on the wiki.') }}</div>
        <template v-else>
          <div v-if="canSubmit" class="z-pb-quick">
            <span class="text-secondary small">{{ t('Pick all') }}:</span>
            <button v-for="lv in [3, 4]" :key="lv" type="button" class="z-pb-chip is-btn" @click="pickRange(b, lv)"><i :style="`background:${qualityOf(lv).color}`"></i>{{ t(qualityOf(lv).label) }}</button>
          </div>
          <div class="z-pb-grid" role="group" :aria-label="b.key">
            <template v-for="c in b.pages" :key="c.n">
              <button v-if="canSubmit" type="button" :class="['z-pb-cell', { 'is-none': c.level < 0, 'is-ex': c.ex, 'is-sel': picked.has(c.title), 'is-taken': (c.pr || c.va) && !c.mine, 'is-mine': c.mine, 'is-rv': c.rv, 'is-held': c.hold, 'is-dim': onlyRev && !c.rv }]"
                :style="`--q:${qualityOf(c.level).color}`" :title="cellTitle(c)" :aria-pressed="picked.has(c.title)" @click="toggle(b, c)">{{ c.label !== '—' ? c.label : fmt(c.n) }}</button>
              <a v-else :href="pageUrl(c.title)" target="_blank" rel="noopener" :class="['z-pb-cell', { 'is-none': c.level < 0, 'is-ex': c.ex, 'is-taken': c.pr || c.va, 'is-rv': c.rv, 'is-held': c.hold, 'is-dim': onlyRev && !c.rv }]" :style="`--q:${qualityOf(c.level).color}`" :title="cellTitle(c)">{{ c.label !== '—' ? c.label : fmt(c.n) }}</a>
            </template>
          </div>
        </template>
      </div>
    </section>

    <div v-if="!signedIn && books.length" class="text-secondary small mt-2"><i class="ti ti-login me-1"></i>{{ t('Log in to pick pages and submit them.') }}</div>

    <aside v-if="picked.size" class="z-pb-tray card">
      <div class="z-pb-tray-head">
        <b>{{ tn('{n} page picked', '{n} pages picked', picked.size, { n: fmt(picked.size) }) }}</b>
        <button type="button" class="btn btn-sm btn-ghost-secondary ms-auto" @click="clearPick"><i class="ti ti-x me-1"></i>{{ t('Clear') }}</button>
        <button v-if="!result" type="button" class="btn btn-primary btn-sm" :disabled="checking" @click="check"><span v-if="checking" class="spinner-border spinner-border-sm me-1"></span><i v-else class="ti ti-shield-check me-1"></i>{{ t('Check') }}</button>
        <button v-else type="button" class="btn btn-success btn-sm" :disabled="!okItems.length || sending" @click="submit"><i class="ti ti-send me-1"></i>{{ tn('Submit {n} entry', 'Submit {n} entries', okItems.length) }}</button>
      </div>
      <div v-if="errorText" class="text-danger small"><i class="ti ti-alert-circle me-1"></i>{{ errorText }}</div>
      <div v-if="!result" class="z-pb-tray-list">
        <a v-for="[k, p] in [...picked.entries()]" :key="k" :href="pageUrl(p.cell.title)" target="_blank" rel="noopener" class="z-pb-pick" :style="`--q:${qualityOf(p.cell.level).color}`"><i></i>{{ p.cell.title.replace(/^[^:]*:/, '') }}</a>
      </div>
      <ul v-else class="z-pb-res">
        <li v-for="i in result.items" :key="i.input" :class="i.ok ? 'is-ok' : 'is-bad'">
          <i :class="`ti ti-${i.ok ? 'circle-check' : 'circle-x'}`"></i>
          <div class="min-w-0">
            <a :href="i.meta && i.meta.url ? i.meta.url : i.input" target="_blank" rel="noopener" class="text-truncate d-block">{{ nameOf(i) }}</a>
            <span v-if="i.meta && i.meta.proofread && i.meta.proofread.pr" class="z-pb-chip"><i :style="`background:${qualityOf(3).color}`"></i>{{ t('Proofread credit') }}</span>
            <span v-if="i.meta && i.meta.proofread && i.meta.proofread.va" class="z-pb-chip"><i :style="`background:${qualityOf(4).color}`"></i>{{ t('Validation credit') }}</span>
            <div v-for="r in i.reasons" :key="r" class="small text-danger">{{ t(r) }}</div>
            <div v-for="w in i.warnings" :key="w" class="small text-warning">{{ t(w) }}</div>
          </div>
        </li>
      </ul>
    </aside>
  </div></div>
</template>

<style>
.z-pb { font-family: var(--z-font); }
.z-pb-top { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem 1.5rem; margin-bottom: 1rem; }
.z-pb-sum { display: flex; align-items: baseline; gap: .5rem; flex-wrap: wrap; }
.z-pb-big { font-size: 1.6rem; font-weight: 700; line-height: 1; }
.z-pb-big small { font-size: 1rem; font-weight: 500; color: var(--z-fg-muted); }
.z-pb-legend { display: flex; flex-wrap: wrap; gap: .35rem; margin-left: auto; }
.z-pb-chip { display: inline-flex; align-items: center; gap: .35rem; padding: .15rem .5rem; border: 1px solid var(--z-border); border-radius: 999px; background: var(--z-surface); font-size: .78rem; white-space: nowrap; color: var(--z-fg); }
.z-pb-chip i { width: .8rem; height: .8rem; border-radius: 3px; border: 1px solid rgba(0, 0, 0, .18); flex: none; }
.z-pb-chip i.is-none { border-style: dashed; }
.z-pb-chip.is-btn { cursor: pointer; }
.z-pb-chip.is-btn:hover { border-color: var(--z-border-strong); }
.z-pb-switch { display: flex; gap: .75rem; align-items: flex-start; padding: .75rem 1rem; margin-bottom: 1rem; cursor: pointer; background: var(--z-surface); }
.z-pb-book { margin-bottom: 1rem; padding: .9rem 1rem; background: var(--z-surface); }
.z-pb-head { display: flex; align-items: center; gap: .6rem; }
.z-pb-ic { width: 2.2rem; height: 2.2rem; border-radius: .6rem; display: grid; place-items: center; background: var(--z-teal-soft); color: var(--z-teal); flex: none; font-size: 1.15rem; }
.z-pb-name { font-weight: 600; display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--z-fg); }
.z-pb-meta { display: flex; flex-wrap: wrap; gap: .15rem .85rem; font-size: .78rem; color: var(--z-fg-muted); }
.z-pb-meta i { margin-right: .2rem; }
.z-pb-head .btn.is-on { border-color: var(--z-brand); color: var(--z-brand); }
.z-pb-lbl { margin-left: .3rem; }
.z-pb-bar { display: flex; height: .6rem; border-radius: 999px; overflow: hidden; margin-top: .75rem; background: var(--z-surface); border: 1px solid var(--z-border); }
.z-pb-bar i { display: block; height: 100%; }
.z-pb-pct { display: flex; gap: 1rem; font-size: .78rem; color: var(--z-fg-muted); margin-top: .3rem; }
.z-pb-pct b { color: var(--z-fg); }
.z-pb-form { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .5rem .75rem; margin-top: .75rem; padding: .75rem; border: 1px solid var(--z-border); border-radius: .6rem; background: var(--z-surface); }
.z-pb-form label span { display: block; font-size: .75rem; color: var(--z-fg-muted); margin-bottom: .15rem; }
.z-pb-form .is-wide { grid-column: span 2; }
.z-pb-form-go { grid-column: 1 / -1; display: flex; align-items: center; gap: .75rem; justify-content: space-between; }
.z-pb-body { margin-top: .75rem; }
.z-pb-wait { padding: .75rem 0; color: var(--z-fg-muted); }
.z-pb-quick { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; margin-bottom: .5rem; }
.z-pb-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(2.6rem, 1fr)); gap: 4px; }
.z-pb-cell { position: relative; height: 2.1rem; min-width: 0; padding: 0 2px; border: 1px solid rgba(0, 0, 0, .14); border-radius: 4px; background: var(--q); color: #1d2733; font-size: .72rem; font-variant-numeric: tabular-nums; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; line-height: 2rem; display: block; text-align: center; text-decoration: none; }
a.z-pb-cell:hover { color: #1d2733; }
.z-pb-cell:hover { border-color: rgba(0, 0, 0, .45); }
.z-pb-cell.is-none { background: var(--z-surface); border-style: dashed; color: var(--z-fg-muted); cursor: default; }
.z-pb-cell.is-ex { opacity: .35; cursor: not-allowed; text-decoration: line-through; }
.z-pb-cell.is-taken::after, .z-pb-cell.is-mine::after { content: ''; position: absolute; top: 3px; right: 3px; width: 6px; height: 6px; border-radius: 50%; background: var(--z-fg-muted); }
.z-pb-cell.is-mine::after { background: var(--z-brand); }
.z-pb-cell.is-sel { outline: 2px solid var(--z-brand); outline-offset: 1px; font-weight: 700; }
html.z-theme-dark .z-pb-cell { background: color-mix(in srgb, var(--q) 72%, #000); border-color: rgba(0, 0, 0, .5); color: #111; }
html.z-theme-dark .z-pb-cell:hover { border-color: rgba(255, 255, 255, .5); }
html.z-theme-dark .z-pb-cell.is-none { background: transparent; border-color: var(--z-border-strong); color: var(--z-fg-muted); }
html.z-theme-dark .z-pb-bar i, html.z-theme-dark .z-pb-chip i, html.z-theme-dark .z-pb-pick i { filter: brightness(.72); }
html.z-theme-dark .z-pb-bar i.is-none, html.z-theme-dark .z-pb-chip i.is-none { background: transparent !important; border-color: var(--z-fg-muted); }
@media (prefers-color-scheme: dark) {
  html:not(.z-theme-light) .z-pb-cell { background: color-mix(in srgb, var(--q) 72%, #000); border-color: rgba(0, 0, 0, .5); color: #111; }
  html:not(.z-theme-light) .z-pb-cell:hover { border-color: rgba(255, 255, 255, .5); }
  html:not(.z-theme-light) .z-pb-cell.is-none { background: transparent; border-color: var(--z-border-strong); color: var(--z-fg-muted); }
  html:not(.z-theme-light) .z-pb-bar i, html:not(.z-theme-light) .z-pb-chip i, html:not(.z-theme-light) .z-pb-pick i { filter: brightness(.72); }
  html:not(.z-theme-light) .z-pb-bar i.is-none, html:not(.z-theme-light) .z-pb-chip i.is-none { background: transparent !important; border-color: var(--z-fg-muted); }
}
.z-pb-tray { position: sticky; bottom: .75rem; z-index: 20; margin-top: 1rem; padding: .75rem 1rem; background: var(--z-surface); box-shadow: var(--z-shadow-lg); max-height: 60vh; overflow-y: auto; }
.z-pb-tray-head { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; }
.z-pb-tray-list { display: flex; flex-wrap: wrap; gap: .3rem; margin-top: .5rem; }
.z-pb-pick { display: inline-flex; align-items: center; gap: .3rem; font-size: .75rem; padding: .1rem .45rem; border: 1px solid var(--z-border); border-radius: 999px; color: var(--z-fg); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.z-pb-pick i { width: .65rem; height: .65rem; border-radius: 2px; background: var(--q); border: 1px solid rgba(0, 0, 0, .18); flex: none; }
.z-pb-res { list-style: none; margin: .5rem 0 0; padding: 0; display: grid; gap: .35rem; }
.z-pb-res li { display: flex; gap: .5rem; align-items: flex-start; font-size: .85rem; }
.z-pb-res li.is-ok > .ti { color: var(--z-green); }
.z-pb-res li.is-bad > .ti { color: var(--z-red); }
.z-pb-res .z-pb-chip { margin: .15rem .25rem 0 0; }
@media (max-width: 767.98px) {
  .z-pb-legend { margin-left: 0; }
  .z-pb-form { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .z-pb-grid { grid-template-columns: repeat(auto-fill, minmax(2.3rem, 1fr)); }
  .z-pb-tray { bottom: calc(.5rem + env(safe-area-inset-bottom)); }
}
@media (max-width: 420px) {
  .z-pb-lbl { display: none; }
  .z-pb-form .is-wide { grid-column: 1 / -1; }
}
</style>
