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
const summary = computed<any[]>(() => props.v.summary || []);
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
const others = summary;
const headStatus = computed(() => (['archived', 'draft', 'paused'].includes(sr.value.status) ? sr.value.status : ''));
const wikiName = (db: string) => (props.v.wikiNames && props.v.wikiNames[db]) || db;
const toStart = computed(() => (featured.value && featured.value.startDate ? dayLeft(featured.value.startDate) : null));
const toEnd = computed(() => (featured.value && featured.value.endDate ? dayLeft(featured.value.endDate) : null));
const live = (s: string) => ['active', 'published', 'upcoming'].includes(s);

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
    e, sd, ed, nW: new Set((e.wikis || []).map((w: any) => w.wiki)).size, kinds: kindsOfEd(e).join(' ') || 'zury', st: statusOf(e.status), badge: badgeOf(e.status), pct: spanPct(sd, ed),
    ownTitle: own && own.title !== e.title ? own.title : '', lf: lfEv({ title: e.title, startDate: sd, status: e.status, wikis: e.wikis, type: ev0.type || '' }, wikiName),
  };
}));
const SORTS: [string, string][] = [['', 'Sort'], ['date:desc', 'Newest first'], ['date:asc', 'Oldest first'], ['title:asc', 'Title']];
const evFields = computed(() => lfEvFields(directEvents.value, wikiName));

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
function spanPct(a: unknown, b: unknown): number | null {
  const s = a ? Date.parse(String(a)) : NaN, e = b ? Date.parse(String(b)) : NaN, now = Date.now();
  if (!(e > s) || now < s || now > e) return null;
  return (now - s) / (e - s);
}
</script>

<template>
<div ref="root" @submit="onSubmit" @click="onClick">
<div class="page-body">
  <div class="container-xl">

    <template v-if="v.tab === 'editions'">
      <section class="mb-3">
        <h2 class="z-ev-section-head z-sr-head"><span class="z-ev-ico"><i class="ti ti-calendar"></i></span><span class="z-ev-ht"><span class="z-ev-title">{{ t('Editions') }}<span v-if="others.length" class="z-ev-count">{{ fmt(others.length) }}</span></span></span><span class="z-ev-rule"></span></h2>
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
            <span class="z-ed-tile-head"><b class="z-ed-tile-name">{{ edName(x.e) }}</b><span class="z-ed-tile-state"><i></i>{{ t(x.st.label) }}</span></span>
            <span v-if="x.ownTitle" class="z-ed-tile-own" :title="x.ownTitle">{{ x.ownTitle }}</span>
            <span class="z-ed-tile-title" :title="x.e.title">{{ x.e.title }}</span>
            <span v-if="x.sd" class="z-ed-tile-when"><i class="ti ti-calendar"></i>{{ sh(x.sd) }}{{ x.ed ? ' – ' + sh(x.ed) : '' }}</span>
            <span v-if="x.pct != null" class="z-ed-tile-bar" :title="digits(Math.round(x.pct * 100) + '%')"><i :style="{ width: (x.pct * 100).toFixed(1) + '%' }"></i></span>
            <span class="z-ed-tile-figs">
              <span><b>{{ fmt(x.e.events.length) }}</b><small><i class="ti ti-calendar-event"></i>{{ t('Events') }}</small></span>
              <span v-if="x.nW > 1"><b>{{ fmt(x.nW) }}</b><small><i class="ti ti-world"></i>{{ t('Wikis') }}</small></span>
              <span><b>{{ fmt(x.e.participants || 0) }}</b><small><i class="ti ti-users"></i>{{ t('Participants') }}</small></span>
              <span><b>{{ fmt(x.e.entries || 0) }}</b><small><i class="ti ti-files"></i>{{ t('Entries') }}</small></span>
              <span class="is-ok"><b>{{ fmt(x.e.approved || 0) }}</b><small><i class="ti ti-circle-check"></i>{{ t('Accepted') }}</small></span>
            </span>
          </a>
        </div>
      </section>

      <template v-if="v.canRun">
        
<div v-if="directEvents.length" class="collapse mb-3" id="add-clone"><div class="z-clone-pick">
          <div class="z-src2-head"><span class="z-src2-ic is-track"><i class="ti ti-copy"></i></span><div class="min-w-0"><b>{{ t('Clone an event') }}</b><small>{{ t('settings, dates and team; give it its own name and wiki.') }}</small></div></div>
          <ul class="z-src2-list"><li v-for="e in directEvents" :key="e.id"><a class="text-truncate" :href="`${e.path}/clone`"><i class="ti ti-copy me-1"></i>{{ e.title }}</a></li></ul>
        </div></div>
        <div id="lvl-sources" class="collapse"><LevelSources :umbrellas="[]" :events="directEvents" :trackers="v.levelTrackers || []" :track-action="`/series/${sr.slug}/track`" :can-run="v.canRun" :importable="false" /></div>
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
