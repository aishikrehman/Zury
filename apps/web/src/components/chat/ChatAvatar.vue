<!-- A round picture for a person or a room: the image, else the first letter or the room's icon; a dot when online is known. -->
<script setup lang="ts">
import { computed } from 'vue';
import { kindIcon } from '@/lib/chat';

const props = withDefaults(defineProps<{ name?: string; url?: string | null; kind?: string; size?: number; online?: boolean | null }>(), { name: '', url: null, kind: '', size: 40, online: null });
const letter = computed(() => (props.name || '?').trim().charAt(0).toUpperCase());
</script>

<template>
  <span class="zc-av" :style="{ '--zc-av': `${size}px` }" aria-hidden="true">
    <span v-if="url" class="zc-av-img" :style="{ backgroundImage: `url('${url}')` }"></span>
    <span v-else-if="kind && kind !== 'direct'" class="zc-av-img zc-av-icon"><i :class="`ti ti-${kindIcon(kind)}`"></i></span>
    <span v-else class="zc-av-img zc-av-letter">{{ letter }}</span>
    <span v-if="online !== null" :class="['zc-dot', online ? 'is-on' : 'is-off']"></span>
  </span>
</template>
