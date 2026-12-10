<!-- An edition: its numbers, team, sources and events, and for those who
     run it, its settings. Forms go to the API in place; the page then reads its data again. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { shell, can } from '@/lib/shell';
import { submitter, inPlaceLinks } from '@/pages/admin/kit';
import { initPickers } from '@/components/event/orgFormScripts';
import SpotArt from '@/components/SpotArt.vue';
import ContestCard from '@/pages/home/ContestCard.vue';
import { t, tn, fmt, fd, digits, srcKinds, evSync, lfEv, lfEvFields, asTable } from './srcKit';
import { srcChip } from './behave';
import LevelHeader from './parts/LevelHeader.vue';
import InlineEdit from './parts/InlineEdit.vue';
import TeamStrip from './parts/TeamStrip.vue';
import PrizeList from './parts/PrizeList.vue';
import ListFilter from './parts/ListFilter.vue';
import Survival from './parts/Survival.vue';
import EventsTable from './parts/EventsTable.vue';
import LevelSources from './parts/LevelSources.vue';
import LevelPeople from './parts/LevelPeople.vue';
import LevelSettings from './parts/LevelSettings.vue';
import LevelDelete from './parts/LevelDelete.vue';
import OrgPickers from './parts/OrgPickers.vue';

const props = defineProps<{ v: any }>();
const emit = defineEmits<{ (e: 'reload'): void }>();
const router = useRouter();
const root = ref<HTMLElement | null>(null);

const sr = computed(() => props.v.sr);
const ed = computed(() => props.v.edition);
const base = computed(() => `/series/${sr.value.slug}/${ed.value.slug}`);
const tabs = computed<[string, string, string, string?][]>(() => [
  ['overview', 'layout-dashboard', t('Overview')],
  ['statistics', 'chart-bar', t('Statistics'), `${base.value}/statistics`],
  ...(props.v.canRun ? [['settings', 'settings', t('Settings')] as [string, string, string]] : []),
]);
const CYCLES: Record<string, string> = { annual: 'Annual', season: 'Season', phase: 'Phase', special: 'Special', other: 'Other' };
const day = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : '');
const events = computed<any[]>(() => (props.v.events || []).map((c: any) => ({ ...c, _umb: ed.value.featherCode })));
const wikiName = (db: string) => (props.v.wikiNames && props.v.wikiNames[db]) || db;
const nWikis = computed(() => new Set(events.value.map((e) => e.primaryWiki)).size);
const totals = computed(() => props.v.totals);
// Tracked contributions of its events (only when one of them tracks them).
const CONTRIB: [string, string][] = [['edits', 'Edits'], ['added', 'Bytes added'], ['newPages', 'New pages'], ['contributors', 'Contributors']];
const banner = computed(() => ed.value.bannerUrl || sr.value.bannerUrl);
const prizeGroups = computed(() => [{ label: sr.value.title, icon: 'stack-2', prizes: sr.value.prizesList || [] }, { label: ed.value.identifier || ed.value.title, icon: 'calendar', prizes: ed.value.prizesList || [] }]);
const umbrellas = computed(() => (ed.value.featherCode ? [{ title: '', code: ed.value.featherCode, auto: !!ed.value.featherAuto, syncedAt: ed.value.featherSyncedAt, base: base.value }] : []));

const SRC = srcKinds();
const srcN = (k: string) => (k === 'all' ? events.value.length : events.value.filter((ev) => evSync(ev).kind === k).length);
const showChips = computed(() => SRC.slice(1).filter(([k]) => srcN(k)).length > 1);
const table = ref(asTable() || new URLSearchParams(location.search).get('view') === 'table');
const SORTS: [string, string][] = [['', 'Sort'], ['date:desc', 'Newest first'], ['date:asc', 'Oldest first'], ['title:asc', 'Title']];
const evFields = computed(() => lfEvFields(events.value, wikiName));
const stepTitle = (e: any, dir: string) => `${t(dir === 'left' ? 'Previous edition' : 'Next edition')}: ${digits(e.identifier || e.slug)}`;

