<!-- The front page. Visitors get it at
     /; people signed in start on their dashboard and have it at /home. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, shallowRef } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/lib/api';
import { shell, text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import SpotArt from '@/components/SpotArt.vue';
import UserAvatar from '@/components/UserAvatar.vue';
import HeroArt from './HeroArt.vue';
import HomeHead from './HomeHead.vue';
import ContestCard from './ContestCard.vue';
import CalendarMonth from './CalendarMonth.vue';

const props = defineProps<{ own?: boolean }>();
const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: unknown) => text.value.formatNumber(n);

const data = shallowRef<Record<string, any> | null>(null);
const calendar = shallowRef<any>(null);

// Like GitHub: the home page is for visitors; people signed in start on their dashboard (their home page is /home).
const away = shell.user && !props.own ? (route.query.home === '1' ? '/home' : '/dashboard') : !shell.user && props.own ? '/' : null;
if (away) router.replace(away);
else {
  setTitle('Zury — Wikimedia Contests & Events');
  api(`/api/home${route.query.month ? `?month=${encodeURIComponent(String(route.query.month))}` : ''}`).then((d) => { data.value = d; calendar.value = d.calendar; });
}
async function loadMonth(m: string | null) {
  calendar.value = await api(`/api/home/calendar${m ? `?month=${encodeURIComponent(m)}` : ''}`);
}

const H = computed(() => data.value?.home);
const allTime = computed(() => (H.value ? [['align-justified', H.value.totals.words, 'words accepted', '#3366cc'], ['file-text', H.value.totals.articles, 'articles accepted', '#339966'], ['users', H.value.totals.people, 'contributors', '#990000'], ['world', H.value.totals.wikis, 'wikis', '#006699'], ['calendar-event', data.value!.eventCount, 'public events', '#2a4b8d']] : []));
const thisMonth = computed(() => (H.value ? [['upload', H.value.month.entries, 'entries', '#3366cc'], ['align-justified', H.value.month.words, 'words accepted', '#339966'], ['users', H.value.month.people, 'contributors', '#990000']] : []));
const trendMax = computed(() => Math.max(1, ...((data.value?.trend as number[]) || [])));
const wikiMax = computed(() => (H.value && H.value.wikis.length ? Math.max(...H.value.wikis.map((w: any) => w.entries)) : 1));
// The bands keep alternating whether or not the communities show.
const calSoft = computed(() => !!H.value?.communities.length || !H.value?.top.length);
</script>

<template>
<template v-if="data">
<section class="z-hero2">
  <div class="container-xl z-hero2-body">
    <div class="z-hero2-text">
      <h1 class="display-5 lh-sm mb-3">{{ t("Run Wikimedia contests from one place.") }}</h1>
      <p class="fs-2 mb-4 lh-base">{{ t("Zury handles photo contests, writing contests, Wikidata drives and edit-a-thons: from registration and submissions to reviewers review and results.") }}</p>
      <div class="btn-list mb-4">
        <a v-if="shell.user" href="/dashboard" class="btn btn-primary btn-lg"><i class="ti ti-layout-dashboard me-1"></i>{{ t("Go to your dashboard") }}</a>
        <a v-else href="/login" class="btn btn-primary btn-lg"><i class="ti ti-brand-wikipedia me-1"></i>{{ t("Log in with Wikipedia") }}</a>
        <a href="/events/active" class="btn btn-lg"><i class="ti ti-calendar-event me-1"></i>{{ t("Browse events") }}</a>
      </div>
    </div>
    <div class="z-hero2-art"><HeroArt /></div>
  </div>
</section>

