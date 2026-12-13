<!-- An event's chat: everyone's room, and a lock switch to the reviewers' and organizers' own room (for them) and the conversation
     (components/chat/ChatThread.vue, the full chat page's own: live, sending, hiding, deleting). Used by the
     event's chat page and by the floating chat box (components/chat/ChatDock.vue) on the event's pages. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { shell, text } from '@/lib/shell';
import { chat, chatPath, loadRooms, roomRead } from '@/lib/chat';
import ChatThread from '@/components/chat/ChatThread.vue';
import '@/components/chat/chat.css';

const props = defineProps<{ event: Record<string, any>; room?: string; compact?: boolean }>();
const emit = defineEmits<{ room: [key: string]; close: [] }>();
const t = (s: string) => text.value.t(s);
const id = computed(() => props.event.contest.id as number);

const ROOMS = [
  { key: 'event', prefix: 'e', label: 'Everyone', icon: 'messages' },
  { key: 'jury', prefix: 'j', label: 'Reviewers and organizers', icon: 'lock' },
];
const rooms = computed(() => {
  const mine = ROOMS.map((r) => ({ ...r, channel: `${r.prefix}${id.value}` })).filter((r) => chat.rooms.some((x) => x.channel === r.channel));
  return mine.length ? mine : [{ ...ROOMS[0], channel: `e${id.value}` }];
});
const picked = ref(props.room === 'jury' ? 'jury' : 'event');
const room = computed(() => rooms.value.find((r) => r.key === picked.value) || rooms.value[0]);
const channel = computed(() => (chat.loaded || chat.failed ? room.value.channel : ''));
const unreadOf = (c: string) => chat.rooms.find((x) => x.channel === c)?.unread || 0;
function pick(key: string) { picked.value = key; emit('room', key); }
watch(() => props.room, (v) => { picked.value = v === 'jury' ? 'jury' : 'event'; });
const staff = computed(() => rooms.value.find((r) => r.key === 'jury'));
const other = computed(() => rooms.value.find((r) => r.key !== room.value.key));

watch(channel, (c) => { chat.open = c; if (c) roomRead(c); }, { immediate: true });
onMounted(() => { if (shell.user && !chat.loaded) loadRooms(); });
onBeforeUnmount(() => { if (chat.open === channel.value) chat.open = ''; });
</script>

<template>
  <div v-if="!compact" class="z-chat2-head">
    <strong class="z-chat2-title"><i :class="`ti ti-${room.icon}`"></i>{{ t(room.key === 'jury' ? room.label : 'Chat') }}</strong>
    <span class="z-chat2-tools">
      <RouterLink v-if="channel" class="z-chat2-icon" :to="chatPath(chat.rooms.find((x) => x.channel === channel) || { channel })" :title="t('Open in full chat')" :aria-label="t('Open in full chat')"><i class="ti ti-arrows-maximize"></i></RouterLink>
      <button v-if="staff" type="button" :class="['z-chat2-lock', { 'is-on': room.key === 'jury' }]" :aria-pressed="room.key === 'jury'" :title="t(staff.label)" :aria-label="t(staff.label)" @click="pick(room.key === 'jury' ? 'event' : 'jury')"><i :class="`ti ti-${room.key === 'jury' ? 'lock' : 'lock-open'}`"></i><b v-if="other && unreadOf(other.channel)" class="z-chat2-dot">{{ text.digits(unreadOf(other.channel)) }}</b></button>
      <slot name="tools"></slot>
    </span>
  </div>
  <div v-if="compact && staff && shell.user" class="z-chat2-roombar" role="tablist">
    <button v-for="r in rooms" :key="r.key" type="button" role="tab" :class="['z-chat2-pill', { 'is-on': r.key === room.key }]" :aria-selected="r.key === room.key" @click="pick(r.key)"><i :class="`ti ti-${r.key === 'jury' ? 'lock' : 'messages'}`"></i><span>{{ t(r.key === 'jury' ? r.label : 'Event chat') }}</span><b v-if="r.key !== room.key && unreadOf(r.channel)" class="z-chat2-dot">{{ text.digits(unreadOf(r.channel)) }}</b></button>
  </div>
  <ChatThread v-if="shell.user && channel" :key="channel" :channel="channel" :room="chat.rooms.find((x) => x.channel === channel)" :info="null" :info-open="false" bare>
  </ChatThread>
  <section v-else-if="shell.user" class="zc-thread zc-none"><span class="spinner-border spinner-border-sm text-secondary"></span></section>
  <section v-else class="zc-thread zc-none">
    <i class="ti ti-messages"></i>
    <a href="/login" class="btn btn-primary"><i class="ti ti-brand-wikipedia me-1"></i>{{ t('Log in') }}</a>
  </section>
</template>
