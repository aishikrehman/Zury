<!-- The jury's review window.
     Same markup and classes; the data comes from /api/events/:id/review and every move (save, skip, pick an
     entry, filter) happens in place: the address follows with ?entry= / ?after=, the page never reloads.
     Layout-only behaviour (full screen, frame sizing, phone sheet, zoom, contents…) is lib/reviewDom.ts. -->
<script setup lang="ts">
import { READY_REASONS } from '@zury/shared';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, reactive, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter, type LocationQuery } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { zDialog } from '@/lib/dialog';
import { shell, text } from '@/lib/shell';
import { say } from '@/lib/toast';
import { setTitle } from '@/lib/title';
import { escapeHtml } from '@/lib/html';
import { srcMark, wikiLocal as wikiName, SUBMISSION_STATUS_LABELS } from '@/lib/reviewText';
import { installReviewDom } from '@/lib/reviewDom';
import RoundNow from '@/components/RoundNow.vue';
import EventRail from '@/components/EventRail.vue';
import RankBoard from '@/components/event/RankBoard.vue';
import ProofReview from '@/components/event/ProofReview.vue';
import { proofAccept } from '@/lib/proofReview';
import EntryDiscussion from '@/components/EntryDiscussion.vue';

type Any = any;
const props = defineProps<{ event: Record<string, Any> }>();
const route = useRoute();
const router = useRouter();
const reviewMode = String(shell.ui?.reviewMode || 'full');
if (reviewMode === 'full' && typeof document !== 'undefined') document.documentElement.classList.add('z-review-full');

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: unknown) => text.value.formatNumber(n);
const fdt = (d: unknown, tz?: string | null) => text.value.formatDateTime(d, tz || undefined);
const digits = (s: unknown) => text.value.digits(s);
const wikiLocal = (db: string) => wikiName(db, text.value.lang.locale, (s) => t(s));
const features = computed(() => shell.features || {});
const currentUser = computed(() => shell.user || null);

const contest = computed(() => props.event.contest as Any);
const base = computed(() => props.event.base as string);
const apiBase = computed(() => `/api/events/${props.event.contest.id}`);
const OPEN = ['pending', 'validated', 'under_review'];
const PHOTO = ['photo', 'photowalk'];

const w = ref<Any>(null);
const can = (p: string) => ((w.value && w.value.permissions) || props.event.permissions || []).includes(p);
const root = ref<HTMLElement | null>(null);
const keysTpl = ref<HTMLTemplateElement | null>(null);

const qsOf = (q: LocationQuery) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) for (const x of ([] as unknown[]).concat(v)) if (x != null) p.append(k, String(x));
  return p.toString();
};
const toQuery = (qs: string) => {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of new URLSearchParams(qs)) { const was = out[k]; out[k] = was === undefined ? v : ([] as string[]).concat(was, v); }
  return out;
};
const withScope = (qs: string) => {
  const p = new URLSearchParams(qs);
  const code = props.event.wikiScope && props.event.wikiScope.code;
  if (code) p.set('scope', code);
  const s = p.toString();
  return s ? `?${s}` : '';
};
const merge = (filters: string, extra: string | Record<string, string | number>) => {
  const p = new URLSearchParams(filters || '');
  p.delete('entry'); p.delete('after');
  for (const [k, v] of typeof extra === 'string' ? new URLSearchParams(extra) : Object.entries(extra)) p.set(k, String(v));
  return p.toString();
};
const fq = (extra: Record<string, string | number> = {}) => merge(w.value ? w.value.filterQuery : '', extra);

interface LoadOpts { keepForm?: boolean; filterOnly?: boolean }
let seq = 0;
let shown: string | null = null;
let pending: LoadOpts | undefined;
const busy = ref(false);
const listBusy = ref(false);

async function load(qs: string, opts: LoadOpts = {}) {
  const my = ++seq;
  shown = qs;
  if (opts.filterOnly) listBusy.value = true; else busy.value = true;
  try {
    const d = await api(`${apiBase.value}/review${withScope(qs)}`);
    if (my !== seq) return;
    if (d && d.redirect) {
      if (d.warning) sayMsg('warn', d.warning);
      router.replace(d.redirect);
      return;
    }
    if (d && 'go' in d && !('entry' in d)) {
      if (d.warning) sayMsg('warn', d.warning);
      navigate(d.query || '', 'replace');
      return;
    }
    const before = w.value && w.value.entry ? w.value.entry.id : null;
    w.value = d;
    afterLoad(d, before, opts);
    if (d && !d.rank) {
      const p = new URLSearchParams(d.filterQuery || '');
      const as = new URLSearchParams(qs).get('as');
      if (as) p.set('as', as);
      if (d.entry) p.set('entry', String(d.entry.id));
      const canon = p.toString();
      if (canon !== qs) { shown = canon; router.replace({ path: route.path, query: toQuery(canon) }); }
    }
  } catch (e) {
    if (my === seq) say('error', e instanceof ApiError ? t(e.message) : t('Something went wrong.'));
  } finally {
    if (my === seq) { busy.value = false; listBusy.value = false; }
  }
}

function navigate(qs: string, how: 'push' | 'replace' = 'push', opts: LoadOpts = {}) {
  if (qs === qsOf(route.query)) { load(qs, opts); return; }
  pending = opts;
  router[how]({ path: route.path, query: toQuery(qs) });
}
const myPath = route.path;
watch(() => route.fullPath, () => {
  if (route.path !== myPath) return;
  const qs = qsOf(route.query);
  if (qs === shown) return;
  const o = pending; pending = undefined;
  load(qs, o || {});
});
const reload = (opts: LoadOpts = { keepForm: true }) => load(qsOf(route.query), opts);
function onRanked(r: Any) { sayReply(r); if (r && r.ok) void reload(); }

type Msg = string | { text: string; params?: Record<string, unknown> };
const msgText = (m: Msg) => (typeof m === 'string' ? t(m) : t(m.text, m.params || {}));
function sayMsg(kind: 'success' | 'warn' | 'error', m: Msg) { say(kind, msgText(m)); }
function sayReply(r: Any) {
  if (!r) return;
  if (r.success) sayMsg('success', r.success);
  if (r.warning) sayMsg('warn', r.warning);
  if (r.danger) sayMsg('error', r.danger);
  if (r.message) sayMsg(r.ok === false ? 'error' : 'success', r.message);
}
async function post(path: string, body: Record<string, unknown> = {}, { quiet = false } = {}): Promise<Any> {
  try {
    return await api(`${apiBase.value}${path}${withScope('')}`, { method: 'POST', body });
  } catch (e) {
    if (!quiet) say('error', e instanceof ApiError ? t(e.message) : t('Not saved.'));
    return null;
  }
}

const form = reactive({ decision: '', comment: '', notify: 'bell', marks: {} as Record<string, string>, score: '' as string | number, checks: {} as Record<number, string>, to: '', appeal: '', rev: '' });
const commentInvalid = ref(false);
const rsnOpen = ref(false);
const handoverShown = ref(false);
const awardState = ref('');
let autoComment = '';
const parse = (s: unknown): Any => { if (s && typeof s === 'object') return s; try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };

function resetForm() {
  const d = w.value;
  const mine = d && d.mine;
  form.decision = mine ? mine.decision || '' : '';
  form.comment = (mine && mine.comment) || '';
  rsnOpen.value = false;
  form.notify = d && d.hiddenEvent ? 'none' : 'bell';
  form.marks = mine ? { ...parse(mine.marks) } : {};
  form.score = mine && mine.points != null ? mine.points : '';
  form.checks = {};
  form.to = '';
  form.appeal = '';
  form.rev = '';
  commentInvalid.value = false;
  handoverShown.value = false;
  awardState.value = '';
  autoComment = '';
}

const noNames = computed(() => !!(w.value && w.value.hideNames));
const nm = (x: Any, short = false) => (noNames.value ? t('Photo #{n}', { n: digits(String(x.id)) }) : (short ? String(x.title).replace(/^[^:]+:/, '') : x.title));
const rowTitle = (s: Any) => ((w.value.assignedIds || []).includes(s.id) && !qAssigned.value ? `<i class="ti ti-user-check z-qsrow-asg" title="${escapeHtml(t('Assigned to me'))}"></i>` : '') + srcMark(s) + escapeHtml(nm(s));
const findOf = (s: Any) =>(nm(s) + ' ' + (s.participant ? s.participant.username : '')).toLowerCase();
const isPhoto = computed(() => PHOTO.includes(contest.value.type));
const decisionLabel = computed<Record<string, string>>(() => ({ accept: t('Accept'), reject: t('Reject') }));
const total = computed(() => (w.value ? w.value.progress.waiting + w.value.progress.decided : 0));
const done = computed(() => (total.value ? Math.round((w.value.progress.decided / total.value) * 100) : 0));
const filtered = computed(() => {
  const f = (w.value && w.value.filters) || {};
  return !!(f.held || f.mode || f.participantId || f.q || f.minWords || f.maxWords || f.wiki || f.sort || f.status || f.reviews || f.checks || f.from || f.to || (f.by && f.by.length));
});
const settings = computed<Any>(() => (w.value && w.value.settings) || {});
const method = computed(() => settings.value.reviewMethod || 'marks');
const scored = computed(() => method.value === 'stars' || method.value === 'number');
const qAssigned = computed(() => ['assigned', 'equal', 'fixed'].includes(settings.value.reviewAssignment));
const viewingAs = computed(() => (w.value && w.value.viewingAs) || null);
const qPick = computed(() => !viewingAs.value && !scored.value);
const notHanded = computed(() => (qAssigned.value && !(w.value?.myStats?.assignedLeft) && Number(w.value?.progress?.waiting) > 0 ? Number(w.value.progress.waiting) : 0));
const orgTools = computed(() => !!(w.value && w.value.entry) && (can('manageEvent') || can('deleteAnything')) && !['completed', 'archived', 'cancelled'].includes(contest.value.status));
const roundJurors = computed<number[]>(() => {
  let r = settings.value.roundJurors;
  if (typeof r === 'string') { try { r = JSON.parse(r); } catch { r = r.split(','); } }
  return Array.isArray(r) ? r.map(Number) : [];
});
const statusOptions: [string, string][] = [['pending', 'Pending'], ['appealed', 'Appealed'], ['approved', 'Accepted'], ['rejected', 'Not accepted'], ['needs_fix', 'Needs fix']];
const kind = computed<string>(() => (w.value && w.value.reviewKind) || 'text');
const FIX_ASK: Record<string, string> = {
  text: 'What should the participant fix? They fix it on the wiki and send it back; it then comes back to the queue.',
  proofread: 'What is wrong with this page? The participant fixes it on the wiki and sends it back; it then comes back to the queue.',
  media: 'What should the uploader fix on the file page (description, categories, licence)? It comes back to the queue when they send it back.',
  data: 'What should be fixed on the item? It comes back to the queue when the participant sends it back.',
};
const sortOptions = computed(() => [['', t('Oldest first')], ['newest', t('Newest first')], ['random', t('Shuffled for me')], ...(settings.value.wordCountEnabled ? [['words-desc', t('Most words')], ['words-asc', t('Fewest words')]] : []), ['title', t('Title')]]);
const notifyOptions: [string, string, string][] = [['auto', 'Bell only if not accepted', 'bell'], ['bell', 'Bell always, accepted too', 'bell-ringing'], ['onwiki', 'Message on their talk page', 'message'], ['none', 'Do not tell', 'bell-off']];
const notifyIcon = computed(() => (notifyOptions.find((o) => o[0] === form.notify) || notifyOptions[0])[2]);
const starVals = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1];
const vurl = (f: Any) => (f && f.thumbUrl ? (f.width >= 1920 ? f.thumbUrl.replace(/\/\d+px-/, '/1920px-') : (f.url || f.thumbUrl)) : '');

