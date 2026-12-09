<!-- The dashboard:
     hello and numbers, my progress, what's waiting, my events, my entries, deadlines and the rest at the side.
     Actions (approve, withdraw, my goal) and the entry filters work in place; the data is read again quietly. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { can, shell, text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { sayReply } from '@/components/event/orgPost';
import SpotArt from '@/components/SpotArt.vue';
import AccountHeader from './AccountHeader.vue';
import { toLogin } from './signIn';

const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number, v?: Record<string, unknown>) => text.value.tn(one, other, n, v);
const fmt = (n: unknown) => text.value.formatNumber(n);
const fd = (d: unknown, tz?: string | null) => text.value.formatDate(d, tz || undefined);
const fdt = (d: unknown, tz?: string | null) => text.value.formatDateTime(d, tz || undefined);
const D = shallowRef<Record<string, any> | null>(null);
setTitle('Dashboard — Zury');

async function load() {
  const q = new URLSearchParams();
  for (const k of ['status', 'event', 'q', 'sort']) if (route.query[k]) q.set(k, String(route.query[k]));
  try {
    D.value = await api(`/api/dashboard${q.toString() ? `?${q}` : ''}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) toLogin(); else throw e;
  }
}
watch(() => route.query, () => { if (route.path === '/dashboard') load(); }, { immediate: true });

const wiki = (w: string | null | undefined) => (w && D.value?.wikiNames?.[w]) || w || '';
const numbers = computed(() => (D.value ? [
  ['calendar-event', D.value.myEventsCount, t('My events'), '/dashboard'],
  ['briefcase', D.value.organizing, t('Organizing'), '/dashboard'],
  ['grid-scan', D.value.juryCount, t('Reviewing'), '/review'],
  ['files', D.value.submissionCount, t('Submissions'), '#mine'],
] as [string, number, string, string][] : []));

// ---- My entries (dashMine)
const qs = (extra: Record<string, string | null>) => {
  const f = D.value!.filters;
  const p = new URLSearchParams();
  if (f.status) p.set('status', f.status);
  if (f.contestId) p.set('event', String(f.contestId));
  if (f.q) p.set('q', f.q);
  if (f.sort !== 'newest') p.set('sort', f.sort);
  Object.entries(extra).forEach(([k, v]) => (v === null ? p.delete(k) : p.set(k, v)));
  const str = p.toString();
  return str ? '?' + str : '?';
};
function goQs(href: string) { router.push(`/dashboard${href === '?' ? '' : href}`); }
const mineCards = computed(() => {
  const m = D.value?.mine;
  if (!m) return [];
  const waiting = ['pending', 'validated', 'under_review', 'appealed'].reduce((n, k) => n + (m.counts[k] || 0), 0);
  return [[t('Entries'), m.total, 'files', 'primary', ''], [t('Approved'), m.counts.approved || 0, 'circle-check', 'green', 'approved'], [t('Waiting'), waiting, 'hourglass', 'yellow', ''], [t('Rejected'), m.counts.rejected || 0, 'circle-x', 'red', 'rejected'], [t('Words accepted'), m.approvedWords, 'align-justified', 'purple', '']] as [string, number, string, string, string][];
});
const groups = computed(() => {
  const out: any[] = [];
  for (const s of D.value?.mine.items || []) {
    let g = out.find((x) => x.contest.id === s.contestId);
    if (!g) out.push((g = { contest: s.contest, items: [], words: 0, approvedWords: 0, approved: 0, pending: 0, rejected: 0 }));
    g.items.push(s);
    if (s.status === 'withdrawn') continue;
    g.words += s.wordCount || 0;
    const grp = s.status === 'approved' ? 'approved' : ['rejected', 'disqualified', 'invalid'].includes(s.status) ? 'rejected' : 'pending';
    g[grp] += 1;
    if (grp === 'approved') g.approvedWords += s.wordCount || 0;
  }
  // Events already in "My events" are left out of the plain list; a filter (a status
  // tile, an event, a search) shows every entry it finds.
  if (route.query.status || route.query.event || route.query.q) return out;
  const except = (D.value?.running || []).map((r: any) => r.contest.id);
  return out.filter((g) => !except.includes(g.contest.id));
});
const myN = computed(() => {
  const out: Record<number, { n: number; ok: number; wait: number }> = {};
  for (const x of D.value?.mine.items || []) {
    const m = out[x.contestId] || (out[x.contestId] = { n: 0, ok: 0, wait: 0 });
    if (x.status === 'withdrawn') continue;
    m.n += 1;
    if (x.status === 'approved') m.ok += 1;
    else if (!['rejected', 'disqualified', 'invalid'].includes(x.status)) m.wait += 1;
  }
  return out;
});
const SUB: Record<string, [string, string]> = { pending: ['Pending', 'yellow'], validated: ['Pending', 'yellow'], invalid: ['Pending', 'yellow'], under_review: ['Pending', 'yellow'], appealed: ['Pending', 'yellow'], approved: ['Accepted', 'green'], rejected: ['Not accepted', 'red'], disqualified: ['Not accepted', 'red'], withdrawn: ['Withdrawn', 'secondary'] };
const ST: Record<string, [string, string]> = { draft: ['Draft', 'secondary'], published: ['Published', 'info'], upcoming: ['Upcoming', 'info'], active: ['Active', 'success'], submission_closed: ['Submission closed', 'warning'], under_review: ['Under review', 'warning'], completed: ['Completed', 'secondary'], archived: ['Archived', 'light'], paused: ['Paused', 'secondary'], cancelled: ['Cancelled', 'danger'] };
const st = (s: string) => ST[s] || [s, 'secondary'];

// ---- My events
const TAGS: [string, string, string][] = [['live', 'player-play', 'Running'], ['review', 'grid-scan', 'Review left'], ['results', 'trophy', 'Results not published'], ['archive', 'archive', 'Not archived'], ['draft', 'pencil', 'Draft']];
const ROLE: Record<string, string> = { organizer: 'briefcase', jury: 'gavel', participant: 'user' };
const nOf = (k: string) => (D.value?.running || []).filter((r: any) => r.tags.includes(k)).length;

// ---- Approvals
const approvalRows = computed(() => {
  const a = D.value?.approvals;
  if (!a || !a.total) return [];
  const who = a.who || {};
  return [
    ...a.events.map((x: any) => ['event', x, x.path || `/contest/${x.id}`, x.title, (who[x.createdById] ? who[x.createdById].username + ' · ' : '') + wiki(x.primaryWiki)]),
    ...a.series.map((x: any) => ['series', x, '/' + x.slug, x.title, t('Series')]),
    ...a.editions.map((x: any) => ['edition', x, '/series/' + x.series.slug + '/' + x.slug, x.series.title + ' · ' + x.title, t('Edition')]),
  ];
});

// ---- Actions, in place
async function send(url: string, body: Record<string, unknown>) {
  const r = await api(url, { method: 'POST', body }).catch((e) => ({ ok: false, danger: e instanceof Error ? e.message : String(e) }));
  sayReply(r);
  await load();
}
const approve = (kind: string, id: number, action: string) => send(`/api/approvals/${kind}/${id}/${action}`, { back: '/dashboard' });
const withdraw = (cid: number, sid: number) => send(`/api/events/${cid}/submissions/${sid}/withdraw`, {});
async function saveGoal(e: SubmitEvent) {
  const form = e.target as HTMLFormElement;
  const fdx = new FormData(form);
  const body: Record<string, unknown> = Object.fromEntries(fdx.entries());
  const by = e.submitter as HTMLButtonElement | null;
  if (by && by.name) body[by.name] = by.value;
  await api('/api/account/goal', { method: 'POST', body });
  await load();
  document.getElementById('goal-form')?.classList.remove('show');
}

// ---- Side parts
const KIND: Record<string, [string, string, string]> = { submit: ['file-upload', 'Submit by', 'blue'], review: ['grid-scan', 'Review by', 'purple'], appeal: ['scale', 'Appeal by', 'orange'] };
const PER: Record<string, string> = { year: 'This year', month: 'This month', all: 'In all' };
const goalLines = computed(() => {
  const G = D.value?.goal;
  if (!G) return [];
  return ([['words', 'gotWords', 'Words', 'file-text'], ['articles', 'gotArticles', 'Articles', 'files']] as [string, string, string, string][])
    .filter(([k]) => G[k]).map(([k, got, label, icon]) => ({ k, got: G[got], of: G[k], label, icon, pct: Math.min(100, Math.round((G[got] / G[k]) * 100)) }));
});
const lv = (n: number) => (n === 0 ? 0 : n < 2 ? 1 : n < 5 ? 2 : n < 10 ? 3 : 4);
const certKind: Record<string, [string, string, string]> = { p: ['', 'award', 'Participant'], j: ['?as=reviewer', 'gavel', 'Reviewer'], o: ['?as=organizer', 'flag', 'Organizer'], s: ['', 'school', 'Sessions'] };
const certHref = (c: any) => (c.kind === 's' ? `${c.contest.path}/sessions/certificate` : `${c.contest.path}/certificate${(certKind[c.kind] || certKind.p)[0]}`);
const daysLeft = (end: unknown) => (end ? Math.ceil((new Date(end as string).getTime() - Date.now()) / 86400000) : null);
const hintLabels = computed(() => JSON.stringify({ norefs: t('No sources'), nocat: t('No categories'), fewlinks: t('Few links to other articles'), lint: t('{n} markup errors'), edit: t('Edit') }));
</script>

<template>
<AccountHeader tab="dashboard">
<template v-if="D">
  <section class="z-hero mb-3">
    <div class="z-hero-text">
      <h1 class="z-hero-hello">{{ t('Welcome back, {name}', { name: shell.user?.username }) }}</h1>
      <div class="z-hero-figs">
        <a v-for="[icon, n, label, href] in numbers.filter(([icon, n]) => n && icon !== 'files')" :key="icon" :href="href" :title="label"><i :class="`ti ti-${icon}`"></i><b>{{ fmt(n) }}</b><span>{{ label }}</span></a>
      </div>
      <div class="z-hero-acts">
        <a v-if="can('createEvent')" class="btn btn-primary" href="/create/event"><i class="ti ti-plus me-1"></i>{{ t('New event') }}</a>
        <a class="btn" href="/events/active"><i class="ti ti-search me-1"></i>{{ t('Find an event') }}</a>
      </div>
    </div>
    <svg class="z-hero-art" viewBox="0 0 480 220" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
      <path d="M40 170 C 110 120, 150 200, 230 150 S 360 70, 440 110" fill="none" stroke="#3366cc" stroke-opacity=".25" stroke-width="2" stroke-dasharray="4 7"/>
      <g transform="translate(250 104)">
        <circle r="66" fill="#3366cc" fill-opacity=".07" stroke="#3366cc" stroke-width="2.5"/>
        <ellipse rx="28" ry="66" fill="none" stroke="#3366cc" stroke-opacity=".55" stroke-width="2"/>
        <ellipse rx="54" ry="66" fill="none" stroke="#3366cc" stroke-opacity=".3" stroke-width="1.6"/>
        <path d="M-66 0 H66 M-58 -32 H58 M-58 32 H58" stroke="#3366cc" stroke-opacity=".4" stroke-width="1.6"/>
        <circle cx="-20" cy="-22" r="5" fill="#3366cc"/><circle cx="26" cy="14" r="5" fill="#14a073"/><circle cx="-8" cy="38" r="4" fill="#f59f00"/>
        <path d="M-20 -22 L26 14 L-8 38" fill="none" stroke="#3366cc" stroke-width="1.6" stroke-opacity=".7"/>
      </g>
      <g transform="translate(78 40) rotate(-6)">
        <rect width="104" height="74" rx="12" fill="#fff" stroke="#3366cc" stroke-width="2"/>
        <rect x="14" y="16" width="56" height="7" rx="3.5" fill="#3366cc" fill-opacity=".8"/>
        <rect x="14" y="31" width="76" height="5" rx="2.5" fill="#3366cc" fill-opacity=".22"/>
        <rect x="14" y="43" width="64" height="5" rx="2.5" fill="#3366cc" fill-opacity=".22"/>
        <circle cx="88" cy="58" r="14" fill="#14a073"/><path d="M81 58 l5 5 l9 -10" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
      <g transform="translate(52 128) rotate(4)">
        <rect width="92" height="64" rx="10" fill="#fff" stroke="#3366cc" stroke-width="2"/>
        <path d="M10 54 L34 30 L50 44 L62 34 L82 54 Z" fill="#3366cc" fill-opacity=".18" stroke="#3366cc" stroke-width="1.6" stroke-linejoin="round"/>
        <circle cx="68" cy="18" r="7" fill="#f59f00" fill-opacity=".85"/>
      </g>
      <g transform="translate(376 26)">
        <path d="M14 4 H50 V24 a18 18 0 0 1 -36 0 Z" fill="#f59f00" fill-opacity=".9" stroke="#c77700" stroke-width="2" stroke-linejoin="round"/>
        <path d="M14 10 H4 a10 10 0 0 0 10 14 M50 10 H60 a10 10 0 0 1 -10 14" fill="none" stroke="#c77700" stroke-width="2"/>
        <rect x="26" y="42" width="12" height="10" fill="#c77700"/><rect x="18" y="52" width="28" height="7" rx="3" fill="#c77700"/>
      </g>
      <g transform="translate(360 128)">
        <rect width="96" height="70" rx="12" fill="#fff" stroke="#3366cc" stroke-width="2"/>
        <rect x="16" y="38" width="12" height="20" rx="3" fill="#3366cc" fill-opacity=".35"/>
        <rect x="34" y="26" width="12" height="32" rx="3" fill="#3366cc" fill-opacity=".6"/>
        <rect x="52" y="16" width="12" height="42" rx="3" fill="#3366cc"/>
        <rect x="70" y="30" width="12" height="28" rx="3" fill="#14a073"/>
      </g>
      <g fill="#3366cc"><path d="M330 30 l3 8 l8 3 l-8 3 l-3 8 l-3 -8 l-8 -3 l8 -3 Z" fill-opacity=".7"/><circle cx="196" cy="24" r="3" fill-opacity=".5"/><circle cx="460" cy="96" r="3" fill-opacity=".5"/><circle cx="168" cy="196" r="4" fill="#14a073" fill-opacity=".6"/></g>
    </svg>
  </section>

  <div class="z-dash-sep"><span class="z-dash-sep-ic"><i class="ti ti-chart-line"></i></span><span class="z-dash-sep-t">{{ t('My progress') }}</span></div>
  <div v-if="D.mine.total" class="row row-cards mb-3 z-mine-stats">
    <div v-for="[label, value, icon, color, s] in mineCards" :key="label" class="col-6 col-sm-4">
      <a class="card card-sm card-link text-reset" :href="s ? qs({ status: s }) : qs({ status: null })" @click.prevent="goQs(s ? qs({ status: s }) : qs({ status: null }))"><div class="card-body d-flex align-items-center">
        <span :class="`avatar bg-${color}-lt me-3`"><i :class="`ti ti-${icon}`"></i></span>
        <div class="min-w-0"><div class="h3 m-0">{{ fmt(value) }}</div><div class="text-secondary small text-truncate">{{ label }}</div></div>
      </div></a>
    </div>
  </div>
  <div class="z-dash-trio">
    <div v-if="D.myNumbers.rate != null || D.myNumbers.ranks.length" class="card mb-3 z-mynum">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-chart-donut-3 me-2 text-green"></i>{{ t('My numbers') }}</h3></div>
      <div class="card-body">
        <div v-if="D.myNumbers.rate != null" class="z-mynum-rate">
          <span class="z-ring" :style="`--p: ${D.myNumbers.rate}`" role="img" :aria-label="`${D.myNumbers.rate}%`"><b>{{ fmt(D.myNumbers.rate) }}%</b></span>
          <div><div class="fw-medium">{{ t('Acceptance rate') }}</div><div class="small text-secondary"><i class="ti ti-circle-check text-green"></i> {{ fmt(D.myNumbers.accepted) }} · <i class="ti ti-circle-x text-red"></i> {{ fmt(D.myNumbers.rejected) }}</div></div>
        </div>
        <div v-if="D.myNumbers.ranks.length" class="z-mynum-ranks">
          <a v-for="r in D.myNumbers.ranks" :key="r.contest.id" class="z-mynum-rank" :href="`${r.contest.path}/results`">
            <span :class="`z-medal is-${r.place <= 3 ? r.place : 'x'}`">{{ fmt(r.place) }}</span>
            <span class="min-w-0 flex-fill"><span class="d-block text-truncate">{{ r.contest.title }}</span><span class="small text-secondary">{{ t('Place {a} of {b}', { a: fmt(r.place), b: fmt(r.of) }) }} · {{ t('{n} words', { n: fmt(r.words) }) }}</span></span>
          </a>
        </div>
      </div>
    </div><div v-if="D.streak.active" class="card mb-3 z-streak">
      <div class="card-body">
        <div class="z-streak-top">
          <span :class="`z-streak-fire${D.streak.current ? ' is-on' : ''}`"><i class="ti ti-flame"></i></span>
          <div class="flex-fill"><div class="h2 m-0">{{ tn('{n} day', '{n} days', D.streak.current) }}</div><div class="small text-secondary">{{ t('In a row') }} · {{ t('Best: {n}', { n: fmt(D.streak.best) }) }}</div></div>
          <div class="text-end small text-secondary"><b class="d-block text-body">{{ fmt(D.streak.active) }}</b>{{ t('active days') }}</div>
        </div>
        <div class="z-heat" role="img" :aria-label="t('Activity, last 12 weeks')"><i v-for="c in D.streak.cells" :key="c.day" :class="`z-lv-${lv(c.n)}`" :title="`${fd(c.day)}: ${fmt(c.n)}`"></i></div>
        <div class="z-heat-key small text-secondary"><span>{{ t('12 weeks ago') }}</span><span class="ms-auto">{{ t('Today') }}</span></div>
      </div>
    </div><div class="card mb-3 z-goal" id="my-goal">
      <div class="card-body">
        <div class="d-flex align-items-center gap-2 mb-2">
          <span class="z-goal-ic"><i class="ti ti-target-arrow"></i></span>
          <div class="flex-fill"><b>{{ t('My goal') }}</b><div v-if="D.goal" class="small text-secondary">{{ t(PER[D.goal.period] || 'This year') }}</div></div>
          <button class="btn btn-sm btn-ghost-secondary btn-icon" type="button" data-bs-toggle="collapse" data-bs-target="#goal-form" :title="D.goal ? t('Change') : t('Set a goal')" :aria-label="D.goal ? t('Change') : t('Set a goal')"><i :class="`ti ti-${D.goal ? 'pencil' : 'plus'}`"></i></button>
        </div>
        <template v-if="D.goal">
          <div v-for="g in goalLines" :key="g.k" class="z-goal-line">
            <div class="d-flex align-items-baseline gap-1 small"><i :class="`ti ti-${g.icon} text-secondary`"></i><span class="text-secondary">{{ t(g.label) }}</span><b class="ms-auto">{{ fmt(g.got) }}</b><span class="text-secondary">/ {{ fmt(g.of) }}</span></div>
            <div :class="`z-goal-bar${g.pct >= 100 ? ' is-done' : ''}`"><i :style="`width: ${g.pct}%`"></i><s v-if="D.goal.pace != null && g.pct < 100" :style="`left: ${Math.round(D.goal.pace * 100)}%`" :title="t('Where an even pace would be today')"></s></div>
          </div>
        </template>
        <p v-else class="small text-secondary mb-0">{{ t('Words, articles or both: set your own target.') }}</p>
        <form method="post" action="/account/goal" class="collapse z-goal-form" id="goal-form" @submit.prevent="saveGoal($event as SubmitEvent)">
          <div class="d-flex gap-2 mt-2">
            <label class="flex-fill"><span class="small text-secondary">{{ t('Words') }}</span><input class="form-control form-control-sm" name="words" inputmode="numeric" :value="D.goal && D.goal.words ? D.goal.words : ''" placeholder="10000"></label>
            <label class="flex-fill"><span class="small text-secondary">{{ t('Articles') }}</span><input class="form-control form-control-sm" name="articles" inputmode="numeric" :value="D.goal && D.goal.articles ? D.goal.articles : ''" placeholder="20"></label>
          </div>
          <div class="d-flex gap-2 mt-2">
            <select class="form-select form-select-sm" name="period" :aria-label="t('When')"><option v-for="(l, k) in PER" :key="k" :value="k" :selected="(D.goal ? D.goal.period : 'year') === k">{{ t(l) }}</option></select>
            <button class="btn btn-sm btn-primary" type="submit"><i class="ti ti-check"></i></button>
            <button v-if="D.goal" class="btn btn-sm btn-ghost-danger" type="submit" name="clear" value="1" :title="t('Remove')" :aria-label="t('Remove')"><i class="ti ti-trash"></i></button>
          </div>
        </form>
      </div>
    </div>
  </div>
  <div class="z-glance">
    <div class="card"><div class="card-header"><h3 class="card-title"><i class="ti ti-hourglass me-2 text-warning"></i>{{ t('Waiting') }}<template v-if="D.glance.myWaiting.length"> <span class="badge bg-yellow-lt ms-2">{{ fmt(D.glance.myWaiting.length) }}</span></template></h3></div>
      <div v-if="!D.glance.myWaiting.length" class="card-body text-secondary small">{{ t('Nothing waiting.') }}</div><div v-else class="list-group list-group-flush" data-clip="5" :data-clip-label="t('Show {n} more')"><a v-for="s in D.glance.myWaiting" :key="s.id" class="list-group-item list-group-item-action" :href="`${s.contest.path}/submissions/${s.id}`"><div class="text-truncate">{{ s.title }}</div><small class="text-secondary text-truncate d-block">{{ s.contest.title }}</small></a></div></div>
    <div class="card"><div class="card-header"><h3 class="card-title"><i class="ti ti-x me-2 text-danger"></i>{{ t('Not accepted') }}<template v-if="D.glance.myRejected.length"> <span class="badge bg-red-lt ms-2">{{ fmt(D.glance.myRejected.length) }}</span></template></h3></div>
      <div v-if="!D.glance.myRejected.length" class="card-body text-secondary small">{{ t('None.') }}</div><div v-else class="list-group list-group-flush" data-clip="5" :data-clip-label="t('Show {n} more')"><a v-for="s in D.glance.myRejected" :key="s.id" class="list-group-item list-group-item-action" :href="`${s.contest.path}/submissions/${s.id}`"><div class="text-truncate">{{ s.title }}</div><small class="text-secondary text-truncate d-block">{{ s.contest.title }}</small></a></div></div>
  </div>

  <div class="z-dash-sep"><span class="z-dash-sep-ic"><i class="ti ti-checklist"></i></span><span class="z-dash-sep-t">{{ t('Things to do') }}</span></div>
  <div class="row row-cards">
    <div class="col-lg-8">
      <div v-if="approvalRows.length" id="approvals">
        <div class="card mb-3">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-shield-check me-2 text-warning"></i>{{ t('Waiting for approval') }} <span class="badge bg-yellow-lt ms-1">{{ fmt(D.approvals.total) }}</span></h3></div>
          <div class="list-group list-group-flush">
            <div v-for="[kind, x, href, title, sub] in approvalRows" :key="`${kind}${x.id}`" class="list-group-item d-flex flex-wrap align-items-center gap-2">
              <a class="fw-medium" :href="href">{{ title }}</a><span class="text-secondary small">{{ sub }}</span>
              <span class="ms-auto d-flex gap-1">
                <form method="post" :action="`/approvals/${kind}/${x.id}/approve`" @submit.prevent="approve(kind, x.id, 'approve')"><button class="btn btn-sm btn-success" type="submit"><i class="ti ti-check me-1"></i>{{ t('Approve') }}</button></form>
                <form method="post" :action="`/approvals/${kind}/${x.id}/reject`" @submit.prevent="approve(kind, x.id, 'reject')"><button class="btn btn-sm btn-ghost-danger" type="submit">{{ t('Reject') }}</button></form>
              </span>
            </div>
          </div>
        </div>
      </div>
      <div v-if="D.ready.length" class="card mb-3 z-ready" data-ready :data-none="t('Nothing new to submit.')" :data-submit="t('Submit')">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-file-upload me-2 text-primary"></i>{{ t('Ready to submit') }}</h3><span class="badge bg-blue-lt ms-auto" data-ready-count hidden></span></div>
        <div class="list-group list-group-flush">
          <div v-for="r in D.ready" :key="r.contest.id" class="z-ready-ev" :data-ready-src="r.src" :data-ready-path="r.contest.path">
            <div class="z-ready-head"><a :href="`${r.contest.path}/submit`" class="text-truncate">{{ r.contest.title }}</a><span class="z-ready-n text-secondary small" data-ready-n><span class="spinner-border spinner-border-sm"></span></span></div>
            <div class="z-ready-list" data-ready-list></div>
          </div>
        </div>
      </div>
      <div v-if="D.running.length" class="card mb-3" id="my-events">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-event me-2 text-primary"></i>{{ t('My events') }}</h3><span class="badge bg-blue-lt ms-auto">{{ fmt(D.running.length) }}</span></div>
        <div class="card-body border-bottom py-2"><nav class="z-msg-chips z-src-chips" data-chip-filter="#my-events tbody" :aria-label="t('Show')">
          <button type="button" class="is-on" data-chip="all"><i class="ti ti-list"></i>{{ t('All') }}<b>{{ fmt(D.running.length) }}</b></button>
          <template v-for="[k, icon, label] in TAGS" :key="k"><button v-if="nOf(k)" type="button" :data-chip="k"><i :class="`ti ti-${icon}`"></i>{{ t(label) }}<b>{{ fmt(nOf(k)) }}</b></button></template>
        </nav></div>
        <div class="table-responsive"><table class="table table-vcenter card-table z-prof-table" data-sortable>
          <thead><tr><th>{{ t('Event') }}</th><th data-ic="-">{{ t('Status') }}</th><th class="text-end" data-ic="-">{{ t('New today') }}</th><th class="text-end" data-ic="-">{{ t('Waiting for review') }}</th><th class="text-end" data-ic="-">{{ t('Participants') }}</th><th class="text-end" data-ic="-">{{ t('My entries') }}</th></tr></thead>
          <tbody data-clip="8" :data-clip-label="t('Show {n} more')"><tr v-for="r in D.running" :key="r.contest.id" :data-chips="r.tags.join(' ')">
            <td class="z-pt-title" :data-v="r.contest.title"><a class="fw-medium" :href="r.contest.path">{{ r.contest.title }}</a><div class="text-secondary small text-truncate"><template v-for="x in r.roles" :key="x"><i v-if="ROLE[x]" :class="`ti ti-${ROLE[x]} me-1`" :title="t(x === 'organizer' ? 'Organizer' : x === 'jury' ? 'Jury' : 'Participant')"></i></template>{{ wiki(r.contest.primaryWiki) }}<template v-if="r.tags.includes('results')"> · <span class="text-orange">{{ t('Results not published') }}</span></template></div></td>
            <td class="z-pt-status" :data-v="r.contest.status"><span :class="`badge bg-${st(r.contest.status)[1]}-lt`">{{ t(st(r.contest.status)[0]) }}</span></td>
            <td class="z-pt-n text-end" :data-v="r.today"><i class="ti ti-file-plus"></i>{{ r.today ? '+' + fmt(r.today) : fmt(0) }}</td>
            <td class="z-pt-n text-end" :data-v="r.waiting"><a v-if="r.waiting && r.roles.some((x: string) => x !== 'participant')" class="badge bg-yellow-lt" :href="`${r.contest.path}/review`"><i class="ti ti-grid-scan me-1"></i>{{ fmt(r.waiting) }}</a><template v-else><i class="ti ti-grid-scan"></i>{{ fmt(r.waiting) }}</template></td>
            <td class="z-pt-n text-end" :data-v="r.people"><i class="ti ti-users"></i>{{ fmt(r.people) }}</td>
            <td class="z-pt-n text-end" :data-v="myN[r.contest.id] ? myN[r.contest.id].n : 0"><a v-if="myN[r.contest.id]" class="z-my-n" :href="`${r.contest.path}/submissions?mine=1`" :title="`${t('My entries')}: ${t('Accepted')} ${fmt(myN[r.contest.id].ok)} · ${t('Waiting')} ${fmt(myN[r.contest.id].wait)}`"><i class="ti ti-files"></i>{{ fmt(myN[r.contest.id].n) }}<span v-if="myN[r.contest.id].ok" class="text-green"><i class="ti ti-check"></i>{{ fmt(myN[r.contest.id].ok) }}</span></a></td>
          </tr></tbody>
        </table></div>
      </div>
      <section id="mine">
        <div v-if="!D.mine.total" class="card">
          <div class="empty">
            <div class="empty-img"><SpotArt kind="list" /></div>
            <p class="empty-title">{{ t("No submissions yet") }}</p>
            <p class="empty-subtitle text-secondary">{{ t("Find an active event and submit your first entry.") }}</p>
            <div class="empty-action"><a href="/events/active" class="btn btn-primary">{{ t("Active events") }}</a></div>
          </div>
        </div>
        <div v-else>
          <div v-if="!groups.length && (!D.mine.items.length || route.query.status || route.query.event || route.query.q)" class="card"><div class="card-body text-secondary">{{ t('Nothing matches these filters') }}</div></div>
          <div v-for="g in groups" :key="g.contest.id" class="card mb-3">
            <div class="card-header flex-wrap gap-2">
              <div class="min-w-0 me-auto">
                <h3 class="card-title text-truncate"><a :href="g.contest.path" class="text-reset">{{ g.contest.title }}</a> <span :class="`badge bg-${st(g.contest.status)[1]}-lt ms-1`">{{ t(st(g.contest.status)[0]) }}</span></h3>
                <div class="d-flex flex-wrap gap-1 mt-1 small">
                  <span class="badge bg-green-lt">{{ t('Accepted') }} {{ fmt(g.approved) }}</span>
                  <span class="badge bg-yellow-lt">{{ t('Pending') }} {{ fmt(g.pending) }}</span>
                  <span class="badge bg-red-lt">{{ t('Not accepted') }} {{ fmt(g.rejected) }}</span>
                  <span v-if="g.contest.words && g.words" class="badge bg-secondary-lt">{{ t('{n} words', { n: fmt(g.words) }) }} · {{ t('{n} accepted', { n: fmt(g.approvedWords) }) }}</span>
                </div>
              </div>
              <a class="btn btn-sm" :href="`${g.contest.path}/submissions?mine=1`">{{ t('In the event') }}</a>
              <a v-if="g.contest.status === 'active' && !g.contest.organizersOnly" class="btn btn-sm btn-primary" :href="`${g.contest.path}/submit`"><i class="ti ti-upload me-1"></i>{{ t('Submit entries') }}</a>
            </div>
            <div class="table-responsive">
              <table class="table table-vcenter card-table z-mine-table">
                <thead><tr><th>{{ t('Entry') }}</th><th>{{ t('Status') }}</th><th v-if="g.contest.words" class="text-end">{{ t('Words') }}</th><th>{{ t('Submitted') }}</th><th class="w-1"><span class="visually-hidden">{{ t('Actions') }}</span></th></tr></thead>
                <tbody data-clip="5" :data-clip-label="t('Show {n} more')">
                  <tr v-for="s in g.items" :key="s.id">
                    <td class="min-w-0 z-m-title"><a :href="s.url" target="_blank" rel="noopener">{{ s.title }}</a>
                      <template v-if="['approved', 'rejected', 'disqualified'].includes(s.status)"><div v-for="(rv, i) in s.reviews" :key="i" class="z-review-note small mt-1"><i class="ti ti-message-2 me-1 text-secondary"></i>{{ rv.comment }}</div></template></td>
                    <td class="z-m-status"><span :class="`badge bg-${(SUB[s.status] || [s.status, 'secondary'])[1]}-lt`">{{ t((SUB[s.status] || [s.status])[0]) }}</span></td>
                    <td v-if="g.contest.words" class="text-end z-m-words">{{ s.wordCount != null ? fmt(s.wordCount) : '—' }}</td>
                    <td class="text-secondary text-nowrap z-m-date">{{ fd(s.submittedAt) }}</td>
                    <td class="z-m-act">
                      <div class="z-row-actions">
                        <a class="btn btn-sm btn-ghost-secondary btn-icon" :href="s.url" target="_blank" rel="noopener" :title="t('Open on wiki')" :aria-label="t('Open on wiki')"><i class="ti ti-world"></i></a>
                        <form v-if="D.withdrawable.includes(s.status) && !['completed', 'archived', 'cancelled'].includes(g.contest.status)" method="post" :action="`${g.contest.path}/submissions/${s.id}/withdraw`" :data-confirm="t('Withdraw this entry?')" @submit.prevent="withdraw(g.contest.id, s.id)">
                          <button class="btn btn-sm btn-ghost-danger btn-icon" type="submit" :title="t('Withdraw')" :aria-label="t('Withdraw')"><i class="ti ti-arrow-back-up"></i></button>
                        </form>
                      </div>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </div>

    <div class="col-lg-4">
      <div v-if="D.countdowns.length" class="card mb-3 z-cdown">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-hourglass-low me-2 text-orange"></i>{{ t('Deadlines') }}</h3></div>
        <div class="list-group list-group-flush">
          <a v-for="d in D.countdowns" :key="`${d.contest.id}${d.kind}`" :class="`list-group-item list-group-item-action z-cdown-row is-${KIND[d.kind][2]}`" :href="`${d.contest.path}${d.kind === 'review' ? '/review' : d.kind === 'submit' ? '/submit' : '/submissions?mine=1'}`">
            <span class="z-cdown-ic"><i :class="`ti ti-${KIND[d.kind][0]}`"></i></span>
            <span class="min-w-0 flex-fill"><span class="d-block text-truncate fw-medium">{{ d.contest.title }}</span><span class="small text-secondary">{{ t(KIND[d.kind][1]) }} · {{ fdt(d.at, d.contest.timezone) }}</span></span>
            <span class="z-cdown-left" :data-countdown="d.at" :data-d="t('{n}d')" :data-h="t('{n}h')" :data-m="t('{n}m')"></span>
          </a>
        </div>
      </div>
      <div v-if="D.appealable.length" class="card mb-3">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-message-reply me-2 text-orange"></i>{{ t('Your turn') }}</h3><span class="badge bg-orange-lt ms-auto">{{ fmt(D.appealable.length) }}</span></div>
        <div class="list-group list-group-flush">
          <a v-for="s in D.appealable" :key="s.id" class="list-group-item list-group-item-action d-flex align-items-start gap-2" :href="`${s.contest.path}/submissions/${s.id}`">
            <i class="ti ti-scale text-orange mt-1"></i>
            <span class="min-w-0 flex-fill"><span class="d-block text-truncate fw-medium">{{ s.title }}</span>
              <span class="small text-secondary d-block text-truncate">{{ t('Not accepted: you can appeal') }}<template v-if="s.until"> · {{ t('until {date}', { date: fd(s.until) }) }}</template></span>
              <span v-if="s.comment" class="small d-block text-truncate z-reply-quote">“{{ s.comment }}”</span></span>
            <span class="small text-secondary text-nowrap">{{ s.contest.title }}</span>
          </a>
        </div>
      </div>
      <div v-if="D.patrol.length + D.notable.length" class="card mb-3">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-pin me-2 text-orange"></i>{{ t('Noteworthy') }}</h3><span class="badge bg-orange-lt ms-auto">{{ fmt(D.patrol.length + D.notable.length) }}</span></div>
        <div class="list-group list-group-flush z-dash-todo" data-clip="6" :data-clip-label="t('Show {n} more')">
          <a v-for="p in D.patrol" :key="`p${p.contest.id}`" class="list-group-item list-group-item-action" :href="`${p.contest.path}/patrol`"><i class="ti ti-shield-search text-red"></i><span class="text-truncate">{{ p.contest.title }}</span><span class="badge bg-red-lt ms-auto">{{ tn('{n} to look at', '{n} to look at', p.n) }}</span></a>
          <a v-for="(s, i) in D.notable" :key="`n${i}`" class="list-group-item list-group-item-action z-notable" :href="`${s.contest.path}/submissions?q=${encodeURIComponent(s.title)}`">
            <i :class="`ti ti-${s.status === 'approved' ? 'message-circle text-green' : 'circle-x text-red'}`"></i>
            <span class="min-w-0 flex-fill"><span class="d-block text-truncate fw-medium">{{ s.title }}</span><span class="small text-secondary d-block text-truncate">{{ s.status === 'approved' ? t('Accepted, with a comment') : t('Not accepted') }}<template v-if="s.comment">: {{ s.comment }}</template></span></span>
            <span class="small text-secondary text-nowrap ms-2">{{ s.contest.title }}</span>
          </a>
        </div>
      </div>
      <div v-if="D.suggested.length" class="card mb-3">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-sparkles me-2 text-primary"></i>{{ t('Suggested events') }}</h3></div>
        <div class="list-group list-group-flush">
          <a v-for="c in D.suggested" :key="c.id" class="list-group-item list-group-item-action d-flex align-items-center gap-2" :href="c.path">
            <span class="avatar avatar-sm z-pc-tile" :style="`--z-proj: ${c.projColor || '#3366cc'}`"><i :class="`ti ti-${c.projIcon || 'brand-wikipedia'}`"></i></span>
            <span class="flex-fill min-w-0"><span class="d-block text-truncate fw-medium">{{ c.title }}</span><span class="small text-secondary d-block text-truncate">{{ wiki(c.primaryWiki) }}<template v-if="c.status === 'active' && daysLeft(c.endDate) != null && daysLeft(c.endDate)! >= 0"> · {{ tn('{n} day left', '{n} days left', daysLeft(c.endDate)!) }}</template><template v-else-if="c.startDate"> · {{ fd(c.startDate, c.timezone) }}</template></span></span>
          </a>
        </div>
      </div>
      <div class="card mb-3" :data-hints="D.hintsSrc" hidden :data-labels="hintLabels">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-tool me-2 text-teal"></i>{{ t('Worth improving') }}</h3></div>
        <div class="list-group list-group-flush" data-hints-list></div>
      </div>
      <div v-if="D.pendingWikis.length" class="card mb-3">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-clock-hour-4 me-2 text-warning"></i>{{ t('Waiting for approval') }}</h3><span class="badge bg-yellow-lt ms-auto">{{ fmt(D.pendingWikis.length) }}</span></div>
        <div class="list-group list-group-flush">
          <a v-for="w in D.pendingWikis" :key="`${w.contest.id}${w.wiki}`" class="list-group-item list-group-item-action d-flex align-items-center gap-2" :href="`${w.contest.path}/config#wikis`">
            <span class="flex-fill min-w-0 text-truncate">{{ wiki(w.wiki) }} <span class="text-secondary">→ {{ w.contest.title }}</span></span>
            <span class="text-secondary small">{{ fd(w.createdAt) }}</span>
          </a>
        </div>
      </div>
    </div>
  </div>
  <section v-if="D.certificates.length" class="z-certs">
    <div class="z-certs-head"><i class="ti ti-certificate text-yellow"></i><h3 class="m-0">{{ t('Certificates') }}</h3><span class="badge bg-yellow-lt">{{ fmt(D.certificates.length) }}</span></div>
    <div class="z-certs-grid">
      <a v-for="(c, i) in D.certificates" :key="i" class="card card-link z-cert" :href="certHref(c)" target="_blank" rel="noopener">
        <span :class="`z-cert-ic is-${c.kind}`" :title="t((certKind[c.kind] || certKind.p)[2])"><i :class="`ti ti-${(certKind[c.kind] || certKind.p)[1]}`"></i></span>
        <span class="min-w-0 flex-fill"><span class="d-block text-truncate fw-medium" :title="c.contest.title">{{ c.contest.title }}</span><span class="small text-secondary">{{ t((certKind[c.kind] || certKind.p)[2]) }}<template v-if="c.kind === 'p'"> · <i class="ti ti-check"></i> {{ fmt(c.accepted) }}</template><template v-else-if="c.kind === 'j'"> · <i class="ti ti-gavel"></i> {{ fmt(c.reviews) }}</template><template v-else-if="c.kind === 's'"> · {{ fmt(c.sessions) }}</template> · {{ fd(c.issuedAt) }}</span></span>
        <i class="ti ti-download text-secondary"></i>
      </a>
    </div>
  </section>
</template>
</AccountHeader>
</template>
