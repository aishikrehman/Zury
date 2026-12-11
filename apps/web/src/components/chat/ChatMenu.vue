<!-- The top bar's chat icon: a dot when something is unread. Wide screens: a click opens the conversations
     (people, groups, a new chat) under it; picking one opens its window at the foot of the screen
     (lib/chatDock.ts). Phones: the list as a sheet under the bar; a conversation opens the chat page. -->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { shell, text } from '@/lib/shell';
import { chat, chatPath, loadRooms } from '@/lib/chat';
import { dock, itemOf, openWindow } from '@/lib/chatDock';
import { pushable, pushOn, setPush } from '@/pages/home/pwa';
import ChatList from './ChatList.vue';
import './chat.css';

const t = (s: string) => text.value.t(s);
const router = useRouter();
const root = ref<HTMLElement | null>(null);
function toggle(e: MouseEvent) {
  if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return; // the chat page, in a new tab
  e.preventDefault();
  dock.listOpen = !dock.listOpen;
  if (dock.listOpen && !chat.loaded) loadRooms();
}
function pick(channel: string, title: string) {
  dock.listOpen = false;
  // On the chat page itself the conversation opens there; elsewhere in a chat box over the page (phones too).
  if (location.pathname === '/chat' || location.pathname.startsWith('/chat/')) { void router.push(chatPath(itemOf(channel, { title }))); return; }
  openWindow(itemOf(channel, { title }));
}
// New messages as the device's own notifications (push): offered here while they are off on this device.
const push = ref<'off' | 'on' | 'busy' | 'blocked' | 'none'>('none');
async function checkPush() {
  if (!pushable()) { push.value = 'none'; return; }
  if (Notification.permission === 'denied') { push.value = 'blocked'; return; }
  push.value = (await pushOn()) ? 'on' : 'off';
}
async function pushNow() {
  push.value = 'busy';
  try { await setPush(true); push.value = 'on'; } catch { await checkPush(); }
}
watch(() => dock.listOpen, (v) => { if (v && push.value !== 'on') void checkPush(); });
const onDoc = (e: MouseEvent) => { if (dock.listOpen && root.value && !root.value.contains(e.target as Node)) dock.listOpen = false; };
const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') dock.listOpen = false; };
onMounted(() => { document.addEventListener('click', onDoc, true); document.addEventListener('keydown', onKey); });
onBeforeUnmount(() => { document.removeEventListener('click', onDoc, true); document.removeEventListener('keydown', onKey); });
</script>

<template>
  <div ref="root" class="z-chatmenu">
    <a class="z-bell-btn" href="/chat" :aria-label="t('Chat')" :title="t('Chat')" :aria-expanded="dock.listOpen" @click="toggle"><i class="ti ti-messages"></i><span v-if="shell.unreadRooms" class="z-bell-count">{{ text.digits(shell.unreadRooms > 99 ? 99 : shell.unreadRooms) }}</span></a>
    <div v-if="dock.listOpen" class="z-chatmenu-panel card">
      <ChatList channel="" dock @open="pick">
        <template #tools>
          <button v-if="push === 'off' || push === 'busy'" type="button" class="zc-ib" :disabled="push === 'busy'" :title="t('Get new messages as notifications on this device')" :aria-label="t('Get new messages as notifications on this device')" @click="pushNow"><i class="ti ti-bell-ringing"></i></button>
          <RouterLink class="zc-ib" to="/chat" :title="t('Open in full chat')" :aria-label="t('Open in full chat')" @click="dock.listOpen = false"><i class="ti ti-arrows-maximize"></i></RouterLink>
        </template>
      </ChatList>
    </div>
  </div>
</template>