const E = computed(() => {
  const d = w.value;
  const e = d && d.entry;
  if (!e) return null;
  const meta: Any = d.meta || {};
  const c = contest.value;
  const wB = String(e.url || '').split('/wiki/')[0];
  const wT = encodeURIComponent(String(e.title).replace(/ /g, '_'));
  const byU = e.participant && !noNames.value ? e.participant.username : '';
  const crU = !noNames.value && meta.creator && !d.blind && meta.creator !== byU ? meta.creator : '';
  const startsAt = c.startDate ? new Date(c.startDate) : null;
  const createdAt = meta.createdAt ? new Date(meta.createdAt) : null;
  const wLog: Any[] = Array.isArray(meta.wordsLog) ? meta.wordsLog : [];
  const wLogRows = wLog.slice().reverse().map(([at, n, rev]: Any[], i: number, all: Any[]) => { const prev = all[i + 1]; return { at, n, rev, d: prev ? n - prev[1] : null }; });
  const ph: Any = meta.file || {};
  const cam = ph.camera;
  const wst: Any = meta.watch || {};
  const pl: Any[] = d.pickList || [];
  const pi = pl.findIndex((s) => s.id === e.id);
  const resultsOut = c.status === 'archived';
  const eventOver = c.endDate && new Date(c.endDate) < new Date();
  const problems = [...((d.validation && d.validation.errors) || []), ...((d.validation && d.validation.warnings) || [])];
  const revTools = e.entryType === 'article' && d.revMode === 'pinned' && !!eventOver && !resultsOut;
  const hl = d.holdLimit || { days: 3, max: 3 };
  const blocked = d.blocked;
  const srcM = srcMark(e);
  const pa = currentUser.value && e.participantId ? Math.min(currentUser.value.id, e.participantId) : 0;
  const pb = currentUser.value && e.participantId ? Math.max(currentUser.value.id, e.participantId) : 0;
  return {
    e, meta, wB, wT, byU, crU,
    wN: e.wordCount != null ? e.wordCount : meta.wordCount,
    startsAt, createdAt, expansion: !!(startsAt && createdAt && createdAt < startsAt),
    srcM, srcName: /feather/.test(srcM) ? 'Feather' : 'Fountain',
    impR: meta.improvement, wLogRows, ph, cam,
    camTitle: cam ? [cam.make, cam.model, cam.lens].filter(Boolean).join(' · ') : '',
    camText: cam ? [cam.model || cam.make, cam.focal ? cam.focal + 'mm' : '', cam.fNumber ? 'f/' + cam.fNumber : '', cam.exposure ? cam.exposure + 's' : '', cam.iso ? 'ISO ' + cam.iso : ''].filter(Boolean).join(' · ') : '',
    problems,
    WB: ({ deleted: ['Deleted', 'trash', 'red'], redirect: ['Now a redirect', 'arrow-forward-up', 'orange'], moved: ['Moved', 'arrows-right-left', 'blue'] } as Record<string, string[]>)[wst.state],
    wst,
    lookUrl: encodeURIComponent(ph.thumbUrl ? ph.thumbUrl.replace(/\/500px-/, '/1280px-') : ph.url || ''),
    isAudio: !!(ph.url && (String(ph.mime || '').startsWith('audio/') || ['application/ogg'].includes(ph.mime) || /\.(ogg|oga|opus|mp3|wav|flac)$/i.test(e.title))),
    big: ph.thumbUrl ? (ph.width >= 1280 ? ph.thumbUrl.replace(/\/\d+px-/, '/1280px-') : (ph.url || ph.thumbUrl)) : '',
    readyReasons: (kind.value === 'proofread' ? READY_REASONS.proofread : e.entryType === 'file' ? READY_REASONS.file : READY_REASONS.text).map((r) => t(r)),
    wtOn: kind.value !== 'proofread' && kind.value !== 'media' && !['file', 'item', 'property', 'lexeme'].includes(e.entryType),
    fixOn: !viewingAs.value && !settings.value.roundsOn && (OPEN.includes(e.status) || (['approved', 'rejected'].includes(e.status) && (can('manageEvent') || can('manageAppeals')))),
    fixed: meta.fixed && meta.fixed.note ? meta.fixed : null,
    myPick: d.mine && d.mine.decision,
    prevEntry: pi > 0 ? pl[pi - 1] : null,
    held: meta.hold, hl,
    showHold: Number(settings.value.requiredReviews || 1) <= 1 && !scored.value && !!(hl.days || meta.hold),
    revTools, factsCard: !!(problems.length || revTools),
    copyOn: features.value.copyCheck !== false,
    dm: !d.blind && !!features.value.directMessages && !!currentUser.value && !!e.participantId && e.participantId !== currentUser.value.id ? `/chat/panel?c=d${pa}.${pb}` : '',
    blockedText: blocked ? (typeof blocked === 'string' ? t(blocked) : t(blocked.text, { name: blocked.name })) + ' ' + t('It cannot be reviewed from here.') : '',
    myMarks: d.mine ? parse(d.mine.marks) : {},
  };
});
const holdTitle = computed(() => {
  const x = E.value;
  if (!x) return '';
  return (x.held ? t('Release from hold') : t('Under consideration by me: others cannot review it for up to {n} days; {max} at most at once', { n: fmt(x.hl.days), max: fmt(x.hl.max) })) + ' (H)';
});

const checkState = (c: Any, i: number) => (form.checks[i] ? (form.checks[i] === String(c.reject) ? 'is-fail' : 'is-pass') : '');
const failing = computed(() => ((w.value && w.value.reviewChecklist) || []).some((c: Any, i: number) => form.checks[i] && form.checks[i] === String(c.reject)));
function onCheck() {
  if (failing.value) form.score = '';
  const auto = ((w.value && w.value.reviewChecklist) || []).filter((c: Any, i: number) => form.checks[i] === String(c.reject)).map((c: Any) => String(c.q).trim()).join(' · ');
  if (!form.comment.trim() || form.comment === autoComment) { form.comment = auto; autoComment = auto; }
}

const commentBox = ref<HTMLTextAreaElement | null>(null);
const commentDetails = ref<HTMLDetailsElement | null>(null);
const reasonOn = (r: string) => form.comment.split(/;\s*/).map((x) => x.trim()).includes(r);
function toggleReason(r: string) {
  const parts = form.comment.split(/;\s*/).map((x) => x.trim()).filter(Boolean);
  const at = parts.indexOf(r);
  if (at >= 0) parts.splice(at, 1); else parts.push(r);
  form.comment = parts.join('; ');
  commentInvalid.value = false;
  commentBox.value && commentBox.value.focus();
}
function onComment() { if (form.comment.trim()) commentInvalid.value = false; }
function askComment() {
  if (commentDetails.value) commentDetails.value.open = true;
  const box = commentBox.value;
  if (!box) return;
  if (window.innerWidth < 768) document.documentElement.classList.add('z-note-open'); else box.scrollIntoView({ block: 'center' });
  commentInvalid.value = true;
  rsnOpen.value = true;
  setTimeout(() => box.focus(), 250);
}

function onDecide(e: MouseEvent, decision: string) {
  if (decision === 'reject' && !form.comment.trim()) { e.preventDefault(); askComment(); return; }
  form.decision = decision;
}
async function onSubmit(e: SubmitEvent) {
  const by = e.submitter as HTMLElement | null;
  if (by && by.hasAttribute('data-hold')) { await hold(); return; }
  await save();
}
async function save() {
  const d = w.value;
  if (!d || !d.entry || busy.value) return;
  const sid = d.entry.id;
  const body: Record<string, unknown> = { decision: form.decision, comment: form.comment, notify: form.notify, filters: d.filterQuery };
  for (const [k, v] of Object.entries(form.marks)) if (v) body[`mark:${k}`] = v;
  if (form.score !== '' && form.score != null) body.score = form.score;
  for (const [i, v] of Object.entries(form.checks)) if (v) body[`check:${i}`] = v;
  if (form.decision === 'accept' && proofAccept.validate && proofAccept.sid === sid) body.validate = '1';
  busy.value = true;
  const r = await post(`/review/${sid}`, body);
  busy.value = false;
  if (!r) return;
  if (!r.ok) { if (r.message) sayMsg('error', r.message); if (r.needReason) askComment(); return; }
  try { sessionStorage.setItem('zReviewLast', String(sid)); } catch {}
  if (r.validated) say(r.validated.ok ? 'success' : 'error', t(r.validated.message, r.validated.params || {}));
  navigate(r.query || fq({ after: sid }));
}
async function hold() {
  const d = w.value;
  if (!d || !d.entry) return;
  const r = await post(`/review/${d.entry.id}/hold`, { note: form.comment, comment: form.comment });
  if (!r) return;
  sayReply(r);
  if (r.ok) navigate(merge(d.filterQuery, r.query || ''));
}
async function handOver() {
  const d = w.value;
  if (!d || !d.entry || !form.to) return;
  const r = await post(`/review/${d.entry.id}/handover`, { to: form.to });
  if (!r) return;
  sayReply(r);
  if (r.query) navigate(merge(d.filterQuery, r.query));
}
async function sendBack() {
  const d = w.value;
  if (!d || !d.entry || busy.value) return;
  const sid = d.entry.id;
  const note = await zDialog.prompt(t(FIX_ASK[kind.value] || FIX_ASK.text), { min: 3 });
  if (!note || note.trim().length < 3) return;
  busy.value = true;
  const r = await post(`/review/${sid}/fix`, { note: note.trim(), filters: d.filterQuery });
  busy.value = false;
  if (!r) return;
  sayReply(r);
  if (r.ok) navigate(r.query || fq({ after: sid }));
}
async function copyWikitext() {
  const d = w.value;
  if (!d || !d.entry) return;
  let txt = '';
  const pre = root.value && root.value.querySelector<HTMLIFrameElement>('.z-review-frame iframe[data-wikitext-side]');
  try { const doc = pre && pre.contentDocument; const p = doc && doc.querySelector('pre'); if (p) { const c = p.cloneNode(true) as HTMLElement; c.querySelectorAll('a.e').forEach((a) => a.remove()); txt = c.textContent || ''; } } catch { txt = ''; }
  if (!txt) { try { txt = ((await api(`${apiBase.value}/review/${d.entry.id}/raw${withScope('')}`)) || {}).text || ''; } catch { txt = ''; } }
  if (!txt) { say('error', t('Could not do that.')); return; }
  try { await navigator.clipboard.writeText(txt); say('success', t('Wikitext copied')); } catch { say('error', t('Could not do that.')); }
}
function skip() { const d = w.value; if (d && d.entry) navigate(fq({ after: d.entry.id })); }

const undoShown = ref(false);
let undoTimer: ReturnType<typeof setTimeout> | undefined;
let undoKey = '';
async function undo() {
  undoShown.value = false;
  const r = await post('/review/undo');
  if (!r) return;
  sayReply(r);
  if (r.query) navigate(merge(w.value ? w.value.filterQuery : '', r.query));
}

async function setAward(ev: Event) {
  const d = w.value;
  const value = (ev.target as HTMLSelectElement).value;
  awardState.value = 'is-saving';
  const r = await post(`/review/${d.entry.id}/award`, { award: value }, { quiet: true });
  awardState.value = r && r.ok ? '' : 'is-bad';
  if (r && r.ok && w.value === d) d.entry.award = r.award;
}
const faves = ref<Set<number>>(new Set());
async function toggleFave() {
  const d = w.value;
  if (!d || !d.entry) return;
  const sid = d.entry.id;
  const on = !faves.value.has(sid);
  const flip = (x: boolean) => { const s = new Set(faves.value); if (x) s.add(sid); else s.delete(sid); faves.value = s; };
  flip(on);
  const r = await post(`/review/${sid}/fave`, { on: on ? '1' : '0' }, { quiet: true });
  if (!r || !r.ok) flip(!on);
}
async function flag() {
  const d = w.value;
  const why = await zDialog.prompt(t('What is wrong with this photo? The organizers will be told.'), { min: 3 });
  if (!why || why.trim().length < 3) return;
  const r = await post(`/review/${d.entry.id}/flag`, { note: why.trim() }, { quiet: true });
  zDialog.alert(r && r.ok ? t('Reported to the organizers.') : (r && r.message ? msgText(r.message) : t('Not sent.')));
}

async function act(path: string, body: Record<string, unknown> = {}, ask = '', then: () => void = () => reload()) {
  if (ask && !(await zDialog.confirm(ask))) return;
  const r = await post(path, body);
  if (!r) return;
  sayReply(r);
  if (r.ok === false) return;
  then();
}
function settleAppeal(ev: SubmitEvent, ap: Any) {
  const fa = (ev.submitter && ev.submitter.getAttribute('formaction')) || '';
  const how = (fa.match(/\/(accept|uphold|dismiss)$/) || [])[1] || 'dismiss';
  act(`/appeals/${ap.id}/${how}`, { response: form.appeal });
}
const reopen = () => act(`/patrol/${w.value.entry.id}/reopen`, {}, t('Clear its reviews and send it back to the reviewers?'));
const deleteReview = (r: Any) => act(`/submissions/${w.value.entry.id}/reviews/${r.id}/delete`, {}, t('Delete this review? The entry is re-decided from the others.'));
const removeEntry = () => { const sid = w.value.entry.id; act('/submissions/remove', { ids: [sid] }, t('Remove this entry from the event? It can be brought back from the entries list.'), () => navigate(fq({ after: sid }))); };
const ov = reactive({ score: '' as string | number, decision: '', reason: '' });
const ovOpen = ref(false);
const round2 = (n: unknown) => Math.round(Number(n) * 100) / 100;
const juryText = computed(() => {
  const j = w.value && w.value.final && w.value.final.override && w.value.final.override.jury;
  if (!j) return '–';
  return j.score != null ? String(fmt(round2(j.score))) : t(SUBMISSION_STATUS_LABELS[j.status] || j.status);
});
const handTitle = computed(() => {
  const o = w.value && w.value.final && w.value.final.override;
  return o ? t('Set by hand by {name}: {reason}', { name: o.by, reason: o.reason }) : '';
});
function resetOverride() {
  const o = w.value && w.value.final && w.value.final.override;
  ov.score = o && o.score != null ? o.score : '';
  ov.decision = (o && o.decision) || '';
  ov.reason = '';
  ovOpen.value = false;
}
watch(() => w.value && w.value.entry && w.value.entry.id, resetOverride);
const saveOverride = () => act(`/review/${w.value.entry.id}/override`, { score: ov.score === '' ? '' : String(ov.score), decision: ov.decision, reason: ov.reason.trim() }, '', () => { void reload().then(resetOverride); });
const removeOverride = () => act(`/review/${w.value.entry.id}/override`, { remove: true }, t('Remove what was set by hand? The jury’s value comes back.'), () => { void reload().then(resetOverride); });
async function declareConflict() {
  const sid = w.value.entry.id;
  const why = await zDialog.prompt(t('Conflict of interest: why can’t you review this participant’s entries? (e.g. friend, relative, same team)'), { min: 3 });
  if (why == null) return;
  const r = await post(`/review/${sid}/conflict`, { reason: String(why).trim().slice(0, 300), filters: fq() });
  if (!r) return;
  sayReply(r);
  if (r.ok === false) return;
  navigate(fq({ after: sid }));
}
const useLatest = () => act(`/submissions/${w.value.entry.id}/latest`);
const useRevision = () => act(`/submissions/${w.value.entry.id}/revision`, { rev: form.rev });

