<!-- An event's submit page. Same markup and
     classes; the form's data comes from /api/events/:id/submit. Left: what to submit (the person's articles
     found automatically, from /submit/mine, or titles written by hand); right: a receipt where the check's
     result comes back in place (/submit/preview), then Submit (/submit) goes on to the entries page. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, reactive, watch, nextTick, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { shell, text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import { wikiLocal as wikiName } from '@/lib/reviewText';
import { dbnameToHost } from '@/lib/entries';
import PartWho from '@/components/event/PartWho.vue';

type Any = any;
const props = defineProps<{ event: Record<string, Any> }>();
const route = useRoute();
const router = useRouter();

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const formatNumber = (n: unknown) => text.value.formatNumber(n);
const wikiLocal = (db: string) => wikiName(db, text.value.lang.locale, (s) => t(s));
const wikiHost = (db: string) => dbnameToHost(db);

const contest = computed(() => props.event.contest as Any);
const base = computed(() => props.event.base as string);
const scopeQ = computed(() => { const c = props.event.wikiScope && props.event.wikiScope.code; return c ? `scope=${encodeURIComponent(c)}` : ''; });
const apiUrl = (path: string, q = '') => `/api/events/${contest.value.id}/submit${path}${[scopeQ.value, q].filter(Boolean).length ? '?' + [scopeQ.value, q].filter(Boolean).join('&') : ''}`;
const perms = computed(() => new Set<string>(props.event.permissions || []));
const can = (p: string) => perms.value.has(p);
const me = computed(() => (shell.user ? shell.user.username : ''));

// ---- The form's data.
const d = ref<Any | null>(null);
const typeConfig = computed<Any>(() => (d.value && d.value.typeConfig) || {});
const canOthers = computed(() => !!(d.value && d.value.canOthers));
const wikiList = computed<string[]>(() => (d.value && d.value.wikiList) || []);
const hosts = computed<Record<string, string>>(() => (d.value && d.value.hosts) || {});
const auto = computed(() => !!(d.value && d.value.auto));
const bypass = computed(() => can('maintainSite'));
const fmtWhen = (v: unknown) => (v ? text.value.formatDate(v, contest.value.timezone || undefined) : '…');
const suggestHosts = computed(() => wikiList.value.map((w) => wikiHost(w)).filter(Boolean).join(','));
const rules = computed<string[]>(() => {
  const tc = typeConfig.value;
  const out: string[] = [];
  if (!d.value) return out;
  if (tc.maxEntriesPerParticipant) out.push(t('At most {n} entries per participant', { n: tc.maxEntriesPerParticipant }));
  if (tc.minResolutionMegapixels) out.push(t('At least {n} MP', { n: tc.minResolutionMegapixels }));
  if (tc.requiredCategory) out.push(t('In “{category}”', { category: tc.requiredCategory }));
  if (tc.uploadedDuringEventOnly) out.push(t('Uploaded during the event'));
  if (tc.minWordCount) out.push(t('At least {n} words', { n: tc.minWordCount }));
  if (tc.minBytes) out.push(t('At least {n} bytes', { n: tc.minBytes }));
  if (tc.createdDuringEventOnly) out.push(t(tc.allowExpansions ? 'Created or expanded during the event' : 'Created during the event'));
  if (tc.allowExpansions && tc.minAddedWords) out.push(t('Improvements: at least {n} words added', { n: tc.minAddedWords }));
  if (tc.allowExpansions && tc.minOwnShare) out.push(t('Improvements: at least {n}% of the added text your own', { n: tc.minOwnShare }));
  if (tc.requiredProperties && tc.requiredProperties.length) out.push(t('Required properties: {list}', { list: tc.requiredProperties.join(', ') }));
  if (tc.minStatements) out.push(t('At least {n} statements', { n: tc.minStatements }));
  if (tc.entityTypes && tc.entityTypes.length) out.push(t('Kinds: {list}', { list: tc.entityTypes.join(', ') }));
  if (tc.minQualityLevel != null && contest.value.type === 'proofread') out.push(t('At least “{level}”', { level: t(['without text', 'not proofread', 'problematic', 'proofread', 'validated'][tc.minQualityLevel] || '') }));
  if (tc.indexPages && tc.indexPages.length) out.push(t('From the books: {list}', { list: tc.indexPages.join(', ') }));
  if (tc.editedDuringEventOnly) out.push(t('Changed during the event'));
  if (tc.allowedLicenses && tc.allowedLicenses.length) out.push(t('Licences: {list}', { list: tc.allowedLicenses.map((l: string) => ({ pd: 'PD', cc0: 'CC0', ccbysa: 'CC BY-SA', ccby: 'CC BY' } as Record<string, string>)[l] || l).join(', ') }));
  if (tc.fileFormats && tc.fileFormats.length) out.push(t('Formats: {list}', { list: tc.fileFormats.map((f: string) => f.toUpperCase()).join(', ') }));
  if (d.value.eligibleList) out.push(t("Only articles on the event's list"));
  return out;
});
const S = computed<Record<string, string>>(() => ({ new: t('New'), improved: t('Improved'), entered: t('Already submitted'), none: t('Nothing found in the event’s dates.'), fail: t('Could not load.'), bytes: t('{n} bytes added'), edits: t('{n} edits'), mine: t('Yours'), other: t('Someone else’s'), written: t('Added by hand'), remove: t('Remove') }));

// ---- Whose entries (organizers): empty means oneself.
const participant = ref('');
const whoName = ref('');
const bypassOn = ref(false);
const errors = ref<string[]>([]);

// ---- Written titles: links (also diff and old-revision links) become titles.
const lines = ref('');
const addEl = ref<HTMLInputElement | null>(null);
const q = ref('');
const toTitle = (raw: string): string => {
  const s = String(raw || '').trim();
  if (!/^https?:\/\//i.test(s)) return s.replace(/_/g, ' ');
  try {
    const u = new URL(s);
    const wiki = Object.keys(hosts.value).find((w) => hosts.value[w] === u.hostname);
    let title = u.searchParams.get('title');
    if (!title && u.pathname.startsWith('/wiki/')) title = decodeURIComponent(u.pathname.slice(6));
    if (!title) return s; // a diff link without a title: the server looks it up by page or revision
    title = title.replace(/_/g, ' ');
    // One wiki: the title alone; several: a clean link to the page (no diff, no oldid).
    return Object.keys(hosts.value).length > 1 || !wiki ? `https://${u.hostname}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}` : title;
  } catch { return s; }
};
const written = computed(() => [...new Set(lines.value.split(/\r?\n/).map(toTitle).filter(Boolean))]);
const writtenLabel = (v: string) => { try { return decodeURIComponent(v.replace(/^https?:\/\/[^/]+\/wiki\//, '')).replace(/_/g, ' '); } catch { return v; } };
function unWrite(v: string) { lines.value = written.value.filter((x) => x !== v).join('\n'); }
function linesBlur() { const w = written.value; if (w.join('\n') !== lines.value.trim()) lines.value = w.join('\n'); }
function addLine(raw?: string) {
  const vs = String(raw ?? (addEl.value ? addEl.value.value : '')).split(/\r?\n/).map(toTitle).filter(Boolean);
  if (!vs.length) return;
  // A title that is in the found list is ticked there instead of added again.
  const rest = vs.filter((v) => {
    const row = items.value.find((x) => !x.entered && x.title.toLowerCase() === v.toLowerCase());
    if (row) { picked.add(urlOf(row)); return false; }
    return true;
  });
  lines.value = [...written.value, ...rest].filter((x, i, a) => a.indexOf(x) === i).join('\n');
  if (addEl.value) addEl.value.value = '';
  q.value = '';
}
function addKey(e: KeyboardEvent) {
  const list = addEl.value && addEl.value.parentElement ? addEl.value.parentElement.querySelector('.z-suggest-list') as HTMLElement | null : null;
  if (e.key === 'Enter' && (!list || list.hidden || !list.querySelector('.active'))) { e.preventDefault(); addLine(); }
}
// Several lines pasted at once: each becomes an entry.
function addPaste(e: ClipboardEvent) {
  const txt = (e.clipboardData && e.clipboardData.getData('text')) || '';
  if (/\n/.test(txt.trim())) { e.preventDefault(); addLine(txt); }
}
// A suggestion picked with the mouse is added at once.
const suggestPicked = () => { setTimeout(() => addLine(), 0); };
const addInput = () => { q.value = addEl.value ? addEl.value.value : ''; };
const bulkOpen = ref(false);
const bulkText = ref('');
const bulkEl = ref<HTMLTextAreaElement | null>(null);
function showBulk(on: boolean) { bulkOpen.value = on; if (on) nextTick(() => bulkEl.value?.focus()); }
function bulkAdd() { if (!bulkText.value.trim()) { bulkEl.value?.focus(); return; } addLine(bulkText.value); bulkText.value = ''; showBulk(false); }

// ---- Found automatically.
interface Found { wiki: string; title: string; kind: string; created: string; bytes: number; edits: number; entered: { status: string; mine: boolean } | null }
const items = ref<Found[]>([]);
const autoState = ref<'loading' | 'ready' | 'error' | 'start'>('start');
const autoError = ref('');
const desc = ref(true);
const store = {
  key: () => 'zury.submit.' + location.pathname,
  get(): Any { try { return JSON.parse(sessionStorage.getItem(this.key()) || '{}'); } catch { return {}; } },
  set(v: Any) { try { sessionStorage.setItem(this.key(), JSON.stringify(v)); } catch { /* private window */ } },
};
const picked = reactive(new Set<string>(store.get().picked || []));
const lang = () => document.documentElement.lang || undefined;
const nf = (n: number) => new Intl.NumberFormat(lang()).format(n);
const urlOf = (x: Found) => `https://${hosts.value[x.wiki] || ''}/wiki/${encodeURIComponent(x.title.replace(/ /g, '_'))}`;
const date = (iso: string) => { try { return new Date(iso).toLocaleDateString(lang(), { day: 'numeric', month: 'short' }); } catch { return String(iso || '').slice(0, 10); } };
const qf = computed(() => { const raw = q.value.trim(); return /^https?:\/\//i.test(raw) ? '' : raw.toLowerCase(); });
const shownRow = (x: Found) => !qf.value || x.title.toLowerCase().includes(qf.value);
const sorted = computed(() => [...items.value].sort((a, b) => (desc.value ? -1 : 1) * String(a.created).localeCompare(String(b.created))));
const free = computed(() => sorted.value.filter((x) => !x.entered));
const groups = computed(() => [
  { id: 'new', label: S.value.new, list: free.value.filter((x) => x.kind === 'new'), open: true },
  { id: 'improved', label: S.value.improved, list: free.value.filter((x) => x.kind === 'improved'), open: true },
  { id: 'entered', label: S.value.entered, list: sorted.value.filter((x) => x.entered), open: false },
].filter((g) => g.list.length));
const groupSel = (list: Found[]) => { const k = list.filter((x) => !x.entered && picked.has(urlOf(x))).length; return k ? '✓ ' + nf(k) : ''; };
function togglePick(x: Found, on: boolean) { if (on) picked.add(urlOf(x)); else picked.delete(urlOf(x)); }
// Select all: every free row now shown (the box may have narrowed the list); again to clear them.
const freeShown = computed(() => free.value.filter(shownRow));
const allK = computed(() => freeShown.value.filter((x) => picked.has(urlOf(x))).length);
const allOn = computed(() => !!freeShown.value.length && allK.value === freeShown.value.length);
const allSome = computed(() => allK.value > 0 && allK.value < freeShown.value.length);
function selectAll(on: boolean) { freeShown.value.forEach((x) => togglePick(x, on)); }

let loadSeq = 0;
async function loadFound() {
  if (!auto.value) return;
  const my = ++loadSeq;
  autoState.value = 'loading';
  const u = whoName.value;
  try {
    const j = await api<Any>(apiUrl('/mine', 'all=1' + (u ? '&user=' + encodeURIComponent(u) : '')));
    if (my !== loadSeq) return;
    items.value = j.items || [];
    // What was ticked before (this tab, this page) stays ticked.
    const urls = new Set(items.value.filter((x) => !x.entered).map(urlOf));
    [...picked].forEach((p) => { if (!urls.has(p)) picked.delete(p); });
    autoState.value = 'ready';
  } catch (e) {
    if (my !== loadSeq) return;
    autoError.value = e instanceof ApiError ? t(e.message, (e.body && (e.body as Any).params) || {}) : S.value.fail;
    autoState.value = 'error';
  }
}
watch(() => [...picked], (v) => { if (autoState.value === 'ready') store.set({ picked: v }); });
const autoWho = computed(() => whoName.value || me.value);

// ---- Counts and the Check button.
const picks = computed(() => free.value.filter((x) => picked.has(urlOf(x))).map(urlOf));
const n = computed(() => picks.value.length + written.value.length);
const max = computed(() => (d.value && d.value.maxBatch) || 50);
const over = computed(() => n.value > max.value);
const checkLabel = computed(() => (over.value ? t('At most {max} at a time · {n} picked').replace('{max}', nf(max.value)).replace('{n}', nf(n.value)) : (n.value === 1 ? t('Check {n} entry') : t('Check {n} entries')).replace('{n}', nf(n.value || 0))));
const checkBtn = ref<HTMLButtonElement | null>(null);
watch(checkLabel, (now, before) => {
  const b = checkBtn.value;
  if (!b || !before || now === before) return;
  b.classList.remove('is-bump'); void b.offsetWidth; b.classList.add('is-bump');
});

// ---- Check: the result comes back into the right column; the left stays as it is.
const checking = ref(false);
const steps = ref<{ text: string; done: boolean }[]>([]);
const result = ref<Any | null>(null);
const resultEl = ref<HTMLElement | null>(null);
const claims = reactive<Record<string, string>>({});
const awardChosen = ref('');
const okItems = computed<Any[]>(() => (result.value ? result.value.items.filter((i: Any) => i.ok) : []));
const kindOf = (i: Any) => (i.meta && i.meta.kind === 'improved' ? 'improved' : i.meta && i.meta.kind === 'new' ? 'new' : null);
const stateOf = (i: Any) => (i.ok ? (i.warnings.length ? 'warn' : 'ok') : 'bad');
const askAuthor = (i: Any) => i.ok && kindOf(i) !== 'improved' && i.meta && i.meta.entryType === 'article' && i.meta.creator && i.meta.creator !== (result.value.participant || me.value);
const msg = (m: Any) => (typeof m === 'string' ? t(m) : m ? t(m.text, m.params || {}) : '');

// Submitting for others allowed, "for someone else" not on, and every article typed created by one other person:
// that person goes into the box above and the check runs again for them (once).
function creatorOfAll(items: Any[]): string {
  const arts = items.filter((i) => i.meta && i.meta.entryType === 'article' && i.meta.creator);
  if (!arts.length) return '';
  const names = [...new Set(arts.map((i) => String(i.meta.creator)))];
  return names.length === 1 && names[0] !== me.value ? names[0] : '';
}
async function check(again = false) {
  if (lines.value.trim()) lines.value = written.value.join('\n');
  const body: Any = { entries: lines.value, pick: picks.value, ...(canOthers.value && whoName.value ? { participant: whoName.value } : {}), ...(bypassOn.value ? { bypass: 'on' } : {}) };
  const ruleTexts = [wikiList.value.map(wikiLocal).join(', '), ...rules.value].filter(Boolean);
  result.value = null;
  steps.value = ruleTexts.map((x) => ({ text: x, done: false }));
  checking.value = true;
  steps.value.forEach((s, i) => setTimeout(() => { s.done = true; }, 350 * (i + 1)));
  if (window.matchMedia('(max-width: 991.98px)').matches) nextTick(() => resultEl.value?.scrollIntoView({ block: 'start', behavior: 'smooth' }));
  const started = Date.now();
  let r: Any = null;
  try {
    r = await api<Any>(apiUrl('/preview'), { method: 'POST', body });
  } catch (e) {
    r = { ok: false, error: e instanceof ApiError ? e.message : 'Could not load.' };
  }
  await new Promise((ok) => setTimeout(ok, Math.max(0, 350 * (ruleTexts.length + 1) - (Date.now() - started))));
  checking.value = false;
  if (r && r.redirect) { follow(r); return; }
  // Errors (wrong user, closed window…) appear above the form.
  errors.value = r && r.error ? [msg(r.error)] : [];
  if (r && r.items) {
    result.value = r;
    participant.value = r.participant || '';
    bypassOn.value = !!r.bypassOn;
    awardChosen.value = r.awardChosen || '';
    for (const k of Object.keys(claims)) delete claims[k];
    r.items.forEach((i: Any) => { if (askAuthor(i)) claims[i.input] = 'author'; });
    const creator = !again && canOthers.value && !whoName.value ? creatorOfAll(r.items) : '';
    if (creator) { whoName.value = creator; participant.value = creator; await check(true); }
  }
}

// ---- Submit: saved, then the entries page (one's own entries when they are one's own).
const sending = ref(false);
// For someone else (the box above, or an article credited to its creator): why, kept with the entry for the
// organizers and told to the person. Recommended; the event may require it.
const reason = ref('');
const forOtherBox = computed(() => !!(result.value && participant.value && participant.value !== me.value));
// Only those the event lets submit for others are asked (from anyone else the server keeps no reason).
const forOther = computed(() => canOthers.value && (forOtherBox.value || okItems.value.some((i) => askAuthor(i) && claims[i.input] !== 'expansion')));
const reasonNeeded = computed(() => forOther.value && !!d.value && d.value.behalfReason === 'required');
async function confirmSubmit() {
  if (sending.value || !result.value) return;
  sending.value = true;
  const body: Any = { entries: okItems.value.map((i) => i.input).join('\n'), participant: participant.value, ...(bypassOn.value ? { bypass: 'on' } : {}), award: awardChosen.value, as: { ...claims }, ...(forOther.value && reason.value.trim() ? { reason: reason.value.trim() } : {}) };
  let r: Any = null;
  try {
    r = await api<Any>(apiUrl(''), { method: 'POST', body });
  } catch (e) {
    r = { ok: false, error: e instanceof ApiError ? e.message : 'Not saved.' };
  }
  sending.value = false;
  if (r && r.ok && r.redirect) {
    store.set({ picked: [] });
    follow(r);
    return;
  }
  if (r && r.redirect) { follow(r); return; }
  // The form again, with the error above it and the titles kept.
  errors.value = r && r.error ? [msg(r.error)] : [];
  result.value = null;
  if (r && typeof r.text === 'string') lines.value = r.text;
}

// An answer that sends the page elsewhere.
function follow(r: Any) {
  if (r.success) say('success', msg(r.success));
  if (r.warning) say('warn', msg(r.warning));
  if (r.info) say('success', msg(r.info));
  if (/^https?:\/\//.test(r.redirect)) { window.location.href = r.redirect; return; }
  router.replace(r.redirect);
}

onMounted(async () => {
  setTitle(`Submit — ${contest.value.title}`);
  const qp = route.query;
  const extra = new URLSearchParams();
  if (typeof qp.participant === 'string') extra.set('participant', qp.participant);
  if (typeof qp.entry === 'string') extra.set('entry', qp.entry);
  extra.set('back', route.fullPath);
  let data: Any;
  try {
    data = await api<Any>(apiUrl('', extra.toString()));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { window.location.href = '/login'; return; }
    say('error', e instanceof ApiError ? t(e.message) : t('Could not load.'));
    return;
  }
  if (data.redirect) { follow(data); return; }
  d.value = data;
  participant.value = data.participant || '';
  whoName.value = data.participant && data.participant !== me.value ? data.participant : '';
  lines.value = data.text || '';
  await nextTick();
  loadFound();
  // Opened from the dashboard with a title: check it at once.
  if (data.autoCheck && lines.value.trim()) setTimeout(() => { void check(); }, 100);
});
</script>

<template>
<div class="page-body"><div class="container-xl">
  <div v-if="d" class="z-sub2 z-sub3">

    <form method="post" class="z-sub2-pick z-cps" data-sub2 @submit.prevent="check()">
      <div v-for="(e, i) in errors" :key="i" class="alert alert-danger" role="alert"><i class="ti ti-alert-circle me-1"></i>{{ e }}</div>
      <div v-if="!d.window.open" class="alert alert-warning"><i class="ti ti-clock me-1"></i>{{ t(d.window.reason || '') }}{{ canOthers ? ' ' + t('As an organizer you can still submit for participants.') : '' }}</div>

      <div class="z-cps-head">
        <span class="z-cps-ic"><i :class="`ti ti-${contest.type === 'photo' ? 'photo-up' : 'file-upload'}`"></i></span>
        <div class="z-cps-t"><b>{{ t('Submit') }}</b><small><i class="ti ti-calendar"></i>{{ fmtWhen(contest.startDate) }} – {{ fmtWhen(contest.endDate) }}</small></div>
      </div>
      <div class="z-sub2-rules" data-check-rules>
        <span class="z-rule-where" :title="t('Wikis')"><i class="ti ti-world"></i>{{ wikiList.map(wikiLocal).join(', ') }}</span>
        <span v-for="r in rules" :key="r" class="z-rule" data-rule><i class="ti ti-check"></i>{{ r }}</span>
        <label v-if="!bypass && can('manageEvent')" class="z-rule is-note z-bypass" :title="t('For someone else’s entry: submit even if a check fails (e.g. a page the checker cannot read)')"><input v-model="bypassOn" type="checkbox" name="bypass" class="form-check-input m-0 me-1"><i class="ti ti-shield-check"></i>{{ t('Past the rules') }}</label>
        <span v-if="bypass" class="z-rule is-note" :title="t('As a superuser you can submit past any rule.')"><i class="ti ti-shield-check"></i>{{ t('Superuser') }}</span>
      </div>

      <div v-if="canOthers && !auto" class="z-sub2-behalf"><PartWho :me="me" :initial="participant" :people-url="apiUrl('/people')" :user-host="wikiHost(wikiList[0]) || 'meta.wikimedia.org'" @who="whoName = $event" /></div>

      <div v-if="auto" class="z-sub2-pane" data-sub2-pane="auto">
        <div class="z-auto-head">
          <div class="min-w-0 flex-fill"><div v-if="canOthers" class="z-who"><PartWho :me="me" :initial="participant" :people-url="apiUrl('/people')" :user-host="wikiHost(wikiList[0]) || 'meta.wikimedia.org'" @who="whoName = $event" @pick="loadFound" /><button type="button" class="z-who-reload" data-auto-reload :title="t('Find again')" :aria-label="t('Find again')" @click="loadFound"><i class="ti ti-refresh"></i></button></div><div v-else class="fw-medium text-truncate" data-auto-who>{{ autoWho }}</div><div class="small text-secondary"><i class="ti ti-calendar"></i> {{ fmtWhen(contest.startDate) }} – {{ fmtWhen(contest.endDate) }}</div></div>
          <button v-if="!canOthers" type="button" class="btn btn-sm btn-ghost-secondary ms-auto" data-auto-reload :title="t('Find again')" @click="loadFound"><i class="ti ti-refresh"></i></button>
        </div>
        <div class="z-add-row">
        <div class="z-submit-bar z-pick-bar">
          <div class="z-suggest flex-fill"><input id="entries-add" ref="addEl" class="z-submit-input" autocomplete="off" spellcheck="false" :aria-label="t('Find or add a title')" :placeholder="t('Title')" :data-suggest="suggestHosts" data-suggest-ns="0" data-write-add data-auto-q @input="addInput" @keydown="addKey" @paste="addPaste"><div class="z-suggest-list list-group" hidden @mousedown="suggestPicked"></div></div>
        </div>
          <button type="button" class="btn btn-primary z-add-btn" data-write-plus :title="t('Find or add')" :aria-label="t('Find or add')" @click="addLine()"><i class="ti ti-zoom-in"></i></button>
          <button type="button" :class="['btn z-add-btn z-bulk-btn', { 'is-on': bulkOpen }]" data-bulk-toggle :aria-expanded="bulkOpen" :title="t('Many at once')" :aria-label="t('Many at once')" @click="showBulk(!bulkOpen)"><i class="ti ti-list-details"></i></button>
          <div class="z-bulk" data-bulk :hidden="!bulkOpen"><textarea ref="bulkEl" v-model="bulkText" class="form-control" rows="4" spellcheck="false" :placeholder="t('One title per line')" data-bulk-text></textarea><button type="button" class="btn btn-primary btn-sm" data-bulk-add @click="bulkAdd"><i class="ti ti-plus"></i>{{ t('Add all') }}</button></div>
        </div>
        <div class="z-auto-tools" data-auto-tools :hidden="!(autoState === 'ready' && free.length)">
          <label class="z-tt-all"><input class="form-check-input m-0" type="checkbox" data-auto-all :checked="allOn" :indeterminate="allSome" @change="selectAll(($event.target as HTMLInputElement).checked)"><span>{{ t('Select all') }}</span><b data-auto-count>{{ freeShown.length ? nf(allK) + '/' + nf(freeShown.length) : '' }}</b></label>
          <button type="button" class="btn btn-sm btn-ghost-secondary ms-auto" data-auto-sort :title="t('Date')" :aria-label="t('Date')" @click="desc = !desc"><i :class="desc ? 'ti ti-sort-descending' : 'ti ti-sort-ascending'"></i></button>
        </div>
        <div class="z-auto-rows z-written" data-written-list :hidden="!written.length"><label v-for="v in written" :key="v" class="z-auto-row is-written"><input type="checkbox" class="form-check-input m-0" checked :data-written="v" @change="unWrite(v)"><span class="z-kind is-written" :title="S.written"><i class="ti ti-pencil"></i></span><span class="z-auto-t">{{ writtenLabel(v) }}</span></label></div>
        <div class="z-auto-body" data-auto-body>
          <div v-if="autoState === 'start'" class="z-auto-empty"><span class="spinner-border spinner-border-sm me-2"></span>{{ t('Looking for your articles…') }}</div>
          <div v-else-if="autoState === 'loading'" class="z-auto-empty"><span class="spinner-border spinner-border-sm me-2"></span></div>
          <div v-else-if="autoState === 'error'" class="z-auto-empty text-danger">{{ autoError }}</div>
          <template v-else-if="groups.length"><details v-for="g in groups" :key="g.id" class="z-auto-g" :data-g="g.id" :open="g.open"><summary><span>{{ g.label }}</span><b>{{ nf(g.list.length) }}</b><small data-g-sel>{{ groupSel(g.list) }}</small></summary><div class="z-auto-rows"><label v-for="x in g.list" :key="x.wiki + '|' + x.title" :class="['z-auto-row', { 'is-off': !!x.entered }]" :data-q="x.title.toLowerCase()" :hidden="!shownRow(x)"><input type="checkbox" class="form-check-input m-0" name="pick" :value="urlOf(x)" :disabled="!!x.entered" :checked="!x.entered && picked.has(urlOf(x))" @change="togglePick(x, ($event.target as HTMLInputElement).checked)"><span :class="`z-kind is-${x.kind}`" :title="S[x.kind]"><i :class="`ti ti-${x.kind === 'improved' ? 'trending-up' : 'file-plus'}`"></i></span><span class="z-auto-t">{{ x.title }}</span><small v-if="x.kind === 'improved'" class="z-auto-b" :title="S.bytes.replace('{n}', nf(x.bytes))">+{{ nf(x.bytes) }}</small><small v-if="x.entered" class="z-auto-st">{{ x.entered.mine ? S.mine : S.other }}</small><small v-else class="z-auto-d">{{ date(x.created) }}</small><a class="z-auto-open" :href="urlOf(x)" target="_blank" rel="noopener" title="↗" tabindex="-1"><i class="ti ti-external-link"></i></a></label></div></details></template>
          <div v-else class="z-auto-empty">{{ S.none }}</div>
        </div>
        <textarea id="entries" v-model="lines" class="d-none" name="entries" data-write-lines aria-hidden="true" tabindex="-1"></textarea>
      </div>
      <div v-else class="z-sub2-pane" data-sub2-pane="write">
        <div class="z-add-row">
        <div class="z-submit-bar">
          <div class="z-suggest flex-fill"><input id="entries-add" ref="addEl" class="z-submit-input" autocomplete="off" spellcheck="false" :aria-label="t('Article title')" :placeholder="t('Title')" :data-suggest="suggestHosts" :data-suggest-ns="contest.type === 'photo' ? 6 : 0" data-write-add @input="addInput" @keydown="addKey" @paste="addPaste"><div class="z-suggest-list list-group" hidden @mousedown="suggestPicked"></div></div>
        </div>
          <button type="button" class="btn btn-primary z-add-btn" data-write-plus :title="t('Find or add')" :aria-label="t('Find or add')" @click="addLine()"><i class="ti ti-zoom-in"></i></button>
        </div>
        <textarea id="entries" v-model="lines" class="form-control z-sub2-lines" name="entries" rows="5" spellcheck="false" :placeholder="t('One title per line')" data-write-lines @blur="linesBlur"></textarea>
        <div class="small text-secondary mt-1"><i class="ti ti-link"></i> {{ t('Links and diff links become titles.') }}</div>
      </div>

      <div class="z-sub2-go" :hidden="!n">
        <span class="small text-secondary" data-sub2-sum></span>
        <button ref="checkBtn" :class="['btn btn-primary ms-auto', { 'is-over': over }]" type="submit" data-sub2-check :disabled="!n || over || checking"><i class="ti ti-search me-1"></i><span data-sub2-check-label>{{ checkLabel }}</span></button>
      </div>
    </form>

    <aside class="z-rcpt">
    <ol class="z-ssteps" aria-hidden="true">
      <li class="is-pick"><i class="ti ti-list-search"></i><span>{{ t('Pick') }}</span></li>
      <li class="is-check"><i class="ti ti-shield-check"></i><span>{{ t('Check') }}</span></li>
      <li class="is-send"><i class="ti ti-send"></i><span>{{ t('Submit') }}</span></li>
    </ol>
    <section ref="resultEl" class="z-sub2-result" data-submit-result>
      <div v-if="checking" class="z-checking is-inline"><div class="z-checking-card"><div class="fw-bold mb-3">{{ t('Checking the requirements…') }}</div><ul class="list-unstyled m-0"><li v-for="(s, i) in steps" :key="i" :class="{ 'is-done': s.done }"><span :class="s.done ? 'ti ti-circle-check text-green me-2' : 'spinner-border spinner-border-sm me-2'"></span><span>{{ s.text }}</span></li></ul></div></div>
      <div v-else-if="!result" class="z-sub2-idle">
          <div class="z-rcpt-ghost" aria-hidden="true"><span></span><span></span><span></span></div>
          <div>{{ t('Pick articles or write titles, then check them.') }}</div>
          <div v-if="auto && typeConfig.allowExpansions" class="z-sub2-kinds"><span class="z-kind is-new"><i class="ti ti-file-plus"></i>{{ t('New') }}</span><span class="z-kind is-improved"><i class="ti ti-trending-up"></i>{{ t('Improved') }}</span></div>
        </div>
      <template v-else>
        <div class="z-sub2-sumline">
          <span class="badge bg-green-lt"><i class="ti ti-circle-check me-1"></i>{{ t('{n} ready', { n: formatNumber(okItems.length) }) }}</span>
          <span v-if="result.items.length - okItems.length" class="badge bg-red-lt"><i class="ti ti-circle-x me-1"></i>{{ t('{n} with problems', { n: formatNumber(result.items.length - okItems.length) }) }}</span>
        </div>
        <div class="z-sub2-items">
            <div v-for="(i, ix) in result.items" :key="ix" :class="`z-sub2-item is-${stateOf(i)}`">
              <span class="z-sub2-mark"><i :class="`ti ti-${stateOf(i) === 'ok' ? 'circle-check' : stateOf(i) === 'warn' ? 'alert-triangle' : 'circle-x'}`"></i></span>
              <div class="min-w-0 flex-fill">
                <div class="z-sub2-title">
                  <span v-if="kindOf(i)" :class="`z-kind is-${kindOf(i)}`" :title="t(kindOf(i) === 'improved' ? 'Improved' : 'New')"><i :class="`ti ti-${kindOf(i) === 'improved' ? 'trending-up' : 'file-plus'}`"></i></span>
                  <a v-if="i.meta && i.meta.exists" :href="i.meta.url" rel="noopener" target="_blank" class="text-truncate">{{ i.meta.title }}</a><span v-else class="font-monospace text-truncate">{{ i.input }}</span>
                </div>
                <div class="z-sub2-chips">
                  <span v-if="i.meta && i.meta.exists && wikiList.length > 1"><i class="ti ti-world"></i>{{ wikiLocal(i.meta.wiki) }}</span>
                  <template v-if="i.meta && i.meta.improvement">
                    <span class="is-green" :title="t('Words added during the event')"><i class="ti ti-plus"></i>{{ t('{n} words', { n: formatNumber(i.meta.improvement.addedWords) }) }}</span>
                    <span :title="t('Words in the article')"><i class="ti ti-align-justified"></i>{{ formatNumber(i.meta.wordCount || 0) }}</span>
                    <span :title="t('Your share of the added text')"><i class="ti ti-user-edit"></i>{{ formatNumber(i.meta.improvement.ownShare) }}%</span>
                    <a :href="`https://${wikiHost(i.meta.wiki)}/w/index.php?diff=${i.meta.revId}&oldid=${i.meta.improvement.baseRevId}`" rel="noopener" target="_blank" :title="t('Changes since the event began')"><i class="ti ti-arrows-diff"></i>{{ t('Diff') }}</a>
                  </template>
                  <span v-else-if="i.meta && i.meta.wordCount != null"><i class="ti ti-align-justified"></i>{{ t('{n} words', { n: formatNumber(i.meta.wordCount) }) }}</span>
                  <span v-if="i.meta && i.meta.sizeBytes != null && !i.meta.improvement && !i.meta.file"><i class="ti ti-database"></i>{{ t('{n} bytes', { n: formatNumber(i.meta.sizeBytes) }) }}</span>
                  <span v-if="i.meta && i.meta.file"><i class="ti ti-photo"></i>{{ i.meta.file.megapixels }} MP</span>
                  <span v-if="i.meta && i.meta.entity"><i class="ti ti-database"></i>{{ t('{n} statements', { n: i.meta.entity.statementCount }) }}</span>
                </div>
                <div v-for="r in i.reasons" :key="'r' + r" class="z-sub2-why is-bad"><i class="ti ti-x"></i>{{ t(r) }}</div>
                <div v-for="w in i.warnings" :key="'w' + w" class="z-sub2-why is-warn"><i class="ti ti-alert-triangle"></i>{{ t(w) }}</div>
                <div v-if="askAuthor(i)" class="z-author-ask mt-2">
                    <div class="small mb-1"><i class="ti ti-user-question me-1"></i>{{ t('This article was created by {name}. Is it your expansion?', { name: i.meta.creator }) }}</div>
                    <div class="btn-group btn-group-sm" role="group">
                      <input :id="`au-${encodeURIComponent(i.input)}`" v-model="claims[i.input]" type="radio" class="btn-check" :name="`as:${i.input}`" value="author"><label class="btn" :for="`au-${encodeURIComponent(i.input)}`">{{ t('No: credit {name}', { name: i.meta.creator }) }}</label>
                      <input :id="`ex-${encodeURIComponent(i.input)}`" v-model="claims[i.input]" type="radio" class="btn-check" :name="`as:${i.input}`" value="expansion"><label class="btn" :for="`ex-${encodeURIComponent(i.input)}`">{{ t('Yes, my expansion') }}</label>
                    </div>
                  </div>
              </div>
            </div>
        </div>
          <form v-if="okItems.length" id="confirm-entries" method="post" class="z-sub2-confirm" @submit.prevent="confirmSubmit">
            <label v-if="d.awards && d.awards.length" class="z-award-pick mb-2" :title="t('Award category')"><i class="ti ti-award" aria-hidden="true"></i>
                <select v-model="awardChosen" name="award" class="form-select form-select-sm" :aria-label="t('Award category')">
                  <option value="">{{ t('Category: from Commons') }}</option>
                  <option v-for="a in d.awards" :key="a.name" :value="a.name">{{ a.name }}</option>
                </select>
              </label>
            <label v-if="forOther" class="d-block mb-2" data-behalf-reason><span class="d-flex align-items-center gap-1 small fw-medium mb-1"><i class="ti ti-message-2" aria-hidden="true"></i>{{ t('Reason') }}<small :class="['ms-auto fw-normal', reasonNeeded ? 'text-danger' : 'text-secondary']">{{ reasonNeeded ? t('Required') : t('Recommended') }}</small></span><textarea v-model="reason" name="reason" class="form-control form-control-sm" rows="2" maxlength="500" :required="reasonNeeded" :placeholder="t('Why you are submitting this for them')"></textarea></label>
            <button class="btn btn-success w-100" type="submit" :disabled="sending || (reasonNeeded && !reason.trim())"><i class="ti ti-send me-1"></i>{{ tn('Submit {n} entry', 'Submit {n} entries', okItems.length) }}</button>
          </form>
      </template>
    </section>
    </aside>
  </div>
</div>
</div>
</template>

<style>
/* A long title stays inside the found list on a phone (the grid's one column may shrink below its rows' text). */
.z-auto-rows { grid-template-columns: minmax(0, 1fr); }
</style>
