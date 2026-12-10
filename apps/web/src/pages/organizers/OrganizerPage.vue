<!-- One organizer's page in three tabs, like a series: the header (logo, names, kind, links), then
     the overview (about, numbers, team, its events), its statistics, or its settings (details, logo and links,
     people). Tabs, filters and saving all happen in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, reactive, ref, shallowRef, watch } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { setTitle } from '@/lib/title';
import SpotArt from '@/components/SpotArt.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import NotFound from '@/pages/NotFound.vue';
import ContestCard from '@/pages/home/ContestCard.vue';
import ZChart from '../admin/ZChart.vue';
import ListFilter, { lfApply, type LfState } from './ListFilter.vue';
import TeamTable from './TeamTable.vue';
import { t, tn, fmt, digits, submitter, inPlaceLinks, viewIsTable, setView, type Reply } from '../admin/kit';
import { KIND_ICON, KIND_NAME } from './kinds';

const props = defineProps<{ slug: string; tab: string }>();
const router = useRouter();
const onClick = inPlaceLinks(router, ['/organizers']);
const d = shallowRef<any | null>(null);
const missing = ref(false);
const asTable = ref(viewIsTable());
const state = reactive<LfState>({ q: '', picks: {}, sort: '' });

async function load() {
  try {
    const r = await api(`/api/organizers/${encodeURIComponent(props.slug)}?tab=${props.tab}`);
    if (r.moved || r.redirect) { await router.replace(r.moved || r.redirect); return; }
    missing.value = false;
    d.value = r;
    const name = r.head.name;
    setTitle(props.tab === 'statistics' ? `${t('Statistics')} — ${name}` : props.tab === 'settings' ? `${t('Settings')} — ${name}` : `${name} — Zury`);
    if (props.tab === 'settings') logoInput.value = fileOf(r.head.profile && r.head.profile.logoUrl);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) { missing.value = true; d.value = null; } else throw e;
  }
}
watch(() => [props.slug, props.tab], load, { immediate: true });

const H = computed(() => (d.value ? d.value.head : null));
const p = computed<any>(() => (H.value && H.value.profile) || {});
const tabs = computed(() => [['overview', 'layout-dashboard', t('Overview')], ['statistics', 'chart-bar', t('Statistics')], ...(d.value && d.value.editable ? [['settings', 'settings', t('Settings')]] : [])]);
const site = (u: string) => u.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '');

// ---- Overview
const ROLE: Record<string, string> = { organizer: 'Organizer', partner: 'Partners', sponsor: 'Sponsors', supporter: 'Supported by' };
const events = computed<any[]>(() => (d.value && d.value.events) || []);
const roleSet = computed(() => [...new Set(events.value.flatMap((e) => e.roles as string[]))]);
const fields = computed(() => {
  const f = [...((d.value && d.value.fields) || [])];
  if (roleSet.value.length > 1) f.unshift({ key: 'role', icon: 'id-badge', label: 'Role', all: 'All', opts: roleSet.value.map((r) => [r, t(ROLE[r])]) });
  return f;
});
const lf = (e: any) => ({ ...e.lf, role: '|' + e.roles.join('|') + '|' });
const shownEvents = computed(() => lfApply(events.value, lf, state));
const lfAttrs = (e: any) => Object.fromEntries(Object.entries(lf(e)).map(([k, v]) => [`data-lf-${k}`, String(v)]));
function view(v: 'cards' | 'table') { setView(v); asTable.value = v === 'table'; }
const figs = computed(() => { const T = (d.value && d.value.totals) || {}; return [[t('Events'), T.events, 'calendar-event'], [t('Participants'), T.participants, 'users'], [t('Entries'), T.entries, 'files'], [t('Accepted'), T.approved, 'circle-check'], [t('Accepted words'), T.words, 'abc'], [t('Wikis'), T.wikis, 'world']]; });
const evHeads = computed(() => [[t('Language'), '', ''], [t('Project'), '', '-'], [t('Event'), '', 'calendar-event'], [t('Source'), '', '-'], [t('Dates'), '', 'calendar'], [t('Participants'), 'text-end', 'users'], [t('Entries'), 'text-end', 'files'], [t('Accepted'), 'text-end', 'circle-check'], [t('Status'), 'text-end', '-']]);