const startTab = ref<string | null>(null);
const sideTab = computed(() => {
  const d = w.value;
  let tab = startTab.value || 'queue';
  if (tab === 'assigned' && !(d && d.assignedList && d.assignedList.length)) tab = 'queue';
  return tab;
});
function pickTab(tab: string) { startTab.value = tab; }
watch(sideTab, (tab) => document.dispatchEvent(new CustomEvent('zury:qside-tab', { detail: tab })));
const qfind = ref('');
const shows = (find: string) => { const q = qfind.value.trim().toLowerCase(); return q === '' || find.includes(q); };

const phoneTab = ref<'list' | 'article'>('article');
function pickPhoneTab(tab: 'list' | 'article') {
  phoneTab.value = tab;
  window.scrollTo(0, 0);
  document.documentElement.classList.toggle('z-qlist-on', tab === 'list');
  if (tab === 'list') nextTick(() => { const c = root.value && root.value.querySelector('.z-mf-nav > .z-qside .is-current'); if (c) c.scrollIntoView({ block: 'nearest' }); });
}

interface MvState { decision?: string | null; points?: number | null; reason?: boolean; why?: string; comment?: string; busy?: boolean; saved?: boolean }
const mv = reactive<Record<number, MvState>>({});
const mvOf = (sid: number) => (mv[sid] ||= {});
const mvDecision = (r: Any) => { const s = mv[r.submission.id]; return s && s.decision !== undefined ? s.decision : r.decision; };
const mvPoints = (r: Any) => { const s = mv[r.submission.id]; return s && s.points !== undefined ? s.points : r.points; };
const mvPhoto = computed(() => isPhoto.value && ['yesno', 'marks', 'stars', 'number'].includes(settings.value.reviewMethod || 'marks'));
async function mvSend(r: Any, fields: Record<string, unknown>) {
  const sid = r.submission.id;
  const st = mvOf(sid);
  st.busy = true;
  const res = await post(`/review/${sid}`, { comment: st.comment ?? r.comment ?? '', ...fields }, { quiet: true });
  st.busy = false;
  if (res && res.ok) { st.saved = true; setTimeout(() => { st.saved = false; }, 900); return true; }
  if (res && res.needReason) {
    st.reason = true;
    nextTick(() => { const i = root.value && root.value.querySelector<HTMLInputElement>(`[data-mv="${apiBase.value}/review/${sid}"] [data-mv-reason] input`); if (i) i.focus(); });
    return false;
  }
  say('error', res && res.message ? msgText(res.message) : t('Not saved.'));
  return false;
}
async function mvDecide(r: Any, decision: string) {
  const st = mvOf(r.submission.id);
  const was = mvDecision(r);
  st.decision = decision;
  if (!(await mvSend(r, { decision })) && decision !== 'reject') st.decision = was;
}
async function mvStar(r: Any, v: number) {
  const st = mvOf(r.submission.id);
  const was = mvPoints(r);
  st.points = v;
  if (!(await mvSend(r, { score: v }))) st.points = was;
}
function mvNumber(r: Any, ev: Event) { const v = (ev.target as HTMLInputElement).value; if (v !== '') mvSend(r, { score: v }); }
async function mvReasonGo(r: Any) {
  const st = mvOf(r.submission.id);
  const why = (st.why || '').trim();
  if (!why) { const i = root.value && root.value.querySelector<HTMLInputElement>(`[data-mv="${apiBase.value}/review/${r.submission.id}"] [data-mv-reason] input`); if (i) i.focus(); return; }
  st.comment = why;
  if (await mvSend(r, { decision: 'reject', comment: why })) st.reason = false;
}

const picking = ref(false);
const picked = ref<Set<number>>(new Set());
const bulkMarks = reactive<Record<string, string>>({});
function setPicking(on: boolean) { picking.value = on; if (!on) picked.value = new Set(); }
watch([failing, faves, awardState, handoverShown, phoneTab], () => nextTick(() => { if (dom) dom.refresh(); }));
watch(picking, (on) => { const q = root.value && root.value.querySelector('[data-qside]'); if (q) q.classList.toggle('is-picking', on); });
function togglePick(sid: number) { const s = new Set(picked.value); if (s.has(sid)) s.delete(sid); else s.add(sid); picked.value = s; }
function pickAll() {
  const vis = ((w.value && w.value.pickList) || []).filter((s: Any) => shows(findOf(s)));
  const all = vis.every((s: Any) => picked.value.has(s.id));
  const next = new Set(picked.value);
  vis.forEach((s: Any) => { if (all) next.delete(s.id); else next.add(s.id); });
  picked.value = next;
}
async function bulk(ev: SubmitEvent) {
  const decision = ((ev.submitter as HTMLButtonElement | null) || { value: '' }).value;
  const ids = [...picked.value];
  if (!ids.length || !decision) return;
  let comment = '';
  if (decision === 'reject') {
    comment = ((await zDialog.prompt(t('Why are they not accepted?'))) || '').trim();
    if (!comment) return;
  }
  const marks = { ...bulkMarks };
  const body: Record<string, unknown> = { ids, decision, comment, marks };
  for (const [k, v] of Object.entries(marks)) if (v) body[`mark:${k}`] = v;
  const r = await post('/review/bulk', body);
  if (!r) return;
  sayReply(r);
  if (r.ok === false) return;
  const cur = w.value && w.value.entry ? w.value.entry.id : 0;
  setPicking(false);
  if (ids.includes(cur)) navigate(fq()); else reload();
}

const flt = reactive({ held: false, by: [] as string[], participant: '', status: '', reviews: '', checks: '', wiki: '', sort: '', minWords: '' as string | number, maxWords: '' as string | number });
const filtersShow = ref<boolean | null>(null);
function fillFilters(f: Any) {
  flt.held = !!f.held; flt.by = [...(f.by || [])]; flt.participant = f.participantId ? String(f.participantId) : '';
  flt.status = f.status || ''; flt.reviews = f.reviews || ''; flt.checks = f.checks || ''; flt.wiki = f.wiki || ''; flt.sort = f.sort || '';
  flt.minWords = f.minWords || ''; flt.maxWords = f.maxWords || '';
}
function filterParams() {
  const p = new URLSearchParams();
  if (flt.held) p.set('held', '1');
  for (const b of ['organizer', 'jury']) if (flt.by.includes(b)) p.append('by', b);
  for (const k of ['participant', 'status', 'reviews', 'checks', 'wiki', 'sort', 'minWords', 'maxWords'] as const) if (flt[k] !== '' && flt[k] != null) p.set(k, String(flt[k]));
  return p;
}
const filtersSet = computed(() => filterParams().toString() !== '');
let filterTimer: ReturnType<typeof setTimeout> | undefined;
function applyFilters() {
  clearTimeout(filterTimer);
  const p = filterParams();
  if (w.value && w.value.entry) p.set('entry', String(w.value.entry.id));
  navigate(p.toString(), 'replace', { keepForm: true, filterOnly: true });
}
function onFilterInput(ev: Event) {
  if ((ev.target as HTMLInputElement).type !== 'number') return;
  clearTimeout(filterTimer);
  filterTimer = setTimeout(applyFilters, 500);
}
function clearFilters() {
  fillFilters({});
  applyFilters();
}

const live = reactive({ remaining: null as number | null, done: null as number | null, prev: null as number | null, msg: '', lockedBy: '' });
let liveTimer: ReturnType<typeof setInterval> | undefined;
async function tick() {
  const d = w.value;
  if (!d || d.rank || document.hidden) return;
  const p = new URLSearchParams(d.filterQuery || '');
  if (d.entry) p.set('entry', String(d.entry.id));
  let r: Any;
  try { r = await api(`${apiBase.value}/review/live${withScope(p.toString())}`); } catch { return; }
  if (w.value !== d) return;
  live.done = r.done;
  live.remaining = r.remaining;
  let msg = '';
  if (r.entry && r.entry.decided && d.entry && OPEN.includes(d.entry.status)) msg = 'decided';
  else if (r.entry && r.entry.lockedBy) { msg = 'locked'; live.lockedBy = r.entry.lockedBy; }
  else if (live.prev != null && r.remaining > live.prev) msg = 'new';
  live.prev = r.remaining;
  live.msg = msg;
}
function startLive() {
  clearInterval(liveTimer);
  Object.assign(live, { remaining: null, done: null, prev: null, msg: '', lockedBy: '' });
  tick();
  liveTimer = setInterval(tick, 8000);
}
const onVisible = () => { if (!document.hidden) tick(); };

let dom: { refresh(): void; destroy(): void } | null = null;
function afterLoad(d: Any, before: number | null, opts: LoadOpts) {
  if (!d || d.rank) return;
  const same = d.entry && d.entry.id === before;
  if (!(opts.keepForm && same)) resetForm();
  if (!opts.filterOnly) fillFilters(d.filters || {});
  if (filtersShow.value === null) filtersShow.value = filtered.value;
  if (startTab.value === null) startTab.value = d.assignedList && d.assignedList.length && !qAssigned.value ? 'assigned' : 'queue';
  faves.value = new Set(d.myFaves || []);
  for (const k of Object.keys(mv)) delete mv[Number(k)];
  setPicking(false);
  if (!opts.filterOnly) {
    phoneTab.value = 'article';
    document.documentElement.classList.remove('z-qlist-on');
  }
  const uk = d.undoable ? `${d.undoable.id}|${d.undoable.decision}` : '';
  if (uk && uk !== undoKey) { undoShown.value = true; clearTimeout(undoTimer); undoTimer = setTimeout(() => { undoShown.value = false; }, 6000); }
  if (!uk) undoShown.value = false;
  undoKey = uk;
  startLive();
  nextTick(() => {
    if (keysTpl.value) keysTpl.value.innerHTML = keysHtml.value;
    if (dom) dom.refresh();
    const list = root.value && root.value.querySelector<HTMLElement>('[data-qside-list]');
    const cur = list && list.querySelector<HTMLElement>('.is-current');
    if (cur && list) { const r = cur.offsetTop - list.offsetTop; if (r < list.scrollTop || r > list.scrollTop + list.clientHeight - cur.offsetHeight) list.scrollTop = r - list.clientHeight / 3; }
  });
}

const keysHtml = computed(() => {
  const meta = (w.value && w.value.meta) || null;
  const rows: [string, string][] = [['A', t('Accept')], ['R', t('Reject')], ['S  →  ↓', t('Skip to the next')], ['U  ←  ↑', t('Back to the one decided last')], ['1–9', t('Choose a mark')], ...((meta && meta.file && meta.file.thumbUrl ? [['Z', t('Zoom the photo')]] : []) as [string, string][]), ['Ctrl+Enter', t('Save the note')], ['Esc', t('Leave full screen')], ['H', t('On hold')], ...((E.value && E.value.fixOn && !(E.value.e.entryType === 'file' && w.value.myFaves) ? [['F', t('Needs fix')]] : []) as [string, string][]), ...((E.value && (E.value.wtOn || kind.value === 'proofread') ? [['W', t('Wikitext')]] : []) as [string, string][]), ['?', t('These keys')]];
  return `<div class="card-header"><h3 class="card-title"><i class="ti ti-keyboard me-2"></i>${escapeHtml(t('Keys'))}</h3><button type="button" class="btn btn-sm btn-icon btn-ghost-secondary ms-auto" data-keys-close aria-label="${escapeHtml(t('Close'))}"><i class="ti ti-x"></i></button></div>`
    + `<div class="card-body"><table class="table table-sm m-0"><tbody>${rows.map(([k, l]) => `<tr><td><kbd>${escapeHtml(k)}</kbd></td><td>${escapeHtml(l)}</td></tr>`).join('')}</tbody></table></div>`;
});

function onRootClick(e: MouseEvent) {
  if (e.defaultPrevented) return;
  const el = e.target as Element;
  if (!el || !el.closest) return;
  if (picking.value) {
    const row = el.closest<HTMLElement>('[data-qside-list] [data-qrow][data-id]');
    if (row) { e.preventDefault(); togglePick(Number(row.dataset.id)); return; }
  }
  const a = el.closest<HTMLAnchorElement>('a[href]');
  if (!a || a.target || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
  const u = new URL(a.href, location.href);
  if (u.origin !== location.origin || u.pathname !== route.path) return;
  e.preventDefault();
  navigate(u.search.slice(1));
}

function onKey(e: KeyboardEvent) {
  const d = w.value;
  if (!d || !d.entry || !root.value) return;
  const formEl = root.value.querySelector<HTMLFormElement>('[data-review-form]');
  const target = e.target as Element | null;
  const inField = target instanceof Element && target.closest('input:not([type="radio"]):not([type="checkbox"]), textarea, select, [contenteditable]');
  if (inField) {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && form.decision && formEl && formEl.contains(target)) formEl.requestSubmit();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.repeat && !e.key.startsWith('Arrow')) { e.preventDefault(); return; }
  const key = e.key.toLowerCase();
  if (key === 'a' || key === 'r') {
    if (!formEl) return;
    e.preventDefault();
    const btn = formEl.querySelector<HTMLButtonElement>(`[data-decide="${key === 'a' ? 'accept' : 'reject'}"]`);
    if (btn && !btn.disabled) btn.click();
  } else if (key === 's' || e.key === 'ArrowRight' || e.key === 'ArrowDown') {
    e.preventDefault();
    skip();
  } else if (key === 'u' && undoShown.value && d.undoable) {
    e.preventDefault();
    undo();
  } else if (key === 'u' || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
    e.preventDefault();
    let last: string | null = null;
    try { last = sessionStorage.getItem('zReviewLast'); } catch { last = null; }
    if (last) navigate(fq({ entry: last }));
  } else if (key === 'h') {
    const hb = formEl && formEl.querySelector<HTMLButtonElement>('[data-hold]');
    if (hb) { e.preventDefault(); hb.click(); }
  } else if (key === 'f') {
    if (root.value.querySelector('[data-fave]')) { e.preventDefault(); toggleFave(); }
    else if (root.value.querySelector('[data-fix]')) { e.preventDefault(); void sendBack(); }
  } else if (key === 'w') {
    const wt = root.value.querySelector<HTMLElement>('[data-wikitext-split], [data-prv-tab="wikitext"]');
    if (wt) { e.preventDefault(); wt.click(); }
  } else if (/^[1-9]$/.test(key)) {
    const m = (d.scheme || [])[0];
    const v = m && m.values[Number(key) - 1];
    if (formEl && v) form.marks[m.name] = v.label;
  }
}

