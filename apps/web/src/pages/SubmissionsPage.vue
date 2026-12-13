<!-- An event's entries. Same markup and classes (a space that opens an element is
     written {{ ' ' }}: Vue drops leading whitespace-only text even when keeping whitespace); the data comes from
     /api/events/:id/submissions (the EJS locals) and everything changes in place: filters, search, sorting,
     paging and the views follow the address's query through the router, a person's entries in the
     by-participant view are fetched from the API when they are opened, and actions post to the API and read
     the list again without leaving the page. The site-wide behaviours (ticking, the bulk bar, people's folding
     and sorting, notes, confirm/ask) stay in lib/ui.ts and lib/uiPeople.ts; the quick look is lib/quickLook.ts. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, shallowRef, computed, watch, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { remember, recall, liveOn } from '@/lib/pageMemo';
import { onLive } from '@/lib/live';
import { shell, text } from '@/lib/shell';
import EvAvatar from '@/components/event/EvAvatar.vue';
import EntryDiscussion from '@/components/EntryDiscussion.vue';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import { wikiLocal as wikiName } from '@/lib/reviewText';
import { refreshed, load as loadKey } from '@/lib/uiBase';
import { zuryStripe } from '@/lib/uiPeople';
import { installPhotoViewer, type PhotoViewer } from '@/lib/photoViewer';
import { installQuickLook, type QuickLook } from '@/lib/quickLook';
import { personChat, directWith, chat } from '@/lib/chat';
import { openWindow } from '@/lib/chatDock';
import { entryUrl, nameInPath, statusOf, EVENT_ROLE_LABELS } from '@/lib/entries';

type Any = any;
const props = defineProps<{ event: Record<string, Any> }>();
const route = useRoute();
const router = useRouter();

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: unknown) => text.value.formatNumber(n);
const fd = (d: unknown) => text.value.formatDate(d, contest.value.timezone || undefined);
const fdt = (d: unknown) => text.value.formatDateTime(d, contest.value.timezone || undefined);
const fday = (d: unknown) => text.value.formatDay(d, contest.value.timezone || undefined);
const wikiLocal = (db: string) => wikiName(db, text.value.lang.locale, (s) => t(s));
const parse = (s: unknown): Any => { if (s && typeof s === 'object') return s; try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };
const shortTitle = (s: string) => String(s || '').replace(/^[^:]+:/, '');

const d = shallowRef<Any | null>(null);
const gen = ref(0);
const extra = shallowRef<Record<string, Any[]>>({});

const contest = computed(() => props.event.contest as Any);
const base = computed(() => props.event.base as string);
const apiBase = computed(() => `/api/events/${contest.value.id}`);
const scopeQ = computed(() => { const c = props.event.wikiScope && props.event.wikiScope.code; return c ? `?scope=${encodeURIComponent(c)}` : ''; });
const me = computed(() => shell.user || null);
const perms = computed(() => new Set<string>((d.value && d.value.permissions) || props.event.permissions || []));
const can = (p: string) => perms.value.has(p);
const S = computed<Any>(() => (d.value && d.value.rules) || {});
const wc = computed(() => !!S.value.wordCountEnabled);
const allowExpTop = computed(() => !!S.value.allowExpansions);
const pRules = computed<Any>(() => ({ submitVia: S.value.submitVia }));
const quickHere = computed(() => S.value.quickOnEntries !== false);
const photos = computed(() => ['photo', 'photowalk'].includes(contest.value.type));

const F = computed<Any>(() => (d.value ? d.value.filters : {}));
const R = computed<Any>(() => (d.value ? d.value.result : { items: [], counts: {}, participants: [], total: 0, perPage: 25, page: 1 }));
const items = computed<Any[]>(() => R.value.items || []);
const pages = computed(() => Math.max(1, Math.ceil(R.value.total / R.value.perPage)));
const totalAll = computed(() => (R.value.counts.pending || 0) + (R.value.counts.approved || 0) + (R.value.counts.rejected || 0));
const lazyRows = computed(() => !!(d.value && d.value.lazyRows));
const showNames = computed(() => !!(d.value && d.value.showNames));
const showReviewers = computed(() => !!(d.value && d.value.showReviewers));
const reviewWikis = computed<null | string[] | undefined>(() => (d.value ? d.value.reviewWikis : undefined));
const onePerson = computed<Any>(() => (d.value && d.value.personPage) || null);
const perChoices = computed<number[]>(() => (d.value && d.value.perChoices) || []);

const canManage = computed(() => can('manageEvent'));
const closed = computed(() => ['completed', 'archived', 'cancelled'].includes(contest.value.status));
const tickMgr = computed(() => canManage.value && !closed.value);
const canReview = (s: Any) => !closed.value && (reviewWikis.value === null || (reviewWikis.value || []).includes(s.wiki));
const linkedKind = computed<string | null>(() => (d.value && d.value.linkedFrom) || props.event.linkedFrom || null);
const linkedName = computed(() => (linkedKind.value === 'feather' ? 'Feather' : linkedKind.value === 'fountain' ? 'Fountain' : ''));
const reviewable = (s: Any) => !linkedName.value && !!me.value && canReview(s) && ['pending', 'validated', 'under_review'].includes(s.status);
const FRAME = '<path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2"/>';
const REV_ICON: Record<string, string> = {
  fountain: '<svg class="z-rv-ico" viewBox="0 0 24 24" aria-hidden="true">' + FRAME + '<path d="M12 7.5l3.5 4L12 16.5l-3.5-5z"/><path d="M12 13v3.5"/><circle cx="12" cy="11.6" r=".6" fill="currentColor"/></svg>',
  feather: '<svg class="z-rv-ico" viewBox="0 0 24 24" aria-hidden="true">' + FRAME + '<path d="M8.5 15.5l7-7M15.5 8.5c.6 3-1.6 6.1-5 6.6M15.5 8.5c-3-.5-6.2 1.7-6.6 5M10.5 13.5h2.5M10.5 13.5V11"/></svg>',
};
const QUICK_ICON: Record<string, string> = {
  fountain: '<svg class="z-rv-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h5M2 13h6M4 17h4"/><path d="M15.5 4.5l4 5.5-4 9.5-4-9.5z"/><path d="M15.5 13v6.5"/><circle cx="15.5" cy="11" r=".6" fill="currentColor"/></svg>',
  feather: '<svg class="z-rv-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4M2 13h4M4 17h3"/><path d="M10.5 19.5l9-9M19.5 10.5c.8 3.6-2 7.4-6.3 8M19.5 10.5c-3.6-.8-7.4 2-8 6.3M12.6 17.4h3M12.6 17.4v-3"/></svg>',
};
const bulk = computed(() => !closed.value && !!me.value && reviewWikis.value !== undefined && (reviewWikis.value === null || reviewWikis.value.length > 0));
const showTick = computed(() => !linkedName.value && (bulk.value || tickMgr.value) && (lazyRows.value || items.value.some((s) => tickMgr.value || (bulk.value && reviewable(s)))));
const tickable = (s: Any) => tickMgr.value || (bulk.value && reviewable(s));

const infos = new WeakMap<object, Any>();
function I(s: Any): Any {
  const hit = infos.get(s);
  if (hit) return hit;
  const meta = parse(s.metadata);
  const f = meta.file || {};
  const u = me.value;
  const decided = ['approved', 'rejected', 'disqualified'].includes(s.status);
  const reviews: Any[] = s.reviews || [];
  const notes = reviews.filter((rv) => rv.comment && u && (((s.participantId === u.id || canManage.value) && decided) || (d.value.reviewerSees && (!d.value.secretReviews || decided))));
  const votes = reviews.filter((rv) => rv.decision === 'accept' || rv.decision === 'reject');
  const split = new Set(votes.map((rv) => rv.decision)).size > 1;
  const wst = meta.watch || {};
  const copyable = !!u && canReview(s) && s.entryType === 'article' && !(shell.features && shell.features.copyCheck === false);
  const from = meta.source || '';
  const x = {
    meta, f, notes, votes, split, copyable, from,
    toReview: !!u && canReview(s) && (s.participantId !== u.id || !!S.value.selfReview),
    who: showNames.value || (!!u && u.id === s.participantId),
    revList: split ? [...votes, ...reviews.filter((rv) => !votes.includes(rv))] : reviews,
    heldNow: !!(meta.hold && meta.hold.at && ['pending', 'validated', 'under_review'].includes(s.status)),
    watch: wst,
    WB: ({ deleted: ['Deleted', 'trash', 'red'], redirect: ['Now a redirect', 'arrow-forward-up', 'orange'], moved: ['Moved', 'arrows-right-left', 'blue'] } as Record<string, string[]>)[wst.state],
    facts: !!(meta && (!meta.entryType || meta.entryType === 'article') && (meta.createdAt || meta.creator)),
    expanded: s.kind === 'improved' || !!(meta.creator && s.participant && meta.creator !== s.participant.username),
    more: copyable || !!s.canWithdraw || !!s.canAppeal || canManage.value || can('deleteAnything'),
    st: s.status === 'approved' ? 'is-ok' : ['rejected', 'disqualified', 'invalid'].includes(s.status) ? 'is-bad' : s.status === 'withdrawn' ? '' : 'is-wait',
  };
  infos.set(s, x);
  return x;
}
const BOLT = '<i class="ti ti-bolt"></i>';
const fountainOn = computed(() => !!S.value.fountain);
const vurl = (f: Any) => (f && f.thumbUrl ? (f.width >= 1920 ? f.thumbUrl.replace(/\/\d+px-/, '/1920px-') : (f.url || f.thumbUrl)) : '');
const reviewHref = (s: Any) => `${base.value}/review?entry=${s.id}`;
const rvOpen = (rv: Any) => rv.decision !== 'accept' && rv.decision !== 'reject';
const rvColor = (rv: Any) => (rv.decision === 'accept' ? 'green' : rv.decision === 'reject' ? 'red' : 'secondary');
const copyHref = (s: Any) => `/tools/copy?${new URLSearchParams({ wiki: s.wiki, title: s.title }).toString()}`;
const wordsUnit = computed(() => t('{n} words', { n: '' }).trim());

