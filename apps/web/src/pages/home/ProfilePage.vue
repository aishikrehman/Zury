<!-- A person's profile:
     who they are and their numbers, badges, teams and public events. Only the person themself (and platform
     administrators) see it; anyone else goes on to the person's Wikimedia account. The event filters work in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, h, nextTick, shallowRef, watch, type FunctionalComponent } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import NotFound from '@/pages/NotFound.vue';
import AccountHeader from './AccountHeader.vue';

// Own profile: in the account frame (Profile / Dashboard / Settings); an administrator looking: a plain page.
const Frame: FunctionalComponent<{ own: boolean }> = (props, { slots }) => (props.own
  ? h(AccountHeader, { tab: 'profile' }, slots)
  : h('div', { class: 'page-body' }, h('div', { class: 'container-xl' }, h('div', { class: 'row g-4' }, slots.default?.()))));
const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number, v?: Record<string, unknown>) => text.value.tn(one, other, n, v);
const fmt = (n: unknown) => text.value.formatNumber(n);
const fd = (d: unknown, tz?: string | null) => text.value.formatDate(d, tz || undefined);
const P = shallowRef<Record<string, any> | null>(null);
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
const list = computed(() => (pick.value ? pick.value.items.filter((c) => when.value === 'all' || (when.value === 'running' ? RUNNING.includes(c.status) : !RUNNING.includes(c.status))) : []));
const allIds = computed(() => new Set(groups.value.flatMap((g) => g.items.map((c) => c.id))));
const q = (o: { show?: string; when?: string }) => ({ path: route.path, query: { show: o.show || pick.value!.key, ...(o.when && o.when !== 'all' ? { when: o.when } : {}) } });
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
const mine = (id: number) => (P.value!.mine[id] || { entries: 0, accepted: 0, reviews: 0 }) as { entries: number; accepted: number; reviews: number };
const away = computed(() => P.value?.user.lastLoginAt === null);
const avatarLabel = computed(() => (away.value ? t('{name} · has not logged in to Zury yet', { name: P.value!.user.username }) : P.value!.user.username));
// Several wikis as a count, the names on hover; one by name.
const wikisOf = (r: any) => (r.wikis.length > 1 ? tn('{n} wiki', '{n} wikis', r.wikis.length) : r.wikis[0] || '');
</script>

