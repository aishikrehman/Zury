<!-- The chat page: the site's rail, the conversations, the open conversation and its details. On a phone one
     column at a time. The page fits the visible part of the screen (visualViewport), so with the keyboard open
     the box to write in sits right above it and the header stays in view. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '@/lib/api';
import { shell, text } from '@/lib/shell';
import { onLive } from '@/lib/live';
import { followPresence } from '@/lib/presence';
import { load, store } from '@/lib/uiBase';
import { chat, loadRooms, roomGotMessage, roomRead, type Info, type Message } from '@/lib/chat';
import ChatRail from '@/components/chat/ChatRail.vue';
import ChatList from '@/components/chat/ChatList.vue';
import ChatThread from '@/components/chat/ChatThread.vue';
import ChatInfo from '@/components/chat/ChatInfo.vue';
import '@/components/chat/chat.css';
import { toLogin } from '@/pages/home/signIn';

const props = defineProps<{ channel?: string }>();
const route = useRoute();
const t = (s: string) => text.value.t(s);

// The address names the conversation (@User_name, an event's path) or gives its id (d1.5, e12, as in
// notifications); a name the list does not have is asked of the server.
const ID = /^(d\d+\.\d+|[ejsx]\d+)$/;
const addr = computed(() => { const p = route.params.channel; return (Array.isArray(p) ? p.join('/') : String(p || '')).replace(/\/+$/, ''); });
const found = ref<Record<string, string>>({});
const channel = computed(() => props.channel || (ID.test(addr.value) ? addr.value : chat.rooms.find((r) => r.addr === addr.value)?.channel || found.value[addr.value] || ''));
watch([addr, () => chat.loaded], async ([a]) => {
  if (props.channel || !a) return;
  if (ID.test(a) || !chat.loaded || chat.rooms.some((r) => r.addr === a) || found.value[a]) return;
  try { const d = await api<{ channel: string }>(`/api/chat/where?a=${encodeURIComponent(a)}`); found.value = { ...found.value, [a]: d.channel }; } catch { /* no such conversation */ }
}, { immediate: true });
const room = computed(() => chat.rooms.find((r) => r.channel === channel.value));

// ---------------------------------------------------------------------------------------------------------
// Columns: the details beside the conversation (remembered) on wide screens, as a sheet on a phone.
const phoneQuery = window.matchMedia('(max-width: 767.98px)');
const isPhone = ref(phoneQuery.matches);
const onPhoneChange = () => { isPhone.value = phoneQuery.matches; };
// The details: shut at first. Opened on a wide screen (beside the chat) it stays open next time; on a narrower one
// it covers the messages, so it is never opened by itself there.
const wideInfo = () => window.matchMedia('(min-width: 1200px)').matches;
const infoOpen = ref(wideInfo() && load('zury.chat.info') === '1');
const sheet = ref(false);
const railOpen = ref(false);
const showInfo = computed(() => !!channel.value && (isPhone.value ? sheet.value : infoOpen.value));
function toggleInfo() {
  if (isPhone.value) { sheet.value = !sheet.value; return; }
  infoOpen.value = !infoOpen.value;
  if (wideInfo()) store('zury.chat.info', infoOpen.value ? '1' : '0');
}
function closeInfo() { if (isPhone.value) sheet.value = false; else if (infoOpen.value) toggleInfo(); }
watch(channel, () => { sheet.value = false; railOpen.value = false; });

// ---------------------------------------------------------------------------------------------------------
// The open conversation's details (title, members) — fetched once per conversation.
const info = ref<Info | null>(null);
watch(channel, async (c) => {
  chat.open = c;
  if (c) roomRead(c);
  info.value = chat.infos[c] || null;
  if (!c) return;
  try {
    const d = await api<Info>(`/api/chat/c/${encodeURIComponent(c)}/info`);
    chat.infos[c] = d;
    if (channel.value === c) info.value = d;
  } catch { /* the header falls back to the list's row */ }
}, { immediate: true });

