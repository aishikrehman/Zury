<!-- A series: its overview (the current edition, the others, its own events)
     and, for those who run it, its settings. Forms go to the API in place; the page then reads its data again. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { shell, can, text } from '@/lib/shell';
import { submitter, inPlaceLinks } from '@/pages/admin/kit';
import { initPickers } from '@/components/event/orgFormScripts';
import { t, tn, fmt, fd, digits, CONTEST_TYPES, statusOf, badgeOf, srcKinds, evSync, evSrcBadge, lfEv, lfEvFields, asTable } from './srcKit';
import { srcChip } from './behave';
import LevelHeader from './parts/LevelHeader.vue';
import InlineEdit from './parts/InlineEdit.vue';
import TeamStrip from './parts/TeamStrip.vue';
import PrizeList from './parts/PrizeList.vue';
import ListFilter from './parts/ListFilter.vue';
import LevelSources from './parts/LevelSources.vue';
import LevelPeople from './parts/LevelPeople.vue';
import LevelSettings from './parts/LevelSettings.vue';
import LevelDelete from './parts/LevelDelete.vue';
import OrgPickers from './parts/OrgPickers.vue';

const props = defineProps<{ v: any }>();
const emit = defineEmits<{ (e: 'reload'): void }>();
const router = useRouter();
const root = ref<HTMLElement | null>(null);

const sr = computed(() => props.v.series);
const base = computed(() => `/${sr.value.slug}`);
const tabs = computed<[string, string, string, string?][]>(() => [
  ['overview', 'layout-dashboard', t('Overview')],
  ['statistics', 'chart-bar', t('Statistics'), `/${sr.value.slug}/statistics`],
  ...(props.v.canRun ? [['settings', 'settings', t('Settings')] as [string, string, string]] : []),
]);
const summary = computed<any[]>(() => props.v.summary || []);
// Tracked contributions of an edition's events (only when one of them tracks them).
const CONTRIB: [string, string][] = [['edits', 'Edits'], ['added', 'Bytes added'], ['newPages', 'New pages'], ['contributors', 'Contributors']];
const directEvents = computed<any[]>(() => props.v.directEvents || []);
const communities = computed(() => String(sr.value.communities || '').split('\n').filter(Boolean));
const langs = computed<string[]>(() => sr.value.langs || []);
const links = computed<{ label: string; url: string }[]>(() => sr.value.links || []);
const hasInfo = computed(() => communities.value.length || langs.value.length || links.value.length || sr.value.defaultLanguage);
const edName = (e: any) => digits(e.identifier || e.slug);
const edHref = (e: any) => `/${sr.value.slug}/${e.slug}`;
const featured = computed(() => (props.v.current ? summary.value.find((e) => e.id === props.v.current.id) || null : null));
const DAY = 86400000;
const dayLeft = (d: unknown) => Math.ceil((new Date(d as string).getTime() - Date.now()) / DAY);
const span = (e: any) => [e.startDate, e.endDate].filter(Boolean).map((d) => fd(d)).join(' – ');
const allEvents = computed(() => directEvents.value.length + summary.value.reduce((n, e) => n + (e.events || []).length, 0));
const others = computed(() => summary.value.filter((e) => !featured.value || e.id !== featured.value.id));
const headStatus = computed(() => (['archived', 'draft', 'paused'].includes(sr.value.status) ? sr.value.status : ''));
const wikiName = (db: string) => (props.v.wikiNames && props.v.wikiNames[db]) || db;
const toStart = computed(() => (featured.value && featured.value.startDate ? dayLeft(featured.value.startDate) : null));
const toEnd = computed(() => (featured.value && featured.value.endDate ? dayLeft(featured.value.endDate) : null));
const live = (s: string) => ['active', 'published', 'upcoming'].includes(s);