function qs(extraQ: Record<string, unknown>): string {
  const f = F.value;
  const p = new URLSearchParams();
  if (f.status) p.set('status', f.status);
  if (f.q) p.set('q', f.q);
  if (f.mine) p.set('mine', '1');
  if (f.others) p.set('participant', 'others');
  if (f.participant) p.set('participant', String(f.participant));
  if (f.kind) p.set('kind', f.kind);
  if (f.reviewed) p.set('reviewed', f.reviewed);
  if (f.view) p.set('view', f.view);
  if (f.sort !== 'submitted' || f.dir !== 'desc') { p.set('sort', f.sort); p.set('dir', f.dir); }
  Object.entries(extraQ).forEach(([k, v]) => (v === null ? p.delete(k) : p.set(k, String(v))));
  return `?${p.toString()}`;
}
function sortHead(key: string) {
  const f = F.value;
  const on = f.sort === key;
  const dir = on ? (f.dir === 'asc' ? 'desc' : 'asc') : key === 'submitted' ? 'desc' : 'asc';
  return { on, href: qs({ sort: key, dir, page: null }), icon: on ? (f.dir === 'asc' ? 'chevron-up' : 'chevron-down') : 'selector', aria: (on ? (f.dir === 'asc' ? 'ascending' : 'descending') : undefined) as 'ascending' | 'descending' | undefined };
}
const heads = computed(() => {
  const list: { key: string; label: string; cls: string }[] = [
    { key: 'title', label: t('Entry'), cls: '' }, { key: 'participant', label: t('Participant'), cls: '' },
    { key: 'submitted', label: t('Date'), cls: 'z-c-date' }, { key: 'status', label: t('Status'), cls: '' },
  ];
  if (showReviewers.value) list.push({ key: 'reviewers', label: t('Reviewers'), cls: '' });
  if (wc.value) list.push({ key: 'words', label: t('Words'), cls: 'text-end' });
  return list.map((h) => ({ ...h, ...sortHead(h.key) }));
});

const keyBoxes = computed(() => {
  const k = d.value && d.value.keyStats;
  if (!k || !k.total) return null;
  const st = k.status || {};
  const pendN = (st.pending || 0) + (st.validated || 0) + (st.under_review || 0) + (st.appealed || 0);
  const rejN = (st.rejected || 0) + (st.disqualified || 0) + (st.invalid || 0);
  const w = k.wordStats;
  const wOn = wc.value && w;
  const totW = wOn ? (w.all.words || 0) : 0; const totN = k.total || 0;
  const boxes: [string, string, number, number | null][] = [['All', '', totN, wOn ? w.all.words : null], ['Accepted', 'is-ok', st.approved || 0, wOn ? w.accepted.words : null], ['Not accepted', 'is-bad', rejN, wOn ? w.rejected.words : null], ['Pending', 'is-wait', pendN, wOn ? w.pending.words : null]];
  const pr = Math.max(0, Math.min(100, k.reviewProgress || 0)); const C = 2 * Math.PI * 16;
  return {
    boxes: boxes.map(([label, cls, n, words], i) => ({ label, cls, n, words, share: i === 0 ? 100 : (wOn ? (totW ? Math.round(((words || 0) / totW) * 100) : 0) : (totN ? Math.round((n / totN) * 100) : 0)) })),
    pr, dash: `${(C * pr / 100).toFixed(1)} ${C.toFixed(1)}`, people: (k.roles && k.roles.participant) || 0,
  };
});
const myNeeds = computed<Any[]>(() => {
  const my = d.value && d.value.intro && d.value.intro.myEntries;
  if (!my || !my.entries || !my.entries.length) return [];
  return my.entries.filter((e: Any) => ['rejected', 'disqualified', 'appealed', 'needs_fix'].includes(e.status) || (e.comments && e.comments.length)).sort((a: Any, b: Any) => Number(b.status === 'needs_fix') - Number(a.status === 'needs_fix'));
});
const resubmit = (id: number) => act(`/submissions/${id}/resubmit`);
const personNums = computed(() => {
  const c = R.value.counts || {};
  const pend = (c.pending || 0) + (c.validated || 0) + (c.under_review || 0) + (c.appealed || 0);
  const rej = (c.rejected || 0) + (c.disqualified || 0) + (c.invalid || 0);
  return [['', 'files', totalAll.value, 'All'], ['is-ok', 'circle-check', c.approved || 0, 'Accepted'], ['is-bad', 'circle-x', rej, 'Not accepted'], ['is-wait', 'clock', pend, 'Pending']] as [string, string, number, string][];
});
const personWikiUrl = (title: string) => entryUrl({ wiki: onePerson.value.homeWiki || contest.value.primaryWiki, url: '', title });

const statusOpts = computed(() => ['pending', 'needs_fix', 'approved', 'rejected', 'withdrawn'].filter((s) => R.value.counts[s] || F.value.status === s));
const stN = computed(() => (F.value.status ? (R.value.counts[F.value.status] || 0) : totalAll.value));
const pv = computed(() => (F.value.mine ? 'me' : F.value.others ? 'others' : String(F.value.participant || '')));
const pvIcon = computed(() => (pv.value === 'me' ? 'user-check' : pv.value === 'others' ? 'users-minus' : pv.value ? 'user' : 'users'));
const anyFilter = computed(() => { const f = F.value; return !!(f.status || f.participant || f.mine || f.others || f.kind || f.award || f.reviewed || f.q); });
const reviewedOn = computed(() => !!me.value && (canManage.value || !!(d.value && d.value.juryOn) || reviewWikis.value === null || (reviewWikis.value || []).length > 0));
const perShown = computed(() => { const p = perChoices.value; return p.length > 0 && R.value.perPage <= p[p.length - 1] && R.value.total > p[0]; });
const pager = computed(() => {
  const p = perChoices.value;
  if (!(p.length && R.value.perPage <= p[p.length - 1] && pages.value > 1)) return null;
  const cur = R.value.page; const total = R.value.total; const per = R.value.perPage;
  const shown = [...new Set([1, cur - 1, cur, cur + 1, pages.value])].filter((i) => i >= 1 && i <= pages.value).sort((a, b) => a - b);
  const pFrom = Math.min(total, (cur - 1) * per + 1); const pTo = Math.min(total, cur * per);
  const pAt = total ? ((pFrom - 1) / total) * 100 : 0; const pW = total ? ((pTo - pFrom + 1) / total) * 100 : 0;
  return { cur, shown, pFrom, pTo, bar: `--at: ${pAt.toFixed(2)}%; --w: ${Math.max(pW, 2).toFixed(2)}%` };
});
const emptyText = computed(() => (F.value.mine ? t('You have no entries here') : (F.value.status || F.value.q || F.value.participant) ? t('No entries') : t('No submissions yet')));

const mapData = computed(() => {
  const pts: Any[] = []; let noPlace = 0;
  if (!d.value || F.value.view !== 'map') return { pts, noPlace, json: '[]' };
  items.value.forEach((s) => {
    const f = I(s).f;
    if (f.lat == null || f.lon == null) { noPlace += 1; return; }
    pts.push({ a: f.lat, o: f.lon, t: shortTitle(s.title), th: f.thumbUrl ? f.thumbUrl.replace(/\/\d+px-/, '/250px-') : '', v: vurl(f), u: I(s).toReview ? reviewHref(s) : entryUrl(s), s: s.status });
  });
  return { pts, noPlace, json: JSON.stringify(pts) };
});
const strips = computed(() => {
  const people: { s: Any; items: Any[] }[] = []; const byP = new Map<number, { s: Any; items: Any[] }>();
  if (!d.value || !(photos.value && F.value.view === 'people')) return [] as { s: Any; items: Any[]; named: boolean; ok: number }[];
  items.value.forEach((s) => { if (!byP.has(s.participantId)) { const g = { s, items: [] as Any[] }; byP.set(s.participantId, g); people.push(g); } byP.get(s.participantId)!.items.push(s); });
  return people.map((g) => ({ ...g, named: showNames.value || (!!me.value && me.value.id === g.s.participantId), ok: g.items.filter((x) => x.status === 'approved').length }));
});

