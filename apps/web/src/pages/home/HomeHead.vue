<!-- One heading style for every home section: an icon and title, a one-line note under it, and "See all" on
     the right. -->
<script setup lang="ts">
import { text } from '@/lib/shell';

defineProps<{ icon: string; title: string; count?: number | null; sub?: string; more?: string }>();
</script>

<template>
<div class="z-hhead">
  <div class="min-w-0">
    <h2><i :class="`ti ti-${icon}`"></i>{{ title }}<template v-if="count != null"> <span class="z-hhead-n">{{ text.formatNumber(count) }}</span></template></h2>
    <p v-if="sub">{{ sub }}</p>
  </div>
  <a v-if="more" class="z-hhead-more" :href="more">{{ text.t('See all') }} <i class="ti ti-arrow-right"></i></a>
</div>
</template>
