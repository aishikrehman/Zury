<!-- A round picture for a person or a room: the image, else the first letter or the room's icon; a dot when online is known. -->
<script setup lang="ts">
import { computed } from 'vue';
import { kindIcon } from '@/lib/chat';
import UserAvatar from '@/components/UserAvatar.vue';

const props = withDefaults(defineProps<{ name?: string; url?: string | null; kind?: string; size?: number; online?: boolean | null }>(), { name: '', url: null, kind: '', size: 40, online: null });
const letter = computed(() => (props.name || '?').trim().charAt(0).toUpperCase());
</script>

<template>
  <span :class="['zc-av', { 'is-logo': !!url && !!kind && kind !== 'direct' }]" :style="{ '--zc-av': `${size}px` }" aria-hidden="true">
    <span v-if="!url && kind && kind !== 'direct'" class="zc-av-img zc-av-icon"><i :class="`ti ti-${kindIcon(kind)}`"></i></span>
    <UserAvatar v-else class="zc-av-img zc-av-letter" :name="letter" :url="url" />
    <span v-if="online !== null" :class="['zc-dot', online ? 'is-on' : 'is-off']"></span>
  </span>
</template>
