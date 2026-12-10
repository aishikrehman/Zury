<!-- A person's header and number tiles. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { t, tn, fmt, fd, nameInPath } from '../srcKit';
import UserAvatar from '@/components/UserAvatar.vue';

defineProps<{ person: { username: string; avatarUrl?: string | null }; totals: any; reviews: any; rank?: number | null; ranked?: number | null; roles?: string[] | null; since?: unknown; isSelf: boolean }>();
const roleNames: Record<string, string> = { participant: 'Participant', jury: 'Reviewer', organizer: 'Organizer', viewer: 'Viewer' };
</script>

<template>
<div class="z-person-top">
  <UserAvatar class="z-person-avatar" :name="person.username" :url="person.avatarUrl" />
  <div class="min-w-0">
    <h1 class="z-person-name">{{ person.username }}<template v-if="isSelf"> <span class="badge bg-blue-lt">{{ t('You') }}</span></template></h1>
    <div class="z-person-meta">
      <span v-for="r in roles || []" :key="r" class="badge bg-secondary-lt">{{ roleNames[r] ? t(roleNames[r]) : r }}</span>
      <span v-if="since"><i class="ti ti-calendar"></i>{{ t('Since {date}', { date: fd(since) }) }}</span>
      <a :href="`https://meta.wikimedia.org/wiki/Special:CentralAuth/${nameInPath(person.username)}`" target="_blank" rel="noopener"><i class="ti ti-brand-wikipedia"></i>{{ t('On Wikimedia') }}</a>
    </div>
  </div>
</div>
<div class="z-person-tiles">
  <div v-if="rank" class="z-pt is-rank"><span>{{ t('Rank') }}</span><b>{{ fmt(rank) }}</b><small>{{ t('of {n}', { n: fmt(ranked) }) }}</small></div>
  <div class="z-pt"><span>{{ t('Entries') }}</span><b>{{ fmt(totals.entries) }}</b><small>{{ totals.events != null ? tn('in {n} event', 'in {n} events', totals.events) : '' }}</small></div>
  <div class="z-pt is-ok"><span>{{ t('Accepted') }}</span><b>{{ fmt(totals.accepted) }}</b><small>{{ totals.entries ? fmt(Math.round((totals.accepted / totals.entries) * 100)) + '%' : '' }}</small></div>
  <div class="z-pt is-wait"><span>{{ t('Pending') }}</span><b>{{ fmt(totals.pending) }}</b></div>
  <div class="z-pt is-bad"><span>{{ t('Not accepted') }}</span><b>{{ fmt(totals.rejected) }}</b></div>
  <div v-if="totals.words" class="z-pt"><span>{{ t('Accepted words') }}</span><b>{{ fmt(totals.wordsAccepted) }}</b><small>{{ t('{n} in all', { n: fmt(totals.words) }) }}</small></div>
  <div v-if="reviews.accept || reviews.reject" class="z-pt"><span>{{ t('Reviews given') }}</span><b>{{ fmt(reviews.accept + reviews.reject) }}</b><small><span class="text-green">✓ {{ fmt(reviews.accept) }}</span> · <span class="text-red">✗ {{ fmt(reviews.reject) }}</span></small></div>
</div>
</template>