interface Row { k: string; kind: 'rg' | 'pg' | 'e'; s: Any; attrs: Record<string, unknown>; group?: string; count?: number; pp?: Any; named?: boolean }
const personOf = computed<Record<string, Any>>(() => Object.fromEntries((R.value.participants || []).map((pp: Any) => [pp.id, pp])));
const flat = computed<Row[]>(() => {
  const out: Row[] = [];
  if (!d.value) return out;
  const view = F.value.view;
  if (view === 'reviewers') {
    const by = new Map<string, Any[]>();
    items.value.forEach((s) => { const names = (s.reviews || []).map((rv: Any) => rv.juror && rv.juror.username).filter(Boolean); (names.length ? [...new Set(names)] : ['']).forEach((n: Any) => { if (!by.has(n)) by.set(n, []); by.get(n)!.push(s); }); });
    [...by.entries()].sort((x, y) => Number(x[0] === '') - Number(y[0] === '') || x[0].localeCompare(y[0])).forEach(([n, list]) => {
      const g = `r-${n || 'none'}`;
      out.push({ k: `rg:${g}`, kind: 'rg', s: list[0], group: n, count: list.length, attrs: { class: 'z-group-row', 'data-group-toggle': g } });
      list.forEach((s) => out.push({ k: `e:${s.id}:${g}`, kind: 'e', s, attrs: { 'data-group': g } }));
    });
    return out;
  }
  if (view === 'people') {
    let last: Any = null;
    items.value.forEach((s) => {
      if (s.participantId !== last) {
        last = s.participantId;
        const pp = personOf.value[s.participantId] || { entries: 0, words: 0 };
        out.push({ k: `pg:${s.participantId}`, kind: 'pg', s, pp, named: showNames.value || (!!me.value && me.value.id === s.participantId), attrs: { class: 'z-group-row is-folded', 'data-group-toggle': String(s.participantId), ...(lazyRows.value && { 'data-lazy': '1' }) } });
        const own = lazyRows.value ? (extra.value[String(s.participantId)] || []) : items.value.filter((x) => x.participantId === s.participantId);
        own.forEach((x) => out.push({ k: `e:${x.id}`, kind: 'e', s: x, attrs: { 'data-group': String(x.participantId), 'data-st': I(x).st, hidden: true } }));
      }
    });
    return out;
  }
  items.value.forEach((s) => out.push({ k: `e:${s.id}`, kind: 'e', s, attrs: {} }));
  return out;
});
const chatWith = (e: MouseEvent, p: Any) => {
  const me = chat.me || (shell.user as Any)?.id || 0;
  if (!me || !p || !p.id || e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  openWindow({ channel: directWith(me, p.id), title: p.username, kind: 'direct', addr: '@' + String(p.username).replace(/ /g, '_'), avatarUrl: p.avatarUrl || null });
};
const pcells = (pp: Any) => {
  const cb = pp.countsBy || {}; const wbp = pp.wordsBy || {};
  const labels = [t('All'), t('Accepted'), t('Not accepted'), t('Pending')];
  return ([['', pp.entries || 0, pp.words || 0], ['is-ok', cb.approved || 0, wbp.approved || 0], ['is-bad', cb.rejected || 0, wbp.rejected || 0], ['is-wait', cb.pending || 0, wbp.pending || 0]] as [string, number, number][])
    .map(([cls, n, w], i) => ({ cls, n, w, label: labels[i] }));
};
const prk = (pp: Any) => {
  const by = wc.value ? (pp.wordsBy || {}) : (pp.countsBy || {});
  const a = by.approved || 0; const b = by.rejected || 0; const c = by.pending || 0; const tot = a + b + c;
  const dom = !tot ? '' : a >= b && a >= c ? 'is-ok' : c >= b ? 'is-wait' : 'is-bad';
  const parts = ([[a, 'ok'], [b, 'bad'], [c, 'wait']] as [number, string][]).filter(([n]) => n > 0);
  const gap = parts.length > 1 ? 1.6 : 0;
  let at = 0;
  const segs = parts.map(([n, k]) => { const len = (n / tot) * 100; const seg = { k, dash: `${Math.max(len - gap, .6).toFixed(2)} ${(100 - Math.max(len - gap, .6)).toFixed(2)}`, off: (-(at + gap / 2)).toFixed(2) }; at += len; return seg; });
  return { dom, empty: !tot, segs };
};
const pring = (pp: Any) => {
  const cb = pp.countsBy || {}; const wbp = pp.wordsBy || {};
  const nT = (cb.approved || 0) + (cb.rejected || 0) + (cb.pending || 0); const wT = (wbp.approved || 0) + (wbp.rejected || 0) + (wbp.pending || 0);
  const pc = (x: number, tot: number) => (tot ? (x / tot) * 100 : 0);
  return { style: `--an: ${pc(cb.approved || 0, nT)}%; --bn: ${pc((cb.approved || 0) + (cb.rejected || 0), nT)}%; --aw: ${pc(wbp.approved || 0, wT)}%; --bw: ${pc((wbp.approved || 0) + (wbp.rejected || 0), wT)}%`, n: Math.round(pc(cb.approved || 0, nT)), w: Math.round(pc(wbp.approved || 0, wT)) };
};

const rootEl = ref<HTMLElement | null>(null);
const cardEl = ref<HTMLElement | null>(null);
const filtersForm = ref<HTMLFormElement | null>(null);
const searchEl = ref<HTMLInputElement | null>(null);
const qText = ref('');
let seq = 0;
let lastJson = '';
let memoKey = '';
let lastY = 0;
let alive = true;

function apiQuery(add: Record<string, string> = {}, from: Record<string, unknown> = route.query): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(from)) if (typeof v === 'string') p.set(k, v);
  for (const [k, v] of Object.entries(add)) p.set(k, v);
  const code = props.event.wikiScope && props.event.wikiScope.code;
  if (code) p.set('scope', code);
  return `${apiBase.value}/submissions?${p}`;
}

type Mode = 'nav' | 'quiet' | 'action';
async function reload(mode: Mode, { push = false } = {}) {
  const my = ++seq;
  const card = cardEl.value;
  const wait = window.setTimeout(() => card && card.classList.add('is-loading'), 150);
  let data: Any;
  try {
    memoKey = apiQuery();
    data = await api(memoKey);
  } catch (e) {
    clearTimeout(wait); card && card.classList.remove('is-loading');
    if (my === seq && mode !== 'quiet') say('error', e instanceof ApiError ? t(e.message) : t('Could not load.'));
    return;
  }
  clearTimeout(wait);
  if (!alive || my !== seq) return;
  card && card.classList.remove('is-loading');
  const json = JSON.stringify(data);
  if (mode === 'quiet' && json === lastJson) return;
  lastJson = json;
  const openIds = mode === 'nav' ? [] : openPeople();
  if (mode === 'nav') { extra.value = {}; gen.value += 1; } else {
    const keep: Record<string, Any[]> = {};
    extra.value = keep;
    peopleHeads().forEach((h) => { h.dataset.lazy = '1'; h.removeAttribute('aria-busy'); });
  }
  if (mode !== 'quiet') clearTicks();
  d.value = data;
  if (data.title) setTitle(data.title);
  if (document.activeElement !== searchEl.value) qText.value = (data.filters && data.filters.q) || '';
  await nextTick();
  if (mode !== 'nav' && card) { card.classList.add('z-no-anim'); window.setTimeout(() => card.classList.remove('z-no-anim'), 3000); }
  afterDraw();
  if (openIds.length) void loadRows(openIds);
  refreshed(cardEl.value || document.body);
  if (push && cardEl.value) { const top = cardEl.value.getBoundingClientRect().top; if (top < 0) window.scrollBy({ top: top - 70, behavior: 'smooth' }); }
}

watch(() => route.fullPath, (to, from) => {
  if (!from || route.path !== (router.resolve(from).path)) return;
  void reload('nav', { push: true });
});

const navTo = (href: string, replace = false) => {
  const u = new URL(href, location.href);
  const to = { path: decodeURI(u.pathname), query: Object.fromEntries(u.searchParams.entries()) };
  if (replace) void router.replace(to); else void router.push(to);
};
function onLink(e: MouseEvent) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const a = (e.target as Element).closest?.('a[href]') as HTMLAnchorElement | null;
  if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.hasAttribute('data-bs-toggle') || a.origin !== location.origin) return;
  const path = decodeURI(a.pathname);
  if (path !== route.path && path !== `${base.value}/submissions` && path !== `${base.value}/review`) return;
  if ((a.getAttribute('href') || '').startsWith('#')) return;
  e.preventDefault();
  navTo(a.href);
}
let typeTimer = 0;
function submitFilters() {
  clearTimeout(typeTimer);
  const form = filtersForm.value;
  if (!form) return;
  const p = new URLSearchParams([...new FormData(form)].filter(([, v]) => v !== '') as [string, string][]);
  navTo(`${route.path}?${p}`, true);
}
function typed() { clearTimeout(typeTimer); typeTimer = window.setTimeout(submitFilters, 400); }
function perPick(e: Event) { e.stopPropagation(); const v = (e.target as HTMLSelectElement).value; if (v) navTo(`${route.path}${v}`); }

type Msg = string | { text: string; params?: Record<string, unknown> };
const msgText = (m: Msg) => (typeof m === 'string' ? t(m) : t(m.text, m.params || {}));
function sayReply(r: Any) {
  if (!r) return;
  if (r.success) say('success', msgText(r.success));
  if (r.warning) say('warn', msgText(r.warning));
  if (r.danger) say('error', msgText(r.danger));
  if (r.message && !r.success && !r.warning && !r.danger) say(r.ok === false ? 'error' : 'success', msgText(r.message));
}
async function act(path: string, body: Record<string, unknown> = {}) {
  let r: Any = null;
  try { r = await api(`${apiBase.value}${path}${scopeQ.value}`, { method: 'POST', body }); } catch (e) { say('error', e instanceof ApiError ? t(e.message) : t('Not saved.')); }
  if (r) sayReply(r);
  await reload('action');
}
function formBody(form: HTMLFormElement, by?: HTMLElement | null): Record<string, unknown> {
  const fd = by ? new (FormData as Any)(form, by) as FormData : new FormData(form);
  const out: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) {
    if (k === 'ids') (out.ids = (out.ids as unknown[] || [])).push(String(v));
    else out[k] = String(v);
  }
  form.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="reason"], input[type="hidden"][name="comment"]').forEach((i) => { i.value = ''; });
  return out;
}
function rowForm(e: Event, path: string) {
  const form = e.target as HTMLFormElement;
  void act(path, formBody(form));
}
function bulkForm(e: Event) {
  const form = e.target as HTMLFormElement;
  const by = (e as SubmitEvent).submitter as HTMLElement | null;
  const to = (by && by.getAttribute('formaction')) || '';
  const body = formBody(form, by);
  const path = to.endsWith('/submissions/remove') ? '/submissions/remove' : to.endsWith('/review/bulk-delete') ? '/review/bulk-delete' : '/review/bulk';
  void act(path, body);
}
function reviewSelected(e: MouseEvent) {
  e.stopPropagation();
  const ids = [...document.querySelectorAll<HTMLInputElement>('[data-check="bulk-ids"]:checked')].map((c) => c.value).filter(Boolean);
  if (ids.length) navTo(`${base.value}/review?entry=${ids[0]}`);
}
function clearTicks() {
  document.querySelectorAll<HTMLInputElement>('[data-check="bulk-ids"], [data-check-all="bulk-ids"]').forEach((b) => { b.checked = false; b.indeterminate = false; });
  document.querySelectorAll<HTMLElement>('[data-bulk-bar="bulk-ids"]').forEach((b) => { b.hidden = true; });
}

