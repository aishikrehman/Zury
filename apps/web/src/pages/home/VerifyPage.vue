<!-- Checking a certificate: from its QR code (/verify/<ID>), or by typing its ID. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { shallowRef, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';

const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: unknown) => text.value.formatNumber(n);
const result = shallowRef<Record<string, any> | null>(null);
setTitle('Check a certificate');

watch(() => route.fullPath, async () => {
  if (!route.path.startsWith('/verify')) return;
  // An old ?id= link: on to the readable address.
  if (route.query.id) { router.replace('/verify/' + encodeURIComponent(String(route.query.id).trim())); return; }
  const id = route.params.id ? String(route.params.id) : '';
  result.value = id ? await api(`/api/verify/${encodeURIComponent(id)}`) : null;
}, { immediate: true });

function check(e: Event) {
  const v = String(new FormData(e.target as HTMLFormElement).get('id') || '').trim();
  if (v) router.push('/verify/' + encodeURIComponent(v));
}
</script>

<template>
<div class="page-body">
  <div class="container-tight py-4">
    <div v-if="result && result.ok" class="card z-verify is-ok">
      <div class="card-body text-center p-4">
        <span class="z-verify-ic"><i class="ti ti-rosette-discount-check"></i></span>
        <div class="h3 mt-3 mb-1 text-green">{{ t('Valid certificate') }}</div>
        <div class="text-secondary small mb-3"><code>{{ result.id }}</code> · {{ t('Given on {date}', { date: text.formatDate(result.issuedAt, result.contest.timezone) }) }}</div>
        <div class="display-6 fw-bold mb-1"><a :href="`/users/${encodeURIComponent(result.user.username)}`" class="text-reset">{{ result.user.username }}</a></div>
        <div class="text-secondary mb-2">{{ ({ sessions: t('attended'), reviewer: t('reviewed the entries of'), organizer: t('organized') } as Record<string, string>)[result.kind] || t('took part in the event') }}</div>
        <a class="h2 d-block mb-3 text-reset" :href="result.contest.path">{{ result.contest.title }}</a>
        <div class="z-verify-facts">
          <span v-if="result.kind === 'reviewer'" :title="t('Reviews')"><i class="ti ti-gavel"></i>{{ fmt(result.facts.reviews || 0) }}</span>
          <span v-else-if="result.kind === 'organizer'"><i class="ti ti-flag"></i>{{ t('Organizer') }}</span>
          <span v-else-if="result.kind === 'sessions'"><i class="ti ti-calendar-check"></i>{{ tn('{n} session', '{n} sessions', result.facts.sessions) }}</span>
          <template v-else>
            <span :title="t('Accepted')"><i class="ti ti-check"></i>{{ fmt(result.facts.accepted) }}</span>
            <span v-if="result.facts.words" :title="t('Words accepted')"><i class="ti ti-letter-case"></i>{{ fmt(result.facts.words) }}</span>
            <span v-if="result.facts.rank" :title="t('Place')"><i class="ti ti-trophy"></i>{{ fmt(result.facts.rank) }}</span>
          </template>
        </div>
      </div>
    </div>
    <div v-else-if="result" class="card z-verify is-bad">
      <div class="card-body text-center p-4">
        <span class="z-verify-ic"><i class="ti ti-shield-x"></i></span>
        <div class="h3 mt-3 mb-1 text-red">{{ result.reason === 'notEarned' ? t('This certificate no longer holds') : t('No such certificate') }}</div>
        <div class="text-secondary">{{ result.reason === 'notEarned' ? t('The entries behind it are no longer accepted, or the event changed its rules.') : t('Check the ID and try again.') }}</div>
      </div>
    </div>
    <form class="card mt-3" method="get" action="/verify" @submit.prevent="check">
      <div class="card-body">
        <label class="form-label" for="cert-id"><i class="ti ti-qrcode me-1"></i>{{ t('Check a certificate') }}</label>
        <div class="input-group">
          <input :key="route.fullPath" class="form-control font-monospace text-uppercase" id="cert-id" name="id" placeholder="P-XX-XXX-XXXXXXXXXX" :value="result && !result.ok && result.id ? result.id : ''" autocomplete="off" spellcheck="false" required>
          <button class="btn btn-primary" type="submit" :title="t('Check')" :aria-label="t('Check')"><i class="ti ti-search"></i></button>
        </div>
      </div>
    </form>
  </div>
</div>
</template>
