<!-- /api, opened in a browser: what the public, read-only API offers. Addresses are written out, not linked: this is data for programs. -->
<script setup lang="ts">
import { onMounted } from 'vue';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';

const t = (s: string) => text.value.t(s);
type Row = [string, string, string];
const site: Row[] = [
  ['/api/v1/events?status=active', 'Listed events (status, wiki, type, page)', 'list'],
  ['/api/v1/series/wam', 'A series: editions, events, totals', 'stack-2'],
  ['/api/v1/series/wam/2026', 'An edition: events, totals', 'calendar'],
];
const event: Row[] = [
  ['…/api.json', 'One event: details, wikis, team, totals', 'braces'],
  ['…/entries.json', 'Its entries (500 a page, ?page=2)', 'list-details'],
  ['…/results.json', 'Its ranking, once results are open', 'trophy'],
];
onMounted(() => setTitle('Public API'));
</script>

<template>
<div class="page-body"><div class="container-xl">
  <div class="z-links">
    <div id="api" class="card"><div class="card-header"><h3 class="card-title"><i class="ti ti-api me-2"></i>{{ t('Public API') }}</h3></div><div class="card-body">
      <div class="text-secondary small mb-2">{{ t('Read only, JSON, no sign-in. Only what Zury’s pages already show: private and draft events never appear, anonymous participants stay anonymous, and results appear once they are open.') }}</div>
      <div v-for="[path, label, icon] in site" :key="path" class="z-link-row is-pattern"><i :class="`ti ti-${icon}`"></i><span>{{ t(label) }}</span><code>{{ path }}</code></div>
      <div class="text-secondary small mt-2">{{ t('At most 120 requests a minute. Entry status is one of: pending, accepted, not_accepted.') }}</div>
    </div></div>
    <div class="card"><div class="card-header"><h3 class="card-title"><code>&lt;{{ t('event address') }}&gt;</code></h3></div><div class="card-body">
      <div class="text-secondary small mb-2">{{ t('After the event’s address; add a wiki code for one wiki (/wam/2026/bn).') }}</div>
      <div v-for="[path, label, icon] in event" :key="path" class="z-link-row is-pattern"><i :class="`ti ti-${icon}`"></i><span>{{ t(label) }}</span><code>{{ path }}</code></div>
    </div></div>
  </div>
</div></div>
</template>
