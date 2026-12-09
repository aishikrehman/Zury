<!-- The public list of events.
     The data is /api/tools/events. Filters, search, the view switch, source
     chips and pages change the list in place, following the address's query. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, shallowRef, computed, watch, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/lib/api';
import { shell, text, can } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import SpotArt from '@/components/SpotArt.vue';
import ContestCard from './ContestCard.vue';

const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: unknown) => text.value.formatNumber(n);
const fd = (d: unknown, tz?: string | null) => text.value.formatDate(d, tz || undefined);

const TYPES: Record<string, string> = {
  photo: 'Photo contest', writing: 'Writing contest', data: 'Data/Lexeme event', audio: 'Audio edit-a-thon', editathon: 'Edit-a-thon', workshop: 'Workshop',
  training: 'Training', photowalk: 'Photowalk', proofread: 'Proofread-a-thon', glam: 'GLAM partnership', digitization: 'Scanning and digitization',
};
const STATUSES: Record<string, { label: string; badge: string }> = {
  draft: { label: 'Draft', badge: 'secondary' }, published: { label: 'Published', badge: 'info' }, upcoming: { label: 'Upcoming', badge: 'info' },
  active: { label: 'Active', badge: 'success' }, submission_closed: { label: 'Submission closed', badge: 'warning' }, under_review: { label: 'Under review', badge: 'warning' },
  completed: { label: 'Completed', badge: 'dark' }, archived: { label: 'Archived', badge: 'light' }, paused: { label: 'Paused', badge: 'secondary' }, cancelled: { label: 'Cancelled', badge: 'danger' },
};
const STATUS_GROUPS: Record<string, string[]> = { active: ['active', 'submission_closed', 'under_review'], upcoming: ['published', 'upcoming'], completed: ['completed', 'archived'] };
const GROUP_LABELS: Record<string, string> = { active: 'Active', upcoming: 'Upcoming', completed: 'Completed' };
// Where the events come from: key, icon (nib: Fountain's pen), label.
const SRC_KINDS: [string, string, string][] = [['all', 'list', 'All'], ['umbrella', 'feather', 'Feather bundle'], ['feather', 'feather', 'Feather'], ['fountain', 'nib', 'Fountain'], ['track', 'radar', 'Tracked'], ['zury', 'sparkles', 'Made in Zury']];

const d = shallowRef<any | null>(null);
const F = computed<any>(() => (d.value ? d.value.filters : { view: 'series', sort: 'newest' }));
const R = computed<any>(() => (d.value ? d.value.result : { items: [], total: 0, page: 1, pages: 1, wikis: [] }));
const wikiName = (db: string) => (d.value && d.value.wikiNames[db]) || db || '';
const base = computed(() => (F.value.group ? `/events/${F.value.group}` : '/events'));
const filtered = computed(() => !!(F.value.type || F.value.wiki || F.value.q || F.value.project || F.value.organizer || F.value.src));
const qText = ref('');
const searchEl = ref<HTMLInputElement | null>(null);

// ---- Addresses within the list (the EJS's qs()).
function qs(extra: Record<string, unknown>): string {
  const f = F.value;
  const p = new URLSearchParams();
  if (f.type) p.set('type', f.type);
  if (f.wiki) p.set('wiki', f.wiki);
  if (f.q) p.set('q', f.q);
  if (f.sort !== 'newest') p.set('sort', f.sort);
  if (f.project) p.set('project', f.project);
  if (f.organizer) p.set('organizer', f.organizer);
  if (f.view !== 'series') p.set('view', f.view);
  if (f.src) p.set('src', f.src);
  Object.entries(extra).forEach(([k, v]) => p.set(k, String(v)));
  const s = p.toString();
  return s ? `?${s}` : '';
}
const seriesHref = computed(() => base.value + qs({ view: 'series' }).replace('view=series', '').replace(/[?&]$/, '').replace('?&', '?'));
const srcHref = (k: string) => base.value + (k === 'all' ? qs({}).replace(/([?&])src=[^&]*&?/, '$1').replace(/[?&]$/, '') : qs({ src: k, page: '' }).replace(/&?page=(&|$)/, '$1').replace(/[?&]$/, ''));
const srcShown = computed(() => (d.value && d.value.srcCounts && Object.keys(d.value.srcCounts).filter((k) => k !== 'all').length > 1 ? SRC_KINDS.filter(([k]) => d.value.srcCounts[k]) : []));

