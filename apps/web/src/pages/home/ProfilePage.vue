<!-- A person's profile:
     who they are and their numbers, badges, teams and public events. Only the person themself (and platform
     administrators) see it; anyone else goes on to the person's Wikimedia account. The event filters work in place. -->
<script setup lang="ts">
import BusyToggle from '@/components/BusyToggle.vue';
import { toLogin } from './signIn';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, h, nextTick, ref, shallowRef, watch, type FunctionalComponent } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import NotFound from '@/pages/NotFound.vue';
import AccountHeader from './AccountHeader.vue';
import PillSelect from '@/components/PillSelect.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import SecHead from '@/components/SecHead.vue';
import ZChart from '@/pages/admin/ZChart.vue';

const Frame: FunctionalComponent<{ own: boolean }> = (props, { slots }) => (props.own
  ? h(AccountHeader, { tab: 'profile' }, slots)
  : h('div', { class: 'page-body' }, h('div', { class: 'container-xl' }, h('div', { class: 'row g-4 z-prof-layout' }, [
    h('aside', { class: 'col-lg-4 col-xl-3' }, h('div', { class: 'card z-prof-side' }, [slots.side?.(), slots.nav?.()])),
    h('div', { class: 'col-lg-8 col-xl-9' }, slots.default?.()),
  ]))));
const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number, v?: Record<string, unknown>) => text.value.tn(one, other, n, v);
const fmt = (n: unknown) => text.value.formatNumber(n);
const fd = (d: unknown, tz?: string | null) => text.value.formatDate(d, tz || undefined);
const P = shallowRef<Record<string, any> | null>(null);
const setBusy = (b: unknown) => { P.value = { ...P.value!, busy: b }; };
const missing = shallowRef(false);
let loaded = '';