const tbodyEl = () => cardEl.value && cardEl.value.querySelector<HTMLElement>('.z-subs-table.is-people tbody');
const peopleHeads = () => [...(tbodyEl()?.querySelectorAll<HTMLElement>('tr.z-group-row[data-group-toggle]') || [])];
const openPeople = () => peopleHeads().filter((h) => !h.classList.contains('is-folded')).map((h) => h.dataset.groupToggle || '');
const placed = new WeakSet<Element>();
function afterDraw() {
  const body = tbodyEl();
  if (!body) return;
  peopleHeads().forEach((h) => {
    let at: Element = h;
    body.querySelectorAll<HTMLElement>(`tr[data-group="${CSS.escape(h.dataset.groupToggle || '')}"]`).forEach((r) => {
      if (!placed.has(r)) { placed.add(r); r.hidden = h.classList.contains('is-folded'); }
      if (at.nextElementSibling !== r) at.after(r);
      at = r;
    });
  });
  zuryStripe();
}
async function loadRows(ids: string[] | null) {
  if (!lazyRows.value) return;
  const hs = peopleHeads().filter((x) => x.dataset.lazy === '1' && (!ids || ids.includes(x.dataset.groupToggle || '')));
  if (!hs.length) return;
  hs.forEach((x) => { x.dataset.lazy = 'busy'; x.setAttribute('aria-busy', 'true'); });
  const which = hs.length === 1 ? hs[0].dataset.groupToggle || '' : 'all';
  const my = gen.value;
  try {
    const r = await api(apiQuery({ rows: which }, Object.fromEntries(new URLSearchParams(qs({ page: null }).slice(1)))));
    if (my !== gen.value) return;
    const by: Record<string, Any[]> = {};
    (r.result && r.result.items || []).forEach((s: Any) => { (by[String(s.participantId)] ||= []).push(s); });
    const next = { ...extra.value };
    hs.forEach((x) => { const id = x.dataset.groupToggle || ''; next[id] = by[id] || []; x.dataset.lazy = '0'; x.removeAttribute('aria-busy'); });
    extra.value = next;
    await nextTick();
    afterDraw();
  } catch {
    hs.forEach((x) => { x.dataset.lazy = '1'; x.removeAttribute('aria-busy'); });
  }
}

const ac = new AbortController();
let viewer: PhotoViewer | null = null;
let ql: QuickLook | null = null;
const qlookEl = ref<HTMLDialogElement | null>(null);
watch(qlookEl, (el) => {
  ql?.destroy(); ql = null;
  if (el) ql = installQuickLook(el, { sendUrl: (id) => `${apiBase.value}/review/bulk?one=${encodeURIComponent(id)}${scopeQ.value ? '&' + scopeQ.value.slice(1) : ''}`, message: (m) => msgText(m as Msg), onClose: (n) => { if (n) void reload('action'); } });
});
const THUMB_KEY = 'zury.thumb';
function setThumb(v: string) {
  const h = document.documentElement;
  h.classList.remove('z-th-s', 'z-th-l');
  if (v === 's' || v === 'l') h.classList.add('z-th-' + v);
  document.querySelectorAll<HTMLElement>('[data-thumb-size]').forEach((b) => b.classList.toggle('active', b.dataset.thumbSize === (v || 'm')));
}
watch(gen, () => nextTick(() => setThumb(loadKey(THUMB_KEY) || 'm')));

function quiet() {
  const card = cardEl.value;
  if (!card || document.hidden) return;
  if (card.querySelector('input[type=checkbox]:checked')) return;
  const a = document.activeElement;
  if (a && card.contains(a) && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
  if (qlookEl.value && qlookEl.value.open) return;
  void reload('quiet');
}
let liveTimer = 0;
let liveOff: (() => void) | null = null;
let liveWait = 0;
const setTimer = () => {
  clearInterval(liveTimer); liveTimer = 0;
  if (liveOff) { liveOff(); liveOff = null; }
  if (!liveOn()) return;
  liveTimer = window.setInterval(quiet, 60000);
  const id = Number(contest.value && contest.value.id);
  liveOff = onLive('entries', (x: { contestId: number }) => {
    if (!x || Number(x.contestId) !== id) return;
    clearTimeout(liveWait);
    liveWait = window.setTimeout(quiet, 800);
  });
};
function restore(): boolean {
  memoKey = apiQuery();
  const m = recall(memoKey);
  if (!m) return false;
  extra.value = m.extra;
  d.value = m.data;
  lastJson = m.json;
  if (m.data && m.data.title) setTitle(m.data.title);
  const reopen = () => {
    if (!alive || !m.open.length) return;
    peopleHeads().forEach((h) => {
      const id = h.dataset.groupToggle || '';
      if (!m.open.includes(id)) return;
      h.classList.remove('is-folded');
      if (m.extra[id]) h.dataset.lazy = '0';
    });
    afterDraw();
    tbodyEl()?.querySelectorAll<HTMLElement>('tr[data-group]').forEach((r) => { r.hidden = !m.open.includes(r.dataset.group || ''); });
  };
  void nextTick(() => {
    reopen();
    const miss = m.open.filter((id) => !m.extra[id]);
    if (miss.length) void loadRows(miss);
    window.scrollTo({ top: m.y, behavior: 'instant' as ScrollBehavior });
    window.setTimeout(() => { reopen(); window.scrollTo({ top: m.y, behavior: 'instant' as ScrollBehavior }); }, 250);
  });
  return true;
}

onMounted(() => {
  const signal = ac.signal;
  viewer = installPhotoViewer();
  setThumb(loadKey(THUMB_KEY) || 'm');
  document.addEventListener('click', (e) => {
    const tgt = e.target as Element | null;
    if (!tgt || typeof tgt.closest !== 'function' || !rootEl.value || !rootEl.value.contains(tgt)) return;
    const ts = tgt.closest<HTMLElement>('[data-thumb-size]');
    if (ts) { try { localStorage.setItem(THUMB_KEY, ts.dataset.thumbSize || 'm'); } catch {} setThumb(ts.dataset.thumbSize || 'm'); }
    const ex = tgt.closest<HTMLElement>('[data-pexpand]');
    const head = tgt.closest<HTMLElement>('tr.z-group-row[data-group-toggle]');
    if (!ex && !head) return;
    window.setTimeout(() => {
      if (ex) { if (ex.getAttribute('aria-pressed') === 'true') void loadRows(null); return; }
      if (head && !head.classList.contains('is-folded') && head.dataset.lazy === '1') void loadRows([head.dataset.groupToggle || '']);
    }, 0);
  }, { signal });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && liveOn()) quiet(); }, { signal });
  window.addEventListener('focus', () => { if (liveOn()) quiet(); }, { signal });
  window.addEventListener('scroll', () => { lastY = window.scrollY; }, { signal, passive: true });
  document.addEventListener('zury:live', () => { setTimer(); if (liveTimer) quiet(); }, { signal });
  setTimer();
  if (!restore()) void reload('nav');
  else if (liveOn()) window.setTimeout(quiet, 400);
});
onBeforeUnmount(() => {
  if (d.value && memoKey) remember(memoKey, { data: d.value, json: lastJson, extra: extra.value, open: openPeople(), y: lastY });
  if (liveOff) liveOff();
  clearTimeout(liveWait);
  alive = false;
  ac.abort();
  clearInterval(liveTimer);
  clearTimeout(typeTimer);
  viewer?.destroy();
  ql?.destroy();
});
</script>

