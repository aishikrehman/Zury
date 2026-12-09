<!-- A person's entries as a list: title (to the wiki), status, words, date,
     and review notes when shown. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { t, fmt, fd } from '../srcKit';

defineProps<{ entries: any[] }>();
const label: Record<string, string> = { accepted: 'Accepted', pending: 'Pending', rejected: 'Not accepted' };
</script>

<template>
<div class="z-person-entries">
  <div v-if="!entries.length" class="text-secondary small p-3">{{ t('No entries.') }}</div>
  <div v-for="e in entries" :key="e.id || e.url" :class="`z-pe is-${e.group}`">
    <div class="z-pe-main">
      <a :href="e.url" target="_blank" rel="noopener" class="z-pe-title">{{ e.title }}</a>
      <div class="z-pe-meta">
        <span class="z-pe-status">{{ label[e.group] ? t(label[e.group]) : e.group }}</span>
        <span v-if="e.wordCount != null"><i class="ti ti-align-justified"></i>{{ t('{n} words', { n: fmt(e.wordCount) }) }}</span>
        <span><i class="ti ti-calendar"></i>{{ fd(e.submittedAt) }}</span>
      </div>
      <div v-for="(n, i) in e.notes || []" :key="i" class="z-review-note small mt-1"><i class="ti ti-message-2 me-1 text-secondary"></i>{{ n }}</div>
    </div>
  </div>
</div>
</template>
