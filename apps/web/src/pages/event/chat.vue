<!-- An event's chat, under the event header (as on the old site): a card with the event's rooms as pills
     (everyone; the reviewers and organizers for them), the conversation (components/chat/ChatThread.vue, the
     full chat page's own: live, sending, hiding, deleting), and a button to the full chat with this room open. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { shell, text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { chat, chatPath, loadRooms, roomRead } from '@/lib/chat';
import ChatThread from '@/components/chat/ChatThread.vue';
import '@/components/chat/chat.css';

const props = defineProps<{ event: Record<string, any> }>();
const t = (s: string) => text.value.t(s);
const route = useRoute();
const id = computed(() => props.event.contest.id as number);
const base = computed(() => props.event.base as string);
watch(() => props.event.contest.title, (title) => setTitle(`${t('Chat')} — ${title}`), { immediate: true });

// The event's rooms the viewer is in (from the chat list); the event's own room if the list says nothing.
const ROOMS = [
  { key: 'event', prefix: 'e', label: 'Everyone', icon: 'messages' },
  { key: 'jury', prefix: 'j', label: 'Reviewers and organizers', icon: 'lock' },
];
const rooms = computed(() => {
  const mine = ROOMS.map((r) => ({ ...r, channel: `${r.prefix}${id.value}` })).filter((r) => chat.rooms.some((x) => x.channel === r.channel));
  return mine.length ? mine : [{ ...ROOMS[0], channel: `e${id.value}` }];
});
const picked = ref(route.query.room === 'jury' ? 'jury' : 'event');
const room = computed(() => rooms.value.find((r) => r.key === picked.value) || rooms.value[0]);
const channel = computed(() => (chat.loaded || chat.failed ? room.value.channel : ''));
const hrefOf = (key: string) => `${base.value}/chat${key === 'jury' ? '?room=jury' : ''}`;
function pick(key: string) {
  picked.value = key;
  history.replaceState(history.state, '', hrefOf(key)); // the address follows, the page stays
}

// The conversation on screen: its news is not unread.
watch(channel, (c) => { chat.open = c; if (c) roomRead(c); }, { immediate: true });
onMounted(() => { if (shell.user && !chat.loaded) loadRooms(); });
onBeforeUnmount(() => { if (chat.open === channel.value) chat.open = ''; });
</script>

<template>
  <div class="page-body"><div class="container-xl">
    <div class="card zc-card">
      <div class="z-chat2-head">
        <nav v-if="rooms.length > 1" class="z-chat2-rooms" :aria-label="t('Chat')">
          <a v-for="r in rooms" :key="r.key" :href="hrefOf(r.key)" :class="{ 'is-on': r.key === room.key }" :aria-current="r.key === room.key ? 'page' : undefined" :title="t(r.label)" @click.prevent="pick(r.key)"><i :class="`ti ti-${r.icon}`"></i><span>{{ t(r.label) }}</span></a>
        </nav>
        <span class="z-chat2-tools">
          <RouterLink v-if="channel" class="z-chat2-icon" :to="chatPath(chat.rooms.find((x) => x.channel === channel) || { channel })" :title="t('Open in full chat')" :aria-label="t('Open in full chat')"><i class="ti ti-arrows-maximize"></i></RouterLink>
        </span>
      </div>
      <ChatThread v-if="shell.user && channel" :key="channel" :channel="channel" :room="chat.rooms.find((x) => x.channel === channel)" :info="null" :info-open="false" bare />
      <section v-else-if="shell.user" class="zc-thread zc-none"><span class="spinner-border spinner-border-sm text-secondary"></span></section>
      <section v-else class="zc-thread zc-none">
        <i class="ti ti-messages"></i>
        <a href="/login" class="btn btn-primary"><i class="ti ti-brand-wikipedia me-1"></i>{{ t('Log in') }}</a>
      </section>
    </div>
  </div></div>
</template>