onMounted(() => {
  setTitle(`Review — ${contest.value.title}`);
  if (root.value) dom = installReviewDom(root.value);
  document.addEventListener('keydown', onKey);
  document.addEventListener('visibilitychange', onVisible);
  load(qsOf(route.query));
});
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey);
  document.removeEventListener('visibilitychange', onVisible);
  clearInterval(liveTimer);
  clearTimeout(undoTimer);
  clearTimeout(filterTimer);
  document.documentElement.classList.remove('z-qlist-on', 'z-note-open', 'z-review-full');
  if (dom) dom.destroy();
  dom = null;
});
</script>

<template>
<div ref="root" class="z-review-root" style="display: contents" @click="onRootClick">
<EventRail v-if="reviewMode === 'full'" :event="event" />
<div v-if="w && w.rank" class="page-body"><div class="container-xl">
  <div v-if="w.settings && w.settings.roundsOn && w.settings.roundPaused && !can('manageEvent')" class="alert alert-warning py-2 mb-2"><i class="ti ti-player-pause me-1"></i>{{ t('This round is paused. You can look, but not vote, until the organizers go on.') }}</div>
  <div v-if="w.reviewsLocked" class="alert alert-info py-2 mb-2"><i class="ti ti-lock me-1"></i>{{ t('The results are out: reviews are locked.') }}</div>
  <details v-if="w.settings && w.settings.roundNote" class="z-round-dir mb-2" open><summary><i class="ti ti-info-circle me-1"></i>{{ t('Directions for this round') }}</summary><div>{{ w.settings.roundNote }}</div></details>
  <RankBoard :board="w.board" :blind="w.blind" :round-now="w.roundNow" :save-url="`${apiBase}/review/rank${withScope('')}`" @done="onRanked" />
