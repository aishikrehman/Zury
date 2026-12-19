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
const CYCLES: Record<string, string> = { annual: 'Annual', season: 'Season', phase: 'Phase', special: 'Special', other: 'Other' };
const day = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : '');
const wikiName = (db: string) => (props.v.wikiNames && props.v.wikiNames[db]) || db;
const events = computed<any[]>(() => {
  const list = (props.v.events || []).map((c: any) => ({ ...c, _umb: ed.value.featherCode }));
  let home: number | null = null;
  for (const p of shell.wikiOrder || []) {
    const hit = list.find((c: any) => (p.wiki ? c.primaryWiki === p.wiki : p.lang ? c.primaryWiki === p.lang.replace(/-/g, '_') + 'wiki' : false));
    if (hit) { home = hit.id; break; }
  }
  const rank = (c: any) => (c.id === home ? 0 : ['active', 'paused'].includes(c.status) ? 1 : ['upcoming', 'published'].includes(c.status) ? 2 : 3);
  const lang = document.documentElement.lang || undefined;
  return list.sort((a: any, b: any) => rank(a) - rank(b) || wikiName(a.primaryWiki).localeCompare(wikiName(b.primaryWiki), lang));
});
const nWikis = computed(() => new Set(events.value.map((e) => e.primaryWiki)).size);
const totals = computed(() => props.v.totals);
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

const SET_TABS = computed<[string, string, string][]>(() => [['basics', 'info-circle', 'Basic info'], ['dates', 'calendar', 'Dates'], ['images', 'photo', 'Images'], ['orgs', 'users-group', 'Organizers'], ['prizes', 'award', 'Recognition'], ['people', 'users', 'People'], ['rules', 'adjustments', 'Rules'], ['end', 'database', 'Database']]);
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
<div class="page-body">
  <div class="container-xl">

    <template v-if="v.tab === 'events'">
      
<template v-if="v.canRun">
        <div v-if="events.length" class="collapse mb-3" id="add-clone"><div class="z-clone-pick">
          <div class="z-src2-head"><span class="z-src2-ic is-track"><i class="ti ti-copy"></i></span><div class="min-w-0"><b>{{ t('Clone an event') }}</b><small>{{ t('settings, dates and team; give it its own name and wiki.') }}</small></div></div>
          <ul class="z-src2-list"><li v-for="e in events" :key="e.id"><a class="text-truncate" :href="`${e.path}/clone`"><i class="ti ti-copy me-1"></i>{{ e.title }}</a></li></ul>
        </div></div>
        <div id="lvl-sources" class="collapse"><LevelSources :umbrellas="umbrellas" :events="events" :trackers="v.levelTrackers || []" :track-action="`${base}/track`" :can-run="v.canRun" :importable="v.importable" :import-action="`${base}/fountain`" :import-type="v.seriesType" /></div>
      </template>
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
            <div class="z-set-row is-wide"><label class="z-set-label" for="ed-logo">{{ t('Logo') }}</label><div class="z-set-control is-stack"><input class="form-control" id="ed-logo" name="logoUrl" :value="ed.logoUrl || ''" placeholder="File:Logo.svg" dir="ltr"></div></div>
            <div class="z-set-row is-wide"><label class="z-set-label" for="ed-banner">{{ t('Banner') }}</label><div class="z-set-control is-stack"><input class="form-control" id="ed-banner" name="bannerUrl" :value="ed.bannerUrl || ''" :placeholder="sr.bannerUrl || 'File:Banner.svg'" dir="ltr"></div></div>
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
