<script setup lang="ts">
import EventNew from '@/pages/series/EventNew.vue';

defineProps<{ event: Record<string, any> }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
</script>

<template>
  <EventNew :event="event" />
</template>