</div></div>
<template v-else-if="w">
<div class="page-body"><div class="container-xl">
<div class="z-review-shell">
<div class="card z-review-card" :class="{ 'z-swapping': busy }" :data-entry="w.entry ? w.entry.id : ''"><div class="card-body">
<div class="z-review-wrap">
  <div v-if="settings.roundsOn && settings.roundPaused && !can('manageEvent')" class="alert alert-warning py-2 mb-2"><i class="ti ti-player-pause me-1"></i>{{ t('This round is paused. You can look, but not vote, until the organizers go on.') }}</div>
  <div v-if="settings.roundsOn && settings.roundJurors && currentUser && !can('manageEvent') && !roundJurors.includes(currentUser.id)" class="alert alert-info py-2 mb-2"><i class="ti ti-gavel me-1"></i>{{ t('You are not on the jury of this round.') }}</div>
  <details v-if="settings.roundsOn && settings.roundNote" class="z-round-dir mb-2" open><summary><i class="ti ti-info-circle me-1"></i>{{ t('Directions for this round') }}</summary><div>{{ settings.roundNote }}</div></details>
  <div class="z-rprog" role="progressbar" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="done" :title="t('{n}% decided', { n: done })"><i :style="{ width: done + '%' }"></i></div>

  <div class="z-review-bar">
    <button :class="['btn', filtered ? 'btn-primary' : '']" type="button" data-bs-toggle="collapse" data-bs-target="#review-filters" :aria-expanded="!!filtersShow" aria-controls="review-filters" :title="t('Filter')" :aria-label="t('Filter')" data-filter-btn><i class="ti ti-filter"></i><span class="z-tool-label">{{ t('Filter') }}</span></button>
    <span class="z-head-acts">
    <div class="dropdown z-review-more"><button class="btn btn-icon" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :title="t('More')" :aria-label="t('More')"><i class="ti ti-dots-vertical"></i><span class="z-tool-label">{{ t('More') }}</span></button><div class="dropdown-menu dropdown-menu-end">
      <template v-if="E">
      <template v-if="!noNames"><a class="dropdown-item" :href="E.e.url" target="_blank" rel="noopener"><i class="ti ti-external-link me-2"></i>{{ t('Open on wiki') }}</a>
      <a class="dropdown-item" :href="`${E.wB}/w/index.php?title=${E.wT}&action=history`" target="_blank" rel="noopener"><i class="ti ti-history me-2"></i>{{ t('View history') }}</a>
      <a v-if="E.e.entryType === 'article'" class="dropdown-item" :href="`${E.wB}/wiki/Talk:${E.wT}`" target="_blank" rel="noopener"><i class="ti ti-messages me-2"></i>{{ t('Talk page') }}</a>
      <a class="dropdown-item" :href="`${E.wB}/w/index.php?title=${E.wT}&action=edit`" target="_blank" rel="noopener"><i class="ti ti-pencil me-2"></i>{{ t('Edit') }}</a></template>
      <button type="button" class="dropdown-item" :data-copy="`${base}/review?entry=${E.e.id}`"><i class="ti ti-link me-2"></i>{{ t('Copy link') }}</button>
      <div class="dropdown-divider"></div>
      </template>
      <a class="dropdown-item" :href="`${base}/submissions?view=list&status=pending`"><i class="ti ti-checkbox me-2"></i>{{ t('Pick many') }}</a>
      <a class="dropdown-item" :href="`${base}/review?held=1`"><i class="ti ti-player-pause me-2"></i>{{ t('Entries on hold') }}</a>
      <a class="dropdown-item" :href="`${base}/submissions`"><i class="ti ti-list me-2"></i>{{ t('All entries') }}</a>
      <button type="button" class="dropdown-item" data-keys-open><i class="ti ti-keyboard me-2"></i>{{ t('Keys') }} <kbd class="ms-auto">?</kbd></button>
      <label v-if="isPhoto" class="dropdown-item" :title="t('Smaller pictures, for a slow connection')"><i class="ti ti-antenna-bars-2 me-2"></i>{{ t('Low bandwidth') }}<input class="form-check-input ms-auto" type="checkbox" data-lowbw></label>
    </div></div></span>
  </div>

  <form method="get" :class="['z-review-filters z-rf collapse', filtersShow ? 'show' : '']" id="review-filters" @submit.prevent="applyFilters" @change="applyFilters" @input="onFilterInput">
    <div class="z-rf-chips">
      <label class="z-rf-chip"><input type="checkbox" name="held" value="1" v-model="flt.held"><i class="ti ti-clock-pause"></i>{{ t('Considering') }}</label>
      <label class="z-rf-chip"><input type="checkbox" name="by" value="organizer" v-model="flt.by"><i class="ti ti-crown"></i>{{ t('Organizer') }}</label>
      <label class="z-rf-chip"><input type="checkbox" name="by" value="jury" v-model="flt.by"><i class="ti ti-gavel"></i>{{ t('Reviewer') }}</label>
      <button type="button" class="z-rf-clear" data-rf-clear :title="t('Clear')" :aria-label="t('Clear')" :hidden="!filtersSet" @click="clearFilters"><i class="ti ti-filter-off"></i></button>
      <button type="button" class="btn-close z-pop-close" data-close-filters :aria-label="t('Close')"></button>
    </div>
    <div class="z-rf-grid">
      <label class="z-rf-f z-rf-wide"><span>{{ t('Participant') }}</span><select class="form-select form-select-sm" name="participant" v-model="flt.participant"><option value="">{{ t('All participants') }}</option><option v-for="u in w.writers" :key="u.id" :value="String(u.id)">{{ u.username }}</option></select></label>
      <label class="z-rf-f"><span>{{ t('Status') }}</span><select class="form-select form-select-sm" name="status" v-model="flt.status"><option value="">{{ t('Any') }}</option><option v-for="[v, l] in statusOptions" :key="v" :value="v">{{ t(l) }}</option></select></label>
      <label class="z-rf-f"><span>{{ t('Reviews so far') }}</span><select class="form-select form-select-sm" name="reviews" v-model="flt.reviews"><option value="">{{ t('Any') }}</option><option value="none">{{ t('None yet') }}</option><option value="some">{{ t('At least one') }}</option></select></label>
      <label class="z-rf-f"><span>{{ t('Automatic checks') }}</span><select class="form-select form-select-sm" name="checks" v-model="flt.checks"><option value="">{{ t('Any') }}</option><option value="warnings">{{ t('With warnings') }}</option></select></label>
      <label v-if="w.reviewWikiList.length > 1" class="z-rf-f"><span>{{ t('Wiki') }}</span><select class="form-select form-select-sm" name="wiki" v-model="flt.wiki"><option value="">{{ t('All wikis') }}</option><option v-for="x in w.reviewWikiList" :key="x" :value="x">{{ wikiLocal(x) }}</option></select></label>
      <label class="z-rf-f"><span>{{ t('Order') }}</span><select class="form-select form-select-sm" name="sort" v-model="flt.sort"><option v-for="[v, label] in sortOptions" :key="v" :value="v">{{ label }}</option></select></label>
      <label v-if="settings.wordCountEnabled" class="z-rf-f z-rf-wide"><span>{{ t('Words') }}</span><span class="z-rf-range"><input class="form-control form-control-sm" name="minWords" type="number" min="0" :placeholder="t('Min.')" :aria-label="t('Min. words')" v-model="flt.minWords"><input class="form-control form-control-sm" name="maxWords" type="number" min="0" :placeholder="t('Max.')" :aria-label="t('Max. words')" v-model="flt.maxWords"></span></label>
    </div>
  </form>

  <div v-if="!E" class="card">
    <div class="card-body text-center py-6">
      <template v-if="!filtered && notHanded">
        <div class="z-done-icon is-wait"><i class="ti ti-user-question"></i></div>
        <h3 class="mt-3 mb-1">{{ t('No entries handed to you') }}</h3>
        <p class="text-secondary mb-3">{{ t('{n} entries are waiting, but this event hands entries out to reviewers, and none is handed to you yet.', { n: fmt(notHanded) }) }}</p>
        <a v-if="can('manageEvent') || can('assignJury')" class="btn btn-primary me-1" :href="`${base}/assignments`"><i class="ti ti-users-group me-1"></i>{{ t('Hand out entries') }}</a>
      </template>
      <template v-else>
        <div class="z-done-icon"><i class="ti ti-circle-check"></i></div>
        <h3 class="mt-3 mb-1">{{ filtered ? t('Nothing matches these filters') : t('All caught up') }}</h3>
        <p class="text-secondary mb-3">{{ filtered ? t('Change or clear the filters to see more entries.') : t('There is nothing waiting for your review right now.') }}</p>
      </template>
      <a class="btn" :href="`${base}/results`"><i class="ti ti-chart-bar me-1"></i>{{ t('See the results') }}</a>
    </div>
  </div>
  <template v-else>
    <div class="z-review-layout"><link v-for="u in (w.nextPreviews || [])" :key="u" rel="prefetch" :href="u" as="document">
      <section class="card z-review-entry" :aria-label="nm(E.e)">
        <div class="z-entry-top">
        <div class="z-entry-head z-mf-head">
          <a class="z-mback has-text" :href="`${base}/submissions`" :title="`${t('All entries')} · ${contest.title}`"><i class="ti ti-arrow-left"></i><span>{{ contest.title }}</span></a>
          <a v-if="reviewMode === 'full'" class="z-full-lead" :href="`${base}/submissions`" :title="`${t('All entries')} · ${contest.title}`"><i class="ti ti-arrow-left"></i><span data-full-label>{{ contest.title }}</span></a>
          <button v-else-if="reviewMode === 'both'" class="z-full-lead" type="button" data-review-full aria-pressed="false" :data-event="contest.title" :title="t('Full screen')" :aria-label="t('Full screen')"><i class="ti ti-arrows-maximize"></i><span data-full-label>{{ t('Full screen') }}</span></button>
          <h2 class="z-entry-title" :title="nm(E.e)"><button type="button" class="z-evmenu-btn" data-evmenu :title="t('Event menu')" :aria-label="t('Event menu')"><i class="ti ti-menu-deep"></i></button><span class="z-entry-name">{{ nm(E.e) }}</span><button v-if="!noNames" type="button" class="z-copy-title" :data-copy="E.e.title" :title="t('Copy the title')" :aria-label="t('Copy the title')"><i class="ti ti-copy"></i></button><span class="z-entry-sub2"><a v-if="E.byU" class="z-entry-by" :href="`/users/${encodeURIComponent(E.byU).replace(/%20/g, '_')}`" :title="t('Participant')"><i class="ti ti-user"></i>{{ E.byU }}</a><span v-if="E.crU" class="z-entry-by is-creator">{{ t('Created by') }} <a :href="`/users/${encodeURIComponent(E.crU).replace(/%20/g, '_')}`">{{ E.crU }}</a></span></span></h2>
        </div>
        <div class="z-mf-bar" :hidden="phoneTab === 'list'">
          <span class="z-entry-links">
            <button type="button" class="z-info-btn" data-info-open aria-pressed="true" :title="t('Info')" :aria-label="t('Info')"><i class="ti ti-info-circle"></i></button><span v-if="E.e.entryType === 'article' && w.preview" class="z-toc-dd"><button type="button" data-toc-open aria-expanded="false" :title="t('Contents')" :aria-label="t('Contents')"><i class="ti ti-list-tree"></i></button><nav class="z-toc" data-qside-toc hidden :aria-label="t('Contents')"></nav></span>
            <button v-if="E.e.entryType === 'file' && w.myFaves" type="button" :class="['z-fave', faves.has(E.e.id) ? 'is-on' : '']" :data-fave="`${apiBase}/review/${E.e.id}/fave`" :aria-pressed="faves.has(E.e.id)" :title="`${t('My favourite')} (F)`" :aria-label="t('My favourite')" @click="toggleFave"><i class="ti ti-heart"></i></button>
            <template v-if="E.e.entryType === 'file'"><button type="button" :data-photo-meta="`${apiBase}/review/${E.e.id}/metadata`" :title="t('Photo details and metadata')" :aria-label="t('Metadata')"><i class="ti ti-file-info"></i><span class="z-link-label">{{ t('Metadata') }}</span></button><span class="dropdown z-find-copies"><button type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :title="t('Find this photo elsewhere on the web')"><i class="ti ti-photo-search"></i><span class="z-link-label">{{ t('Find copies') }}</span></button><span class="dropdown-menu"><a class="dropdown-item" :href="`https://lens.google.com/uploadbyurl?url=${E.lookUrl}`" target="_blank" rel="noopener noreferrer">Google Lens</a><a class="dropdown-item" :href="`https://tineye.com/search?url=${E.lookUrl}`" target="_blank" rel="noopener noreferrer">TinEye</a><a class="dropdown-item" :href="`https://www.bing.com/images/search?view=detailv2&iss=sbi&q=imgurl:${E.lookUrl}`" target="_blank" rel="noopener noreferrer">Bing</a><a class="dropdown-item" :href="`https://yandex.com/images/search?rpt=imageview&url=${E.lookUrl}`" target="_blank" rel="noopener noreferrer">Yandex</a></span></span></template><template v-else-if="E.wtOn"><button type="button" data-wikitext-split :data-src="`${apiBase}/review/${E.e.id}/wikitext?v=5`" :title="`${t('Article and wikitext side by side')} (W)`" :aria-label="t('Article and wikitext side by side')"><i class="ti ti-code"></i><span class="z-link-label">{{ t('Wikitext') }}</span></button><button type="button" data-copy-wikitext :title="t('Copy the wikitext')" :aria-label="t('Copy the wikitext')" @click="copyWikitext"><i class="ti ti-clipboard-copy"></i></button></template>
            <EntryDiscussion :entry-id="E.e.id" :title="nm(E.e)" />
            <button v-if="E.dm" type="button" :data-dm-open="E.dm" :data-dm-about="`«${E.e.title}» `" :title="t('Message the participant')"><i class="ti ti-mail"></i><span class="z-link-label">{{ t('Message') }}</span></button>
          </span>
          <div class="z-entry-tools" data-bar-slot></div>
          <button type="button" class="z-side-hide" data-side-hide aria-pressed="false" :title="t('Hide the side panel')" :aria-label="t('Hide the side panel')"><i class="ti ti-layout-sidebar-right-collapse"></i></button>
        </div>
        </div>
        <div class="z-entry-badges">
          <div class="z-bdg-head"><span>{{ t('Info') }}</span><button type="button" class="z-bdg-fold" data-bdg-fold aria-expanded="true" :title="t('Collapse')" :aria-label="t('Collapse')"><i class="ti ti-chevron-up"></i></button></div>
          <span class="z-entry-sub">
            <span v-if="E.srcM" class="z-bdg z-bdg-src" v-html="E.srcM + E.srcName"></span>
            <span v-if="E.e.submittedBy && E.e.submittedBy.id !== E.e.participantId" class="z-bdg z-bdg-x" :title="t('Submitted by')"><i class="ti ti-user-share"></i>{{ E.e.submittedBy.username }}</span>
            <span v-if="E.meta.behalf && E.meta.behalf.reason" class="z-bdg z-bdg-x z-bdg-why" :title="`${t('Reason')}: ${E.meta.behalf.reason}`"><i class="ti ti-message-2"></i><span class="text-truncate">{{ t('Reason') }}: {{ E.meta.behalf.reason }}</span></span>
            <template v-if="E.impR"><span class="z-bdg z-bdg-strong z-bdg-added" :title="`${t('Words added during the event')} / ${t('Words in the article')}`"><i class="ti ti-trending-up"></i>+{{ fmt(E.impR.addedWords) }} <small>/ {{ fmt(E.meta.wordCount || 0) }}</small></span><span class="z-bdg" :title="t('Participant\'s share of the added text')"><i class="ti ti-user-edit"></i>{{ fmt(E.impR.ownShare) }}%</span><a class="z-bdg" :href="`${E.wB}/w/index.php?diff=${E.e.revId || E.meta.revId}&oldid=${E.impR.baseRevId}`" target="_blank" rel="noopener" :title="t('Changes since the event began')"><i class="ti ti-arrows-diff"></i>{{ t('Diff') }}</a></template>
            <span v-else-if="E.wN != null" class="z-bdg z-bdg-strong" :title="t('Words')"><i class="ti ti-align-justified"></i>{{ t('{n} words', { n: fmt(E.wN) }) }}</span><details v-if="E.wLogRows.length > 1" class="z-wlog"><summary class="z-bdg" :title="t('Word count history')" :aria-label="t('Word count history')"><i class="ti ti-history"></i>{{ fmt(E.wLogRows.length - 1) }}</summary><ol class="z-wlog-list"><li v-for="(row, i) in E.wLogRows" :key="i"><span class="z-wlog-n">{{ fmt(row.n) }}</span><span v-if="row.d" :class="['z-wlog-d', row.d < 0 ? 'is-down' : 'is-up']">{{ row.d > 0 ? '+' : '−' }}{{ fmt(Math.abs(row.d)) }}</span><span class="z-wlog-at"><a v-if="row.rev" :href="`${E.wB}/w/index.php?oldid=${row.rev}`" target="_blank" rel="noopener">{{ row.at ? fdt(row.at) : t('At submission') }}</a><template v-else>{{ row.at ? fdt(row.at) : t('At submission') }}</template></span></li></ol></details>
            <span v-if="E.meta.sizeBytes != null" class="z-bdg z-bdg-x" :title="t('Size')"><i class="ti ti-database"></i>{{ t('{n} bytes', { n: fmt(E.meta.sizeBytes) }) }}</span>
            <span v-if="E.createdAt && E.startsAt && E.e.entryType === 'article'" :class="['z-bdg', E.expansion ? 'z-kind-exp' : 'z-kind-new']" :title="t('Kind')"><i class="ti ti-tag"></i>{{ E.expansion ? t('Expansion') : t('New article') }}</span>
            <span v-if="E.ph.width" class="z-bdg" :title="t('Resolution')"><i class="ti ti-dimensions"></i>{{ E.ph.width }}×{{ E.ph.height }}<template v-if="E.ph.megapixels"> <small>{{ fmt(E.ph.megapixels) }} MP</small></template></span>
            <span v-if="E.ph.taken" class="z-bdg z-bdg-x" :title="t('Taken')"><i class="ti ti-camera"></i>{{ E.ph.taken }}</span>
            <span v-if="E.cam" class="z-bdg z-bdg-x" :title="E.camTitle"><i class="ti ti-aperture"></i>{{ E.camText }}</span>
            <span v-if="E.ph.license" class="z-bdg z-bdg-x" :title="t('Licence')"><i class="ti ti-license"></i>{{ E.ph.license }}</span>
            <form v-if="w.awards && w.awards.length" method="post" :class="['z-bdg z-bdg-award', awardState]" :title="t('Award category')" data-award-form @submit.prevent><i class="ti ti-award"></i><select name="award" :aria-label="t('Award category')" :disabled="!!viewingAs" :value="E.e.award || ''" @change="setAward"><option value="">{{ t('No award category') }}</option><option v-for="a in w.awards" :key="a.name" :value="a.name">{{ a.name }}</option></select></form>
            <span v-if="E.fixed" class="z-bdg z-bdg-x z-bdg-fixed" :title="`${t('Sent back to fix')} · ${E.fixed.by}: ${E.fixed.note}`"><i class="ti ti-tool"></i><span class="text-truncate">{{ t('Fixed after') }}: {{ E.fixed.note }}</span></span>
            <span v-if="E.meta.proofread" class="z-bdg" :title="t('Proofreading level')"><i class="ti ti-checks"></i>{{ E.meta.proofread.label || E.meta.proofread.level }}</span>
            <span v-if="!E.problems.length" class="z-bdg z-kind-new" :title="t('Passed automatic checks')"><i class="ti ti-circle-check"></i>{{ t('Checks passed') }}</span>
            <span class="z-bdg z-bdg-x" :title="t('Revision')"><i class="ti ti-git-commit"></i><template v-if="w.revMode === 'latest' || !E.e.revId">{{ t('Latest') }}</template><a v-else :href="`${E.wB}/w/index.php?oldid=${E.e.revId}`" target="_blank" rel="noopener">#{{ E.e.revId }}</a></span>
            <span v-if="E.createdAt" class="z-bdg z-bdg-x" :title="t('Created')"><i class="ti ti-calendar-plus"></i>{{ fdt(E.createdAt, contest.timezone) }}</span>
            <span class="z-bdg z-bdg-x" :title="t('Submitted')"><i class="ti ti-send"></i>{{ fdt(E.e.submittedAt, contest.timezone) }}</span>
          </span><span v-if="E.meta.hold" class="badge bg-yellow-lt" :title="E.meta.hold.by + (E.meta.hold.note ? ': ' + E.meta.hold.note : '')"><i class="ti ti-clock-pause me-1"></i>{{ t('Considering') }} · {{ E.meta.hold.by }}</span><span v-if="w.lockedBy" class="badge bg-orange-lt z-lock-badge" :title="t('Open in {name}’s review window until {time}', { name: w.lockedBy.username, time: fdt(w.lockedBy.until, contest.timezone) })"><i class="ti ti-lock me-1"></i>{{ t('{name} is reviewing', { name: w.lockedBy.username }) }}</span><span v-if="E.WB" :class="`badge bg-${E.WB[2]}-lt ms-1 z-watch-badge`" :title="E.wst.movedFrom ? E.wst.movedFrom + ' →' : ''"><i :class="`ti ti-${E.WB[1]} me-1`"></i>{{ t(E.WB[0]) }}</span><span v-if="E.wst.shrunk" class="badge bg-yellow-lt ms-1 z-watch-badge"><i class="ti ti-trending-down me-1"></i>{{ fmt(E.wst.shrunk.from) }} → {{ fmt(E.wst.shrunk.to) }}</span>
        </div>
        <div v-if="E.copyOn" class="z-copy-res is-entry" data-copy-res hidden></div>
        <div class="z-mf-nav">
          </div>
        <div class="z-review-frame" :hidden="phoneTab === 'list'">
          <ProofReview v-if="contest.type === 'proofread'" :contest-id="contest.id" :sid="E.e.id" :scope="event.wikiScope && event.wikiScope.code" />
          <iframe v-else-if="w.preview" :key="w.preview" :src="w.preview" :title="E.e.title" loading="eager" data-loading sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>
          <div v-else-if="E.isAudio" class="z-review-audio"><i class="ti ti-microphone"></i><div class="flex-fill"><div class="fw-semibold mb-1">{{ E.e.title.replace(/^[^:]+:/, '') }}</div><audio controls preload="metadata" :src="E.ph.url"></audio><div v-if="E.ph.duration != null" class="small text-secondary mt-1">{{ t('{n} seconds', { n: fmt(E.ph.duration) }) }}</div></div></div>
          <div v-else-if="E.ph.thumbUrl" class="z-review-media z-photo" data-photo :data-full="E.ph.url || E.big" :data-view="vurl(E.ph)" :data-view-title="nm(E.e, true)" :title="`${t('Zoom')} (Z)`">
            <button class="z-view-btn" type="button" data-view-open :title="`${t('View large')} (V)`" :aria-label="t('View large')"><i class="ti ti-maximize"></i></button>
            <img :src="E.big" :alt="noNames ? '' : (E.ph.description || E.e.title)" referrerpolicy="no-referrer" data-photo-img>
            <div v-if="E.ph.description" class="z-photo-cap">{{ E.ph.description }}</div>
          </div>
          <div v-else-if="E.meta.entity" class="card-body">
            <div class="h3 mb-1">{{ E.meta.entity.label || E.meta.entity.id }}</div>
            <div class="text-secondary mb-2">{{ E.meta.entity.description || '' }}</div>
            <div class="d-flex flex-wrap gap-1"><span v-for="(prop, i) in (E.meta.entity.properties || [])" :key="i" class="badge">{{ prop }}</span></div>
          </div>
          <div v-else class="card-body text-secondary"><i class="ti ti-file-text me-1"></i>{{ t('No preview; open the entry on the wiki.') }}</div>
        </div>
      </section>
      <nav class="z-mnav" :aria-label="t('Review')">
        <button type="button" data-qtab="list" :class="{ 'is-active': phoneTab === 'list' }" @click="pickPhoneTab('list')"><span class="z-mnav-ico"><i class="ti ti-list"></i><b>{{ fmt(w.queue.remaining) }}</b></span>{{ t('Queue') }}</button>
        <button type="button" data-qtab="article" :class="{ 'is-active': phoneTab === 'article' }" @click="pickPhoneTab('article')"><span class="z-mnav-ico"><i class="ti ti-file-text"></i></span>{{ t('Review') }}</button>
      </nav>

      <button class="z-side-toggle" type="button" data-side-toggle :aria-label="t('More')" :title="t('More')"><i class="ti ti-layout-sidebar-right"></i></button>
      <div class="z-side-backdrop" data-side-toggle></div>
      <aside class="z-review-side">
        <button type="button" class="btn-close z-sheet-close" data-side-close :aria-label="t('Close')"></button>
        <div class="z-go z-go-side" :title="`${t('{n} waiting for you', { n: w.queue.remaining })} · ${t('{n} reviewed by you', { n: w.queue.reviewedByMe })} · ${t('{n}% decided', { n: done })}`">
          <div v-if="viewingAs" class="alert alert-info py-2 small mb-2"><i class="ti ti-eye me-1"></i>{{ viewingAs.username }} <a :href="`${base}/review`" class="ms-2" :title="t('Back to mine')"><i class="ti ti-x"></i></a></div>
        </div>
