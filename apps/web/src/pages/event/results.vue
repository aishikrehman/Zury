<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref, watch } from 'vue';
import { setTitle } from '@/lib/title';
import EvResults from '@/components/event/EvResults.vue';
import NotFound from '@/pages/NotFound.vue';

const props = defineProps<{ event: Record<string, any> }>();
const missing = ref(false);
const contest = computed(() => props.event.contest as any);
watch(() => contest.value.title, (title) => setTitle(`Results — ${title}`), { immediate: true });
</script>

<template>
  <NotFound v-if="missing" />
  <div v-else class="page-body"><div class="container-xl">
    <EvResults :event="event" @missing="missing = $event" />
  </div></div>
</template>
