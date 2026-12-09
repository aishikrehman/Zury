<!-- A new event made from this one (<event>/clone by agent 2): the new-event form (pages/series/EventNew.vue) filled from the event's settings, dates and team. -->
<script setup lang="ts">
import EventNew from '@/pages/series/EventNew.vue';

defineProps<{ event: Record<string, any> }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
</script>

<template>
  <EventNew :event="event" />
</template>
