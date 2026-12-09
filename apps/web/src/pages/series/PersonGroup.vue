<!-- One person across a series or an edition (/series/wam/user/Name): their
     numbers, then each event they took part in with its first few entries. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { t, tn, fmt, nameInPath } from './srcKit';
import PersonTop from './parts/PersonTop.vue';
import PersonEntries from './parts/PersonEntries.vue';

defineProps<{ v: any }>();
</script>

<template>
<div class="page-header d-print-none">
  <div class="container-xl">
    <div class="row g-2 align-items-center">
      <div class="col">
        <div class="page-pretitle">{{ v.edition ? v.series.title : t('Series') }}</div>
        <h1 class="page-title">{{ v.edition ? v.edition.title : v.series.title }}</h1>
      </div>
    </div>
  </div>
</div>
<div class="page-body"><div class="container-xl">
  <PersonTop :person="v.person" :totals="v.data.totals" :reviews="v.data.reviews" :rank="null" :roles="null" :since="null" :is-self="v.isSelf" />
  <div v-for="s in v.data.events" :key="s.path" class="card mt-3">
    <div class="card-header flex-wrap gap-2">
      <h3 class="card-title"><a :href="`${s.path}/user/${nameInPath(v.person.username)}`">{{ s.contest.title }}</a></h3>
      <div class="d-flex flex-wrap gap-1 ms-auto small">
        <span v-if="s.rank" class="badge bg-yellow-lt">{{ t('Rank') }} {{ fmt(s.rank) }}</span>
        <span class="badge bg-green-lt">{{ t('{n} accepted', { n: fmt(s.totals.accepted) }) }}</span>
        <span class="badge bg-secondary-lt">{{ tn('{n} entry', '{n} entries', s.totals.entries) }}</span>
        <span v-if="s.totals.wordsAccepted" class="badge bg-blue-lt">{{ t('{n} words', { n: fmt(s.totals.wordsAccepted) }) }}</span>
      </div>
    </div>
    <PersonEntries :entries="s.entries.slice(0, 5)" />
    <div v-if="s.entries.length > 5" class="card-footer small"><a :href="`${s.path}/user/${nameInPath(v.person.username)}`">{{ t('All {n} entries', { n: fmt(s.entries.length) }) }} <i class="ti ti-arrow-right"></i></a></div>
  </div>
</div></div>
</template>