<section class="z-band">
  <div class="container-xl">
    <div class="z-nums">
      <div class="z-nums-col">
        <div class="z-pulse-head"><i class="ti ti-infinity"></i>{{ t('All time') }}</div>
        <div class="z-nums-grid">
          <div v-for="[icon, value, label, c1] in allTime" :key="label" class="z-num" :style="`--c1: ${c1}`"><span class="z-num-ico"><i :class="`ti ti-${icon}`"></i></span><span><b :data-count="value">{{ fmt(value) }}</b><small>{{ t(label) }}</small></span></div>
        </div>
      </div>
      <div class="z-nums-col">
        <div class="z-pulse-head"><i class="ti ti-calendar-month"></i>{{ t('This month') }}</div>
        <div class="z-nums-grid is-1">
          <div v-for="[icon, value, label, c1] in thisMonth" :key="label" class="z-num" :style="`--c1: ${c1}`"><span class="z-num-ico"><i :class="`ti ti-${icon}`"></i></span><span><b>{{ fmt(value) }}</b><small>{{ t(label) }}</small></span></div>
        </div>
        <div class="z-spark" :aria-label="t('Entries per day, last 30 days')" role="img"><i v-for="(v, i) in data.trend" :key="i" :style="`height:${Math.max(4, Math.round((v / trendMax) * 100))}%`" :title="fmt(v)"></i></div>
        <div class="z-pulse-note">{{ t('Entries per day, last 30 days') }}</div>
      </div>
      <div class="z-nums-col">
        <div class="z-pulse-head"><i class="ti ti-world"></i>{{ t('Wikis taking part') }}</div>
        <p v-if="!H.wikis.length" class="text-secondary m-0">{{ t('No entries yet.') }}</p>
        <template v-else>
          <div class="z-map" role="img" :aria-label="t('Wikis taking part, on a map')">
            <img src="/images/art/world-map.webp" width="1000" height="500" alt="" loading="lazy" decoding="async">
            <template v-for="w in H.wikis" :key="w.wiki"><span v-if="w.place" class="z-map-dot" :style="`left: ${w.place.x.toFixed(2)}%; top: ${(w.place.y / 0.82).toFixed(2)}%; --s: ${8 + Math.round((w.entries / wikiMax) * 14)}px`" :title="`${w.name} · ${tn('{n} entry', '{n} entries', w.entries)}`"></span></template>
          </div>
          <div class="z-wiki-bars">
            <a v-for="w in H.wikis.slice(0, 6)" :key="w.wiki" class="z-wkrow" :href="`/events?wiki=${w.wiki}`">
              <span class="z-wkrow-name">{{ w.name }}</span>
              <span class="z-wkrow-track"><i :style="`width: ${Math.max(4, Math.round((w.entries / wikiMax) * 100))}%`"></i></span>
              <span class="z-wkrow-n">{{ fmt(w.entries) }}</span>
            </a>
          </div>
        </template>
      </div>
    </div>
  </div>
</section>

<section class="z-band is-soft">
  <div class="container-xl">
    <HomeHead icon="player-play" :title="t('Running now')" :count="data.activeTotal" :sub="t('Events open for entries right now, on every wiki.')" more="/events/active" />
    <div v-if="H.ending.length" class="z-ending">
      <span class="z-ending-label"><i class="ti ti-hourglass-low"></i>{{ t('Ending soon') }}</span>
      <a v-for="c in H.ending" :key="c.id" class="z-ending-item" :href="c.href"><span class="text-truncate">{{ c.title }}</span><span :class="`badge bg-${c.days <= 3 ? 'red' : 'orange'}-lt`">{{ c.days === 0 ? t('Ends today') : tn('{n} day left', '{n} days left', c.days) }}</span></a>
    </div>
    <div v-if="!data.active.length" class="card"><div class="empty"><div class="empty-img"><SpotArt kind="contest" /></div><p class="empty-title">{{ t('No events are running right now.') }}</p></div></div>
    <div v-else class="row row-cards">
      <div v-for="c in data.active" :key="c.id" class="col-md-6 col-xl-4"><ContestCard :c="c" /></div>
    </div>
  </div>
</section>

<section v-if="data.recentDone.length" class="z-band">
  <div class="container-xl">
    <HomeHead icon="flag-check" :title="t('Recently finished')" more="/events/completed" />
    <div class="row row-cards">
      <div v-for="c in data.recentDone" :key="c.id" class="col-md-6 col-xl-4"><ContestCard :c="c" /></div>
    </div>
  </div>
</section>

