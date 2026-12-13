<script setup lang="ts">
import { text } from '@/lib/shell';

defineProps<{ icon: string; title: string; count?: number | null; sub?: string; more?: string; id?: string }>();
</script>

<template>
<h2 :id="id" class="z-ev-section-head z-sr-head z-sec-head">
  <span class="z-ev-ico" aria-hidden="true"><i :class="`ti ti-${icon}`"></i></span>
  <span class="z-ev-ht"><span class="z-ev-title">{{ title }}<span v-if="count != null" class="z-ev-count">{{ text.formatNumber(count) }}</span></span><small v-if="sub">{{ sub }}</small></span>
  <span class="z-ev-rule"></span>
  <a v-if="more" class="z-ev-more" :href="more"><span>{{ text.t('See all') }}</span><i class="ti ti-arrow-right"></i></a>
</h2>
</template>
