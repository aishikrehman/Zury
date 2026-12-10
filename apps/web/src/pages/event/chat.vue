<!-- An event's chat page (its address still opens): the event's chat box (components/event/EvChatBox.vue) in a
     card under the event header. On other event pages the same box opens from the floating chat button. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, watch } from 'vue';
import { useRoute } from 'vue-router';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import EvChatBox from '@/components/event/EvChatBox.vue';

const props = defineProps<{ event: Record<string, any> }>();
const t = (s: string) => text.value.t(s);
const route = useRoute();
const base = computed(() => props.event.base as string);
watch(() => props.event.contest.title, (title) => setTitle(`${t('Chat')} — ${title}`), { immediate: true });
// The address follows the room picked; the page stays.
const onRoom = (key: string) => history.replaceState(history.state, '', `${base.value}/chat${key === 'jury' ? '?room=jury' : ''}`);
</script>

<template>
  <div class="page-body"><div class="container-xl">
    <div class="card zc-card">
      <EvChatBox :event="event" :room="String(route.query.room || '')" @room="onRoom" />
    </div>
  </div></div>
</template>
