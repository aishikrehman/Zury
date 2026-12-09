<!-- The three things one can create, as tabs on the one Create page. -->
<script setup lang="ts">
import { computed } from 'vue';
import { can } from '@/lib/shell';
import { t } from '../srcKit';

defineProps<{ kind: string }>();
const TABS = computed(() => ([['event', 'calendar-plus', 'New event', true], ['import', 'download', 'Import', can('importEvents')], ['series', 'stack-push', 'New series', can('importEvents')]] as [string, string, string, boolean][]).filter((x) => x[3]));
</script>

<template>
<div class="page-header d-print-none"><div class="container-xl">
  <h2 class="page-title"><i class="ti ti-plus me-2"></i>{{ t('Organize') }}</h2>
  <nav class="z-create-tabs" :aria-label="t('Organize')">
    <a v-for="[k, icon, label] in TABS" :key="k" :class="kind === k ? 'active' : ''" :href="`/create/${k}`" :aria-current="kind === k ? 'page' : undefined"><i :class="`ti ti-${icon} me-1`"></i>{{ t(label) }}</a>
  </nav>
</div></div>
</template>