// The editions' sources, for the chips over the list (all, bundle, Feather, Fountain, tracked, made here).
const SRC = srcKinds();
const kindsOfEd = (e: any) => (e.featherCode ? ['umbrella'] : [...new Set((e.events || []).map((ev: any) => evSync(ev).kind))] as string[]);
const kindsOf = computed(() => [...others.value.map(kindsOfEd), ...directEvents.value.map((c) => [evSync(c).kind])]);
const srcN = (k: string) => (k === 'all' ? kindsOf.value.length : kindsOf.value.filter((ks) => ks.includes(k)).length);
const showChips = computed(() => SRC.slice(1).filter(([k]) => srcN(k)).length > 1);
const table = ref(asTable() || new URLSearchParams(location.search).get('view') === 'table');
const sh = (d: unknown) => new Date(d as string).toLocaleDateString(text.value.lang.locale || 'en', { day: 'numeric', month: 'short', year: 'numeric' });
const edRows = computed(() => others.value.map((e) => {
  const ev0 = (e.events || [])[0] || {};
  const sd = e.startDate || ev0.startDate; const ed = e.endDate || ev0.endDate;
  const own = (e.events || []).find((ev: any) => (ev.wikis || []).some((w: any) => String(w.wiki || '').replace(/_/g, '-') === text.value.lang.code + 'wiki'));
  return {
    e, sd, ed, nW: new Set((e.wikis || []).map((w: any) => w.wiki)).size, kinds: kindsOfEd(e).join(' ') || 'zury', st: statusOf(e.status), badge: badgeOf(e.status),
    ownTitle: own && own.title !== e.title ? own.title : '', lf: lfEv({ title: e.title, startDate: sd, status: e.status, wikis: e.wikis, type: ev0.type || '' }, wikiName),
  };
}));
const SORTS: [string, string][] = [['', 'Sort'], ['date:desc', 'Newest first'], ['date:asc', 'Oldest first'], ['title:asc', 'Title']];
const evFields = computed(() => lfEvFields(directEvents.value, wikiName));

// Settings.
const SERIES_STATUS: Record<string, string> = { draft: 'Draft', active: 'Active', paused: 'Paused', archived: 'Archived' };
const SET_TABS: [string, string, string][] = [['basics', 'info-circle', 'Basic info'], ['images', 'photo', 'Images'], ['orgs', 'users-group', 'Organizers'], ['prizes', 'award', 'Recognition'], ['links', 'link', 'Links'], ['people', 'users', 'People'], ['rules', 'adjustments', 'Rules'], ['end', 'archive', 'Archive and delete']];
const linksText = computed(() => links.value.map((l) => (l.label === l.url ? l.url : `${l.label} | ${l.url}`)).join('\n'));
const csrf = computed(() => shell.csrfToken || '');

const onSubmit = submitter(async (r) => {
  if (r && r.ok !== false && typeof r.to === 'string') { await router.push(r.to); return; }
  if (r && r.ok !== false) emit('reload');
});
const onClick = (e: MouseEvent) => { srcChip(e); inPlaceLinks(router, [base.value, `/series/${sr.value.slug}`])(e); };
onMounted(() => { if (root.value) initPickers(root.value); });
</script>

<template>
<div ref="root" @submit="onSubmit" @click="onClick">
<LevelHeader :crumbs="[[t('Events'), '/events']]" :heading="sr.title" :logo="sr.logoUrl || ''" logo-icon="stack-3" :status="headStatus" :base="base" :tab="v.tab" :tabs="tabs">
  <span><i class="ti ti-calendar"></i>{{ tn('{n} edition', '{n} editions', summary.length) }}</span><span v-if="allEvents"><i class="ti ti-calendar-event"></i>{{ tn('{n} event', '{n} events', allEvents) }}</span><span v-if="sr.visibility !== 'public'"><i class="ti ti-eye-off"></i>{{ t(sr.visibility === 'private' ? 'Members only' : 'Link only') }}</span>