async function load() {
  const name = String(route.params.username || '');
  if (loaded === name) return;
  loaded = name;
  missing.value = false;
  try {
    const r = await api<Record<string, any>>(`/api/home/profile/${encodeURIComponent(name)}`);
    if (r.go) { location.replace(r.go); return; }
    P.value = r;
    setTitle(`${r.user.username} — Zury`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { loaded = ''; await toLogin(); return; }
    if (e instanceof ApiError && e.status === 404) { P.value = null; missing.value = true; setTitle('User Not Found'); } else throw e;
  }
}
watch(() => route.params.username, () => { if (route.params.username) load(); }, { immediate: true });

const RUNNING = ['published', 'upcoming', 'active', 'submission_closed', 'under_review'];
const show = computed(() => (['organized', 'reviewer', 'participated'].includes(String(route.query.show)) ? String(route.query.show) : null));
const when = computed(() => (['running', 'done'].includes(String(route.query.when)) ? String(route.query.when) : 'all'));
const groups = computed(() => (P.value ? [
  { key: 'organized', heading: t('Organized'), items: P.value.organized as any[] },
  { key: 'reviewer', heading: t('Reviewer'), items: P.value.judged as any[] },
  { key: 'participated', heading: t('Participated'), items: P.value.participated as any[] },
] : []));
const pick = computed(() => (show.value ? groups.value.find((g) => g.key === show.value)! : (groups.value.find((g) => g.items.length) || groups.value[0])));
const qs = (k: string) => (typeof route.query[k] === 'string' ? String(route.query[k]) : '');
const F = computed(() => ({ type: qs('type'), wiki: qs('wiki'), series: qs('series'), q: qs('q').trim().toLowerCase(), sort: ['oldest', 'title'].includes(qs('sort')) ? qs('sort') : 'newest' }));
const uniq = (xs: unknown[]) => [...new Set(xs.filter(Boolean) as string[])].sort((a, b) => a.localeCompare(b));
const allItems = computed(() => groups.value.flatMap((g) => g.items));
const opts = computed(() => ({ types: uniq(allItems.value.map((c) => c.typeLabel)), wikis: uniq(allItems.value.map((c) => c.wikiName)), series: uniq(allItems.value.map((c) => c.seriesTitle)) }));
const filtered = computed(() => !!(F.value.type || F.value.wiki || F.value.series || F.value.q || when.value !== 'all' || F.value.sort !== 'newest'));
const list = computed(() => {
  if (!pick.value) return [];
  const f = F.value;
  const out = pick.value.items.filter((c) => (when.value === 'all' || (when.value === 'running' ? RUNNING.includes(c.status) : !RUNNING.includes(c.status)))
    && (!f.type || c.typeLabel === f.type) && (!f.wiki || c.wikiName === f.wiki) && (!f.series || c.seriesTitle === f.series)
    && (!f.q || `${c.title} ${c.wikiName} ${c.seriesTitle || ''}`.toLowerCase().includes(f.q)));
  const at = (c: any) => (c.startDate ? new Date(c.startDate).getTime() : 0);
  return f.sort === 'title' ? out.sort((a, b) => String(a.title).localeCompare(String(b.title))) : f.sort === 'oldest' ? out.sort((a, b) => at(a) - at(b)) : out;
});
const allIds = computed(() => new Set(groups.value.flatMap((g) => g.items.map((c) => c.id))));
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v != null && v !== 'all' && v !== 'newest')) as Record<string, string>;
const q = (o: { show?: string; when?: string }) => ({ path: route.path, query: clean({ ...route.query, show: o.show || pick.value!.key, when: o.when ?? when.value }) });
const setF = (patch: Record<string, string>) => router.replace({ path: route.path, query: clean({ ...route.query, show: pick.value!.key, ...patch }), hash: '' });
const qText = ref(qs('q'));
let qTimer: ReturnType<typeof setTimeout> | undefined;
watch(qText, (v) => { clearTimeout(qTimer); qTimer = setTimeout(() => setF({ q: v.trim() }), 200); });
const resetF = () => { qText.value = ''; router.replace({ path: route.path, query: { show: pick.value!.key } }); };
const figs = computed(() => {
  const n = P.value!.numbers;
  return ([
    ['calendar-event', allIds.value.size, t('Events'), q({ show: pick.value!.key, when: 'all' })],
    ['files', n.entries, t('Entries'), q({ show: 'participated', when: 'all' })],
    ['circle-check', n.accepted, t('Accepted'), q({ show: 'participated', when: 'all' })],
    ['letter-case', n.words, t('Words'), q({ show: 'participated', when: 'all' })],
    ['grid-scan', n.reviews, t('Reviews'), q({ show: 'reviewer', when: 'all' })],
  ] as [string, number, string, ReturnType<typeof q>][]).filter(([, v]) => v);
});
async function toEvents(to: ReturnType<typeof q>) {
  await router.push(to);
  await nextTick();
  document.getElementById('prof-events')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
const mine = (id: number) => (P.value!.mine[id] || { entries: 0, accepted: 0, reviews: 0 }) as { entries: number; accepted: number; reviews: number };
const away = computed(() => P.value?.user.lastLoginAt === null);
const avatarLabel = computed(() => (away.value ? t('{name} · has not logged in to Zury yet', { name: P.value!.user.username }) : P.value!.user.username));
const perEvent = computed(() => {
  if (!P.value) return null;
  const rows = (P.value.participated as any[]).map((c) => ({ c, m: mine(c.id) })).filter((r) => r.m.entries).sort((a, b) => b.m.entries - a.m.entries).slice(0, 10);
  if (!rows.length) return null;
  return { type: 'bar', horizontal: true, stacked: true, legend: true, height: Math.max(180, rows.length * 34 + 60), labels: rows.map((r) => r.c.title), series: [{ name: t('Accepted'), data: rows.map((r) => r.m.accepted) }, { name: t('Other entries'), data: rows.map((r) => Math.max(0, r.m.entries - r.m.accepted)) }], colors: ['green', 'primary'] };
});
const monthly = computed(() => {
  const a = P.value && P.value.activity;
  if (!a) return null;
  const f = new Intl.DateTimeFormat(text.value.lang.locale || undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' });
  const withReviews = (a.reviews as number[]).some((n) => n > 0);
  const withEntries = (a.entries as number[]).some((n) => n > 0);
  if (!withReviews && !withEntries) return null;
  return { type: 'bar', height: 240, legend: withReviews && withEntries, labels: (a.labels as string[]).map((l) => f.format(new Date(l))), series: [...(withEntries ? [{ name: t('Entries'), data: a.entries }] : []), ...(withReviews ? [{ name: t('Reviews'), data: a.reviews }] : [])], colors: [...(withEntries ? ['primary'] : []), ...(withReviews ? ['green'] : [])] };
});
const wikisOf = (r: any) => (r.wikis.length > 1 ? tn('{n} wiki', '{n} wikis', r.wikis.length) : r.wikis[0] || '');
</script>

<template>
  <NotFound v-if="missing" />
  <Frame v-else-if="P" :own="P.own">
    <template #side>
          <div class="z-prof-id">
            <UserAvatar :class="['avatar avatar-xl rounded-circle bg-primary-lt', { 'z-not-joined': away }]" :name="P.user.username" :url="P.user.avatarUrl" :title="avatarLabel" role="img" :aria-label="avatarLabel" />
            <span v-if="P.busy" class="badge bg-orange-lt mt-2" :title="P.busy.until ? t('Busy until {when}', { when: fd(P.busy.until) }) : undefined"><i class="ti ti-coffee me-1"></i>{{ t('Busy now') }}</span>
            <h1 class="z-prof-side-name">{{ P.user.username }}</h1>
            <BusyToggle v-if="P.own" class="justify-content-center my-1" :busy="P.busy" @change="setBusy" />
            <a :href="P.user.centralAuth" rel="noopener" target="_blank" class="small"><i class="ti ti-external-link me-1"></i>{{ t('Wikimedia account') }}</a>
          </div>
          <ul class="list-unstyled z-prof-side-facts">
            <li :title="t('Home wiki')"><i class="ti ti-home"></i><span>{{ P.user.homeWikiName }}</span></li>
            <li v-if="P.user.wikimediaRegisteredAt" :title="t('Wikimedia account since')"><i class="ti ti-world"></i><span>{{ fd(P.user.wikimediaRegisteredAt) }}</span></li>
            <li v-if="P.user.createdAt" :title="t('Joined Zury')"><i class="ti ti-user-plus"></i><span>{{ fd(P.user.createdAt) }}</span></li>
          </ul>
          <ul v-if="P.roles.length" class="list-unstyled z-prof-side-roles">
            <li v-for="r in P.roles" :key="r.label" :title="r.wikis.length > 1 ? r.wikis.join(', ') : t(r.description)"><i :class="`ti ti-${r.source === 'zury' ? 'shield-check' : 'world'}`"></i><span>{{ t(r.label) }}<template v-if="wikisOf(r)"> <span class="opacity-75">· {{ wikisOf(r) }}</span></template></span></li>
          </ul>
          <nav v-if="figs.length" class="z-prof-side-figs" :aria-label="t('Numbers')">
            <RouterLink v-for="[icon, n, label, to] in figs" :key="icon" :to="to" :title="label" @click.prevent="toEvents(to)"><i :class="`ti ti-${icon}`"></i><span>{{ label }}</span><b>{{ fmt(n) }}</b></RouterLink>
          </nav>
    </template>
    <template #nav>
          <nav class="z-prof-side-nav" :aria-label="t('Profile')">
            <a href="#prof-badges" @click.prevent="go('prof-badges')"><i class="ti ti-medal"></i>{{ t('Badges') }}<b>{{ t('Level {n}', { n: fmt(P.badges.level) }) }}</b></a>
            <a v-if="P.teams.length" href="#prof-team" @click.prevent="go('prof-team')"><i class="ti ti-users-group"></i>{{ t('Team') }}<b>{{ fmt(P.teams.length) }}</b></a>
            <a href="#prof-events" @click.prevent="go('prof-events')"><i class="ti ti-calendar-event"></i>{{ t('Events') }}<b>{{ fmt(allIds.size) }}</b></a>
          </nav>
    </template>
    <template #default>
        <section id="prof-badges" class="mb-4">
          <SecHead icon="medal" :title="t('Badges')" />
          <div class="card z-badges">
            <div class="card-header">
              <span class="z-level" :title="t('{n} of {m} steps', { n: fmt(P.badges.steps), m: fmt(P.badges.all) })"><i class="ti ti-crown"></i>{{ t('Level {n}', { n: fmt(P.badges.level) }) }}</span>
              <span v-if="P.badges.goal" class="small text-secondary ms-auto text-truncate"><i class="ti ti-target-arrow me-1"></i>{{ t('Next: {n} {what}', { n: fmt(P.badges.goal.next), what: t(P.badges.goal.label).toLowerCase() }) }}</span>
            </div>
            <div class="card-body z-badge-row">
              <div v-for="b in P.badges.list" :key="b.key" :class="['z-badge', { 'is-locked': !b.step }, `text-${b.color}`]" :style="`--c: var(--zury-${b.color})`" :title="`${t(b.label)}: ${fmt(b.n)}${b.next ? ' → ' + fmt(b.next) : ''}`">
                <span class="z-badge-ring" :style="`--p: ${b.pct}`"><i :class="`ti ti-${b.icon}`"></i><b v-if="b.step">{{ fmt(b.step) }}</b></span>
                <small>{{ t(b.label) }}</small>
                <button v-if="b.wiki" type="button" class="z-badge-wiki" :data-copy="b.wiki" :title="t('Copy as a wiki medal for your user page')" :aria-label="t('Copy as a wiki medal for your user page')"><i class="ti ti-medal"></i></button>
              </div>
            </div>
          </div>
        </section>
        <section v-if="P.teams.length" id="prof-team" class="mb-4">
          <SecHead icon="users-group" :title="t('Team')" />
          <nav class="z-prof-teams" :aria-label="t('Team')">
            <RouterLink v-for="x in P.teams" :key="x.href" :to="x.href" :title="`${x.name} · ${t(x.role)}`"><span class="z-prof-team-av"><img v-if="x.logo" :src="x.logo" alt="" loading="lazy"><i v-else :class="`ti ti-${x.icon}`"></i></span><span class="min-w-0"><span class="z-prof-team-n">{{ x.name }}</span><small>{{ t(x.role) }}</small></span><i class="ti ti-chevron-right z-prof-team-go"></i></RouterLink>
          </nav>
        </section>
        <section v-if="monthly || perEvent" id="prof-activity" class="mb-4">
          <SecHead icon="chart-bar" :title="t('Activity')" />
          <div class="row row-cards">
            <div v-if="monthly" :class="perEvent ? 'col-xl-6' : 'col-12'"><div class="card h-100">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-calendar-month me-2"></i>{{ t('Each month') }}</h3></div>
              <div class="card-body"><ZChart tools :spec="monthly" :label="t('Each month')" /></div>
            </div></div>
            <div v-if="perEvent" :class="monthly ? 'col-xl-6' : 'col-12'"><div class="card h-100">
              <div class="card-header"><h3 class="card-title"><i class="ti ti-files me-2"></i>{{ t('Entries per event') }}</h3></div>
              <div class="card-body"><ZChart tools :spec="perEvent" :label="t('Entries per event')" /></div>
            </div></div>
          </div>
        </section>
        <section id="prof-events">
          <SecHead icon="calendar-event" :title="t('Events')" />
          <div class="z-prof-chips" role="group" :aria-label="t('Events')">
            <RouterLink v-for="g in groups" :key="g.key" :class="['z-prof-chip', { 'is-on': g.key === pick!.key }]" :to="q({ show: g.key })" replace>{{ g.heading }}<b>{{ fmt(g.items.length) }}</b></RouterLink>
          </div>
          <div class="z-events-toolbar z-prof-tools">
            <div class="input-icon z-events-search"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input v-model="qText" type="search" class="form-control form-control-sm" enterkeyhint="search" autocomplete="off" :placeholder="t('Title or community')" :aria-label="t('Search')"></div>
            <div class="z-events-pills">
              <PillSelect icon="circle-dot" :title="t('Status')" :value="when" :on="when !== 'all'" :options="[['all', t('All')], ['running', t('Running')], ['done', t('Finished')]]" @change="(v) => setF({ when: v })" />
              <PillSelect v-if="opts.types.length > 1" icon="filter" :title="t('Type')" :value="F.type" :on="!!F.type" :options="[['', t('All types')], ...opts.types.map((x) => [x, t(x)] as [string, string])]" @change="(v) => setF({ type: v })" />
              <PillSelect v-if="opts.wikis.length > 1" icon="world" :title="t('Wiki')" :value="F.wiki" :on="!!F.wiki" :options="[['', t('All wikis')], ...opts.wikis.map((x) => [x, x] as [string, string])]" @change="(v) => setF({ wiki: v })" />
              <PillSelect v-if="opts.series.length > 1" icon="stack-2" :title="t('Series')" :value="F.series" :on="!!F.series" :options="[['', t('All series')], ...opts.series.map((x) => [x, x] as [string, string])]" @change="(v) => setF({ series: v })" />
              <PillSelect icon="sort-descending" :title="t('Sort')" :value="F.sort" :on="F.sort !== 'newest'" :options="[['newest', t('Newest first')], ['oldest', t('Oldest first')], ['title', t('Title')]]" @change="(v) => setF({ sort: v })" />
              <button v-if="filtered" type="button" class="z-pill is-reset" :title="t('Reset')" :aria-label="t('Reset')" @click="resetF"><i class="ti ti-x"></i></button>
            </div>
          </div>
          <div v-if="!list.length" class="card"><div class="card-body text-secondary text-center py-5"><i class="ti ti-calendar-off d-block mb-2" style="font-size: 2rem"></i>{{ t('No events here.') }}</div></div>
          <div v-else :key="`${pick!.key}-${when}-${F.type}-${F.wiki}-${F.series}-${F.sort}-${F.q}`" class="card">
            <table class="table table-vcenter card-table z-prof-table" data-sortable>
              <thead><tr>
                <th>{{ t('Event') }}</th><th>{{ t('Status') }}</th><th>{{ t('Dates') }}</th>
                <template v-if="pick!.key === 'participated'"><th class="text-end">{{ t('Entries') }}</th><th class="text-end">{{ t('Accepted') }}</th></template>
                <th v-else-if="pick!.key === 'reviewer'" class="text-end">{{ t('Reviews') }}</th>
                <th v-else class="text-end">{{ t('Participants') }}</th>
              </tr></thead>
              <tbody data-clip="10" :data-clip-label="t('Show {n} more')">
                <tr v-for="c in list" :key="c.id">
                  <td class="z-pt-title" :data-v="c.title"><RouterLink class="fw-medium" :to="c.href">{{ c.title }}</RouterLink><div class="text-secondary small text-truncate">{{ t(c.typeLabel) }} · {{ c.wikiName }}<template v-if="c.seriesTitle"> · {{ c.seriesTitle }}</template></div></td>
                  <td class="z-pt-status" :data-v="c.status"><span :class="`badge bg-${c.stBadge}-lt`">{{ t(c.stLabel) }}</span></td>
                  <td class="z-pt-date text-secondary small text-nowrap" :data-v="c.startDate ? new Date(c.startDate).getTime() : 0">{{ c.startDate ? fd(c.startDate, c.timezone) : '—' }}<template v-if="c.endDate"> – {{ fd(c.endDate, c.timezone) }}</template></td>
                  <template v-if="pick!.key === 'participated'">
                    <td class="z-pt-n text-end" :data-v="mine(c.id).entries"><i class="ti ti-files"></i>{{ fmt(mine(c.id).entries) }}</td>
                    <td class="z-pt-n text-end text-green" :data-v="mine(c.id).accepted"><i class="ti ti-circle-check"></i>{{ fmt(mine(c.id).accepted) }}</td>
                  </template>
                  <td v-else-if="pick!.key === 'reviewer'" class="z-pt-n text-end" :data-v="mine(c.id).reviews"><i class="ti ti-grid-scan"></i>{{ fmt(mine(c.id).reviews) }}</td>
                  <td v-else class="z-pt-n text-end" :data-v="c.participants"><i class="ti ti-users"></i>{{ fmt(c.participants) }}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
    </template>
  </Frame>
</template>