<template>
<div ref="rootEl" class="page-body" @click="onLink"><div class="container-xl">
  <template v-if="d">
  <template v-if="d.intro">
    <div v-if="d.intro.signUp && d.intro.signUp.url" class="alert alert-info d-flex align-items-center gap-2"><i class="ti ti-list-check"></i><div class="flex-fill">{{ d.intro.signUp.campaign ? t('Register for the event on Wikimedia, then join here.') : d.intro.signUp.onwiki ? t('Sign up on the event page on the wiki, then join here.') : t('Add your name to the event page on the wiki.') }}</div><a class="btn btn-sm btn-primary" :href="d.intro.signUp.url" target="_blank" rel="noopener">{{ t('Open') }}</a></div>
    <div v-if="keyBoxes" class="z-keystats z-ks2 mb-3">
      <div v-for="b in keyBoxes.boxes" :key="b.label" :class="['z-ks z-ks-pair', b.cls]">
        <div class="z-ks-top"><span class="z-ks-label">{{ t(b.label) }}</span></div>
        <b v-if="b.words != null" class="z-ks-line">{{ fmt(b.words) }}<small>{{ ' ' + t('words') }}</small></b>
        <b class="z-ks-line z-ks-sub">{{ fmt(b.n) }}<small>{{ ' ' + t('articles') }}</small></b>
        <div class="z-ks-bar"><i :style="`width: ${b.share}%`"></i></div>
      </div>
      <div class="z-ks z-ks-ring">
        <svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="16" class="z-ring-bg"/><circle cx="20" cy="20" r="16" class="z-ring-fg" :stroke-dasharray="keyBoxes.dash"/></svg>
        <div><b>{{ fmt(keyBoxes.pr) }}%</b><span>{{ t('Reviewed') }}</span><span class="z-ks-people"><i class="ti ti-users"></i>{{ t('{n} participants', { n: fmt(keyBoxes.people) }) }}</span></div>
      </div>
    </div>
    <div v-if="myNeeds.length" class="card mb-3 z-my-needs">
      <div class="card-header">
        <div><h3 class="card-title"><i class="ti ti-message-exclamation me-2"></i>{{ t('My entries') }}</h3><div class="text-secondary small">{{ t('To fix, not accepted, with feedback or appealed') }}</div></div>
        <div class="card-actions"><a class="small" :href="`${base}/submissions?view=list&participant=me`"><i class="ti ti-user me-1"></i>{{ t('My entries') }}</a></div>
      </div>
      <div class="list-group list-group-flush">
        <div v-for="(e, i) in myNeeds.slice(0, 50)" :key="i" class="list-group-item">
          <div class="d-flex align-items-center gap-2">
            <a class="fw-medium text-truncate" :href="entryUrl(e)" target="_blank" rel="noopener">{{ e.title }}</a>
            <span v-if="e.wordCount && wc" class="text-secondary small text-nowrap">{{ t('{n} words', { n: fmt(e.wordCount) }) }}</span>
            <span :class="`badge bg-${statusOf(e.status).color}-lt ms-auto`">{{ t(statusOf(e.status).label) }}</span>
          </div>
          <div v-if="e.fix" class="z-fix-note"><i class="ti ti-tool"></i><span dir="auto">{{ e.fix.note }}</span><button type="button" class="btn btn-sm btn-primary" :title="t('Fixed it? Send it back to the reviewers')" @click="resubmit(e.id)"><i class="ti ti-send me-1"></i>{{ t('Resubmit') }}</button></div>
          <div v-for="(c, j) in e.comments || []" :key="j" class="z-review-note small mt-1"><i class="ti ti-message-2 me-1 text-secondary"></i>{{ c }}</div>
        </div>
      </div>
    </div>
  </template>

  <div v-if="onePerson" class="z-person-head mb-3">
    <a class="z-person-back" :href="`${base}/submissions`" :title="t('All entries')" :aria-label="t('All entries')"><i class="ti ti-arrow-left"></i></a>
    <EvAvatar :u="onePerson" size="md" />
    <div class="min-w-0">
      <div class="z-person-name">{{ onePerson.username }}<span v-for="r in onePerson.roles || []" :key="r" :class="`z-chat-role is-${r}`">{{ t(EVENT_ROLE_LABELS[r] || r) }}</span></div>
      <div class="z-person-links">
        <a :href="`/users/${encodeURIComponent(onePerson.username).replace(/%20/g, '_')}`" :title="t('Profile')"><i class="ti ti-user"></i></a>
        <a :href="personWikiUrl('User talk:' + onePerson.username)" target="_blank" rel="noopener" :title="t('Talk page on the wiki')"><i class="ti ti-message-circle"></i></a>
        <a :href="personWikiUrl('Special:Contributions/' + onePerson.username)" target="_blank" rel="noopener" :title="t('Contributions')"><i class="ti ti-history"></i></a>
      </div>
    </div>
    <div class="z-person-nums">
      <span v-if="onePerson.rank" :title="t('Rank')"><i class="ti ti-trophy"></i><b>#{{ fmt(onePerson.rank) }}</b></span>
      <span v-for="[cls, icon, n, label] in personNums" :key="label" :class="cls" :title="t(label)"><i :class="`ti ti-${icon}`"></i><b>{{ fmt(n) }}</b></span>
    </div>
  </div>
  <div ref="cardEl" class="card z-flat" data-live>
    <div class="card-header z-list-head">
      <form ref="filtersForm" class="z-list-filters" method="get" id="subs-filters" @submit.prevent="submitFilters">
        <input v-if="F.view" type="hidden" name="view" :value="F.view">
        <template v-if="F.sort !== 'submitted' || F.dir !== 'desc'"><input type="hidden" name="sort" :value="F.sort"><input type="hidden" name="dir" :value="F.dir"></template>
        <div class="input-icon z-search-sm">
          <span class="input-icon-addon"><i class="ti ti-search"></i></span>
          <input ref="searchEl" v-model="qText" class="form-control form-control-sm" type="search" name="q" data-live-search enterkeyhint="search" autocomplete="off" :placeholder="showNames && !onePerson ? t('Search titles or users') : t('Search titles')" :aria-label="t('Search')" @input="typed">
        </div>
      </form>
      <div class="z-head-actions">
        <div v-if="!onePerson" class="btn-group z-seg" role="group" :aria-label="t('Show')">
          <template v-if="photos"><a :title="t('Gallery')" :class="['btn btn-sm', F.view === 'gallery' && 'active']" :href="qs({ view: 'gallery', page: null })" :aria-current="F.view === 'gallery' ? 'true' : undefined"><i class="ti ti-layout-grid"></i><span>{{ t('Gallery') }}</span></a><a :title="t('Map')" :class="['btn btn-sm', F.view === 'map' && 'active']" :href="qs({ view: 'map', page: null })" :aria-current="F.view === 'map' ? 'true' : undefined"><i class="ti ti-map-pin"></i><span>{{ t('Map') }}</span></a></template>
          <a :title="t('By participant')" :class="['btn btn-sm', F.view === 'people' && 'active']" :href="qs({ view: 'people', page: null, status: null })" :aria-current="F.view === 'people' ? 'true' : undefined"><i class="ti ti-users"></i><span>{{ t('By participant') }}</span></a>
          <a :title="t('All entries')" :class="['btn btn-sm', F.view === '' && 'active']" :href="qs({ view: 'list', page: null })" :aria-current="F.view === '' ? 'true' : undefined"><i class="ti ti-list"></i><span>{{ t('All entries') }}</span></a>
        </div>
        <div class="dropdown">
          <button class="btn btn-sm btn-icon" type="button" data-bs-toggle="dropdown" aria-expanded="false" :title="t('More')" :aria-label="t('More')"><i class="ti ti-dots-vertical"></i></button>
          <div class="dropdown-menu dropdown-menu-end">
            <a :class="['dropdown-item', F.view === 'reviewers' && 'active']" :href="qs({ view: F.view === 'reviewers' ? 'list' : 'reviewers', page: null })"><i class="ti ti-grid-scan me-2"></i>{{ t('By reviewer') }}</a>
            <div class="dropdown-divider"></div>
            <template v-if="canManage && !closed">
              <form method="post" :action="`${base}/submissions/revalidate-all`" @submit.prevent="act('/submissions/revalidate-all')"><button class="dropdown-item" type="submit"><i class="ti ti-refresh me-2"></i>{{ t('Check all again') }}<template v-if="fountainOn">{{ ' ' }}<span class="text-secondary small ms-1">+ Fountain</span></template></button></form>
            </template>
            <template v-if="can('manageEvent') || can('exportData')">
              <div class="dropdown-divider"></div>
              <h6 class="dropdown-header">{{ t('Download') }}</h6>
              <a v-for="[f, name, icon] in [['csv', 'CSV', 'file-type-csv'], ['xls', 'Excel', 'file-spreadsheet'], ['wiki', t('Wikitext'), 'brand-wikipedia'], ['md', 'Markdown', 'markdown']]" :key="f" class="dropdown-item" :href="`${base}/export/entries.${f}`"><i :class="`ti ti-${icon} me-2`"></i>{{ name }}</a>
            </template>
          </div>
        </div>
      </div>
    </div>

    <div :key="`tools-${gen}`" class="z-table-tools">
      <label v-if="showTick" class="z-tt-all" :title="t('Select all')"><input class="form-check-input m-0" type="checkbox" data-check-all="bulk-ids" :aria-label="t('Select all')"></label>
      <button v-if="F.view === 'people' && items.length" type="button" class="z-pexpand" data-pexpand aria-pressed="false"><i class="ti ti-chevrons-down"></i><span data-pexpand-label>{{ t('Open all') }}</span></button>
      <span class="z-tt-filters">
      <label v-if="F.view !== 'people'" :class="['z-ttf', F.status && 'is-on']"><i class="ti ti-filter"></i><select form="subs-filters" class="form-select form-select-sm" name="status" :aria-label="t('Status')" data-autosubmit @change="submitFilters">
        <option value="">{{ t('All') }}</option>
        <option v-for="s in statusOpts" :key="s" :value="s" :selected="F.status === s">{{ t(statusOf(s).label) }}</option>
      </select><span class="z-ttf-n">{{ fmt(stN) }}</span></label>
      <label v-if="!onePerson && (me || (showNames && R.participants.length))" :class="['z-ttf', pv && 'is-on']"><i :class="`ti ti-${pvIcon}`"></i><select form="subs-filters" class="form-select form-select-sm" name="participant" :aria-label="t('Participant')" data-autosubmit @change="submitFilters"><option value="">{{ t('Everyone') }}</option><template v-if="me"><option value="me" :selected="pv === 'me'">{{ t('My entries') }}</option><option value="others" :selected="pv === 'others'">{{ t('Everyone but me') }}</option></template><optgroup v-if="showNames && R.participants.length" :label="t('Participants')"><template v-for="pp in R.participants" :key="pp.id"><option v-if="!(me && pp.id === me.id)" :value="pp.id" :selected="pv === String(pp.id)">{{ pp.username }}</option></template></optgroup></select><span class="z-ttf-n">{{ fmt(pv ? R.total : R.people) }}</span></label>
      <label v-if="allowExpTop" :class="['z-ttf', F.kind && 'is-on']"><i class="ti ti-sparkles"></i><select form="subs-filters" class="form-select form-select-sm" name="kind" :aria-label="t('Kind')" data-autosubmit @change="submitFilters"><option value="">{{ t('New and improved') }}</option><option value="new" :selected="F.kind === 'new'">{{ t('New') }}</option><option value="improved" :selected="F.kind === 'improved'">{{ t('Improved') }}</option></select></label>
      <label v-if="(d.awards || []).length" :class="['z-ttf', F.award && 'is-on']"><i class="ti ti-award"></i><select form="subs-filters" class="form-select form-select-sm" name="award" :aria-label="t('Award category')" data-autosubmit @change="submitFilters"><option value="">{{ t('All categories') }}</option><option v-for="a in d.awards" :key="a.name" :value="a.name" :selected="F.award === a.name">{{ a.name }}</option><option value="-" :selected="F.award === '-'">{{ t('No award category') }}</option></select><span v-if="F.award" class="z-ttf-n">{{ fmt(R.total) }}</span></label>
      <label v-if="reviewedOn" :class="['z-ttf', F.reviewed && 'is-on']"><i class="ti ti-grid-scan"></i><select form="subs-filters" class="form-select form-select-sm" name="reviewed" :aria-label="t('Reviewed')" data-autosubmit @change="submitFilters"><option value="">{{ t('Reviewed or not') }}</option><option value="none" :selected="F.reviewed === 'none'">{{ t('Not reviewed yet') }}</option><option value="notmine" :selected="F.reviewed === 'notmine'">{{ t('Not reviewed by me') }}</option><option value="mine" :selected="F.reviewed === 'mine'">{{ t('Reviewed by me') }}</option></select><span v-if="F.reviewed" class="z-ttf-n">{{ fmt(R.total) }}</span></label>
      <a v-if="anyFilter" class="z-tt-reset" :href="qs({ status: null, participant: null, mine: null, kind: null, award: null, reviewed: null, q: null, page: null })" :title="t('Reset filters')" :aria-label="t('Reset filters')"><i class="ti ti-filter-off"></i></a>
      <label v-if="perShown" class="z-ttf z-ttf-per" :title="t('Per page')"><i class="ti ti-list-numbers"></i><select class="form-select form-select-sm" data-nav-select :aria-label="t('Per page')" @change="perPick"><option v-for="n in perChoices" :key="n" :value="qs({ per: n, page: null })" :selected="n === R.perPage">{{ fmt(n) }}</option></select></label>
      </span>
      <span class="z-bulk-slot"><form v-if="items.length" id="bulk-review" method="post" :action="`${base}/review/bulk`" class="z-bulkbar z-bulk-in-head" data-bulk-bar="bulk-ids" hidden @submit.prevent="bulkForm">
          <span class="badge bg-primary-lt" data-bulk-count></span>
          <select v-for="m in d.marks || []" :key="m.name" class="form-select form-select-sm w-auto" :name="`mark:${m.name}`" :aria-label="m.name" :title="m.guide ? `${m.name}: ${m.guide}` : m.name" required>
              <option value="">{{ m.name }}…</option>
              <option v-for="val in m.values" :key="val.label" :value="val.label">{{ val.label }} ({{ val.points }})</option>
            </select>
          <input type="hidden" name="comment">
          <button v-if="me && bulk" class="btn btn-sm btn-icon btn-primary" type="button" :data-review-selected="`${base}/review`" :title="t('Review')" :aria-label="t('Review')" @click="reviewSelected"><i class="ti ti-grid-scan"></i></button>
          <template v-if="bulk">
            <button class="btn btn-sm btn-icon btn-success" type="submit" name="decision" value="accept" :title="t('Accept selected')" :aria-label="t('Accept selected')"><i class="ti ti-check"></i></button>
            <button class="btn btn-sm btn-icon btn-danger" type="submit" name="decision" value="reject" data-ask="comment" :data-ask-text="t('Why are they not accepted?')" :title="t('Reject selected')" :aria-label="t('Reject selected')"><i class="ti ti-x"></i></button>
            <button class="btn btn-sm btn-icon btn-ghost-warning" type="submit" :formaction="`${base}/review/bulk-delete`" :data-confirm="t('Delete the reviews of the selected entries? Reviewers delete only their own.')" :title="t('Delete reviews')" :aria-label="t('Delete reviews')"><i class="ti ti-eraser"></i></button>
          </template>
          <button v-if="tickMgr" class="btn btn-sm btn-icon btn-ghost-danger" type="submit" :formaction="`${base}/submissions/remove`" :data-confirm="t('Remove the selected entries from the event?')" :title="t('Remove selected')" :aria-label="t('Remove selected')"><i class="ti ti-trash"></i></button>
        </form></span>
      <div v-if="F.view === 'people' && wc" class="z-show-pick"><span>{{ t('Show') }}</span><div class="btn-group z-seg" role="group" :aria-label="t('Show')">
        <button type="button" class="btn btn-sm" data-pshow="w">{{ t('Words') }}</button>
        <button type="button" class="btn btn-sm" data-pshow="n">{{ t('Articles') }}</button>
        <button type="button" class="btn btn-sm" data-pshow="b" :title="t('Words and articles')">{{ t('Both') }}</button>
      </div></div>
    </div>
    <div v-if="!items.length" class="z-empty-line text-secondary small">
      {{ emptyText }}
      <template v-if="!me && !F.mine"> · {{ t('Log in to see your own entries.') }}</template>
      <template v-if="me && contest.status === 'active' && (pRules.submitVia !== 'organizers' || can('manageEvent'))"> · <a :href="`${base}/submit`">{{ t('Submit entries') }}</a></template>
    </div>
    <template v-else>
      <template v-if="F.view === 'gallery'">
      <div class="d-flex justify-content-end px-3 pt-2"><span class="btn-group z-thumb-size" role="group" :aria-label="t('Picture size')"><button type="button" class="btn btn-sm btn-icon" data-thumb-size="s" :title="t('Small pictures')" :aria-label="t('Small pictures')"><i class="ti ti-layout-grid"></i></button><button type="button" class="btn btn-sm btn-icon active" data-thumb-size="m" :title="t('Medium pictures')" :aria-label="t('Medium pictures')"><i class="ti ti-grid-dots"></i></button><button type="button" class="btn btn-sm btn-icon" data-thumb-size="l" :title="t('Large pictures')" :aria-label="t('Large pictures')"><i class="ti ti-square"></i></button></span></div>
      <div :key="`gal-${gen}`" class="z-gal" data-view-set>
          <figure v-for="s in items" :key="s.id" class="z-gal-item" :data-view="vurl(I(s).f)" :data-view-title="shortTitle(s.title)">
            <button v-if="I(s).f.thumbUrl" class="z-view-btn" type="button" data-view-open :title="t('View large')" :aria-label="t('View large')"><i class="ti ti-maximize"></i></button>
            <a class="z-gal-img" :href="I(s).toReview ? reviewHref(s) : entryUrl(s)" :target="I(s).toReview ? undefined : '_blank'" :rel="I(s).toReview ? undefined : 'noopener'" :title="shortTitle(s.title)">
              <img v-if="I(s).f.thumbUrl" :src="I(s).f.thumbUrl" :alt="I(s).f.description || s.title" loading="lazy" referrerpolicy="no-referrer"><i v-else class="ti ti-photo-off"></i>
            </a>
            <input v-if="showTick && tickable(s)" class="form-check-input z-gal-tick" type="checkbox" name="ids" :value="s.id" form="bulk-review" data-check="bulk-ids" :aria-label="`${t('Select')} ${s.title}`">
            <span class="z-gal-status"><span :class="`badge bg-${statusOf(s.status).color}-lt`">{{ t(statusOf(s.status).label) }}</span></span>
            <figcaption>
              <span class="text-truncate"><template v-if="I(s).who && s.participant"><i class="ti ti-user"></i>{{ s.participant.username }}</template><span v-else class="text-secondary">{{ t('Anonymous') }}</span></span>
              <span v-if="s.award" class="z-gal-award" :title="t('Award category')"><i class="ti ti-award"></i>{{ s.award }}</span>
              <span v-if="I(s).f.megapixels" class="z-gal-mp" :title="`${I(s).f.width}×${I(s).f.height}`">{{ fmt(I(s).f.megapixels) }} MP</span>
            </figcaption>
          </figure>
      </div>
      </template>
      <div v-else-if="F.view === 'map'" :key="`map-${gen}-${mapData.json.length}`" class="z-map-wrap" data-view-set>
        <div class="z-map" data-map :data-points="mapData.json" :data-open="t('Open')" :data-view-label="t('View large')"></div>
        <div class="z-map-foot small text-secondary"><span><i class="ti ti-map-pin me-1"></i>{{ t('{n} on the map', { n: fmt(mapData.pts.length) }) }}<template v-if="mapData.noPlace"> · {{ t('{n} without a place', { n: fmt(mapData.noPlace) }) }}</template></span><span>© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> · <a href="https://maps.wikimedia.org" target="_blank" rel="noopener">Wikimedia Maps</a></span></div>
      </div>
      <div v-else-if="photos && F.view === 'people'" :key="`strips-${gen}`" class="z-pstrips" data-view-set>
          <section v-for="g in strips" :key="g.s.participantId" class="z-pstrip">
            <h3 class="z-pstrip-head"><a v-if="g.named && g.s.participant" :href="qs({ view: 'gallery', participant: g.s.participantId, page: null })">{{ g.s.participant.username }}<i class="ti ti-chevron-right"></i></a><span v-else>{{ t('Anonymous') }}</span><span class="z-pstrip-n" :title="t('Entries')"><i class="ti ti-photo"></i>{{ fmt(g.items.length) }}</span><span v-if="g.ok" class="z-pstrip-n text-green" :title="t('Accepted')"><i class="ti ti-circle-check"></i>{{ fmt(g.ok) }}</span></h3>
            <div class="z-pstrip-wrap">
              <div class="z-pstrip-row" data-pstrip>
                  <a v-for="e in g.items" :key="e.id" class="z-pstrip-item" :data-view="vurl(I(e).f)" :data-view-title="shortTitle(e.title)" :href="I(e).toReview ? reviewHref(e) : entryUrl(e)" :target="I(e).toReview ? undefined : '_blank'" :rel="I(e).toReview ? undefined : 'noopener'" :title="shortTitle(e.title)">
                    <img v-if="I(e).f.thumbUrl" :src="I(e).f.thumbUrl" alt="" loading="lazy" referrerpolicy="no-referrer"><i v-else class="ti ti-photo-off"></i>
                    <span v-if="I(e).f.thumbUrl" class="z-view-btn" role="button" tabindex="0" data-view-open :title="t('View large')" :aria-label="t('View large')"><i class="ti ti-maximize"></i></span>
                    <span class="z-pstrip-st"><span :class="`badge bg-${statusOf(e.status).color}-lt`">{{ t(statusOf(e.status).label) }}</span></span>
                    <span class="z-pstrip-t">{{ shortTitle(e.title).replace(/.[a-z0-9]+$/i, '') }}</span>
                  </a>
              </div>
              <button class="z-pstrip-go" type="button" data-pstrip-go :aria-label="t('More')" hidden><i class="ti ti-chevron-right"></i></button>
            </div>
          </section>
        <p v-if="!strips.length" class="text-secondary p-3 m-0">{{ t('No entries yet.') }}</p>
      </div>
      <div v-else :key="`table-${gen}`" class="table-responsive">
        <table id="zpv" :class="['table table-vcenter card-table z-subs-table', F.view === 'people' && 'is-people']" :data-show="F.view === 'people' ? (wc ? 'b' : 'n') : undefined">
          <thead><tr><th v-if="showTick" class="w-1 z-c-tick"></th><th v-for="h in heads" :key="h.key" :class="h.cls" :aria-sort="h.aria"><a :class="['z-sort', h.on && 'active']" :href="h.href">{{ h.label }} <i :class="`ti ti-${h.icon}`"></i></a></th><th class="w-1"><span class="visually-hidden">{{ t('Actions') }}</span></th></tr></thead>
          <tbody>
            <tr v-if="F.view === 'people' && flat.length" class="z-group-head"><td colspan="20"><div :class="['z-pgrid z-pgrid2', wc && 'has-words']" :data-sort="t('Sort')">

                <button type="button" class="z-psort" data-psort="1" data-kind="num">{{ t('Rank') }}<i class="ti ti-selector"></i></button>
                <button type="button" class="z-psort" data-psort="0" data-kind="text">{{ t('Participant') }}<i class="ti ti-selector"></i></button>
                  <button v-for="([label, cls], j) in [['All', ''], ['Accepted', 'is-ok'], ['Not accepted', 'is-bad'], ['Pending', 'is-wait']]" :key="label" type="button" :class="['z-psort z-pcol', cls]" :data-psort="j + 2" :data-key="wc ? 'w' : 'n'" data-kind="num">{{ t(label) }}<i class="ti ti-selector"></i></button>
              </div></td></tr>
            <tr v-for="r in flat" :key="r.k" v-bind="r.attrs">
              <td v-if="r.kind === 'rg'" colspan="20"><i class="ti ti-chevron-down z-group-caret"></i><span class="fw-bold">{{ r.group || t('Not reviewed yet') }}</span><span class="text-secondary small ms-2">{{ tn('{n} entry', '{n} entries', r.count || 0) }}</span></td>
              <td v-else-if="r.kind === 'pg'" colspan="20"><div :class="['z-pgrid z-pgrid2', wc && 'has-words']">
                  <span class="z-pg-name" :data-rank="r.pp.rank ? fmt(r.pp.rank) : ''" :data-top="r.pp.rank && r.pp.rank <= 3 ? r.pp.rank : ''"><i class="ti ti-chevron-down z-group-caret" aria-hidden="true"></i><span class="z-pg-user"><i class="ti ti-chevron-right z-pu-cv" aria-hidden="true"></i>{{ r.named ? r.s.participant.username : t('Anonymous') }}</span><span class="dropdown z-pmore"><button class="z-pname" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :title="t('Profile')" :aria-label="t('Profile')"><i class="ti ti-user" aria-hidden="true"></i></button><span class="dropdown-menu z-picons"><template v-if="r.named"><a class="dropdown-item z-pi-zury" :href="`/users/${encodeURIComponent(r.s.participant.username).replace(/%20/g, '_')}`" :title="t('Zury user page')" :aria-label="t('Zury user page')"><i class="ti ti-user" aria-hidden="true"></i><span class="z-pi-l">{{ t('Profile') }}</span></a><a class="dropdown-item z-pi-zury" :href="personChat(r.s.participant.username)" @click="chatWith($event, { id: r.s.participantId, username: r.s.participant.username, avatarUrl: r.s.participant.avatarUrl })" :title="t('Zury chat')" :aria-label="t('Zury chat')"><i class="ti ti-messages" aria-hidden="true"></i><span class="z-pi-l">{{ t('Zury chat') }}</span></a></template><a class="dropdown-item z-pi-zury" :href="qs({ view: 'list', participant: r.s.participantId, page: null })" :title="t('Entries')" :aria-label="t('Entries')"><i class="ti ti-list" aria-hidden="true"></i><span class="z-pi-l">{{ t('Entries') }}</span></a><template v-if="r.named"><span class="z-picons-sep" aria-hidden="true"></span><a class="dropdown-item z-pi-wiki" :href="entryUrl({ wiki: r.s.wiki || contest.primaryWiki, url: '', title: 'User:' + r.s.participant.username })" target="_blank" rel="noopener" :title="t('Wiki page')" :aria-label="t('Wiki page')"><i class="ti ti-brand-wikipedia" aria-hidden="true"></i><span class="z-pi-l">{{ t('Wiki page') }}</span></a><a class="dropdown-item z-pi-wiki" :href="entryUrl({ wiki: r.s.wiki || contest.primaryWiki, url: '', title: 'User talk:' + r.s.participant.username })" target="_blank" rel="noopener" :title="t('Talk page')" :aria-label="t('Talk page')"><i class="ti ti-message-circle" aria-hidden="true"></i><span class="z-pi-l">{{ t('Talk page') }}</span></a></template></span></span><i :class="['z-prk', prk(r.pp).dom, prk(r.pp).empty && 'is-empty']" :title="t('Rank')"><svg class="z-prk-ring" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="16.5" pathLength="100" class="is-track" /><circle v-for="(g, k) in prk(r.pp).segs" :key="k" cx="18" cy="18" r="16.5" pathLength="100" :class="'is-' + g.k" :stroke-dasharray="g.dash" :stroke-dashoffset="g.off" /></svg><b>{{ r.pp.rank ? fmt(r.pp.rank) : '–' }}</b><i v-if="r.pp.rank && r.pp.rank <= 3" class="ti ti-medal z-prk-md" aria-hidden="true"></i></i></span>
                  <span class="z-pring" aria-hidden="true" :style="pring(r.pp).style"><b class="z-pr-n">{{ fmt(pring(r.pp).n) }}%</b><b class="z-pr-w">{{ fmt(pring(r.pp).w) }}%</b></span><span class="text-secondary z-pg-rank" :data-v="r.pp.rank || 99999" :data-label="t('Rank')"><b v-if="r.pp.rank" :data-top="r.pp.rank <= 3 ? r.pp.rank : ''">{{ fmt(r.pp.rank) }}</b><template v-else>—</template></span>
                  <span class="z-pbreak" aria-hidden="true"></span><button type="button" class="z-ptab-all">{{ t('All') }} <b>{{ fmt(r.pp.entries || 0) }}</b><small v-if="wc">{{ fmt(r.pp.words || 0) }}</small></button>
                    <span v-for="c in pcells(r.pp)" :key="c.cls" :class="['z-pcell', c.cls]" :data-n="c.n" :data-w="c.w" :style="`--vn: ${c.n}; --vw: ${c.w}`" :data-label="c.label"><b><template v-if="c.n">{{ fmt(c.n) }}<span class="z-unit-n">{{ ' ' + t('Articles') }}</span></template><template v-else>—</template></b><small v-if="wc"><template v-if="c.w">{{ fmt(c.w) }}<span class="z-unit">{{ ' ' + wordsUnit }}</span></template><template v-else>—</template></small></span>
                </div></td>
              <template v-else>
                <td v-if="showTick" class="z-c-tick"><input v-if="tickable(r.s)" class="form-check-input m-0" type="checkbox" name="ids" :value="r.s.id" form="bulk-review" data-check="bulk-ids" :aria-label="`${t('Select')} ${r.s.title}`"></td>
                <td class="z-c-title">
                  <div class="d-flex align-items-center">
                      <span v-if="I(r.s).meta.file && I(r.s).meta.file.thumbUrl" class="avatar avatar-sm me-2" :style="`background-image: url('${I(r.s).meta.file.thumbUrl}')`"></span>
                    <div>
                      <a :href="entryUrl(r.s)" target="_blank" rel="noopener">{{ r.s.title }}</a><span v-if="I(r.s).meta.auto" class="badge bg-azure-lt ms-1 z-watch-badge" :title="I(r.s).meta.auto.from === 'category' ? 'Category:' + I(r.s).meta.auto.via : I(r.s).meta.auto.via"><i :class="`ti ti-${I(r.s).meta.auto.from === 'category' ? 'category' : 'hash'} me-1`"></i>{{ t('Added by itself') }}</span><span v-if="I(r.s).meta.proofRevert" class="badge bg-red-lt ms-1 z-watch-badge" :title="I(r.s).meta.proofRevert.by || ''"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Reverted') }}</span><span v-if="I(r.s).WB" :class="`badge bg-${I(r.s).WB[2]}-lt ms-1 z-watch-badge`" :title="I(r.s).watch.movedFrom ? I(r.s).watch.movedFrom + ' →' : ''"><i :class="`ti ti-${I(r.s).WB[1]} me-1`"></i>{{ t(I(r.s).WB[0]) }}</span><span v-if="I(r.s).watch.shrunk" class="badge bg-yellow-lt ms-1 z-watch-badge"><i class="ti ti-trending-down me-1"></i>{{ fmt(I(r.s).watch.shrunk.from) }} → {{ fmt(I(r.s).watch.shrunk.to) }}</span>
                      <div v-if="r.s.fix" class="z-fix-note"><i class="ti ti-tool"></i><span dir="auto">{{ r.s.fix.note }}</span><button v-if="r.s.canResubmit" type="button" class="btn btn-sm btn-primary" :title="t('Fixed it? Send it back to the reviewers')" @click="resubmit(r.s.id)"><i class="ti ti-send me-1"></i>{{ t('Resubmit') }}</button></div>
                      <div v-if="d.showWiki" class="text-secondary small z-entry-wiki">{{ (d.wikiNames || {})[r.s.wiki] || wikiLocal(r.s.wiki) }}</div>
                        <div v-if="I(r.s).facts" class="z-entry-facts">
                          <span v-if="I(r.s).expanded" class="is-exp" :title="t('Improved') + (I(r.s).meta.improvement ? ' · ' + t('Words added during the event') + ': ' + fmt(I(r.s).meta.improvement.addedWords) + ' · ' + t('Words in the article') + ': ' + fmt(I(r.s).meta.wordCount || 0) : '')"><i class="ti ti-trending-up"></i>{{ I(r.s).meta.improvement ? '+' + fmt(I(r.s).meta.improvement.addedWords) : t('Improved') }}</span>
                          <span v-if="I(r.s).expanded" :title="t('Created by')"><i class="ti ti-user-edit"></i>{{ I(r.s).meta.creator }}</span>
                        </div>
                      <div v-for="rv in I(r.s).notes" :id="`note-${r.s.id}-${rv.jurorId}`" :key="rv.jurorId" class="z-note-src" hidden><div :class="`z-tip-who is-${rv.decision}`"><i :class="`ti ${rv.decision === 'accept' ? 'ti-circle-check' : rv.decision === 'reject' ? 'ti-circle-x' : 'ti-message-2'}`" aria-hidden="true"></i>{{ rv.juror ? rv.juror.username : '' }}</div><div class="z-tip-text">{{ rv.comment }}</div></div>
                    </div>
                  </div>
                </td>
                <td class="z-c-who"><i class="ti ti-user d-md-none me-1" aria-hidden="true"></i>
                    <span v-if="I(r.s).who" class="z-user-name">{{ r.s.participant.username }}</span>
                  <span v-else class="text-secondary">{{ t('Anonymous') }}</span>
                </td>
                <td class="z-c-date" :title="`${t('Submitted')}: ${fdt(r.s.submittedAt)}` + (I(r.s).meta.createdAt ? ` · ${t('Created')}: ${fd(I(r.s).meta.createdAt)}` : '')">{{ fd(r.s.submittedAt) }}</td>
                <td class="z-c-status"><span v-if="I(r.s).heldNow" class="badge z-hold-tag" :title="(canManage || d.juryOn) && I(r.s).meta.hold.by ? t('{name} is considering this entry.', { name: I(r.s).meta.hold.by }) : t('Considering')"><i class="ti ti-clock-pause me-1"></i>{{ t('Considering') }}<b v-if="(canManage || d.juryOn) && I(r.s).meta.hold.by" class="z-hold-by" dir="auto">{{ I(r.s).meta.hold.by }}</b></span><span v-else-if="I(r.s).split" class="z-stat-stack"><span v-for="(rv, vi) in I(r.s).votes" :key="vi" :title="rv.juror ? rv.juror.username : ''"><span :class="`badge bg-${statusOf(rv.decision === 'accept' ? 'approved' : 'rejected').color}-lt`">{{ t(statusOf(rv.decision === 'accept' ? 'approved' : 'rejected').label) }}</span></span></span><span v-else :class="`badge bg-${statusOf(r.s.status).color}-lt`">{{ t(statusOf(r.s.status).label) }}</span></td>
                <td v-if="showReviewers" :class="['small z-c-rev', (r.s.reviews || []).length > 1 && 'z-multi', I(r.s).split && 'z-rev-stack']"><template v-for="(rv, i) in I(r.s).revList" :key="i">{{ i && !I(r.s).split ? ', ' : '' }}<span :class="[`text-${rvColor(rv)}`, rv.juror && /[ঀ-৿]/.test(rv.juror.username) && 'z-bn']"><template v-if="rv.juror"><a :class="['z-rev-link', rvOpen(rv) && 'is-open']" :href="`${base}/user/${nameInPath(rv.juror.username)}`" :title="rvOpen(rv) ? t('Assigned; not decided yet') : undefined"><i v-if="rvOpen(rv)" class="ti ti-clock me-1" aria-hidden="true"></i>{{ rv.juror.username }}</a><button v-if="I(r.s).notes.includes(rv)" type="button" :class="['z-note-open', rv.decision === 'accept' ? 'is-accept' : rv.decision === 'reject' ? 'is-reject' : '']" :data-note-open="`note-${r.s.id}-${rv.jurorId}`" aria-expanded="false" :aria-controls="`note-${r.s.id}-${rv.jurorId}`" :aria-label="t('Reviewer note')"><i class="ti ti-message-dots"></i></button><i v-if="rv.source === 'bulk'" class="ti ti-checks z-rv-bulk" :title="t('Bulk review')" :aria-label="t('Bulk review')"></i><time v-if="!rvOpen(rv) && rv.updatedAt" class="z-rev-at" :datetime="new Date(rv.updatedAt).toISOString()" :title="fdt(rv.updatedAt)">{{ fday(rv.updatedAt) }}</time></template></span></template></td>
                <td v-if="wc" :class="['text-end z-c-words', I(r.s).st]"><i v-if="r.s.wordCount != null" class="ti ti-file-text z-w-ico d-md-none" aria-hidden="true"></i><i v-if="r.s.kind === 'improved' && r.s.wordCount != null" class="ti ti-trending-up z-w-exp" :title="t('Words added during the event')" :aria-label="t('Words added during the event')"></i>{{ r.s.wordCount != null ? fmt(r.s.wordCount) : '—' }}<span v-if="r.s.wordCount != null" class="z-unit-w d-md-none">{{ ' ' + wordsUnit }}</span></td>
                <td class="z-c-act">
                  <div class="z-row-actions">
                    <EntryDiscussion v-if="me && r.s.participantId === me.id" :entry-id="r.s.id" :title="r.s.title" variant="row" />
                    <button v-if="quickHere && reviewable(r.s)" type="button" class="btn btn-sm btn-ghost-secondary btn-icon" data-qlook-item :data-id="r.s.id" :data-title="r.s.title" :data-url="r.s.url" :data-preview="`${apiBase}/review/${r.s.id}/preview${scopeQ}`" :title="t('Quick review')" :aria-label="t('Quick review')" :data-src="QUICK_ICON[I(r.s).from] ? I(r.s).from : undefined" v-html="QUICK_ICON[I(r.s).from] || BOLT"></button>
                    <template v-if="me && canReview(r.s)">
                      <span v-if="linkedName" class="btn btn-sm btn-icon z-rv-here is-off" role="img" :title="t('Reviewed on {name}', { name: linkedName })" :aria-label="t('Reviewed on {name}', { name: linkedName })" v-html="REV_ICON[linkedKind || '']"></span>
                      <a v-else-if="REV_ICON[I(r.s).from]" :class="`btn btn-sm btn-ghost-primary btn-icon z-rv-here is-${I(r.s).from}`" :href="reviewHref(r.s)" :title="t('From {name} · reviewed here', { name: I(r.s).from === 'feather' ? 'Feather' : 'Fountain' })" :aria-label="t('From {name} · reviewed here', { name: I(r.s).from === 'feather' ? 'Feather' : 'Fountain' })" v-html="REV_ICON[I(r.s).from]"></a>
                      <a v-else class="btn btn-sm btn-ghost-primary btn-icon z-rv-here" :href="reviewHref(r.s)" :title="t('Review')" :aria-label="t('Review')"><i class="ti ti-grid-scan"></i></a>
                    </template>
                      <div v-if="I(r.s).more" class="dropdown d-inline-block">
                        <button class="btn btn-sm btn-ghost-secondary btn-icon" type="button" data-bs-toggle="dropdown" data-bs-popper-config='{"strategy":"fixed"}' aria-expanded="false" :aria-label="t('More')"><i class="ti ti-dots-vertical"></i></button>
                        <div class="dropdown-menu dropdown-menu-end">
                          <a v-if="I(r.s).copyable" class="dropdown-item" :href="copyHref(r.s)" target="_blank" rel="noopener"><i class="ti ti-copy-check me-2"></i>{{ t('Copy check') }}</a>
                          <form v-if="r.s.canAppeal" method="post" :action="`${base}/submissions/${r.s.id}/appeal`" data-ask="reason" :data-ask-text="t('Why should the organizers look at this again?')" @submit.prevent="rowForm($event, `/submissions/${r.s.id}/appeal`)"><input type="hidden" name="reason"><button class="dropdown-item" type="submit"><i class="ti ti-scale me-2"></i>{{ t('Appeal a decision') }}</button></form>
                          <form v-if="r.s.canWithdraw" method="post" :action="`${base}/submissions/${r.s.id}/withdraw`" :data-confirm="t('Withdraw this entry?')" @submit.prevent="rowForm($event, `/submissions/${r.s.id}/withdraw`)"><button class="dropdown-item" type="submit"><i class="ti ti-arrow-back-up me-2"></i>{{ t('Withdraw my entry') }}</button></form>
                          <form v-if="can('deleteAnything')" method="post" :action="`${base}/submissions/${r.s.id}/delete`" :data-confirm="t('Delete this entry for good, with its reviews and history?')" @submit.prevent="rowForm($event, `/submissions/${r.s.id}/delete`)"><button class="dropdown-item text-danger" type="submit"><i class="ti ti-trash me-2"></i>{{ t('Delete') }}</button></form><form v-else-if="canManage && r.s.status !== 'withdrawn'" method="post" :action="`${base}/submissions/remove`" :data-confirm="t('Remove this entry from the event?')" @submit.prevent="rowForm($event, '/submissions/remove')"><input type="hidden" name="ids" :value="r.s.id"><button class="dropdown-item text-danger" type="submit"><i class="ti ti-trash me-2"></i>{{ t('Delete') }}</button></form>
                        </div>
                      </div>
                  </div>
                </td>
              </template>
            </tr>
          </tbody>
        </table>
      </div>
        <div v-if="pager" :key="`pager-${gen}`" class="card-footer z-pager">
          <span class="z-pager-sum"><span class="z-ps-ico" aria-hidden="true"><i class="ti ti-stack-2"></i></span><span class="z-ps-body"><span class="z-ps-txt"><b>{{ fmt(pager.pFrom) }}–{{ fmt(pager.pTo) }}</b><span> / {{ tn('{n} entry', '{n} entries', R.total) }}</span></span><span class="z-ps-bar" aria-hidden="true" :style="pager.bar"><i></i></span></span></span>
          <ul class="pagination m-0">
            <li :class="['page-item z-pg-end', pager.cur === 1 && 'disabled']"><a class="page-link" :href="qs({ page: 1 })" :title="t('First page')" :aria-label="t('First page')"><i class="ti ti-chevrons-left"></i></a></li>
            <li :class="['page-item', pager.cur === 1 && 'disabled']"><a class="page-link" :href="qs({ page: pager.cur - 1 })" :aria-label="t('Previous')"><i class="ti ti-chevron-left"></i></a></li>
            <template v-for="(i, k) in pager.shown" :key="i"><li v-if="k && i - pager.shown[k - 1] > 1" class="page-item disabled"><span class="page-link">…</span></li><li :class="['page-item', i === pager.cur && 'active']"><a class="page-link" :href="qs({ page: i })" :aria-current="i === pager.cur ? 'page' : undefined">{{ fmt(i) }}<span v-if="i === pager.cur" class="z-pg-of"> / {{ fmt(pages) }}</span></a></li></template>
            <li :class="['page-item', pager.cur === pages && 'disabled']"><a class="page-link" :href="qs({ page: pager.cur + 1 })" :aria-label="t('Next')"><i class="ti ti-chevron-right"></i></a></li>
            <li :class="['page-item z-pg-end', pager.cur === pages && 'disabled']"><a class="page-link" :href="qs({ page: pages })" :title="t('Last page')" :aria-label="t('Last page')"><i class="ti ti-chevrons-right"></i></a></li>
          </ul>
        </div>
    </template>
  </div>
  </template>
