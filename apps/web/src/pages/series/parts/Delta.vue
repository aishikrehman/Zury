<!-- The change from one number to the one before, up or down by so many
     percent, = when the same, nothing when there is nothing to compare with. -->
<script setup lang="ts">
import { computed } from 'vue';
import { fmt } from '../srcKit';

const props = defineProps<{ now: number | null | undefined; was: number | null | undefined }>();
const ch = computed(() => (props.now == null || props.was == null || !props.was ? null : Math.round(((props.now - props.was) / props.was) * 100)));
</script>

<template><template v-if="ch !== null"><span v-if="!ch" class="z-an-d">=</span><span v-else :class="`z-an-d ${ch > 0 ? 'is-up' : 'is-down'}`"><i :class="`ti ti-arrow-${ch > 0 ? 'up' : 'down'}-right`"></i>{{ fmt(Math.abs(ch)) }}%</span></template></template>
