<!-- A person's round picture, or their first letter. -->
<script setup lang="ts">
import { computed } from 'vue';
import { text } from '@/lib/shell';
const props = withDefaults(defineProps<{ u: { username: string; avatarUrl?: string | null; lastLoginAt?: unknown }; size?: string }>(), { size: 'sm' });
const away = computed(() => props.u.lastLoginAt === null);
const label = computed(() => (away.value ? text.value.t('{name} · has not logged in to Zury yet', { name: props.u.username }) : props.u.username));
</script>

<template><span v-if="u.avatarUrl" :class="`avatar avatar-${size} rounded-circle${away ? ' z-not-joined' : ''}`" :style="`background-image: url('${u.avatarUrl}')`" :title="label" role="img" :aria-label="label"></span><span v-else :class="`avatar avatar-${size} rounded-circle bg-primary-lt${away ? ' z-not-joined' : ''}`" :title="label">{{ u.username.charAt(0).toUpperCase() }}</span></template>