// ---- Statistics
const pc = (a: number, b: number) => (b ? fmt(Math.round((a / b) * 100)) + '%' : '—');
const Y = computed<any[]>(() => ((d.value && d.value.years) || []).filter((y: any) => y.y));
const statFigs = computed(() => { const T = (d.value && d.value.totals) || {}; return [[t('Events'), T.events, 'calendar-event', ''], [t('Participants'), T.participants, 'users', ''], [t('Entries'), T.entries, 'files', ''], [t('Accepted'), T.approved, 'circle-check', pc(T.approved, T.entries)], [t('Accepted words'), T.words, 'abc', ''], [t('Wikis'), T.wikis, 'world', '']]; });
const yearSpec = computed(() => ({ type: 'line', steps: true, height: 240, legend: true, series: [{ name: t('Participants'), data: Y.value.map((y) => y.people) }, { name: t('Entries'), data: Y.value.map((y) => y.entries) }, { name: t('Accepted'), data: Y.value.map((y) => y.approved) }], labels: Y.value.map((y) => digits(String(y.y))), colors: ['purple', 'primary', 'green'] }));
const yearOf = (e: any) => (e.startDate ? new Date(e.startDate).getUTCFullYear() : 0);

// ---- Settings
const fileOf = (u: unknown) => { const m = String(u || '').match(/Special:FilePath\/([^?]+)/); return m ? 'File:' + decodeURIComponent(m[1]).replace(/_/g, ' ') : String(u || ''); };
const logoInput = ref('');
const logoShown = ref('');
let logoTimer = 0;
const logoSrc = (v: string) => {
  v = v.trim();
  const page = v.match(/^https:\/\/commons\.wikimedia\.org\/wiki\/(?:File|ফাইল):(.+)$/i);
  if (page) v = decodeURIComponent(page[1]); else if (/^https:\/\//.test(v)) return v;
  v = v.replace(/^(File|ফাইল|Image):/i, '').replace(/ /g, '_');
  return /\.(svg|png|jpe?g|gif|webp)$/i.test(v) ? 'https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(v) + '?width=160' : '';
};
function onLogo() { clearTimeout(logoTimer); logoTimer = window.setTimeout(() => { logoShown.value = logoSrc(logoInput.value); }, 400); }
watch(() => p.value.logoUrl, (u) => { logoShown.value = u || ''; }, { immediate: true });
const setTabs = computed(() => [['details', 'info-circle', 'Basic info'], ['links', 'link', 'Logo and links'], ...(d.value && d.value.teamEditable ? [['people', 'users', 'People']] : [])]);
const base = computed(() => (d.value ? d.value.base : ''));
const teamRows = computed(() => {
  if (!d.value || props.tab !== 'settings') return [];
  return [
    ...d.value.members.map((m: any) => ({ u: m.user, since: m.createdAt, roles: [{ key: m.role, remove: `${base.value}/team/${m.id}/remove` }] })),
    ...d.value.others.map((u: any) => ({ u, sub: tn('{n} event', '{n} events', u.events), roles: [{ key: 'organizer', remove: '' }] })),
  ];
});
const teamRoles = computed(() => ([['admin', 'Administrator', 'purple', 'shield-check'], ['member', 'Member', 'blue', 'user'], ['organizer', 'Organizer', 'teal', 'crown', true]] as [string, string, string, string, boolean?][]).filter((r) => r[0] !== 'organizer' || (d.value && d.value.others.length)));
const team = ref<InstanceType<typeof TeamTable> | null>(null);
const onSubmit = submitter(async (r: Reply, form: HTMLFormElement) => {
  if (r.ok === false) return;
  // A new profile gets its address when first saved: the page moves there.
  if (r.base && r.base !== base.value) { await router.replace(r.base + '/settings#details'); return; }
  if (form.querySelector('[name="username"]:not([type="hidden"])')) team.value?.clear();
  await load();
});
</script>

<template>
<NotFound v-if="missing" />
<div v-else-if="d" @click="onClick" @submit="onSubmit">
<div class="page-header d-print-none">
  <div class="container-xl">
    <ol class="breadcrumb mb-1"><li class="breadcrumb-item"><a href="/organizers">{{ t('Organizations') }}</a></li></ol>
    <div class="z-account-bar">
      <span :class="`z-lvl-logo${p.logoUrl ? '' : ' is-icon'}`" aria-hidden="true"><img v-if="p.logoUrl" :src="p.logoUrl" alt="" loading="lazy"><i v-else :class="`ti ti-${KIND_ICON[p.kind] || 'users-group'}`"></i></span>
      <div class="min-w-0">
        <h2 class="page-title">{{ H.name }}</h2>
        <div class="z-evhead-meta"><span v-if="p.localName && p.localName !== H.name">{{ p.localName }}</span><span v-if="p.kind"><i :class="`ti ti-${KIND_ICON[p.kind]}`"></i>{{ t(KIND_NAME[p.kind]) }}</span><span><i class="ti ti-calendar-event"></i>{{ tn('{n} event', '{n} events', H.events) }}</span><a v-if="p.website" :href="p.website" target="_blank" rel="noopener" :title="t('Website')"><i class="ti ti-world"></i>{{ site(p.website) }}</a><a v-if="p.wikiPage" :href="p.wikiPage" target="_blank" rel="noopener" :title="t('Wiki page')"><i class="ti ti-brand-wikipedia"></i></a></div>
      </div>
      <nav v-if="tabs.length > 1" class="z-seg ms-auto" :aria-label="H.name">
        <a v-for="[key, icon, label] in tabs" :key="key" :href="base + (key === 'overview' ? '' : `/${key}`)" :class="key === tab ? 'active' : ''" :aria-current="key === tab ? 'page' : undefined"><i :class="`ti ti-${icon}`"></i>{{ label }}</a>
      </nav>
    </div>
  </div>
</div>

<!-- Overview -->
<div v-if="tab === 'overview'" class="page-body"><div class="container-xl">
  <p v-if="p.description" class="text-secondary z-org-about mb-3">{{ p.description }}</p>
  <div class="z-ss-figs mb-3">
    <div v-for="[label, v, icon] in figs" :key="icon" class="card card-sm"><div class="card-body"><i :class="`ti ti-${icon}`"></i><b>{{ fmt(v || 0) }}</b><span>{{ label }}</span></div></div>
  </div>
  <div v-if="d.team.length" class="z-org-people mb-3" :aria-label="t('Team')">
    <i class="ti ti-users" :title="t('Team')"></i>
    <a v-for="u in d.team" :key="u.username" :href="`/users/${encodeURIComponent(u.username)}`" :title="`${u.username} · ${t(u.role)}`"><UserAvatar class="z-org-av" :name="u.username" :url="u.avatarUrl" /><span class="z-org-pn">{{ u.username }}<small>{{ t(u.role) }}</small></span></a>
  </div>
  <div v-if="H.places.length" class="z-org-eds mb-3"><i class="ti ti-stack-2 text-secondary" :title="t('Series')"></i><a v-for="l in H.places" :key="l.href" :href="l.href" :title="l.title">{{ l.title }}</a></div>
  <h2 class="z-ev-section-head z-sr-head"><span class="z-ev-ico"><i class="ti ti-calendar-event"></i></span><span class="z-ev-ht"><span class="z-ev-title">{{ t('Events') }}<span class="z-ev-count">{{ fmt(events.length) }}</span></span></span><span class="z-ev-rule"></span></h2>
  <div v-if="!events.length" class="card"><div class="empty"><div class="empty-img"><SpotArt kind="contest" /></div><p class="empty-title">{{ t('No public events yet.') }}</p></div></div>
  <template v-else>
  <ListFilter :state="state" :fields="fields" :sorts="[['', 'Newest first'], ['date:asc', 'Oldest first'], ['title:asc', 'Title']]" views :as-table="asTable" :shown="shownEvents.length" @view="view" />
  <div v-if="asTable" class="card">
    <div class="table-responsive"><table class="table table-vcenter card-table z-ed-table" data-sortable>
    <thead><tr><th v-for="[label, cls, ic] in evHeads" :key="label" :class="cls" :data-ic="ic || undefined" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ label }}<i class="ti ti-selector"></i></button></th></tr></thead>
    <tbody id="org-events">
      <tr v-for="e in shownEvents" :key="e.card.id" :class="`st-${e.row.status}`" :data-src="e.row.src" v-bind="lfAttrs(e)" :data-lf-text="e.row.langText + ' ' + e.lf.text">
        <td><template v-if="e.row.lang"><b>{{ e.row.lang.own }}</b><span v-if="e.row.lang.en !== e.row.lang.own" class="d-block text-secondary small fw-normal">{{ e.row.lang.en }}</span></template><template v-else>—</template></td>
        <td class="text-nowrap" :data-v="t(e.row.projLabel)"><span class="z-proj-name z-pc-ink" :style="`--z-proj: ${e.row.projColor}`">{{ t(e.row.projLabel) }}</span></td>
        <td><a :href="e.row.path">{{ e.row.title }}</a></td>
        <td class="text-nowrap" :data-v="e.row.srcOrder" v-html="e.row.srcBadge"></td>
        <td class="text-nowrap text-secondary small" :data-v="e.row.start">{{ e.row.dates }}</td>
        <td class="text-end z-ed-n" :data-v="e.row.participants">{{ fmt(e.row.participants) }}</td>
        <td class="text-end z-ed-n" :data-v="e.row.entries">{{ fmt(e.row.entries) }}</td>
        <td class="text-end z-ed-n text-green" :data-v="e.row.approved">{{ fmt(e.row.approved) }}</td>
        <td class="text-end"><span :class="`badge bg-${e.row.stBadge}-lt`">{{ t(e.row.stLabel) }}</span></td>
      </tr>
    </tbody>
  </table></div></div>
  <div v-else id="org-events" class="row row-cards">
    <div v-for="e in shownEvents" :key="e.card.id" class="col-md-6 col-xl-4" v-bind="lfAttrs(e)"><ContestCard :c="e.card" /></div>
  </div>
  </template>