const SET_TABS = computed<[string, string, string][]>(() => [['basics', 'info-circle', 'Basic info'], ['dates', 'calendar', 'Dates'], ['images', 'photo', 'Images'], ['orgs', 'users-group', 'Organizers'], ['prizes', 'award', 'Recognition'], ['people', 'users', 'People'], ['rules', 'adjustments', 'Rules'], ['end', 'archive', props.v.canRunSeries ? 'Copy, archive and delete' : 'Archive and delete']]);
const STATUSES: [string, string][] = [['draft', 'Draft'], ['planned', 'Planned'], ['upcoming', 'Upcoming'], ['active', 'Active'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
const host = location.host;
const csrf = computed(() => shell.csrfToken || '');

const onSubmit = submitter(async (r) => {
  if (r && r.ok !== false && typeof r.to === 'string') { await router.push(r.to); return; }
  if (r && r.ok !== false) emit('reload');
});
const onClick = (e: MouseEvent) => { srcChip(e); inPlaceLinks(router, [`/${sr.value.slug}`, `/series/${sr.value.slug}`])(e); };
onMounted(() => { if (root.value) initPickers(root.value); });
</script>

<template>
<div ref="root" @submit="onSubmit" @click="onClick">
<LevelHeader :crumbs="[[t('Events'), '/events'], [sr.title, `/${sr.slug}`]]" :heading="ed.title" :logo="ed.logoUrl || sr.logoUrl || ''" logo-icon="stack-2" :status="ed.status" :base="base" :tab="v.tab" :tabs="tabs">
  <span class="z-ed-name"><a v-if="v.nav.prev" class="z-ed-step" :href="`/${sr.slug}/${v.nav.prev.slug}`" :title="stepTitle(v.nav.prev, 'left')" :aria-label="t('Previous edition')"><i class="ti ti-chevron-left"></i></a><span class="badge bg-primary-lt fs-4">{{ digits(ed.identifier || ed.slug) }}</span><a v-if="v.nav.next" class="z-ed-step" :href="`/${sr.slug}/${v.nav.next.slug}`" :title="stepTitle(v.nav.next, 'right')" :aria-label="t('Next edition')"><i class="ti ti-chevron-right"></i></a></span><span v-if="ed.cycleType">{{ t(CYCLES[ed.cycleType] || ed.cycleType) }}</span><span v-if="ed.startDate"><i class="ti ti-calendar"></i>{{ fd(ed.startDate) }}{{ ed.endDate ? ` – ${fd(ed.endDate)}` : '' }}</span><span><i class="ti ti-calendar-event"></i>{{ tn('{n} event', '{n} events', events.length) }}</span>
</LevelHeader>
<div class="page-body">
  <div class="container-xl">

    <template v-if="v.tab === 'overview'">
      <div v-if="banner" class="card mb-3 overflow-hidden"><img :src="banner" alt="" class="w-100" style="max-height:220px;object-fit:cover"></div>
      <div class="z-ed-top mb-3">
        <a class="card z-ed-top-figs" :href="`${base}/statistics`" :title="t('Statistics')"><div class="card-body">
          <div class="z-ed-side-row"><i class="ti ti-world"></i><span>{{ tn('{n} wiki', '{n} wikis', nWikis) }}</span><i class="ti ti-chart-bar ms-auto"></i></div>
          <div v-if="totals" class="z-ed-side-figs">
            <div><b>{{ fmt(totals.participants || 0) }}</b><span>{{ t('Participants') }}</span></div>
            <div><b>{{ fmt(totals.entries || 0) }}</b><span>{{ t('Entries') }}</span></div>
            <div><b class="text-green">{{ fmt(totals.approved || 0) }}</b><span>{{ t('Accepted') }}</span></div>
            <div v-if="totals.approvedWords"><b>{{ fmt(totals.approvedWords) }}</b><span>{{ t('Words accepted') }}</span></div>
            <template v-if="totals.contributions"><div v-for="[k, label] in CONTRIB" :key="k"><b>{{ fmt(totals.contributions[k]) }}</b><span>{{ t(label) }}</span></div></template>
          </div>
        </div></a>
        <div v-if="totals && totals.survival && totals.survival.checked" class="z-ed-top-sv"><Survival :sv="totals.survival" /></div>
      </div>
      <div class="z-lvl-bar">
        <TeamStrip :team="v.team || []" :groups="v.groups" />
        <div v-if="v.canRun" class="dropdown ms-auto">
          <button class="btn btn-primary dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false"><i class="ti ti-plus me-1"></i>{{ t('Add event') }}</button>
          <div class="dropdown-menu dropdown-menu-end">
            <a class="dropdown-item" :href="`/create/event?series=${sr.slug}&edition=${ed.slug}`"><i class="ti ti-file-plus me-2"></i>{{ t('New event') }}</a>
            <button v-if="events.length" class="dropdown-item" type="button" data-bs-toggle="collapse" data-bs-target="#add-clone"><i class="ti ti-copy me-2"></i>{{ t('Clone an event') }}</button>
            <button v-if="v.importable" class="dropdown-item" type="button" data-bs-toggle="collapse" data-bs-target="#add-fountain"><i class="ti ti-download me-2"></i>{{ t('Import') }}</button>
            <button class="dropdown-item" type="button" data-bs-toggle="collapse" data-bs-target="#add-track"><i class="ti ti-radar me-2"></i>{{ t('Track') }}<span class="badge bg-azure-lt ms-2">beta</span></button>
          </div>
        </div>
      </div>
      <template v-if="v.canRun">
        <div v-if="events.length" class="collapse mb-3" id="add-clone"><div class="z-clone-pick">
          <div class="z-src2-head"><span class="z-src2-ic is-track"><i class="ti ti-copy"></i></span><div class="min-w-0"><b>{{ t('Clone an event') }}</b><small>{{ t('settings, dates and team; give it its own name and wiki.') }}</small></div></div>
          <ul class="z-src2-list"><li v-for="e in events" :key="e.id"><a class="text-truncate" :href="`${e.path}/clone`"><i class="ti ti-copy me-1"></i>{{ e.title }}</a></li></ul>
        </div></div>
        <LevelSources :umbrellas="umbrellas" :events="events" :trackers="v.levelTrackers || []" :track-action="`${base}/track`" :can-run="v.canRun" :importable="v.importable" :import-action="`${base}/fountain`" :import-type="v.seriesType" />
        <div class="mb-3"><InlineEdit :action="`${base}/update`" name="description" :value="ed.description" :label="t('Description')" multiline :maxlength="2000" :hidden="{ title: ed.title, startDate: day(ed.startDate), endDate: day(ed.endDate), back: 'overview' }" view-tag="p" view-class="text-secondary m-0" :empty-text="t('Add a description')" /></div>
      </template>
      <p v-else-if="ed.description" class="text-secondary" style="white-space: pre-line">{{ ed.description }}</p>
      <div v-if="prizeGroups.some((g) => g.prizes.length)" class="mb-3"><PrizeList :groups="prizeGroups" /></div>
      <div v-if="!events.length" class="card"><div class="empty">
        <div class="empty-img"><SpotArt kind="contest" /></div>
        <p class="empty-title">{{ t('No events in this edition yet') }}</p>
      </div></div>
      <template v-else>
        <h2 class="z-ev-section-head z-sr-head"><span class="z-ev-ico"><i class="ti ti-calendar-event"></i></span><span class="z-ev-ht"><span class="z-ev-title">{{ t('Events') }}<span class="z-ev-count">{{ fmt(events.length) }}</span></span></span><span class="z-ev-rule"></span></h2>
        <ListFilter target="#ed-list" views :fields="evFields" :sorts="SORTS" @view="(x) => (table = x === 'table')" />
        <nav v-if="showChips" class="z-msg-chips z-src-chips mb-3" :aria-label="t('Source')" data-src-filter="#ed-list"><template v-for="([k, ic, label], i) in SRC" :key="k"><button v-if="k === 'all' || srcN(k)" type="button" :class="i ? '' : 'is-on'" :data-src-k="k"><span style="display: contents" v-html="ic"></span>{{ t(label) }}<b>{{ fmt(srcN(k)) }}</b></button></template></nav>
        <div v-if="!table" class="row row-cards" id="ed-list">
          <div v-for="c in events" :key="c.id" class="col-md-6 col-xl-4" :data-src="evSync(c).kind" v-bind="lfEv(c, wikiName)"><ContestCard :c="c.card" /></div>
        </div>
        <EventsTable v-else :events="events" list-id="ed-list" :wiki-name="wikiName" />
      </template>
    </template>

    <div v-else-if="v.tab === 'settings'" class="card z-config z-side-tabs z-lvl-card">
      <div class="card-header">
        <ul class="nav nav-tabs card-header-tabs z-config-tabs" role="tablist">
          <li v-for="[key, ic, label] in SET_TABS" :key="key" class="nav-item step-item" role="presentation"><a :href="`#${key}`" class="nav-link" :data-pane-link="key"><span class="z-step-num"><i :class="`ti ti-${ic}`"></i></span><span class="z-step-label">{{ t(label) }}</span></a></li>
        </ul>
      </div>
      <div class="card-body">
        <form method="post" :action="`${base}/update`" class="z-lvl-form">
          <input type="hidden" name="_csrf" :value="csrf">
          <section data-pane="basics"><div class="z-set-list">
            <div class="z-set-row is-wide"><label class="z-set-label" for="ed-title">{{ t('Title') }}</label><div class="z-set-control is-stack"><input class="form-control" id="ed-title" name="title" :value="ed.title" maxlength="200" required></div></div>
            <div class="z-set-row is-wide"><label class="z-set-label" for="ed-slug">{{ t('Address') }}</label><div class="z-set-control is-stack"><div class="input-group"><span class="input-group-text" dir="ltr">{{ host }}/{{ sr.slug }}/</span><input class="form-control" id="ed-slug" name="slug" :value="ed.slug" maxlength="20" dir="ltr"></div></div></div>
            <div class="z-set-row"><label class="z-set-label" for="ed-id">{{ t('Edition name') }}</label><div class="z-set-control is-stack"><input class="form-control" id="ed-id" name="identifier" :value="ed.identifier || ed.slug" maxlength="100" :placeholder="t('2026, Season 2…')"></div></div>
            <div class="z-set-row"><label class="z-set-label" for="ed-cycle">{{ t('Kind') }}</label><div class="z-set-control"><select class="form-select" id="ed-cycle" name="cycleType"><option value="">—</option><option v-for="(l, k) in CYCLES" :key="k" :value="k" :selected="ed.cycleType === k">{{ t(l) }}</option></select></div></div>
            <div class="z-set-row"><label class="z-set-label" for="ed-year">{{ t('Year') }}</label><div class="z-set-control"><input class="form-control" type="number" id="ed-year" name="year" min="1900" max="2200" :value="ed.year || ''"></div></div>
            <div class="z-set-row"><label class="z-set-label" for="ed-status">{{ t('Status') }}</label><div class="z-set-control"><div v-if="ed.status === 'archived'" class="form-control-plaintext">{{ t('Archived') }}</div><select v-else class="form-select" id="ed-status" name="status"><option v-for="[k, l] in STATUSES" :key="k" :value="k" :selected="v.ownStatus === k">{{ t(l) }}</option></select></div></div>
            <div class="z-set-row"><label class="z-set-label" for="ed-vis">{{ t('Who can see it') }}</label><div class="z-set-control"><select class="form-select" id="ed-vis" name="visibility"><option v-for="[k, l] in [['public', 'Public'], ['unlisted', 'Link only'], ['private', 'Members only']]" :key="k" :value="k" :selected="(ed.visibility || 'public') === k">{{ t(l) }}</option></select></div></div>
            <div class="z-set-row is-wide"><label class="z-set-label" for="ed-desc">{{ t('Description') }}</label><div class="z-set-control is-stack"><textarea class="form-control" id="ed-desc" name="description" rows="3" maxlength="2000" :value="ed.description || ''"></textarea></div></div>
          </div></section>
          <section data-pane="dates"><div class="z-set-list">
            <div class="z-set-row"><label class="z-set-label" for="ed-start">{{ t('Starts') }}</label><div class="z-set-control is-stack"><input class="form-control" type="date" id="ed-start" name="startDate" :value="day(ed.startDate)"></div></div>
            <div class="z-set-row"><label class="z-set-label" for="ed-end">{{ t('Ends') }}</label><div class="z-set-control is-stack"><input class="form-control" type="date" id="ed-end" name="endDate" :value="day(ed.endDate)"></div></div>
          </div></section>
          <section data-pane="images"><div class="z-set-list">
            <div class="z-set-row is-wide"><label class="z-set-label" for="ed-logo">{{ t('Logo') }}</label><div class="z-set-control is-stack"><input class="form-control" id="ed-logo" name="logoUrl" :value="ed.logoUrl || ''" placeholder="https://upload.wikimedia.org/…" dir="ltr"></div></div>
            <div class="z-set-row is-wide"><label class="z-set-label" for="ed-banner">{{ t('Banner') }}</label><div class="z-set-control is-stack"><input class="form-control" id="ed-banner" name="bannerUrl" :value="ed.bannerUrl || ''" :placeholder="sr.bannerUrl || 'https://upload.wikimedia.org/…'" dir="ltr"></div></div>
          </div></section>
          <section data-pane="orgs"><div class="z-set-list"><OrgPickers :orgs="ed.orgs" /></div></section>
          <section data-pane="prizes"><div class="z-set-list">
            <div class="z-set-row is-wide"><label class="z-set-label" for="ed-prizes">{{ t('Prizes') }}</label><div class="z-set-control is-stack"><textarea class="form-control" id="ed-prizes" name="prizes" rows="3" :placeholder="t('One per line: place | prize')" :value="ed.prizesText"></textarea></div></div>
            <div class="z-set-row"><span class="z-set-label">{{ t('Certificates and wiki medals') }}</span><div class="z-set-control"><a class="btn" :href="`${base}/certificates`"><i class="ti ti-arrow-right me-1"></i>{{ t('Open') }}</a></div></div>
          </div></section>
          <div class="z-lvl-save"><button class="btn btn-primary" type="submit"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button></div>
        </form>
        <section data-pane="people"><LevelPeople :series-slug="sr.slug" :edition-id="ed.id" :people="v.people || []" :inherited="v.inherited || []" /></section>
        <section data-pane="rules"><LevelSettings :series-slug="sr.slug" :edition-id="ed.id" :rules="v.rules || []" :history="v.history || []" :KEYS="v.KEYS || {}" :events="v.levelEvents || []" /></section>
        <section data-pane="end">
          <div class="z-set-list mb-3">
            <div v-if="v.canRunSeries" class="z-set-row"><span class="z-set-label">{{ t('Copy edition') }}</span><div class="z-set-control"><a class="btn" :href="`/series/${sr.slug}/new-edition?method=copy&from=${ed.slug}`" :title="t('Copy settings into a new edition. Participants, entries, reviews and results are not copied.')"><i class="ti ti-copy me-1"></i>{{ t('Copy edition') }}</a></div></div>
            <div class="z-set-row"><span class="z-set-label">{{ ed.status === 'archived' ? t('This edition is archived.') : t('Archive') }}</span><div class="z-set-control">
              <form method="post" :action="`${base}/${ed.status === 'archived' ? 'unarchive' : 'archive'}`" :data-confirm="ed.status === 'archived' ? t('Take this edition out of the archive?') : t('Archive this edition and its finished events?')"><input type="hidden" name="_csrf" :value="csrf"><button class="btn" type="submit" :title="t('Archives the edition and its finished events. Not allowed while an event is running.')"><i class="ti ti-archive me-1"></i>{{ ed.status === 'archived' ? t('Take out of the archive') : t('Archive') }}</button></form>
            </div></div>
          </div>
          <LevelDelete :inside="v.inside" :series-slug="sr.slug" :edition-slug="ed.slug" :can-delete="can('deleteAnything')" />
        </section>
      </div>
    </div>
  </div>
</div>
</div>
</template>