<aside class="z-qside" data-qside :aria-label="t('Entries')" :data-qside-start="w.assignedList.length && !qAssigned ? 'assigned' : undefined" :data-qside-on="sideTab">
  <div class="z-qside-head">
    <nav class="z-qside-tabs">
      <a :class="{ 'is-active': sideTab === 'queue' }" :href="`${base}/review`" data-qside-tab="queue" @click.prevent="pickTab('queue')">{{ t('Queue') }} <span><template v-if="w.position">{{ fmt(w.position) }}/</template><b data-live-remaining>{{ fmt(live.remaining ?? w.queue.remaining) }}</b></span></a>
      <a v-if="w.assignedList.length" :class="{ 'is-active': sideTab === 'assigned' }" href="#" data-qside-tab="assigned" :title="t('Assigned to me')" @click.prevent="pickTab('assigned')"><i class="ti ti-user-check"></i> <span>{{ fmt(w.assignedList.length) }}</span><span v-if="w.myStats && w.myStats.overdue" class="z-due is-late">{{ t('{n} overdue', { n: fmt(w.myStats.overdue) }) }}</span></a>
      <a :class="{ 'is-active': sideTab === 'mine' }" href="#" data-qside-tab="mine" :title="t('My reviews')" @click.prevent="pickTab('mine')"><i class="ti ti-history"></i> <span>{{ fmt(w.queue.reviewedByMe) }}</span></a>
      <a v-if="(w.faveList || []).length" :class="{ 'is-active': sideTab === 'faves' }" href="#" data-qside-tab="faves" :title="t('My favourites')" @click.prevent="pickTab('faves')"><i class="ti ti-heart"></i> <span>{{ fmt(w.faveList.length) }}</span></a>
      <a :class="{ 'is-active': sideTab === 'appeals' }" href="#" data-qside-tab="appeals" :title="`${t('Appeals')} · ${t('Patrol room')}`" @click.prevent="pickTab('appeals')"><i class="ti ti-scale"></i><template v-if="(w.appealList || []).length"> <span>{{ fmt(w.appealList.length) }}</span></template></a>
    </nav>
    <span v-if="qAssigned" class="z-qside-done" :title="t('{a} of {b} decided', { a: fmt(w.progress.decided), b: fmt(total) })" data-live-done>{{ fmt(live.done ?? done) }}%</span>
  </div>
  <div v-if="qAssigned" class="z-qside-bar"><i :style="{ width: (live.done ?? done) + '%' }" data-live-bar></i></div>
  <div class="z-qside-tools"><template v-if="isPhoto"><button class="z-qside-filter" type="button" data-qside-gallery :title="t('Gallery')" :aria-label="t('Gallery')" aria-pressed="false"><i class="ti ti-layout-grid"></i></button><span class="z-qside-thumbs"><span class="btn-group z-thumb-size" role="group" :aria-label="t('Picture size')"><button type="button" class="btn btn-sm btn-icon" data-thumb-size="s" :title="t('Small pictures')" :aria-label="t('Small pictures')"><i class="ti ti-layout-grid"></i></button><button type="button" class="btn btn-sm btn-icon active" data-thumb-size="m" :title="t('Medium pictures')" :aria-label="t('Medium pictures')"><i class="ti ti-grid-dots"></i></button><button type="button" class="btn btn-sm btn-icon" data-thumb-size="l" :title="t('Large pictures')" :aria-label="t('Large pictures')"><i class="ti ti-square"></i></button></span></span></template><label class="z-qside-find"><i class="ti ti-search"></i><input type="search" data-qfind v-model="qfind" :placeholder="t('Title or participant')" :aria-label="t('Search')"></label><button :class="['z-qside-filter', filtered ? 'is-on' : '']" type="button" data-bs-toggle="collapse" data-bs-target="#review-filters" :aria-expanded="!!filtersShow" aria-controls="review-filters" :title="t('Filter')" :aria-label="t('Filter')"><i class="ti ti-adjustments-horizontal"></i><b v-if="filtered"></b></button><button v-if="qPick" :class="['z-qside-filter', picking ? 'is-on' : '']" type="button" data-qpick :aria-pressed="picking" :title="t('Select many')" :aria-label="t('Select many')" @click="setPicking(!picking)"><i class="ti ti-checks"></i></button></div>
  <div class="z-qside-list" data-qside-appeals :hidden="sideTab !== 'appeals'">
    <a class="z-qsrow z-qs-patrol" :href="`${base}/patrol`"><i class="ti ti-shield-search z-qsrow-dec"></i><span class="z-qsrow-t">{{ t('Patrol room') }}</span><i class="ti ti-arrow-right"></i></a>
    <a v-for="ap in (w.appealList || [])" :key="ap.id" :class="['z-qsrow', ap.sid === E.e.id ? 'is-current' : '']" :href="`${base}/review?entry=${ap.sid}`" data-qrow :data-find="(nm({ id: ap.sid, title: ap.title }) + ' ' + ap.by).toLowerCase()" :title="ap.reason" :hidden="!shows((nm({ id: ap.sid, title: ap.title }) + ' ' + ap.by).toLowerCase())">
      <i class="ti ti-scale z-qsrow-dec"></i><span class="z-qsrow-t">{{ nm({ id: ap.sid, title: ap.title }) }}</span><span class="z-qsrow-p">{{ ap.by }}</span>
    </a>
  </div>
  <div class="z-qside-list" data-qside-assigned :hidden="sideTab !== 'assigned'">
    <a v-for="s in w.assignedList" :key="s.id" :class="['z-qsrow', s.id === E.e.id ? 'is-current' : '']" :href="`${base}/review?entry=${s.id}`" data-qrow :data-find="findOf(s)" :hidden="!shows(findOf(s))">
      <i class="ti ti-user-check z-qsrow-dec"></i><span class="z-qsrow-t" v-html="srcMark(s) + escapeHtml(nm(s))"></span><span v-if="s.participant" class="z-qsrow-p">{{ s.participant.username }}</span><span v-if="s.late" class="z-due is-late" :title="s.due ? fdt(s.due, contest.timezone) : undefined">{{ t('Overdue') }}</span><span v-else-if="s.due" class="z-due" :title="fdt(s.due, contest.timezone)">{{ t('Due') }} {{ fdt(s.due, contest.timezone) }}</span>
    </a>
  </div>
  <div class="z-qside-list" data-qside-faves :hidden="sideTab !== 'faves'">
    <a v-for="s in (w.faveList || [])" :key="s.id" :class="['z-qsrow', s.id === E.e.id ? 'is-current' : '']" :href="`${base}/review?entry=${s.id}`" data-qrow :data-find="nm(s).toLowerCase()" :hidden="!shows(nm(s).toLowerCase())"><img v-if="s.thumb && s.thumb.thumbUrl" class="z-qsrow-img" :src="s.thumb.thumbUrl.replace(/\/\d+px-/, '/250px-')" alt="" loading="lazy" referrerpolicy="no-referrer"><i class="ti ti-heart z-qsrow-dec text-red"></i><span class="z-qsrow-t">{{ nm(s) }}</span></a>
  </div>
  <div class="z-qside-list" data-qside-mine :hidden="sideTab !== 'mine'">
    <template v-for="r in (w.myList || [])" :key="r.submission.id">
      <div v-if="mvPhoto" :class="['z-qsrow z-mvrow', r.submission.id === E.e.id ? 'is-current' : '', mv[r.submission.id]?.busy ? 'is-busy' : '', mv[r.submission.id]?.saved ? 'is-saved' : '']" data-qrow :data-mv="`${apiBase}/review/${r.submission.id}`" :data-mv-comment="mv[r.submission.id]?.comment ?? r.comment ?? ''" :data-find="findOf(r.submission)" :hidden="!shows(findOf(r.submission))">
        <a :href="`${base}/review?entry=${r.submission.id}`" class="z-mv-open"><img v-if="r.submission.thumb && r.submission.thumb.thumbUrl" class="z-qsrow-img" :src="r.submission.thumb.thumbUrl.replace(/\/\d+px-/, '/120px-')" alt="" loading="lazy" referrerpolicy="no-referrer"><span class="z-qsrow-t">{{ nm(r.submission) }}</span></a>
        <span v-if="['pending', 'validated', 'under_review', 'approved', 'rejected'].includes(r.submission.status)" class="z-mv-vote" role="group" :aria-label="t('My vote')">
          <template v-if="method === 'stars'"><button v-for="v in 5" :key="v" type="button" :class="['z-mv-star', (mvPoints(r) || 0) >= v ? 'is-on' : '']" :data-mv-score="v" :title="tn('{n} star', '{n} stars', v)" :aria-label="tn('{n} star', '{n} stars', v)" @click="mvStar(r, v)"><i class="ti ti-star"></i></button></template>
          <input v-else-if="method === 'number'" class="form-control form-control-sm z-mv-num" type="number" step="any" :min="settings.scoreMin" :max="settings.scoreMax" :value="mvPoints(r)" data-mv-number :aria-label="t('Score')" @change="mvNumber(r, $event)">
          <template v-else><button type="button" :class="['z-mv-yes', mvDecision(r) === 'accept' ? 'is-on' : '']" data-mv-decision="accept" :title="t('Accept')" :aria-label="t('Accept')" @click="mvDecide(r, 'accept')"><i class="ti ti-check"></i></button><button type="button" :class="['z-mv-no', mvDecision(r) === 'reject' ? 'is-on' : '']" data-mv-decision="reject" :title="t('Reject')" :aria-label="t('Reject')" @click="mvDecide(r, 'reject')"><i class="ti ti-x"></i></button></template>
        </span>
        <span class="z-mv-reason" data-mv-reason :hidden="!mv[r.submission.id]?.reason"><input class="form-control form-control-sm" :placeholder="t('Reason for rejecting')" :aria-label="t('Reason for rejecting')" :value="mv[r.submission.id]?.why || ''" @input="mvOf(r.submission.id).why = ($event.target as HTMLInputElement).value" @keydown.enter.prevent="mvReasonGo(r)"><button type="button" class="btn btn-sm btn-danger" data-mv-reason-go @click="mvReasonGo(r)"><i class="ti ti-check"></i></button></span>
      </div>
      <a v-else :class="['z-qsrow', r.submission.id === E.e.id ? 'is-current' : '']" :href="`${base}/review?entry=${r.submission.id}`" data-qrow :data-find="findOf(r.submission)" :hidden="!shows(findOf(r.submission))">
        <i :class="`ti ti-${r.decision === 'accept' ? 'circle-check' : 'circle-x'} z-qsrow-dec is-${r.decision}`"></i><span class="z-qsrow-t">{{ nm(r.submission) }}</span><span v-if="r.submission.participant" class="z-qsrow-p">{{ r.submission.participant.username }}</span>
      </a>
    </template>
    <div v-if="!(w.myList || []).length" class="z-qfoot">{{ t('No reviews yet.') }}</div>
  </div>
  <div :class="['z-qside-list', { 'z-swapping': listBusy }]" data-qside-list :hidden="sideTab !== 'queue'">
    <a v-for="s in w.pickList" :key="s.id" :class="['z-qsrow', s.id === E.e.id ? 'is-current' : '', picked.has(s.id) ? 'is-picked' : '', s.heldMine ? 'is-held-mine' : '']" :href="`${base}/review?${fq({ entry: s.id })}`" data-qrow :data-id="s.id" :data-find="findOf(s)" :aria-current="s.id === E.e.id ? 'true' : undefined" :hidden="!shows(findOf(s))">
      <img v-if="isPhoto && s.thumb && s.thumb.thumbUrl" class="z-qsrow-img" :data-view="vurl(s.thumb)" :data-view-title="nm(s, true)" :src="s.thumb.thumbUrl.replace(/\/500px-/, '/250px-')" alt="" loading="lazy" referrerpolicy="no-referrer"><span class="z-qsrow-t" v-html="rowTitle(s)"></span><span v-if="s.participant" class="z-qsrow-p">{{ s.participant.username }}</span><i v-if="w.pickLocks && w.pickLocks[s.id]" class="ti ti-lock z-qsrow-lock" :title="t('{name} is reviewing', { name: w.pickLocks[s.id] })"></i><i v-if="s.hold && s.hold.at" class="ti ti-clock-pause z-qsrow-hold" :title="t('{name} is considering this entry.', { name: s.hold.by })"></i>
    </a>
    <div v-if="!w.pickList.length" class="z-qfoot">{{ t('Nothing is waiting for you.') }}</div>
    <div v-if="w.pickMore" class="z-qfoot">{{ t('{n} more: use the filter', { n: fmt(w.pickMore) }) }}</div>
  </div>
  <form v-if="qPick" class="z-qpick-bar" method="post" data-qpick-bar :hidden="!picking" @submit.prevent="bulk">
    <input type="hidden" name="comment"><input type="hidden" name="back" :value="`${base}/review?${fq()}`">
    <button type="button" class="z-qpick-all" data-qpick-all :title="t('Select all')" :aria-label="t('Select all')" @click="pickAll"><i class="ti ti-square-check"></i><b data-qpick-n>{{ fmt(picked.size) }}</b></button>
    <select v-for="m in w.scheme" :key="m.name" class="form-select form-select-sm" :name="`mark:${m.name}`" :aria-label="m.name" :title="m.name" required v-model="bulkMarks[m.name]"><option value="">{{ m.name }}…</option><option v-for="val in m.values" :key="val.label" :value="val.label">{{ val.label }} ({{ fmt(val.points) }})</option></select>
    <button class="btn btn-sm btn-icon btn-success" type="submit" name="decision" value="accept" :title="t('Accept selected')" :aria-label="t('Accept selected')" :disabled="!picked.size"><i class="ti ti-check"></i></button>
    <button class="btn btn-sm btn-icon btn-danger" type="submit" name="decision" value="reject" data-ask="comment" :data-ask-text="t('Why are they not accepted?')" :title="t('Reject selected')" :aria-label="t('Reject selected')" :disabled="!picked.size"><i class="ti ti-x"></i></button>
    <a v-if="can('manageEvent')" class="btn btn-sm btn-icon" :href="`${base}/submissions?status=pending&view=list&once=1`" :title="t('All entries')" :aria-label="t('All entries')"><i class="ti ti-table"></i></a>
  </form>
  <div class="z-rstat">
    <RoundNow :round-now="event.roundNow" rn-class="is-compact" />
    <div class="z-rstat-prog" :title="t('Progress')"><span class="z-rstat-track"><i :style="{ width: Math.max(0, Math.min(100, done)) + '%' }"></i></span><b>{{ fmt(done) }}%</b><small>{{ t('{a} of {b} decided', { a: fmt(w.progress.decided), b: fmt(total) }) }}</small></div>
    <div class="z-rstat-row">
      <span class="is-wait"><b>{{ fmt(w.progress.waiting) }}</b><small>{{ t('Waiting') }}</small></span>
      <template v-if="w.myStats">
        <span class="is-ok"><b>{{ fmt(w.myStats.accepted) }}</b><small>{{ t('Accepted') }}</small></span>
        <span class="is-no"><b>{{ fmt(w.myStats.rejected) }}</b><small>{{ t('Rejected') }}</small></span>
        <span v-if="w.myStats.assigned" class="is-asg" :title="t('Assigned to me: {a} of {b} left', { a: fmt(w.myStats.assignedLeft), b: fmt(w.myStats.assigned) })"><b>{{ fmt(w.myStats.assignedLeft) }}/{{ fmt(w.myStats.assigned) }}</b><small>{{ t('Assigned to me') }}</small></span>
        <span v-if="w.myStats.overdue" class="is-no z-due-stat"><b>{{ fmt(w.myStats.overdue) }}</b><small>{{ t('Overdue') }}</small></span>
        <span v-else-if="w.myStats.nextDue" class="is-asg"><small>{{ t('Next due {when}', { when: fdt(w.myStats.nextDue, contest.timezone) }) }}</small></span>
      </template>
    </div>
  </div>
