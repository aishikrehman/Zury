<script setup lang="ts">
import { computed, ref, watch } from 'vue';

const props = withDefaults(defineProps<{ name?: string | null; url?: string | null; size?: number | string | null }>(), { name: '', url: null, size: null });
const failed = ref(false);
watch(() => props.url, () => { failed.value = false; });
const showImg = computed(() => !!props.url && !failed.value);
const letter = computed(() => String(props.name || '?').trim().charAt(0).toUpperCase());
const box = computed(() => (props.size == null || props.size === '' ? undefined : { width: typeof props.size === 'number' ? `${props.size}px` : props.size, height: typeof props.size === 'number' ? `${props.size}px` : props.size }));
</script>

<template><span :class="['z-uav', { 'has-img': showImg }]" :style="box"><img v-if="showImg" class="z-uav-img" :src="url!" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" @error="failed = true"><template v-else>{{ letter }}</template><slot /></span></template>

<style>
.z-uav { overflow: visible; }
.z-uav > .z-uav-img { display: block; width: 100%; height: 100%; object-fit: cover; border-radius: inherit; background: var(--z-surface, #fff); }
</style>
