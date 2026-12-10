<!-- A person's round picture, or their first letter. -->
<script setup lang="ts">
import { computed } from 'vue';
import { text } from '@/lib/shell';
import UserAvatar from '@/components/UserAvatar.vue';
const props = withDefaults(defineProps<{ u: { username: string; avatarUrl?: string | null; lastLoginAt?: unknown }; size?: string }>(), { size: 'sm' });
const away = computed(() => props.u.lastLoginAt === null);
const label = computed(() => (away.value ? text.value.t('{name} · has not logged in to Zury yet', { name: props.u.username }) : props.u.username));
</script>

<template><UserAvatar :name="u.username" :url="u.avatarUrl" :class="`avatar avatar-${size} rounded-circle bg-primary-lt${away ? ' z-not-joined' : ''}`" :title="label" role="img" :aria-label="label" /></template>