</aside>
        <div v-if="w.entryAppeal" class="z-appeal-here">
          <div class="z-appeal-top"><i class="ti ti-scale"></i><b>{{ t('Appeal') }}</b><span class="ms-auto small text-secondary">{{ w.entryAppeal.user ? w.entryAppeal.user.username : '' }} · {{ fdt(w.entryAppeal.createdAt, contest.timezone) }}</span></div>
          <p class="z-appeal-why">{{ w.entryAppeal.reason }}</p>
          <div v-if="w.entryAppeal.submission.reviews && w.entryAppeal.submission.reviews.length" class="z-appeal-revs"><span v-for="rv in w.entryAppeal.submission.reviews" :key="rv.id" :title="rv.comment || ''"><i :class="`ti ti-${rv.decision === 'accept' ? 'check text-green' : 'x text-red'}`"></i>{{ rv.juror ? rv.juror.username : '' }}</span></div>
          <form method="post" class="z-appeal-act" :action="`${base}/appeals/${w.entryAppeal.id}/dismiss`" @submit.prevent="settleAppeal($event as SubmitEvent, w.entryAppeal)">
            <input class="form-control form-control-sm" name="response" maxlength="2000" v-model="form.appeal" :placeholder="t('Reply (optional)')" :title="t('Reply to the participant (optional)')" :aria-label="t('Reply to the participant (optional)')">
            <button v-if="w.entryAppeal.rights && w.entryAppeal.rights.accept" class="btn btn-sm btn-icon btn-success" type="submit" :formaction="`${base}/appeals/${w.entryAppeal.id}/accept`" :title="t('Accept the entry')" :aria-label="t('Accept the entry')"><i class="ti ti-check"></i></button>
            <button v-if="w.entryAppeal.rights && w.entryAppeal.rights.uphold" class="btn btn-sm btn-icon" type="submit" :formaction="`${base}/appeals/${w.entryAppeal.id}/uphold`" :title="t('Review again')" :aria-label="t('Review again')"><i class="ti ti-refresh"></i></button>
            <button v-if="w.entryAppeal.rights && w.entryAppeal.rights.dismiss" class="btn btn-sm btn-icon btn-outline-danger" type="submit" :title="t('Dismiss')" :aria-label="t('Dismiss')"><i class="ti ti-x"></i></button>
          </form>
        </div>
        <div v-if="w.blocked" class="card z-review-panel z-blocked-foot" data-review-foot><div class="card-body">
          <div class="z-blocked-why text-secondary" :title="E.blockedText"><i class="ti ti-lock"></i><span>{{ E.blockedText }}</span></div>
          <form v-if="orgTools && E.e.reviews.length" method="post" class="m-0" :data-confirm="t('Clear its reviews and send it back to the reviewers?')" @submit.prevent="reopen"><input type="hidden" name="back" value="review"><button class="btn btn-outline-primary" type="submit" :title="t('Open for review again')"><i class="ti ti-arrow-back-up me-1"></i><span>{{ t('Open for review again') }}</span></button></form>
          <a class="btn" :href="`${base}/review?${fq({ after: E.e.id })}`"><i class="ti ti-player-skip-forward me-1"></i><span>{{ t('Next entry') }}</span></a>
        </div></div>
        <template v-else>
        <div v-if="E.e.entryType === 'article'" class="z-issues" data-issues :data-copy-wiki="E.copyOn ? E.e.wiki : undefined" :data-copy-title="E.copyOn ? E.e.title : undefined" :data-words="E.e.wordCount != null ? E.e.wordCount : (E.meta.wordCount != null ? E.meta.wordCount : '')" :data-min-words="w.minWords || 0" hidden></div>
        <form method="post" :action="`${base}/review/${E.e.id}`" class="card z-review-panel" id="review-form" data-review-form :data-entry-status="E.e.status" @submit.prevent="onSubmit($event as SubmitEvent)">
          <input type="hidden" name="filters" :value="fq()">
          <input type="hidden" name="decision" :value="form.decision" data-decision>
          <div v-if="w.mine && scored" class="px-3 pt-2 small text-secondary">{{ t('Your review') }}: <span :class="`badge bg-${w.mine.decision === 'accept' ? 'green' : 'red'}-lt`">{{ decisionLabel[w.mine.decision] }}</span></div>
          <div class="card-body">
            <div v-for="(mark, mi) in (w.scheme as Any[])" :key="mark.name" class="mb-3">
              <div class="form-label">{{ mark.name }}<small v-if="mark.guide" class="z-mark-guide"><i class="ti ti-info-circle"></i>{{ mark.guide }}</small></div>
              <div class="form-selectgroup form-selectgroup-pills" :data-mark-group="mi">
                <label v-for="(v, vi) in (mark.values as Any[])" :key="v.label" class="form-selectgroup-item">
                  <input type="radio" class="form-selectgroup-input" :name="`mark:${mark.name}`" :value="v.label" v-model="form.marks[mark.name]" required>
                  <span class="form-selectgroup-label">{{ v.label }} <span class="text-secondary small">· {{ fmt(v.points) }}</span><kbd v-if="mi === 0 && vi < 9" class="ms-1 d-none d-md-inline">{{ vi + 1 }}</kbd></span>
                </label>
              </div>
            </div>
            <details ref="commentDetails" class="z-review-more z-review-comment mb-2" open>
              <summary :title="t('(needed to reject)')"><i class="ti ti-message me-1"></i>{{ t('Comment') }}</summary>
              <button type="button" class="btn-close z-pop-close" data-close-note :aria-label="t('Close')"></button>
              <div class="pt-2">
              <div class="z-reason-row">
              <div class="z-comment-box">
                <div class="dropdown dropup z-reasons">
                  <button class="btn btn-icon" type="button" data-bs-toggle="dropdown" aria-expanded="false" :title="t('Add a ready reason…')" :aria-label="t('Add a ready reason…')"><i class="ti ti-list"></i></button>
                  <div class="dropdown-menu dropdown-menu-end">
                    <button v-for="r in E.readyReasons" :key="r" type="button" :class="['dropdown-item', reasonOn(r) ? 'is-active' : '']" :data-reason="r" :aria-pressed="reasonOn(r)" @click="toggleReason(r)">{{ r }}</button>
                  </div>
                </div>
                <textarea ref="commentBox" :class="['form-control form-control-sm mt-1', commentInvalid ? 'is-invalid' : '']" id="comment" name="comment" rows="2" maxlength="2000" :placeholder="t('Comment')" v-model="form.comment" @input="onComment"></textarea>
                <div v-if="rsnOpen && E.readyReasons.length" class="z-rsn-chips"><button v-for="r in E.readyReasons" :key="r" type="button" :class="['z-rsn-chip', reasonOn(r) ? 'is-on' : '']" :aria-pressed="reasonOn(r)" @click="toggleReason(r)">{{ r }}</button></div>
              </div>
                <input v-if="w.hiddenEvent" type="hidden" name="notify" id="notify" value="none">
                <div v-else class="dropdown dropup z-notify">
                  <input type="hidden" name="notify" id="notify" :value="form.notify">
                  <button class="btn btn-icon" type="button" data-bs-toggle="dropdown" aria-expanded="false" :title="t('Tell the participant')" :aria-label="t('Tell the participant')"><i :class="`ti ti-${notifyIcon}`" data-notify-icon></i></button>
                  <div class="dropdown-menu dropdown-menu-end">
                    <h6 class="dropdown-header">{{ t('Tell the participant') }}</h6>
                    <button v-for="[val, label, icon] in notifyOptions" :key="val" type="button" :class="['dropdown-item', form.notify === val ? 'active' : '']" :data-notify="val" :data-icon="icon" @click="form.notify = val"><i :class="`ti ti-${icon} me-2`"></i>{{ t(label) }}</button>
                  </div>
                </div>
              </div>
              </div>
            </details>
            <div class="z-decide">
            <span v-if="(w.reviewChecklist || []).length && !scored && !viewingAs" class="z-bar-checks" data-checklist>
              <span v-for="(c, ci) in (w.reviewChecklist as Any[])" :key="ci" :class="['z-check-row', checkState(c, ci)]" data-check-row :data-reject="c.reject">
                <span class="z-check-q" :title="c.q">{{ c.q }}</span>
                <label :title="t('Yes')"><input type="radio" form="review-form" :name="`check:${ci}`" value="yes" v-model="form.checks[ci]" @change="onCheck"><i class="ti ti-check"></i></label>
                <label :title="t('No')"><input type="radio" form="review-form" :name="`check:${ci}`" value="no" v-model="form.checks[ci]" @change="onCheck"><i class="ti ti-x"></i></label>
              </span>
            </span>

              <a v-if="E.prevEntry" class="btn" :href="`${base}/review?${fq({ entry: E.prevEntry.id })}`" data-review-prev :title="t('Previous')" :aria-label="t('Previous')"><i class="ti ti-chevron-left"></i></a><span v-else class="btn disabled" data-review-prev aria-hidden="true"><i class="ti ti-chevron-left"></i></span>
              <template v-if="scored"><span v-if="method === 'stars'" :class="['z-stars z-bar-stars', failing ? 'is-off' : '']" role="radiogroup" :aria-label="t('Stars')" :title="t('pass mark {n}', { n: settings.passScore || 0 })" data-stars><template v-for="v in starVals" :key="v"><input type="radio" :id="`star-${v}`" name="score" :value="v / 2" v-model="form.score" :required="!failing"><label :for="`star-${v}`" :class="['z-half', v % 2 ? 'is-l' : 'is-r']" :title="`${fmt(v / 2)} ★`"><span aria-hidden="true">★</span></label></template><output class="z-star-val" data-star-val>{{ form.score !== '' && form.score != null && Number(form.score) ? fmt(form.score) : '' }}</output></span><input v-else type="number" step="any" :class="['form-control form-control-sm z-bar-score', failing ? 'is-off' : '']" id="score" name="score" :required="!failing" :placeholder="[settings.scoreMin, settings.scoreMax].some((x) => x != null) ? (settings.scoreMin ?? '…') + '–' + (settings.scoreMax ?? '…') : t('Score')" :title="`${t('Score')} · ${t('pass mark {n}', { n: settings.passScore || 0 })}`" :aria-label="t('Score')" :min="settings.scoreMin ?? undefined" :max="settings.scoreMax ?? undefined" v-model="form.score"><button type="submit" :class="['btn', failing ? 'btn-danger' : 'btn-primary']" data-decide="score" :data-reject-label="t('Not accepted')" :title="`${t('Save the score')} (Ctrl+Enter)`" @click="onDecide($event, 'score')"><template v-if="failing"><i class="ti ti-x me-1"></i>{{ t('Not accepted') }}</template><template v-else><i class="ti ti-device-floppy me-1"></i>{{ t('Save the score') }}</template></button></template>
              <template v-else>
              <button type="submit" :class="['btn btn-success', E.myPick === 'accept' ? 'is-chosen' : E.myPick ? 'is-other' : '']" data-decide="accept" :title="`${t('Accept')} (A)`" :aria-label="t('Accept')" :aria-pressed="E.myPick ? E.myPick === 'accept' : undefined" :disabled="failing" @click="onDecide($event, 'accept')"><i v-if="E.myPick === 'accept'" class="ti ti-check"></i>{{ t('Accepted?') }}</button>
              <button type="submit" :class="['btn btn-danger', E.myPick === 'reject' ? 'is-chosen' : E.myPick ? 'is-other' : '']" data-decide="reject" :title="`${t('Reject')} (R)`" :aria-label="t('Reject')" :aria-pressed="E.myPick ? E.myPick === 'reject' : undefined" @click="onDecide($event, 'reject')"><i v-if="E.myPick === 'reject'" class="ti ti-check"></i>{{ t('Not accepted?') }}</button>
              </template>
              <button v-if="E.fixOn" type="button" class="btn btn-outline-warning z-fix-btn" data-fix :title="`${t('Needs fix')}${E.e.entryType === 'file' && w.myFaves ? '' : ' (F)'}`" :aria-label="t('Needs fix')" @click="sendBack"><i class="ti ti-tool"></i><span class="z-fix-label">{{ t('Needs fix') }}</span></button>
              <button v-if="E.showHold" type="submit" :class="['btn btn-warning z-hold-btn', E.held ? 'is-chosen' : '']" :formaction="`${base}/review/${E.e.id}/hold`" formnovalidate data-hold :title="holdTitle" :aria-label="E.held ? t('Release from hold') : t('Considering')"><i :class="`ti ti-${E.held ? 'player-play' : 'clock-pause'} me-1`"></i>{{ E.held ? t('Release from hold') : t('Considering') }}</button>
              <a class="btn" :href="`${base}/review?${fq({ after: E.e.id })}`" data-review-skip :title="`${t('Next')} (S)`" :aria-label="t('Next')"><i class="ti ti-chevron-right"></i></a>
              <div class="dropdown z-decide-more"><button class="btn" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :aria-label="t('More')"><i class="ti ti-dots"></i></button><div class="dropdown-menu dropdown-menu-end">
                <button v-if="isPhoto" type="button" class="dropdown-item" :data-flag="`${apiBase}/review/${E.e.id}/flag`" :data-flag-ask="t('What is wrong with this photo? The organizers will be told.')" :data-flag-done="t('Reported to the organizers.')" @click="flag"><i class="ti ti-flag me-2"></i>{{ t('Report a problem') }}</button>
                <button v-if="w.handTo.length" type="button" class="dropdown-item" data-open-handover @click="handoverShown = !handoverShown"><i class="ti ti-arrows-exchange me-2"></i>{{ settings.reviewAssignment === 'assigned' ? t('Hand to another reviewer') : t('Ask another reviewer') }}</button>
                <button v-if="!viewingAs" type="button" class="dropdown-item" @click="declareConflict"><i class="ti ti-user-x me-2"></i>{{ t('Conflict of interest') }}</button>
                <template v-if="can('manageEvent')"><div class="dropdown-divider"></div><button type="submit" form="remove-entry" class="dropdown-item text-danger"><i class="ti ti-trash me-2"></i>{{ t('Remove from the event') }}</button></template>
              </div></div>
            </div>
          <details v-if="w.handTo.length" class="z-review-more z-review-handover mt-2" :hidden="!handoverShown" :open="handoverShown">
            <summary><i class="ti ti-arrows-exchange me-1"></i>{{ settings.reviewAssignment === 'assigned' ? t('Hand to another reviewer') : t('Ask another reviewer') }}</summary>
            <div class="d-flex gap-2 pt-2">
                            <select class="form-select form-select-sm" name="to" form="handover-form" required :aria-label="t('Reviewer')" v-model="form.to"><option value="">{{ t('Choose…') }}</option><option v-for="u in w.handTo" :key="u.id" :value="String(u.id)">{{ u.username }}</option></select>
              <button class="btn btn-sm btn-primary" type="submit" form="handover-form">{{ t('Send') }}</button>
            </div>
          </details>
          </div>
        </form>
        </template>
        <form v-if="can('manageEvent')" method="post" id="remove-entry" :data-confirm="t('Remove this entry from the event? It can be brought back from the entries list.')" hidden @submit.prevent="removeEntry"><input type="hidden" name="ids" :value="E.e.id"><input type="hidden" name="back" :value="`${base}/review?after=${E.e.id}`"></form>
        <form method="post" id="handover-form" hidden @submit.prevent="handOver"></form>

        <div v-if="E.factsCard" class="card z-facts-card" :hidden="phoneTab === 'list'">
          <div class="card-body py-2">
            <div v-if="E.revTools && w.revChanged" class="alert alert-warning py-2 px-2 mt-2 mb-0 small"><i class="ti ti-alert-triangle me-1"></i>{{ t('The article has changed after this revision.') }} <a :href="`${E.wB}/w/index.php?diff=cur&oldid=${E.e.revId}`" target="_blank" rel="noopener">{{ t('See the changes') }}</a></div>
            <details v-if="E.revTools" class="z-rev-change mt-2">
              <summary><i class="ti ti-git-commit me-1"></i>{{ t('Change the revision') }}</summary>
              <div class="d-flex gap-2 mt-2">
                <form method="post" @submit.prevent="useLatest"><button class="btn btn-sm" type="submit">{{ t('Latest') }}</button></form>
                <form method="post" class="d-flex gap-1 flex-fill" @submit.prevent="useRevision"><input class="form-control form-control-sm" name="rev" v-model="form.rev" :placeholder="t('Revision number or link')" required><button class="btn btn-sm btn-primary" type="submit">{{ t('Use') }}</button></form>
              </div>
            </details>
            <div class="small mt-1">
              <div v-for="(er, i) in (w.validation.errors || [])" :key="'e' + i" class="text-danger"><i class="ti ti-alert-circle me-1"></i>{{ er }}</div>
              <div v-for="(wr, i) in (w.validation.warnings || [])" :key="'w' + i" class="text-warning"><i class="ti ti-alert-triangle me-1"></i>{{ wr }}</div>
            </div>
          </div>
        </div>

        <div v-if="w.others.length" class="card z-others-card">
          <div class="z-others-h">{{ t('Other reviewers') }}</div>
          <div v-for="r in w.others" :key="r.id" class="z-others-row">
            <div class="z-others-top"><strong>{{ r.juror.username }}</strong><span :class="`badge bg-${r.decision === 'accept' ? 'green' : 'red'}-lt`">{{ decisionLabel[r.decision] }}</span><span class="text-secondary">{{ t('{n} points', { n: r.points }) }}</span><form v-if="orgTools" method="post" class="m-0 ms-auto" :data-confirm="t('Delete this review? The entry is re-decided from the others.')" @submit.prevent="deleteReview(r)"><button class="btn btn-sm btn-icon btn-ghost-danger z-rev-del" type="submit" :title="t('Remove this review')" :aria-label="t('Remove this review')"><i class="ti ti-trash"></i></button></form></div>
            <div v-if="r.comment" class="text-secondary">{{ r.comment }}</div>
          </div>
        </div>
        <div v-if="w.final" class="card z-others-card z-final-card mt-2">
          <div class="z-others-h">{{ t('Final result') }}</div>
          <div class="z-final-row">
            <span :class="`badge bg-${w.final.status === 'approved' ? 'green' : ['rejected', 'disqualified'].includes(w.final.status) ? 'red' : 'secondary'}-lt`">{{ t(SUBMISSION_STATUS_LABELS[w.final.status] || w.final.status) }}</span>
            <b v-if="w.final.score != null">{{ fmt(round2(w.final.score)) }}</b>
            <span v-if="w.final.override" class="z-final-hand" tabindex="0" :title="handTitle" :aria-label="handTitle">
              <span class="text-secondary">({{ t('jury: {v}', { v: juryText }) }})</span><i class="ti ti-pencil"></i><span>{{ t('Set by hand') }}</span>
            </span>
          </div>
          <div v-if="w.final.override" class="z-final-why text-secondary">{{ w.final.override.by }}: {{ w.final.override.reason }}</div>
          <details v-if="w.final.canSet" class="z-final-set" :open="ovOpen" @toggle="ovOpen = ($event.target as HTMLDetailsElement).open">
            <summary :title="t('Organizers only: set this entry’s final result yourself, with a reason. The reviews stay as they are.')"><i class="ti ti-pencil me-1"></i>{{ w.final.override ? t('Change what was set by hand') : t('Change the final result') }}</summary>
            <form method="post" class="z-final-form" @submit.prevent="saveOverride">
              <input v-if="w.final.method !== 'yesno'" class="form-control form-control-sm" type="number" step="any" min="0" :max="w.final.method === 'stars' ? 5 : (settings.scoreMax ?? undefined)" v-model="ov.score" :placeholder="t('Score')" :aria-label="t('Score')" :title="t('Score')">
              <select class="form-select form-select-sm" v-model="ov.decision" :aria-label="t('Decision')" :title="t('Decision')">
                <option value="" :disabled="w.final.method === 'yesno'">{{ w.final.method === 'yesno' ? t('Choose a decision') : t('Decision: as the jury') }}</option>
                <option value="approved">{{ t('Accepted') }}</option>
                <option value="rejected">{{ t('Not accepted') }}</option>
              </select>
              <textarea class="form-control form-control-sm" rows="2" maxlength="500" required v-model="ov.reason" :placeholder="t('Reason (needed)')" :aria-label="t('Reason (needed)')"></textarea>
              <div class="z-final-btns">
                <button class="btn btn-sm btn-primary" type="submit" :disabled="!ov.reason.trim() || (ov.score === '' && !ov.decision)"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button>
                <button v-if="w.final.override" class="btn btn-sm btn-outline-danger" type="button" @click="removeOverride"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Back to the jury’s value') }}</button>
              </div>
            </form>
          </details>
        </div>
        <form v-if="orgTools && E.e.reviews.length && !w.blocked" method="post" class="mt-2" :data-confirm="t('Clear its reviews and send it back to the reviewers?')" @submit.prevent="reopen"><input type="hidden" name="back" value="review"><button class="btn btn-outline-primary w-100" type="submit"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Open for review again') }}</button></form>

      </aside>
    </div>
  </template>