<section v-if="H.projects.length" class="z-band is-soft">
  <div class="container-xl">
    <HomeHead icon="category" :title="t('Events by project')" :sub="t('Wikipedia, Commons, Wikidata and more.')" more="/events" />
    <div class="z-projects z-projects-wide">
      <a v-for="p in H.projects" :key="p.key" class="z-project card card-link" :href="`/events?project=${p.key}`" :style="`--z-proj: ${p.color}`">
        <span class="z-project-ico"><img v-if="p.logo" :src="p.logo" alt="" loading="lazy"><i v-else :class="`ti ti-${p.icon}`"></i></span>
        <span class="z-project-name">{{ t(p.label) }}</span>
        <span class="z-project-n">{{ tn('{n} event', '{n} events', p.total) }}<template v-if="p.running"> · <span class="text-green">{{ t('{n} running', { n: fmt(p.running) }) }}</span></template></span>
      </a>
    </div>
  </div>
</section>

<section v-if="H.series.length" class="z-band">
  <div class="container-xl">
    <HomeHead icon="stack-2" :title="t('Series')" :sub="t('Events that come back every year.')" more="/series" />
    <div class="z-series-grid z-series-wide">
      <a v-for="sr in H.series" :key="sr.slug" class="card card-sm card-link d-flex flex-row align-items-center gap-3 p-3" :href="`/${sr.slug}`">
        <img v-if="sr.logoUrl" :src="sr.logoUrl" width="40" height="40" alt="" loading="lazy" style="object-fit: contain"><span v-else class="avatar bg-primary-lt"><i class="ti ti-stack-2"></i></span>
        <span class="flex-fill min-w-0"><span class="d-block fw-medium text-truncate">{{ sr.title }}</span><span class="small text-secondary text-truncate d-block">{{ sr.shortDescription || tn('{n} edition', '{n} editions', sr.editions) }}</span></span>
        <i class="ti ti-chevron-right text-secondary"></i>
      </a>
    </div>
  </div>
</section>

<section v-if="H.top.length" class="z-band is-soft">
  <div class="container-xl">
    <HomeHead icon="star" :title="t('Top contributors this month')" :sub="t('By words and articles accepted.')" />
    <div class="z-top z-top-row">
      <div v-for="(p, i) in H.top" :key="p.username" class="z-top-item card">
        <UserAvatar :class="`z-top-avatar is-${Number(i) + 1}`" :name="p.username" :url="p.avatarUrl"><span class="z-medal">{{ fmt(Number(i) + 1) }}</span></UserAvatar>
        <span class="min-w-0"><span class="d-block fw-bold text-truncate">{{ p.username }}</span><span class="small text-secondary">{{ p.words ? t('{n} words', { n: fmt(p.words) }) : '' }}</span></span>
      </div>
    </div>
  </div>
</section>

<section v-if="H.communities.length" class="z-band">
  <div class="container-xl">
    <HomeHead icon="users-group" :title="t('Who runs events on Zury')" :sub="t('Communities and affiliates organizing public events.')" />
    <div class="z-communities">
      <a v-for="c in H.communities" :key="c.slug" class="z-community" :href="`/organizers/${encodeURIComponent(c.slug)}`"><i class="ti ti-users-group"></i>{{ c.name }} <small>{{ tn('{n} event', '{n} events', c.events) }}</small></a>
    </div>
  </div>
</section>

<section :class="`z-band${calSoft ? ' is-soft' : ''}`">
  <div class="container-xl">
    <HomeHead icon="calendar" :title="t('Calendar')" :sub="t('What runs when, this month.')" more="/events" />
    <CalendarMonth v-if="calendar" :cal="calendar" :lang="shell.lang?.code" @month="loadMonth" />
  </div>
</section>

<section :class="`z-band${calSoft ? '' : ' is-soft'}`">
  <div class="container-xl">
    <div class="z-cta">
      <h2 class="m-0">{{ t('Run an event for your community') }}</h2>
      <p class="text-secondary mt-2 mb-4">{{ t('Set up in minutes. Rules are checked for you.') }}</p>
      <div class="z-types">
        <div v-for="k in data.types" :key="k.key" class="z-type"><span class="z-type-ico"><i :class="`ti ti-${k.icon}`"></i></span><span>{{ t(k.label) }}</span></div>
      </div>
      <a class="btn btn-primary btn-lg mt-4" :href="shell.user ? '/create/event' : '/login'"><i class="ti ti-plus me-1"></i>{{ t('Start an event') }}</a>
    </div>
  </div>
</section>
</template>
</template>
