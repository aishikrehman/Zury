<!-- What a series is, at the top of its Statistics tab: its description, team, prizes, the current edition and its
     languages, communities and links. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { t, tn, fmt, fd, digits, statusOf, badgeOf } from '../srcKit';
import InlineEdit from './InlineEdit.vue';
import TeamStrip from './TeamStrip.vue';
import PrizeList from './PrizeList.vue';

const props = defineProps<{ v: any }>();
const sr = computed(() => props.v.series);
const summary = computed<any[]>(() => props.v.summary || []);
const CONTRIB: [string, string][] = [['edits', 'Edits'], ['added', 'Bytes added'], ['newPages', 'New pages'], ['contributors', 'Contributors']];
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
const toStart = computed(() => (featured.value && featured.value.startDate ? dayLeft(featured.value.startDate) : null));
const toEnd = computed(() => (featured.value && featured.value.endDate ? dayLeft(featured.value.endDate) : null));
const live = (s: string) => ['active', 'published', 'upcoming'].includes(s);
</script>

<template>
<div class="z-lvl-about">
      <div class="d-flex gap-3 align-items-start mb-3">
        <div class="min-w-0 flex-fill">
          <p v-if="sr.shortDescription" class="lead mb-1">{{ sr.shortDescription }}</p>
          <InlineEdit v-if="v.canRun" :action="`/series/${sr.slug}/update`" name="description" :value="sr.description" :label="t('Description')" multiline :maxlength="2000" :hidden="{ title: sr.title, back: 'statistics' }" view-tag="p" view-class="text-secondary m-0" :empty-text="t('Add a description')" />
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

</div>
</template>