<template>
  <NotFound v-if="missing" />
  <Frame v-else-if="P" :own="P.own">
        <div class="col-12">
          <section class="z-hero z-prof-hero mb-3">
            <div class="z-hero-text">
              <div class="z-prof-who">
                <div class="z-prof-avatar">
                  <span v-if="P.user.avatarUrl" :class="['avatar avatar-xl rounded-circle', { 'z-not-joined': away }]" :style="`background-image: url('${P.user.avatarUrl}')`" :title="avatarLabel" role="img" :aria-label="avatarLabel"></span>
                  <span v-else :class="['avatar avatar-xl rounded-circle bg-primary-lt', { 'z-not-joined': away }]" :title="avatarLabel">{{ P.user.username.charAt(0).toUpperCase() }}</span>
                </div>
                <div class="min-w-0">
                  <h1 class="z-hero-hello">{{ P.user.username }}</h1>
                  <div class="z-prof-facts text-secondary">
                    <span :title="t('Home wiki')"><i class="ti ti-home"></i>{{ P.user.homeWikiName }}</span>
                    <span v-if="P.user.wikimediaRegisteredAt" :title="t('Wikimedia account since')"><i class="ti ti-world"></i>{{ fd(P.user.wikimediaRegisteredAt) }}</span>
                    <span v-if="P.user.createdAt" :title="t('Joined Zury')"><i class="ti ti-user-plus"></i>{{ fd(P.user.createdAt) }}</span>
                    <a :href="P.user.centralAuth" rel="noopener" target="_blank" :title="t('Wikimedia account')"><i class="ti ti-external-link"></i>{{ t('Wikimedia account') }}</a>
                  </div>
                </div>
              </div>
              <div v-if="figs.length" class="z-hero-figs">
                <RouterLink v-for="[icon, n, label, to] in figs" :key="icon" :to="to" :title="label" @click.prevent="toEvents(to)"><i :class="`ti ti-${icon}`"></i><b>{{ fmt(n) }}</b><span>{{ label }}</span></RouterLink>
              </div>
              <div v-if="P.roles.length" class="z-prof-roles">
                <ul class="list-unstyled m-0 z-role-list">
                  <li v-for="r in P.roles" :key="r.label" :title="r.wikis.length > 1 ? r.wikis.join(', ') : t(r.description)"><i :class="`ti ti-${r.source === 'zury' ? 'shield-check' : 'world'} text-secondary`"></i><span>{{ t(r.label) }}<template v-if="wikisOf(r)"> <span class="text-secondary">· {{ wikisOf(r) }}</span></template></span></li>
                </ul>
              </div>
            </div>
            <svg class="z-hero-art" viewBox="0 0 480 220" preserveAspectRatio="xMidYMid meet" aria-hidden="true" focusable="false">
              <path d="M30 180 C 120 130, 170 210, 250 160 S 380 80, 450 120" fill="none" stroke="#3366cc" stroke-opacity=".25" stroke-width="2" stroke-dasharray="4 7"/>
              <g transform="translate(60 46) rotate(-5)">
                <rect width="150" height="104" rx="14" fill="#fff" stroke="#3366cc" stroke-width="2"/>
                <circle cx="36" cy="38" r="18" fill="#3366cc" fill-opacity=".15" stroke="#3366cc" stroke-width="2"/>
                <circle cx="36" cy="33" r="6" fill="#3366cc"/><path d="M24 48 a12 9 0 0 1 24 0" fill="#3366cc"/>
                <rect x="64" y="26" width="62" height="7" rx="3.5" fill="#3366cc" fill-opacity=".8"/>
                <rect x="64" y="40" width="44" height="5" rx="2.5" fill="#3366cc" fill-opacity=".25"/>
                <rect x="18" y="72" width="30" height="16" rx="8" fill="#14a073" fill-opacity=".2"/>
                <rect x="54" y="72" width="38" height="16" rx="8" fill="#f59f00" fill-opacity=".25"/>
                <rect x="98" y="72" width="34" height="16" rx="8" fill="#3366cc" fill-opacity=".15"/>
              </g>
              <g transform="translate(286 104)">
                <circle r="54" fill="#3366cc" fill-opacity=".06" stroke="#3366cc" stroke-opacity=".2" stroke-width="10"/>
                <circle r="54" fill="none" stroke="#3366cc" stroke-width="10" stroke-linecap="round" stroke-dasharray="230 400" transform="rotate(-90)"/>
                <path d="M-18 6 L-10 -14 L0 2 L10 -14 L18 6 Z" fill="#f59f00" stroke="#c77700" stroke-width="2" stroke-linejoin="round"/>
                <rect x="-18" y="10" width="36" height="6" rx="3" fill="#c77700"/>
              </g>
              <g transform="translate(392 30)">
                <path d="M8 0 L22 34 M48 0 L34 34" stroke="#3366cc" stroke-width="10" stroke-linecap="round"/>
                <circle cx="28" cy="58" r="26" fill="#f59f00" stroke="#c77700" stroke-width="2.5"/>
                <path d="M28 44 l4 9 l10 1 l-7 7 l2 10 l-9 -5 l-9 5 l2 -10 l-7 -7 l10 -1 Z" fill="#fff"/>
              </g>
              <g transform="translate(372 136) rotate(5)">
                <rect width="82" height="58" rx="11" fill="#fff" stroke="#3366cc" stroke-width="2"/>
                <rect x="12" y="14" width="40" height="6" rx="3" fill="#3366cc" fill-opacity=".7"/>
                <rect x="12" y="27" width="52" height="5" rx="2.5" fill="#3366cc" fill-opacity=".22"/>
                <circle cx="66" cy="42" r="11" fill="#14a073"/><path d="M60.5 42 l4 4 l7 -8" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
              </g>
              <g fill="#3366cc"><path d="M222 26 l3 8 l8 3 l-8 3 l-3 8 l-3 -8 l-8 -3 l8 -3 Z" fill-opacity=".7"/><circle cx="356" cy="22" r="3" fill-opacity=".5"/><circle cx="40" cy="196" r="4" fill="#14a073" fill-opacity=".6"/><circle cx="470" cy="112" r="3" fill-opacity=".5"/></g>
            </svg>
          </section>
        </div>
        <div class="col-12">
          <div class="z-dash-sep"><span class="z-dash-sep-ic"><i class="ti ti-medal"></i></span><span class="z-dash-sep-t">{{ t('Badges') }}</span></div>
          <div class="card z-badges">
            <div class="card-header">
              <span class="z-level" :title="t('{n} of {m} steps', { n: fmt(P.badges.steps), m: fmt(P.badges.all) })"><i class="ti ti-crown"></i>{{ t('Level {n}', { n: fmt(P.badges.level) }) }}</span>
              <span v-if="P.badges.goal" class="small text-secondary ms-auto text-truncate"><i class="ti ti-target-arrow me-1"></i>{{ t('Next: {n} {what}', { n: fmt(P.badges.goal.next), what: t(P.badges.goal.label).toLowerCase() }) }}</span>
            </div>
            <div class="card-body z-badge-row">
              <div v-for="b in P.badges.list" :key="b.key" :class="['z-badge', { 'is-locked': !b.step }, `text-${b.color}`]" :style="`--c: var(--tblr-${b.color})`" :title="`${t(b.label)}: ${fmt(b.n)}${b.next ? ' → ' + fmt(b.next) : ''}`">
                <span class="z-badge-ring" :style="`--p: ${b.pct}`"><i :class="`ti ti-${b.icon}`"></i><b v-if="b.step">{{ fmt(b.step) }}</b></span>
                <small>{{ t(b.label) }}</small>
                <button v-if="b.wiki" type="button" class="z-badge-wiki" :data-copy="b.wiki" :title="t('Copy as a wiki medal for your user page')" :aria-label="t('Copy as a wiki medal for your user page')"><i class="ti ti-medal"></i></button>
              </div>
            </div>
          </div>
        </div>
        <div v-if="P.teams.length" class="col-12">
          <div class="z-dash-sep"><span class="z-dash-sep-ic"><i class="ti ti-users-group"></i></span><span class="z-dash-sep-t">{{ t('Team') }}</span></div>
          <div class="z-org-people" :aria-label="t('Team')">
            <RouterLink v-for="x in P.teams" :key="x.href" :to="x.href" :title="`${x.name} · ${t(x.role)}`"><span class="z-org-av"><img v-if="x.logo" :src="x.logo" alt="" loading="lazy"><i v-else :class="`ti ti-${x.icon}`"></i></span><span class="z-org-pn">{{ x.name }}<small>{{ t(x.role) }}</small></span></RouterLink>
          </div>
        </div>
        <div id="prof-events" class="col-12">
          <div class="z-dash-sep"><span class="z-dash-sep-ic"><i class="ti ti-calendar-event"></i></span><span class="z-dash-sep-t">{{ t('Events') }}</span></div>
          <div class="z-prof-filter" role="group" :aria-label="t('Events')">
            <RouterLink v-for="g in groups" :key="g.key" :class="['z-chip', { 'is-on': g.key === pick!.key }]" :to="q({ show: g.key, when })">{{ g.heading }} <b>{{ fmt(g.items.length) }}</b></RouterLink>
            <select class="form-select form-select-sm w-auto ms-auto" :aria-label="t('Status')" :value="when" @change="router.push(q({ when: ($event.target as HTMLSelectElement).value }))">
              <option v-for="[k, label] in [['all', t('All')], ['running', t('Running')], ['done', t('Finished')]]" :key="k" :value="k">{{ label }}</option>
            </select>
          </div>
          <div v-if="!list.length" class="card"><div class="card-body text-secondary text-center py-5"><i class="ti ti-calendar-off d-block mb-2" style="font-size: 2rem"></i>{{ t('No events here.') }}</div></div>
          <div v-else :key="`${pick!.key}-${when}`" class="card">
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
        </div>
  </Frame>
</template>
