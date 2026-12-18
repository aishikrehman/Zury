<script setup lang="ts">
import Front from './index.vue';
defineProps<{ event: Record<string, any> }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
</script>

<template><Front :event="event" /></template>