watch([channel, room, () => info.value?.title], () => {
  const name = room.value?.title || info.value?.title;
  document.title = name ? `${name} — ${t('Chat')}` : `${t('Chat')} — ${t('Zury')}`;
}, { immediate: true });

// ---------------------------------------------------------------------------------------------------------
// Fitting the visible screen: the on-screen keyboard shrinks the visual viewport (iOS) or the page itself
// (Android, interactive-widget=resizes-content). The page box follows the visual viewport either way.
const root = ref<HTMLElement | null>(null);
const keyboard = ref(false);
let tallest = 0;
let wide = 0;
let frame = 0;
function fit() {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    const el = root.value;
    if (!el) return;
    const vv = window.visualViewport;
    const h = vv ? vv.height : window.innerHeight;
    const top = vv ? vv.offsetTop : 0;
    // The tallest height seen at this width is the screen without a keyboard.
    if (window.innerWidth !== wide) { wide = window.innerWidth; tallest = 0; }
    tallest = Math.max(tallest, h, window.innerHeight);
    keyboard.value = tallest - h > 120;
    el.style.setProperty('--zc-h', `${Math.round(h)}px`);
    el.style.setProperty('--zc-top', `${Math.round(top)}px`);
    // A page scrolled behind (iOS moves it to show the focused box) goes back.
    if (window.scrollY) window.scrollTo(0, 0);
  });
}

// ---------------------------------------------------------------------------------------------------------
// Live news for the list (one stream, shared with the conversation).
const stops: (() => void)[] = [];
onMounted(() => {
  document.documentElement.classList.add('zc-lock');
  phoneQuery.addEventListener('change', onPhoneChange);
  window.visualViewport?.addEventListener('resize', fit);
  window.visualViewport?.addEventListener('scroll', fit);
  window.addEventListener('resize', fit);
  fit();
  // Signed out: on to the login, coming back here afterwards.
  if (!shell.user) { void toLogin(); return; }
  if (!chat.loaded) loadRooms();
  stops.push(
    onLive('message', (d: { channel: string; item: Message }) => { if (d?.channel && d.item) roomGotMessage(d.channel, d.item); }),
    onLive('read', (d: { channel: string; userId: number }) => { if (d?.channel && d.userId === chat.me) roomRead(d.channel); }),
    // After a break, the list once (what came while away).
    onLive('open', () => { loadRooms(); }),
    followPresence(),
  );
});
onBeforeUnmount(() => {
  document.documentElement.classList.remove('zc-lock');
  phoneQuery.removeEventListener('change', onPhoneChange);
  window.visualViewport?.removeEventListener('resize', fit);
  window.visualViewport?.removeEventListener('scroll', fit);
  window.removeEventListener('resize', fit);
  cancelAnimationFrame(frame);
  stops.forEach((s) => s());
  chat.open = '';
});
</script>

<template>
  <div ref="root" :class="['zc', { 'has-chat': !!channel, 'has-info': showInfo, 'is-sheet': isPhone && sheet, 'rail-open': railOpen, 'has-kb': keyboard }]">
    <ChatRail :open="railOpen" @close="railOpen = false" />
    <div v-if="railOpen" class="zc-scrim" @click="railOpen = false"></div>

    <template v-if="shell.user">
      <ChatList :channel="channel" @menu="railOpen = !railOpen" />
      <ChatThread v-if="channel" :key="channel" :channel="channel" :room="room" :info="info" :info-open="showInfo" @info="toggleInfo" />
      <section v-else class="zc-thread zc-none"><i class="ti ti-messages"></i></section>
      <ChatInfo v-if="showInfo" :channel="channel" :room="room" :info="info" @close="closeInfo" />
    </template>
    <section v-else class="zc-thread zc-none">
      <i class="ti ti-messages"></i>
      <a href="/login" class="btn btn-primary"><i class="ti ti-brand-wikipedia me-1"></i>{{ t('Log in') }}</a>
    </section>
  </div>
</template>