</div>
<dialog v-if="d && quickHere" ref="qlookEl" class="z-qlook" data-qlook :data-bulk="`${apiBase}/review/bulk`">
  <div class="z-qlook-head"><b data-qlook-title></b><a data-qlook-open target="_blank" rel="noopener" :title="t('Open on the wiki')" :aria-label="t('Open on the wiki')"><i class="ti ti-world"></i></a><button type="button" class="btn-close ms-auto" data-qlook-close :aria-label="t('Close')"></button></div>
  <iframe data-qlook-frame :title="t('Preview')" sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"></iframe>
  <div class="z-qlook-foot">
    <input class="form-control form-control-sm" data-qlook-reason :placeholder="t('Reason (optional)')" :aria-label="t('Reason')">
    <button type="button" class="btn btn-success btn-icon" data-qlook-do="accept" :title="`${t('Accept')} (a)`" :aria-label="t('Accept')"><i class="ti ti-check"></i></button>
    <button type="button" class="btn btn-outline-danger btn-icon" data-qlook-do="reject" :title="`${t('Reject')} (r)`" :aria-label="t('Reject')"><i class="ti ti-x"></i></button>
    <button type="button" class="btn btn-icon" data-qlook-next :title="`${t('Next')} (n)`" :aria-label="t('Next')"><i class="ti ti-player-skip-forward"></i></button>
  </div>
</dialog>
</div>
</template>
