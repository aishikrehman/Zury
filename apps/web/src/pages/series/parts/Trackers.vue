<!-- What a series or an edition tracks elsewhere, with its numbers: Feather
     and Fountain numbers come with the page; CampWiz and Dashboard ones are linked to. Nothing is copied. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { t, fmt } from '../srcKit';

const props = defineProps<{ trackers: any[] }>();
const ready = computed(() => props.trackers.filter((x) => (x.kind === 'fountain' || x.kind === 'feather') && x.data && !x.pending && !x.failed));
const sum = (k: string) => ready.value.reduce((n, x) => n + (Number(x.data[k]) || 0), 0);
const people = computed(() => new Set(ready.value.flatMap((x) => x.data.users || [])).size);
const rows = computed(() => props.trackers.map((tr) => {
  const d = tr.data || {}; const isFe = tr.kind === 'feather'; const isF = tr.kind === 'fountain' || isFe;
  const name = isF ? d.name || tr.code : (d.info && d.info.name) || d.category || tr.code;
  const link = isFe ? d.url || '#' : isF ? 'https://fountain.toolforge.org/editathons/' + encodeURIComponent(tr.code) : /^https?:/.test(tr.code) ? tr.code : tr.code ? 'https://campwiz.toolforge.org/campaign/' + encodeURIComponent(tr.code) : 'https://commons.wikimedia.org/wiki/Category:' + encodeURIComponent(String(tr.category || '').replace(/ /g, '_'));
  const figs: [string, number][] = isF ? [['Participants', d.participants], ['Articles', d.articles], ['Accepted', d.accepted], ['Not accepted', d.rejected], ['Waiting', d.waiting], ['Reviewers', d.jury], ...(d.acceptedWords != null ? [['Accepted words', d.acceptedWords], ['Words', d.words]] as [string, number][] : [])] : [];
  return { tr, d, isFe, isF, name, link, figs };
}));
</script>

<template>
<section v-if="trackers.length" class="z-trackers mb-3">
  <div v-if="ready.length > 1" class="card mb-3 z-tracked-all">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-sum me-2"></i>{{ t('All tracked together') }} <span class="badge bg-secondary-lt ms-2">{{ fmt(ready.length) }}</span></h3></div>
    <div class="card-body"><div class="z-cmp">
      <div><div class="z-cmp-n">{{ fmt(people) }}</div><div class="text-secondary small">{{ t('Participants') }}</div></div><div><div class="z-cmp-n">{{ fmt(sum('articles')) }}</div><div class="text-secondary small">{{ t('Articles') }}</div></div><div><div class="z-cmp-n">{{ fmt(sum('accepted')) }}</div><div class="text-secondary small">{{ t('Accepted') }}</div></div>
    </div></div>
  </div>
  <div v-for="x in rows" :key="x.tr.id" class="card mb-3 z-tracked">
    <div class="card-header"><h3 class="card-title"><i :class="`ti ti-${x.isFe ? 'feather' : x.isF ? 'droplet' : 'photo'} me-2`"></i><span>{{ x.name }}</span> <span class="badge bg-azure-lt ms-2">{{ x.isFe ? t('Tracked on Feather') : x.isF ? t('Tracked on Fountain') : t('Tracked on CampWiz') }}</span></h3>
      <div class="card-actions d-flex align-items-center gap-2"><a v-if="x.isF" :href="`/tools/tracking/${x.tr.kind}/${encodeURIComponent(x.tr.code)}`" :title="t('Words, people, quality')"><i class="ti ti-abc me-1"></i>{{ t('Analysis') }}</a><a :href="x.link" target="_blank" rel="noopener">{{ t('Open') }} <i class="ti ti-external-link"></i></a></div></div>
    <div class="card-body">
      <div v-if="x.tr.pending" class="text-secondary"><i class="ti ti-hourglass me-2"></i>{{ t('Counting; refresh in a minute.') }}</div>
      <div v-else-if="x.tr.failed" class="text-secondary">{{ t('Could not read it now. Try again later.') }}</div>
      <template v-else-if="x.isF">
        <div class="z-cmp"><div v-for="[label, n] in x.figs" :key="label"><div class="z-cmp-n">{{ fmt(n || 0) }}</div><div class="text-secondary small">{{ t(label) }}</div></div></div>
        <template v-if="x.d.top && x.d.top.length"><div class="z-set-head mt-3">{{ t('Most accepted') }}</div><ol class="z-tracked-top"><li v-for="p in x.d.top" :key="p.user"><span>{{ p.user }}</span><b>{{ fmt(p.accepted) }}</b><small class="text-secondary">/ {{ fmt(p.articles) }}</small></li></ol></template>
      </template>
      <div v-else class="text-secondary small"><a :href="x.link" target="_blank" rel="noopener">{{ x.name }}</a></div>
    </div>
  </div>
</section>
</template>