// ---- Loading: the list for the address (the old one turns grey only if the answer takes a moment).
let seq = 0;
async function load() {
  const my = ++seq;
  const main = document.querySelector('main');
  const wait = setTimeout(() => main && main.classList.add('is-loading'), 150);
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(route.query)) if (v != null && v !== '') q.set(k, String(Array.isArray(v) ? v[0] : v));
  if (route.params.group) q.set('group', String(route.params.group));
  try {
    const data = await api(`/api/tools/events?${q.toString()}`);
    if (my !== seq) return;
    d.value = data;
    if (document.activeElement !== searchEl.value) qText.value = data.filters.q || '';
    setTitle(`${data.heading} — Zury`);
  } finally {
    clearTimeout(wait);
    if (main && my === seq) main.classList.remove('is-loading');
  }
}
watch(() => route.fullPath, () => { if (route.path === '/events' || /^\/events\/(active|upcoming|completed)$/.test(route.path)) void load(); }, { immediate: true });

// ---- Filters: the form's fields, without the empty ones (as ui.js's zuryLiveSubmit), in place of the address.
const formEl = ref<HTMLFormElement | null>(null);
function submit() {
  if (!formEl.value) return;
  const p = new URLSearchParams([...new FormData(formEl.value)].filter(([, v]) => v !== '') as [string, string][]);
  const s = p.toString();
  void router.replace(base.value + (s ? `?${s}` : ''));
}
let timer = 0;
function typed() { clearTimeout(timer); timer = window.setTimeout(submit, 400); }
function onSubmit() { clearTimeout(timer); submit(); }
onBeforeUnmount(() => clearTimeout(timer));
// The status choice is an address (data-nav-select): go there without leaving the page.
function navSelect(e: Event) { e.stopPropagation(); const v = (e.target as HTMLSelectElement).value; if (v) void router.push(v); }
// Links that only change the list (pages, the view switch, source chips, reset, "only these") load it in place.
const rootEl = ref<HTMLElement | null>(null);
function onClick(e: MouseEvent) {
  const a = (e.target as Element).closest && (e.target as Element).closest<HTMLAnchorElement>('a[href]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if ((a.target && a.target !== '_self') || a.origin !== location.origin || !/^\/events(\/(active|upcoming|completed))?$/.test(a.pathname)) return;
  e.preventDefault();
  const samePath = a.pathname === location.pathname;
  void router.push(a.pathname + a.search).then(() => {
    const top = rootEl.value ? rootEl.value.getBoundingClientRect().top : 0;
    if (samePath && top < 0) window.scrollBy({ top: top - 70, behavior: 'smooth' });
  });
}

// ---- All events: in sections — running first, then upcoming (cards), then finished (compact rows).
const sectionOf = (c: any) => (STATUS_GROUPS.active.includes(c.status) || c.status === 'paused' ? 'active' : STATUS_GROUPS.upcoming.includes(c.status) || c.status === 'draft' ? 'upcoming' : 'completed');
const sections = computed(() => {
  const defs: [string, string, string, string][] = [['active', t('Running'), 'player-play', t('Join and submit now')], ['upcoming', t('Upcoming'), 'calendar-event', t('Not started yet')], ['completed', t('Finished'), 'flag-check', t('See results and statistics')]];
  return defs.map(([key, label, icon, hint]) => ({ key, label, icon, hint, list: (R.value.items as any[]).filter((c) => sectionOf(c) === key) })).filter((s) => s.list.length);
});
const projOf = (c: any) => c.proj || {};
const rowLogo = (c: any) => c.logoUrl || (c.editionOf && (c.editionOf.logoUrl || (c.editionOf.series && c.editionOf.series.logoUrl))) || (c.series && c.series.logoUrl) || projOf(c).logo;
const wikisLine = (c: any) => (c.wikis && c.wikis.length > 1 ? tn('{n} wiki', '{n} wikis', c.wikis.length) : wikiName(c.primaryWiki));

// Grouped by series (a tree: series → its events, by language); events outside a series last. A series is one
// card holding its events; other events are their own cards beside them.
interface Group { sr: any; ed: any; items: any[] }
function groupsOf(list: any[]): any[] {
  const sOf = (c: any) => (c.editionOf && c.editionOf.series) || c.series || null;
  const groups = new Map<string, Group>();
  const grouped = F.value.view === 'series';
  list.forEach((c) => { const sr = grouped ? sOf(c) : null; const ed = sr && c.editionOf && c.editionOf.slug ? c.editionOf : null; const g = ed ? 'e' + c.editionId : sr ? 's' + sr.slug : '~'; if (!groups.has(g)) groups.set(g, { sr, ed, items: [] }); groups.get(g)!.items.push(c); });
  const ordered = [...groups.values()].sort((x, y) => (x.sr ? 0 : 1) - (y.sr ? 0 : 1) || (x.sr && y.sr ? x.sr.title.localeCompare(y.sr.title) : 0));
  const out: any[] = [];
  for (const g of ordered) {
    g.items.sort((x, y) => String(x.language || x.primaryWiki).localeCompare(String(y.language || y.primaryWiki)));
    if (!g.sr) { g.items.forEach((c) => out.push({ key: 'c' + c.id, card: c })); continue; }
    const wide = g.items.length >= 4;
    if (wide) g.items.sort((x, y) => wikiName(x.primaryWiki).localeCompare(wikiName(y.primaryWiki), 'bn'));
    const eds = [...new Set(g.items.map((c) => c.editionOf && c.editionOf.title).filter(Boolean))] as string[];
    const st0 = g.items.map((c) => c.startDate).filter(Boolean).sort()[0];
    const en0 = g.items.map((c) => c.endDate).filter(Boolean).sort().pop();
    const href = '/' + g.sr.slug + (g.ed ? '/' + g.ed.slug : '');
    const st = ['active', 'published', 'upcoming', 'completed'].find((k) => g.items.some((c) => c.status === k)) || g.items[0].status;
    const nWikis = new Set(g.items.map((c) => c.primaryWiki)).size;
    const desc = (g.ed && g.ed.description) || g.sr.shortDescription || '';
    const ec = (d.value && d.value.entryCounts) || {};
    const sum = g.items.reduce((m, c) => { const n = ec[c.id] || {}; m.e += n.entries || 0; m.a += n.accepted || 0; return m; }, { e: 0, a: 0 });
    const code = shell.lang ? shell.lang.code : 'en';
    const localEv = g.items.find((c) => c.primaryWiki === code + 'wiki');
    const card = { ...g.items[0], description: desc, title: localEv ? localEv.title : g.sr.title + (eds.length === 1 ? ' ' + (text.value.digits(eds[0].replace(g.sr.title, '').trim()) || '') : ''), path: href, logoUrl: g.sr.logoUrl || (g.ed && g.ed.logoUrl) || null, status: st, startDate: st0, endDate: en0, wikis: [], visibility: 'public', _count: null };
    out.push({
      key: 'g' + href, card, sub: nWikis > 1 ? t('Multi-community campaign') : t('Series event'), stats: sum, communityCount: nWikis, langs: [...new Set(g.items.map((c) => c.primaryWiki))],
      localLink: localEv && nWikis > 1 ? { href: localEv.path || `/contest/${localEv.id}`, name: (shell.lang && shell.lang.native) || wikiName(localEv.primaryWiki) } : null,
    });
  }
  return out;
}
const pageList = computed(() => Array.from({ length: R.value.pages }, (_, i) => i + 1));
</script>

<template>
<div v-if="d" ref="rootEl" class="page-body" @click="onClick">
  <div class="container-xl">
    <div class="z-events-head">
      <div>
        <h1 class="page-title m-0">{{ t(d.heading) }}</h1>
        <div class="text-secondary small">{{ tn('{n} event', '{n} events', R.total) }}</div>
      </div>
      <a v-if="can('createEvent')" class="btn btn-primary" href="/create/event"><i class="ti ti-plus me-1"></i>{{ t('Create event') }}</a>
    </div>
    <div class="z-events-toolbar">
      <form ref="formEl" method="get" :action="base" class="z-events-filters" @submit.prevent="onSubmit">
        <input v-if="F.view !== 'series'" type="hidden" name="view" :value="F.view"><input v-if="F.src" type="hidden" name="src" :value="F.src">
        <div class="input-icon z-events-search"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input ref="searchEl" v-model="qText" name="q" type="search" class="form-control form-control-sm" data-live-search enterkeyhint="search" autocomplete="off" :placeholder="t('Title or community')" :aria-label="t('Search events')" @input="typed"></div>
        <div class="z-events-pills">
        <label :class="['z-pill', F.group && 'is-on']" :title="t('Status')"><i class="ti ti-circle-dot" aria-hidden="true"></i><select class="form-select form-select-sm" :aria-label="t('Status')" data-nav-select @change="navSelect">
          <option :value="`/events${qs({})}`" :selected="!F.group">{{ t('All') }}</option>
          <option v-for="g in d.groups" :key="g" :value="`/events/${g}${qs({})}`" :selected="F.group === g">{{ t(GROUP_LABELS[g]) }}</option>
        </select></label>
        <label :class="['z-pill', F.project && 'is-on']" :title="t('Project')"><i class="ti ti-apps" aria-hidden="true"></i><select name="project" class="form-select form-select-sm" :aria-label="t('Project')" data-autosubmit @change="submit">
          <option value="">{{ t('All projects') }}</option>
          <option v-for="[key, label] in d.projects" :key="key" :value="key" :selected="F.project === key">{{ t(label) }}</option>
        </select></label>
        <label :class="['z-pill', F.type && 'is-on']" :title="t('Type')"><i class="ti ti-filter" aria-hidden="true"></i><select name="type" class="form-select form-select-sm" :aria-label="t('Type')" data-autosubmit @change="submit">
          <option value="">{{ t('All types') }}</option>
          <option v-for="[key, label] in d.types" :key="key" :value="key" :selected="F.type === key">{{ t(label) }}</option>
        </select></label>
        <label :class="['z-pill', F.wiki && 'is-on']" :title="t('Wiki')"><i class="ti ti-world" aria-hidden="true"></i><select name="wiki" class="form-select form-select-sm" :aria-label="t('Wiki')" data-autosubmit @change="submit">
          <option value="">{{ t('All wikis') }}</option>
          <option v-for="w in R.wikis" :key="w" :value="w" :selected="F.wiki === w">{{ wikiName(w) }}</option>
        </select></label>
        <label v-if="d.organizerNames.length" :class="['z-pill', F.organizer && 'is-on']" :title="t('Organizers')"><i class="ti ti-users-group" aria-hidden="true"></i><select name="organizer" class="form-select form-select-sm" :aria-label="t('Organizers')" data-autosubmit @change="submit">
          <option value="">{{ t('All organizers') }}</option>
          <option v-for="n in d.organizerNames" :key="n" :value="n" :selected="F.organizer === n">{{ n }}</option>
        </select></label>
        <label :class="['z-pill', F.sort && F.sort !== 'newest' && 'is-on']" :title="t('Sort')"><i class="ti ti-sort-descending" aria-hidden="true"></i><select name="sort" class="form-select form-select-sm" :aria-label="t('Sort')" data-autosubmit @change="submit">
          <option v-for="[key, label] in [['newest', 'Newest first'], ['soonest', 'Oldest first'], ['title', 'Title']]" :key="key" :value="key" :selected="F.sort === key">{{ t(label) }}</option>
        </select></label>
        <a v-if="filtered" class="z-pill is-reset" :href="base" :title="t('Reset')" :aria-label="t('Reset')"><i class="ti ti-x"></i></a>
        </div>
      </form>
      <div class="z-seg" role="group" :aria-label="t('View')">
        <a :class="F.view === 'series' ? 'active' : ''" :href="seriesHref" :title="t('By series')" :aria-label="t('By series')"><i class="ti ti-stack-2"></i></a>
        <a :class="F.view === 'all' ? 'active' : ''" :href="base + qs({ view: 'all' })" :title="t('All')" :aria-label="t('All')"><i class="ti ti-layout-grid"></i></a>
        <a :class="F.view === 'list' ? 'active' : ''" :href="base + qs({ view: 'list' })" :title="t('List')" :aria-label="t('List')"><i class="ti ti-list"></i></a>
      </div>
    </div>
    <nav v-if="srcShown.length" class="z-msg-chips z-src-chips z-ev-src" :aria-label="t('Source')">
      <a v-for="[k, icon, label] in srcShown" :key="k" :class="(F.src || 'all') === k ? 'is-on' : ''" :href="srcHref(k)" :aria-current="(F.src || 'all') === k ? 'true' : undefined"><svg v-if="icon === 'nib'" class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z"/><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z"/><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6"/><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4"/></svg><i v-else :class="`ti ti-${icon}`"></i>{{ t(label) }}<b>{{ fmt(d.srcCounts[k]) }}</b></a>
    </nav>
    <div>
        <div v-if="!R.items.length" class="card">
          <div class="empty">
            <div class="empty-img"><SpotArt kind="contest" /></div>
            <p class="empty-title">{{ t('No events found') }}</p>
            <p class="empty-subtitle text-secondary">{{ t('Try a different search or remove some filters.') }}</p>
            <div class="empty-action"><a href="/events" class="btn btn-primary">{{ t('Show all events') }}</a></div>
          </div>
        </div>
        <template v-else>
          <div v-if="F.view === 'list'" class="card">
            <div class="table-responsive">
              <table class="table table-vcenter card-table z-ev-table">
                <thead><tr><th>{{ t('Event') }}</th><th>{{ t('Type') }}</th><th>{{ t('Dates') }}</th><th class="text-end">{{ t('Participants') }}</th><th>{{ t('Status') }}</th></tr></thead>
                <tbody>
                  <tr v-for="c in R.items" :key="c.id" class="z-proj" :style="`--z-proj: ${projOf(c).color}`">
                    <td>
                      <div class="d-flex align-items-center">
                        <span class="avatar avatar-sm z-ev-logo me-2" :title="projOf(c).label"><img :src="projOf(c).logo" alt="" loading="lazy"></span>
                        <div class="min-w-0"><a :href="c.path || `/contest/${c.id}`" class="fw-medium text-reset">{{ c.title }}</a><div class="small"><span class="z-proj-name">{{ projOf(c).label }}</span> · {{ c.wikis && c.wikis.length > 1 ? tn('{n} wiki', '{n} wikis', c.wikis.length) : (c.primaryWiki === 'metawiki' && c.wikis && !c.wikis.length ? t('No wikis yet') : wikiName(c.primaryWiki)) }}</div></div>
                      </div>
                    </td>
                    <td class="text-secondary">{{ TYPES[c.type] ? t(TYPES[c.type]) : c.type }}</td>
                    <td class="text-secondary text-nowrap">{{ c.startDate ? fd(c.startDate, c.timezone) + ' – ' + fd(c.endDate, c.timezone) : '—' }}</td>
                    <td class="text-end">{{ fmt(c._count ? c._count.memberships : 0) }}</td>
                    <td><span :class="`badge bg-${(STATUSES[c.status] || { badge: 'secondary' }).badge === 'dark' ? 'secondary' : (STATUSES[c.status] || { badge: 'secondary' }).badge}-lt`">{{ t((STATUSES[c.status] || { label: c.status }).label) }}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          <template v-else-if="!F.group">
            <section v-for="s in sections" :key="s.key" :class="`z-ev-section is-${s.key}`">
              <h2 class="z-ev-section-head"><span class="z-ev-ico" aria-hidden="true"><i :class="`ti ti-${s.icon}`"></i></span><span class="z-ev-ht"><span class="z-ev-title">{{ s.label }}<span class="z-ev-count">{{ tn('{n} event', '{n} events', s.list.length) }}</span></span><small>{{ s.hint }}</small></span><span class="z-ev-rule" aria-hidden="true"></span><a class="z-ev-more" :href="`/events/${s.key}${qs({})}`" :title="t('Only these')"><span>{{ t('Only these') }}</span><i class="ti ti-arrow-right"></i></a></h2>
              <div v-if="s.key !== 'completed' || F.view === 'series'" class="row row-cards">
                <div v-for="g in groupsOf(s.list)" :key="g.key" class="col-md-6 col-xl-4"><ContestCard :c="g.card" :roles="[]" :sub="g.sub" :stats="g.stats" :community-count="g.communityCount" :langs="g.langs" :local-link="g.localLink" :entry-counts="d.entryCounts" :wiki-name="wikiName" /></div>
              </div>
              <div v-else class="z-ev-done">
                <a v-for="(c, i) in s.list" :key="c.id" :class="['z-ev-row z-proj', i >= 12 && 'is-more']" :style="`--z-proj: ${projOf(c).color}`" :href="c.path || `/contest/${c.id}`">
                  <span class="avatar avatar-sm z-ev-logo"><img :src="rowLogo(c)" alt="" loading="lazy"></span>
                  <span class="z-ev-row-main"><span class="z-ev-row-title">{{ c.title }}</span><span class="z-ev-row-sub">{{ wikisLine(c) }} · {{ TYPES[c.type] ? t(TYPES[c.type]) : c.type }}</span></span>
                  <span class="z-ev-row-date">{{ c.startDate ? fd(c.endDate || c.startDate, c.timezone) : '' }}</span>
                  <span class="z-ev-row-people" :title="t('Participants')"><i class="ti ti-users"></i>{{ fmt(c._count ? c._count.memberships : 0) }}</span>
                </a>
                <button v-if="s.list.length > 12" type="button" class="z-ev-more" data-show-more>{{ t('Show {n} more', { n: fmt(s.list.length - 12) }) }}</button>
              </div>
            </section>
          </template>
          <div v-else class="row row-cards">
            <div v-for="c in R.items" :key="c.id" class="col-md-6 col-xl-4"><ContestCard :c="c" :roles="[]" :entry-counts="d.entryCounts" :wiki-name="wikiName" /></div>
          </div>
        </template>
        <div v-if="R.pages > 1" class="d-flex mt-4">
          <ul class="pagination ms-auto">
            <li :class="['page-item', R.page === 1 && 'disabled']"><a class="page-link" :href="base + qs({ page: R.page - 1 })"><i class="ti ti-chevron-left"></i>{{ t('prev') }}</a></li>
            <li v-for="i in pageList" :key="i" :class="['page-item', i === R.page && 'active']"><a class="page-link" :href="base + qs({ page: i })">{{ i }}</a></li>
            <li :class="['page-item', R.page === R.pages && 'disabled']"><a class="page-link" :href="base + qs({ page: R.page + 1 })">{{ t('next') }}<i class="ti ti-chevron-right"></i></a></li>
          </ul>
        </div>
    </div>
  </div>
</div>
</template>
