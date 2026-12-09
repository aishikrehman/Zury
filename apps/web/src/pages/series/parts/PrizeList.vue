<!-- Prizes in groups: the series', the edition's; empty groups are left out. -->
<script setup lang="ts">
import { computed } from 'vue';
import { t, fmt } from '../srcKit';

const props = defineProps<{ groups: { label: string; icon: string; prizes: { place?: string; prize: string }[] }[] }>();
const shown = computed(() => props.groups.filter((g) => g.prizes && g.prizes.length));
</script>

<template>
  <div v-if="shown.length" class="card h-100"><div class="card-body">
    <h3 class="card-title mb-3"><i class="ti ti-gift me-2 text-primary"></i>{{ t('Prizes') }}</h3>
    <template v-for="(g, gi) in shown" :key="gi">
      <div v-if="shown.length > 1" :class="`z-prize-group${gi ? ' mt-3' : ''}`"><i :class="`ti ti-${g.icon}`"></i>{{ g.label }}</div>
      <ul class="z-prizes"><li v-for="(p, i) in g.prizes" :key="i" :class="`is-${i + 1}`"><span class="z-medal">{{ p.place || fmt(i + 1) }}</span><span>{{ p.prize }}</span></li></ul>
    </template>
  </div></div>
</template>