</div></div>

<!-- Statistics -->
<div v-else-if="tab === 'statistics'" class="page-body"><div class="container-xl">
  <div v-if="!d.totals.entries && !d.totals.participants" class="card"><div class="empty"><div class="empty-img"><SpotArt kind="contest" /></div><p class="empty-title">{{ t('No numbers yet') }}</p></div></div>
  <template v-else>
  <div class="z-ss-figs mb-3">
    <div v-for="[label, v, icon, sub] in statFigs" :key="icon" class="card card-sm"><div class="card-body"><i :class="`ti ti-${icon}`"></i><b>{{ fmt(v || 0) }}</b><span>{{ label }}<template v-if="sub"> · {{ sub }}</template></span></div></div>
  </div>
  <div v-if="Y.length > 1" class="card mb-3">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-trending-up me-2"></i>{{ t('Year') }}</h3></div>
    <div class="card-body"><ZChart :spec="yearSpec" :label="t('Year')" /></div>
    <div class="table-responsive"><table class="table table-vcenter card-table z-an-table">
      <thead><tr><th>{{ t('Year') }}</th><th class="text-end" :title="t('Events')"><i class="ti ti-calendar-event"></i></th><th class="text-end">{{ t('Participants') }}</th><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Accepted') }}</th><th class="text-end">{{ t('Words') }}</th></tr></thead>
      <tbody><tr v-for="y in [...Y].reverse()" :key="y.y"><td class="fw-semibold">{{ digits(String(y.y)) }}</td><td class="text-end">{{ fmt(y.events) }}</td><td class="text-end">{{ fmt(y.people) }}</td><td class="text-end">{{ fmt(y.entries) }}</td><td class="text-end text-green">{{ fmt(y.approved) }}</td><td class="text-end">{{ fmt(y.words) }}</td></tr></tbody>
    </table></div>
  </div>
  <div class="card">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-event me-2"></i>{{ t('Events') }}</h3></div>
    <div class="table-responsive"><table class="table table-vcenter card-table z-an-table" data-sortable>
      <thead><tr><th v-for="[label, cls] in [[t('Event'), ''], [t('Year'), ''], [t('Participants'), 'text-end'], [t('Entries'), 'text-end'], [t('Accepted'), 'text-end'], [t('Words'), 'text-end']]" :key="label" :class="cls" aria-sort="none"><button type="button" class="z-sort-th" data-sort-col>{{ label }}<i class="ti ti-selector"></i></button></th></tr></thead>
      <tbody><tr v-for="e in d.events" :key="e.id">
        <td><a :href="e.path || '/contest/' + e.id">{{ e.title }}</a></td>
        <td :data-v="yearOf(e)">{{ yearOf(e) ? digits(String(yearOf(e))) : '—' }}</td>
        <td class="text-end" :data-v="e.people">{{ fmt(e.people) }}</td>
        <td class="text-end" :data-v="e.entries">{{ fmt(e.entries) }}</td>
        <td class="text-end text-green" :data-v="e.approved">{{ fmt(e.approved) }}</td>
        <td class="text-end" :data-v="e.words">{{ fmt(e.words) }}</td>
      </tr></tbody>
    </table></div>
  </div>
  </template>