</LevelHeader>
<div class="page-body">
  <div class="container-xl">

    <template v-if="v.tab === 'overview'">
      <div v-if="sr.bannerUrl" class="card mb-3 overflow-hidden"><img :src="sr.bannerUrl" alt="" class="w-100" style="max-height:220px;object-fit:cover"></div>
      <div class="d-flex gap-3 align-items-start mb-3">
        <div class="min-w-0 flex-fill">
          <p v-if="sr.shortDescription" class="lead mb-1">{{ sr.shortDescription }}</p>
          <InlineEdit v-if="v.canRun" :action="`/series/${sr.slug}/update`" name="description" :value="sr.description" :label="t('Description')" multiline :maxlength="2000" :hidden="{ title: sr.title, back: 'overview' }" view-tag="p" view-class="text-secondary m-0" :empty-text="t('Add a description')" />
          <p v-else-if="sr.description" class="text-secondary m-0" style="white-space: pre-line">{{ sr.description }}</p>
        </div>
      </div>
      <TeamStrip :team="v.team || []" :groups="sr.orgs" />
      <div v-if="sr.prizesList.length" class="mb-3"><PrizeList :groups="[{ label: sr.title, icon: 'stack-2', prizes: sr.prizesList }]" /></div>
      <div class="row row-cards mb-3">
        <div v-if="featured" :class="`col-lg-${hasInfo ? 8 : 12}`">
          <div class="card h-100 z-current">
            <div class="card-body">
              <div class="z-current-top">
                <span class="text-secondary small"><i class="ti ti-star me-1"></i>{{ featured.featured ? t('Featured edition') : t('Current edition') }}</span>
                <span :class="`badge bg-${badgeOf(featured.status)}-lt ms-auto`">{{ t(statusOf(featured.status).label) }}</span>
              </div>
              <a class="z-current-name" :href="edHref(featured)">{{ featured.title || edName(featured) }}</a>
              <div class="z-current-when">
                <span v-if="span(featured)"><i class="ti ti-calendar"></i>{{ span(featured) }}</span>
                <span v-if="toStart != null && toStart > 0"><i class="ti ti-hourglass-high"></i>{{ tn('Starts in {n} day', 'Starts in {n} days', toStart) }}</span>
                <span v-else-if="toEnd != null && toEnd >= 0 && live(featured.status)" class="text-green"><i class="ti ti-hourglass-low"></i>{{ toEnd === 0 ? t('Ends today') : tn('{n} day left', '{n} days left', toEnd) }}</span>
              </div>
              <div class="z-current-figs">
                <div><b>{{ fmt(featured.participants) }}</b><span>{{ t('Participants') }}</span></div>
                <div><b>{{ fmt(featured.entries) }}</b><span>{{ t('Entries') }}</span></div>
                <div><b class="text-green">{{ fmt(featured.approved) }}</b><span>{{ t('Approved') }}</span></div>
                <div v-if="featured.approvedWords"><b>{{ fmt(featured.approvedWords) }}</b><span>{{ t('Words accepted') }}</span></div>
                <template v-if="featured.contributions"><div v-for="[k, label] in CONTRIB" :key="k"><b>{{ fmt(featured.contributions[k]) }}</b><span>{{ t(label) }}</span></div></template>
              </div>
              <div class="d-flex flex-wrap gap-2 mt-3">
                <a class="btn btn-primary" :href="edHref(featured)">{{ live(featured.status) ? t('Take part') : t('Open') }} <i class="ti ti-arrow-right ms-1"></i></a>
                <a v-if="v.canRun && v.latest" class="btn" :href="`/series/${sr.slug}/new-edition?method=copy&from=${encodeURIComponent(v.latest.slug)}`"><i class="ti ti-copy me-1"></i>{{ t('Prepare the next edition') }}</a>
              </div>
            </div>
          </div>
        </div>
        <div v-if="hasInfo" class="col-lg-4">
          <div class="card h-100"><div class="card-body small">
            <div v-if="sr.defaultLanguage || langs.length" class="mb-2"><i class="ti ti-language me-1"></i>{{ [sr.defaultLanguage, ...langs.filter((l) => l !== sr.defaultLanguage)].filter(Boolean).join(', ') }}</div>
            <div v-if="communities.length" class="mb-2"><i class="ti ti-users-group me-1"></i>{{ communities.join(' · ') }}</div>
            <div v-for="l in links" :key="l.url"><a :href="l.url" target="_blank" rel="noopener"><i class="ti ti-external-link me-1"></i>{{ l.label }}</a></div>
          </div></div>
        </div>
      </div>

      <section v-if="others.length || !summary.length" class="mb-3">
        <h2 class="z-ev-section-head z-sr-head"><span class="z-ev-ico"><i class="ti ti-calendar"></i></span><span class="z-ev-ht"><span class="z-ev-title">{{ t(v.current ? 'Other editions' : 'Editions') }}<span v-if="others.length" class="z-ev-count">{{ fmt(others.length) }}</span></span></span><span class="z-ev-rule"></span></h2>
        <nav v-if="showChips" class="z-msg-chips z-src-chips mb-3" :aria-label="t('Source')" data-src-filter="#sr-eds, #sr-evs"><template v-for="([k, ic, label], i) in SRC" :key="k"><button v-if="k === 'all' || srcN(k)" type="button" :class="i ? '' : 'is-on'" :data-src-k="k"><span style="display: contents" v-html="ic"></span>{{ t(label) }}<b>{{ fmt(srcN(k)) }}</b></button></template></nav>
        <ListFilter v-if="others.length" target="#sr-eds" views :fields="[]" :sorts="SORTS" @view="(x) => (table = x === 'table')" />
        <div v-if="!summary.length" class="text-secondary">{{ t('No editions yet') }}</div>
        <div v-else-if="others.length && table" class="card"><div class="table-responsive"><table class="table table-vcenter card-table z-ed-table" data-sortable>
          <thead><tr>
            <th aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Edition') }}<i class="ti ti-selector"></i></button></th>
            <th data-ic="calendar" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Dates') }}<i class="ti ti-selector"></i></button></th>
            <th class="text-end" data-ic="calendar-event" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Events') }}<i class="ti ti-selector"></i></button></th>
            <th class="text-end" data-ic="world" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Wikis') }}<i class="ti ti-selector"></i></button></th>
            <th class="text-end" data-ic="users" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Participants') }}<i class="ti ti-selector"></i></button></th>
            <th class="text-end" data-ic="files" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Entries') }}<i class="ti ti-selector"></i></button></th>
            <th class="text-end" data-ic="circle-check" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Accepted') }}<i class="ti ti-selector"></i></button></th>
            <th class="text-end" data-ic="-" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ t('Status') }}<i class="ti ti-selector"></i></button></th>
          </tr></thead>
          <tbody id="sr-eds">
            <tr v-for="x in edRows" :key="x.e.id" :class="`st-${x.e.status}`" :data-src="x.kinds" v-bind="x.lf">
              <td><a :href="edHref(x.e)">{{ x.e.title || edName(x.e) }}</a></td>
              <td class="text-nowrap text-secondary small" :data-v="x.sd ? new Date(x.sd).getTime() : 0">{{ x.sd ? sh(x.sd) : '' }}{{ x.ed ? ' – ' + sh(x.ed) : '' }}</td>
              <td class="text-end z-ed-n">{{ fmt(x.e.events.length) }}</td>
              <td class="text-end z-ed-n">{{ fmt(x.nW) }}</td>
              <td class="text-end z-ed-n" :data-v="x.e.participants || 0">{{ fmt(x.e.participants || 0) }}</td>
              <td class="text-end z-ed-n" :data-v="x.e.entries || 0">{{ fmt(x.e.entries || 0) }}</td>
              <td class="text-end z-ed-n text-green" :data-v="x.e.approved || 0">{{ fmt(x.e.approved || 0) }}</td>
              <td class="text-end"><span :class="`badge bg-${x.badge}-lt`">{{ t(x.st.label) }}</span></td>
            </tr>
          </tbody>
        </table></div></div>
        <div v-else-if="others.length" class="z-ed-tiles" id="sr-eds">
          <a v-for="x in edRows" :key="x.e.id" :class="`z-ed-tile is-${x.badge}`" :href="edHref(x.e)" :data-src="x.kinds" v-bind="x.lf">
            <span class="z-ed-tile-dot" :title="t(x.st.label)"></span>
            <b class="z-ed-tile-name">{{ edName(x.e) }}</b>
            <span v-if="x.ownTitle" class="z-ed-tile-own" :title="x.ownTitle">{{ x.ownTitle }}</span>
            <span class="z-ed-tile-title" :title="x.e.title">{{ x.e.title }}</span>
            <span v-if="x.sd" class="z-ed-tile-when"><i class="ti ti-calendar"></i>{{ sh(x.sd) }}{{ x.ed ? ' – ' + sh(x.ed) : '' }}</span>
            <span class="z-ed-tile-figs">
              <span :title="t('Events')"><i class="ti ti-calendar-event"></i>{{ fmt(x.e.events.length) }}</span>
              <span v-if="x.nW > 1" :title="t('Wikis')"><i class="ti ti-world"></i>{{ fmt(x.nW) }}</span>
              <span :title="t('Participants')"><i class="ti ti-users"></i>{{ fmt(x.e.participants || 0) }}</span>
              <span :title="t('Entries')"><i class="ti ti-files"></i>{{ fmt(x.e.entries || 0) }}</span>
              <span :title="t('Accepted')" class="text-green"><i class="ti ti-circle-check"></i>{{ fmt(x.e.approved || 0) }}</span>
            </span>
          </a>
        </div>
      </section>

      <template v-if="v.canRun">
        <div class="d-flex flex-wrap justify-content-end gap-2 mb-3">
          <a v-if="summary.length" class="btn" :href="`/series/${sr.slug}/new-edition?method=copy`" :title="t('Copy an earlier edition')" :aria-label="t('Copy an earlier edition')"><i class="ti ti-copy"></i></a>
          <a class="btn" :href="`/series/${sr.slug}/new-edition`"><i class="ti ti-calendar-plus me-1"></i>{{ t('New edition') }}</a>
          <div class="dropdown">
            <button class="btn btn-primary dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false"><i class="ti ti-plus me-1"></i>{{ t('Add event') }}</button>
            <div class="dropdown-menu dropdown-menu-end">
              <a class="dropdown-item" :href="`/create/event?series=${sr.slug}`"><i class="ti ti-file-plus me-2"></i>{{ t('New event') }}</a>
              <button v-if="directEvents.length" class="dropdown-item" type="button" data-bs-toggle="collapse" data-bs-target="#add-clone"><i class="ti ti-copy me-2"></i>{{ t('Clone an event') }}</button>
              <button class="dropdown-item" type="button" data-bs-toggle="collapse" data-bs-target="#add-track"><i class="ti ti-radar me-2"></i>{{ t('Track') }}<span class="badge bg-azure-lt ms-2">beta</span></button>
            </div>
          </div>
        </div>
        <div v-if="directEvents.length" class="collapse mb-3" id="add-clone"><div class="z-clone-pick">
          <div class="z-src2-head"><span class="z-src2-ic is-track"><i class="ti ti-copy"></i></span><div class="min-w-0"><b>{{ t('Clone an event') }}</b><small>{{ t('settings, dates and team; give it its own name and wiki.') }}</small></div></div>
          <ul class="z-src2-list"><li v-for="e in directEvents" :key="e.id"><a class="text-truncate" :href="`${e.path}/clone`"><i class="ti ti-copy me-1"></i>{{ e.title }}</a></li></ul>
        </div></div>
        <LevelSources :umbrellas="[]" :events="directEvents" :trackers="v.levelTrackers || []" :track-action="`/series/${sr.slug}/track`" :can-run="v.canRun" :importable="false" />
      </template>
      <template v-if="directEvents.length">
        <ListFilter v-if="directEvents.length > 3" target="#sr-evs" :fields="evFields" :sorts="SORTS" />
        <div class="card"><div class="list-group list-group-flush" id="sr-evs">
          <div v-for="(c, i) in directEvents" :key="c.id" class="list-group-item" :data-src="evSync(c).kind" v-bind="lfEv(c, wikiName)"><div class="row align-items-center">
            <div class="col min-w-0"><a class="fw-medium" :href="c.path">{{ c.title }}</a><template v-if="c.featured"> <i class="ti ti-star-filled text-yellow"></i></template><div class="small text-secondary">{{ CONTEST_TYPES[c.type] || c.type }}<template v-if="c.startDate"> · {{ fd(c.startDate, c.timezone) }}</template></div></div>
            <div class="col-auto" v-html="evSrcBadge(c, true)"></div>
            <div class="col-auto"><span :class="`badge bg-${badgeOf(c.status)}-lt`">{{ t(statusOf(c.status).label) }}</span></div>
            <div v-if="v.canRun" class="col-auto text-nowrap">
              <form v-for="[action, ic, label] in ([['feature', c.featured ? 'star-off' : 'star', c.featured ? t('Stop featuring') : t('Feature')], ['up', 'arrow-up', t('Move up')], ['down', 'arrow-down', t('Move down')]] as [string, string, string][])" :key="action" method="post" :action="`/series/${sr.slug}/order`" class="d-inline"><input type="hidden" name="_csrf" :value="csrf"><input type="hidden" name="kind" value="event"><input type="hidden" name="id" :value="c.id"><input type="hidden" name="action" :value="action"><button class="btn btn-sm btn-ghost-secondary btn-icon" type="submit" :title="label" :aria-label="label" :disabled="(action === 'up' && i === 0) || (action === 'down' && i === directEvents.length - 1)"><i :class="`ti ti-${ic}`"></i></button></form>
            </div>
          </div></div>
        </div></div>
      </template>
    </template>

    <div v-else-if="v.tab === 'settings'" class="card z-config z-side-tabs z-lvl-card">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs z-config-tabs" role="tablist">
          <li v-for="[key, ic, label] in SET_TABS" :key="key" class="nav-item step-item" role="presentation"><a :href="`#${key}`" class="nav-link" :data-pane-link="key"><span class="z-step-num"><i :class="`ti ti-${ic}`"></i></span><span class="z-step-label">{{ t(label) }}</span></a></li>
        </ul>
      </div>
      <div class="card-body">
        <form method="post" :action="`/series/${sr.slug}/update`" class="z-lvl-form">
          <input type="hidden" name="_csrf" :value="csrf">
          <section data-pane="basics"><div class="z-set-list">
            <div class="z-set-row is-wide"><label class="z-set-label" for="sr-title">{{ t('Name') }}</label><div class="z-set-control is-stack"><input class="form-control" id="sr-title" name="title" :value="sr.title" maxlength="120" required></div></div>
            <div class="z-set-row"><span class="z-set-label">{{ t('Address') }}</span><div class="z-set-control"><div class="form-control-plaintext" dir="ltr">/{{ sr.slug }}</div></div></div>
            <div class="z-set-row"><label class="z-set-label" for="sr-status">{{ t('Status') }}</label><div class="z-set-control"><div v-if="sr.status === 'archived'" class="form-control-plaintext">{{ t('Archived') }}</div><select v-else class="form-select" id="sr-status" name="status"><option v-for="k in ['draft', 'active', 'paused']" :key="k" :value="k" :selected="sr.status === k">{{ t(SERIES_STATUS[k]) }}</option></select></div></div>
            <div class="z-set-row"><label class="z-set-label" for="sr-vis">{{ t('Who can see it') }}</label><div class="z-set-control"><select class="form-select" id="sr-vis" name="visibility"><option v-for="[k, l] in [['public', 'Public'], ['unlisted', 'Link only'], ['private', 'Members only']]" :key="k" :value="k" :selected="(sr.visibility || 'public') === k">{{ t(l) }}</option></select></div></div>
            <div class="z-set-row is-wide"><label class="z-set-label" for="sr-short">{{ t('Short description') }}</label><div class="z-set-control is-stack"><input class="form-control" id="sr-short" name="shortDescription" :value="sr.shortDescription" maxlength="300"></div></div>
            <div class="z-set-row is-wide"><label class="z-set-label" for="sr-desc">{{ t('Description') }}</label><div class="z-set-control is-stack"><textarea class="form-control" id="sr-desc" name="description" rows="3" maxlength="2000" :value="sr.description || ''"></textarea></div></div>
            <div class="z-set-row"><label class="z-set-label" for="sr-lang">{{ t('Main language') }}</label><div class="z-set-control is-stack"><input class="form-control" id="sr-lang" name="defaultLanguage" :value="sr.defaultLanguage" maxlength="20" :placeholder="t('Language')" dir="ltr"></div></div>
            <div class="z-set-row"><label class="z-set-label" for="sr-langs">{{ t('Other languages') }}</label><div class="z-set-control is-stack"><input class="form-control" id="sr-langs" name="supportedLanguages" :value="langs.join(', ')" placeholder="en, as" dir="ltr"></div></div>
          </div></section>
          <section data-pane="images"><div class="z-set-list">
            <div class="z-set-row is-wide"><label class="z-set-label" for="sr-logo">{{ t('Logo') }}</label><div class="z-set-control is-stack"><input class="form-control" id="sr-logo" name="logoUrl" :value="sr.logoUrl || ''" placeholder="https://upload.wikimedia.org/…" dir="ltr"></div></div>
            <div class="z-set-row is-wide"><label class="z-set-label" for="sr-banner">{{ t('Banner') }}</label><div class="z-set-control is-stack"><input class="form-control" id="sr-banner" name="bannerUrl" :value="sr.bannerUrl || ''" placeholder="https://upload.wikimedia.org/…" dir="ltr"></div></div>
          </div></section>
          <section data-pane="orgs"><div class="z-set-list">
            <OrgPickers :orgs="sr.orgs" />
            <div class="z-set-row is-wide"><label class="z-set-label" for="sr-comm">{{ t('Communities taking part') }}</label><div class="z-set-control is-stack"><textarea class="form-control" id="sr-comm" name="communities" rows="3" :placeholder="t('One per line')" :value="sr.communities || ''"></textarea></div></div>
          </div></section>
          <section data-pane="prizes"><div class="z-set-list">
            <div class="z-set-row is-wide"><label class="z-set-label" for="sr-prizes">{{ t('Prizes') }}</label><div class="z-set-control is-stack"><textarea class="form-control" id="sr-prizes" name="prizes" rows="3" :placeholder="t('One per line: place | prize')" :value="sr.prizesText"></textarea></div></div>
            <div class="z-set-row"><span class="z-set-label">{{ t('Certificates and wiki medals') }}</span><div class="z-set-control"><a class="btn" :href="`/series/${sr.slug}/certificates`"><i class="ti ti-arrow-right me-1"></i>{{ t('Open') }}</a></div></div>
          </div></section>
          <section data-pane="links"><div class="z-set-list">
            <div class="z-set-row is-wide"><label class="z-set-label" for="sr-links">{{ t('Links') }}</label><div class="z-set-control is-stack"><textarea class="form-control" id="sr-links" name="externalLinks" rows="4" placeholder="Meta | https://meta.wikimedia.org/wiki/…" dir="ltr" :value="linksText"></textarea></div></div>
          </div></section>
          <div class="z-lvl-save"><button class="btn btn-primary" type="submit"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button></div>
        </form>
        <section data-pane="people"><LevelPeople :series-slug="sr.slug" :edition-id="null" :people="v.people || []" /></section>
        <section data-pane="rules"><LevelSettings :series-slug="sr.slug" :edition-id="null" :rules="v.rules || []" :history="v.history || []" :KEYS="v.KEYS || {}" :events="v.levelEvents || []" /></section>
        <section data-pane="end">
          <div class="z-set-list mb-3">
            <div class="z-set-row"><span class="z-set-label">{{ sr.status === 'archived' ? t('This series is archived.') : t('Archive') }}</span><div class="z-set-control">
              <form method="post" :action="`/series/${sr.slug}/${sr.status === 'archived' ? 'unarchive' : 'archive'}`" :data-confirm="sr.status === 'archived' ? t('Take this series out of the archive?') : t('Archive this series, its editions and their finished events?')"><input type="hidden" name="_csrf" :value="csrf"><button class="btn" type="submit" :title="t('Archives the series, its editions and finished events. Not allowed while an event is running.')"><i class="ti ti-archive me-1"></i>{{ sr.status === 'archived' ? t('Take out of the archive') : t('Archive') }}</button></form>
            </div></div>
          </div>
          <LevelDelete :inside="v.inside" :series-slug="sr.slug" :edition-slug="null" :can-delete="can('deleteAnything')" />
        </section>
      </div>
    </div>
  </div>
</div>
</div>
</template>