</div>
</div></div>
</div>
</div></div>
</template>

<template ref="keysTpl" data-keys-help></template>

<form v-if="w && w.undoable && undoShown" method="post" class="z-undo" data-undo role="status" aria-live="polite" @submit.prevent="undo">
  <i :class="`ti ti-${w.undoable.decision === 'accept' ? 'check text-green' : 'x text-red'}`"></i>
  <span class="text-truncate">{{ w.undoable.decision === 'accept' ? t('Accepted') : t('Not accepted') }}: <b>{{ noNames ? '' : w.undoable.title }}</b></span>
  <button type="submit" class="btn btn-sm"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Undo') }} <kbd class="ms-1">U</kbd></button>
</form>

<div class="z-live-note" role="status" aria-live="polite" :data-live="`${apiBase}/review/live`" :data-entry-status="w && w.entry ? w.entry.status : ''" :hidden="!live.msg"
     :data-t-decided="t('Someone else has just decided this entry.')" :data-t-next="t('Next entry')" :data-t-locked="t('{name} is reviewing')" :data-t-new="t('New entries are waiting.')"><template v-if="live.msg === 'decided'">{{ t('Someone else has just decided this entry.') }} <a href="#" data-live-next @click.prevent="skip">{{ t('Next entry') }} →</a></template><template v-else-if="live.msg === 'locked'"><i class="ti ti-lock me-1"></i>{{ t('{name} is reviewing', { name: live.lockedBy }) }}</template><template v-else-if="live.msg === 'new'"><i class="ti ti-bell me-1"></i>{{ t('New entries are waiting.') }}</template></div>

<div class="visually-hidden" aria-live="polite" data-sr-announce>{{ w && w.entry ? t('Open: {title}', { title: nm(w.entry) }) : '' }}</div>
</div>
</template>

<style>
.z-bdg-why { max-width: min(100%, 24rem); min-width: 0; }
.z-bdg-why > .text-truncate { min-width: 0; }
.z-final-row { display: flex; flex-wrap: wrap; align-items: center; gap: .35rem; min-width: 0; }
.z-final-hand { display: inline-flex; align-items: center; gap: .2rem; cursor: help; color: var(--zury-orange, #3366cc); }
.z-final-why { font-size: .75rem; margin-top: .2rem; overflow-wrap: anywhere; }
.z-final-set > summary { cursor: pointer; font-size: .78rem; margin-top: .35rem; }
.z-final-form { display: grid; gap: .35rem; margin-top: .35rem; min-width: 0; }
.z-final-btns { display: flex; flex-wrap: wrap; gap: .35rem; }
.z-due { flex: none; font-size: .7rem; color: var(--zury-secondary, #767676); white-space: nowrap; margin-left: .25rem; }
.z-due.is-late { color: var(--zury-red, #bb5454); font-weight: 600; }
.z-mark-guide { display: flex; gap: .25rem; align-items: baseline; font-weight: 400; color: var(--zury-secondary, #767676); overflow-wrap: anywhere; margin-top: .1rem; }
</style>
