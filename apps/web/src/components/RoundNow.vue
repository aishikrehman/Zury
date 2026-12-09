<!-- The round under way and the next one, in one line. -->
<script setup lang="ts">
import { computed } from 'vue';
import { text } from '@/lib/shell';

export interface RoundNowData {
  n: number;
  total: number;
  now: { method: string | null; due: string | null };
  next: { n: number; method: string | null; advance: string | null; minScore: number | null; top: number | null } | null;
}
const props = defineProps<{ roundNow: RoundNowData | null; rnClass?: string }>();

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const num = (n: unknown) => text.value.formatNumber(n);
const rnM = computed<Record<string, [string, string]>>(() => ({ yesno: [t('Yes / No'), 'thumb-up'], stars: [t('Stars'), 'star'], number: [t('Score'), 'number'], rank: [t('Ranking'), 'list-numbers'] }));
const method = (m: string | null | undefined) => rnM.value[m || ''] || rnM.value.yesno;
const rn = computed(() => {
  const r = props.roundNow;
  if (!r) return null;
  const rnx = r.next;
  const go = rnx ? (rnx.advance === 'accepted' ? t('All accepted entries') : rnx.advance === 'score' ? t('Score at least {n}', { n: num(rnx.minScore || 0) }) : t('Top {n}', { n: num(rnx.top || 10) })) : '';
  const title = t('Round {n} under way', { n: num(r.n) }) + (rnx ? ' · ' + t('Next: round {n}', { n: num(rnx.n) }) + ', ' + method(rnx.method)[0] + ', ' + go : ' · ' + t('Last round'));
  const late = r.now.due ? new Date(r.now.due + 'T23:59:59Z') < new Date() : false;
  return { r, rnx, go, title, late, now: method(r.now.method), nextIcon: rnx ? method(rnx.method)[1] : '', nextLabel: rnx ? method(rnx.method)[0] : '' };
});
</script>

<template>
  <span v-if="rn" :class="`z-round-now${rnClass !== undefined ? ' ' + rnClass : ''}`" :title="rn.title">
    <i class="ti ti-stairs"></i><b>{{ t('Round {n}', { n: num(rn.r.n) }) }}</b><span class="z-rn-of">/{{ num(rn.r.total) }}</span>
    <span class="z-rn-m"><i :class="`ti ti-${rn.now[1]}`"></i>{{ rn.now[0] }}</span>
    <span v-if="rn.r.now.due" :class="`z-rn-due${rn.late ? ' is-late' : ''}`" :title="t('Judging due')"><i class="ti ti-calendar-due"></i>{{ text.formatDate(rn.r.now.due) }}</span>
    <span v-if="rn.rnx" class="z-rn-next"><i class="ti ti-arrow-right"></i>{{ num(rn.rnx.n) }}: <i :class="`ti ti-${rn.nextIcon}`"></i>{{ rn.nextLabel }} · {{ rn.go }}</span><span v-else class="z-rn-next"><i class="ti ti-flag-check"></i>{{ t('Last round') }}</span>
  </span>
</template>
