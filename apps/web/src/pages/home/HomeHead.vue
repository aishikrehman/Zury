<script setup lang="ts">
import SecHead from '@/components/SecHead.vue';

defineProps<{ icon: string; title: string; count?: number | null; sub?: string; more?: string }>();
</script>

<template>
<SecHead :icon="icon" :title="title" :count="count" :sub="sub" :more="more" />
</template>