</div></div>

<!-- Settings -->
<div v-else-if="tab === 'settings'" class="page-body"><div class="container-xl">
  <div class="card z-config z-side-tabs z-lvl-card">
    <div class="card-header">
      <ul class="nav nav-tabs card-header-tabs z-config-tabs" role="tablist">
        <li v-for="[key, icon, label] in setTabs" :key="key" class="nav-item step-item" role="presentation"><a :href="`#${key}`" class="nav-link" :data-pane-link="key"><span class="z-step-num"><i :class="`ti ti-${icon}`"></i></span><span class="z-step-label">{{ t(label) }}</span></a></li>
      </ul>
    </div>
    <div class="card-body">
      <form :key="`f-${d.base}-${p.updatedAt || ''}`" method="post" :action="base" class="z-lvl-form">
        <section data-pane="details"><div class="z-set-list">
            <div class="z-set-row"><label class="z-set-label" for="og-name">{{ t('Name in English') }}</label><div class="z-set-control is-stack"><input id="og-name" class="form-control" name="name" :value="p.name || H.name" maxlength="200" required lang="en" dir="ltr"></div></div>
            <div class="z-set-row"><label class="z-set-label" for="og-local">{{ t('Local name') }}</label><div class="z-set-control is-stack"><input id="og-local" class="form-control" name="localName" :value="p.localName || ''" maxlength="200"></div></div>
            <div class="z-set-row"><span class="z-set-label">{{ t('Address') }}</span><div class="z-set-control"><div class="form-control-plaintext" dir="ltr">/organizers/{{ p.slug || '…' }}</div></div></div>
            <div class="z-set-row"><label class="z-set-label" for="og-kind">{{ t('Kind') }}</label><div class="z-set-control"><select id="og-kind" class="form-select" name="kind"><option value="">—</option><option v-for="k in d.kinds" :key="k" :value="k" :selected="p.kind === k">{{ t(KIND_NAME[k]) }}</option></select></div></div>
            <div class="z-set-row is-wide"><label class="z-set-label" for="og-about">{{ t('About') }}</label><div class="z-set-control is-stack"><textarea id="og-about" class="form-control" name="description" rows="3" maxlength="5000" :value="p.description || ''"></textarea></div></div>
        </div></section>
        <section data-pane="links"><div class="z-set-list">
            <div class="z-set-row is-wide"><label class="z-set-label" for="og-logo">{{ t('Logo') }}</label><div class="z-set-control is-stack"><div class="d-flex align-items-center gap-2"><span class="z-org-logo z-org-ico flex-none" data-logo-preview><img v-if="logoShown" :src="logoShown" alt=""><i v-else class="ti ti-photo"></i></span><input id="og-logo" v-model="logoInput" class="form-control" name="logoUrl" @input="onLogo" placeholder="File:Logo.svg" dir="ltr"></div></div></div>
            <div class="z-set-row"><label class="z-set-label" for="og-web">{{ t('Website') }}</label><div class="z-set-control is-stack"><input id="og-web" class="form-control" name="website" type="url" :value="p.website || ''" placeholder="https://" dir="ltr"></div></div>
            <div class="z-set-row"><label class="z-set-label" for="og-wiki">{{ t('Wiki page') }}</label><div class="z-set-control is-stack"><input id="og-wiki" class="form-control" name="wikiPage" type="url" :value="p.wikiPage || ''" placeholder="https://meta.wikimedia.org/wiki/…" dir="ltr"></div></div>
        </div></section>
        <div class="z-lvl-save"><button class="btn btn-primary" type="submit"><i class="ti ti-device-floppy me-1"></i>{{ t('Save') }}</button></div>
      </form>
      <section v-if="d.teamEditable" data-pane="people">
        <TeamTable ref="team" :action="`${base}/team`" single :rows="teamRows" :roles="teamRoles" />
      </section>
    </div>
  </div>
</div></div>
</div>
</template>
