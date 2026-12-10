<!-- The chat windows at the foot of the screen (lib/chatDock.ts), for a signed-in person, on every page but the
     chat page itself:
     - windows side by side (as many as fit, up to three), each with its picture and name, a button to the full
       chat page, one to make it small and one to close it;
     - bubbles at the edge: conversations made small or with news, with their count; a click opens the window,
       the ✕ on a bubble (pointed at) closes it;
     - on an event's pages, the event's own bubble (its logo) when its chat is open to this person;
     - a new message elsewhere: its bubble comes forward with its count, and a soft sound. On the device (the tab
       hidden, or Zury closed) the browser's own notification, by push (lib/push on the server, public/sw.js).
     Live: one shared stream per tab (lib/live.ts, let go while the tab is hidden); a soft sound for a new message
     from someone else (muted from a window's button, kept for next time). Chat news never goes to the bell.
     Phones: no windows; bubbles open the chat page. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { shell, text } from '@/lib/shell';
import { chat, chatPath, loadRooms, roomGotMessage, type Message } from '@/lib/chat';
import { onLive } from '@/lib/live';
import { eventHere, headNow } from '@/lib/eventHead';
import { load, store } from '@/lib/uiBase';
import { dock, openWindow, minimize, closeChat, bubbleUp, shownInDock, itemOf, phoneDock, type DockItem } from '@/lib/chatDock';
import ChatThread from './ChatThread.vue';
import ChatAvatar from './ChatAvatar.vue';
import EvChatBox from '@/components/event/EvChatBox.vue';
import './chat.css';

const t = (s: string) => text.value.t(s);
const route = useRoute();
const shown = computed(() => !!shell.user && !!shell.features?.inbox && !route.path.startsWith('/chat'));

// How many windows fit side by side.
const fit = () => { dock.room = Math.max(1, Math.min(3, Math.floor((window.innerWidth - 90) / 344))); };
const phone = ref(phoneDock());
const onResize = () => { fit(); phone.value = phoneDock(); vh.value = window.innerHeight; };

// The event on screen whose chat is open to this person: its bubble (the room for everyone, e<id>).
const ev = computed(() => {
  const e = eventHere.value;
  const h = headNow.value;
  return e && h && h.id === e.contest.id && h.head.chat ? { e, logo: h.head.logo || h.head.proj?.logo || null } : null;
});
const evItem = computed<DockItem | null>(() => (ev.value ? { channel: `e${ev.value.e.contest.id}`, title: ev.value.e.contest.title, avatarUrl: ev.value.logo, kind: 'event', addr: '' } : null));
const isEvent = (c: string) => /^[ej]\d+$/.test(c);
const evId = (c: string) => Number(c.slice(1));

const bubbles = computed(() => {
  const list = dock.bubbles.filter((b) => !dock.windows.some((w) => w.channel === b.channel));
  const e = evItem.value;
  if (e && !dock.windows.some((w) => w.channel === e.channel) && !list.some((b) => b.channel === e.channel)) list.unshift(e);
  return list;
});
// A few bubbles at most (three, phones two); the rest wait behind a +N bubble that opens the list.
const MAX = computed(() => (phone.value ? 2 : 3));
const seen = computed(() => bubbles.value.slice(0, MAX.value));
const more = computed(() => bubbles.value.slice(MAX.value));
const moreUnread = computed(() => more.value.reduce((n, b) => n + unreadOf(b.channel), 0));
function openMore() {
  if (!chat.loaded) loadRooms();
  dock.listOpen = true;
}
const unreadOf = (c: string) => (isEvent(c)
  ? chat.rooms.filter((r) => r.channel === `e${evId(c)}` || r.channel === `j${evId(c)}`).reduce((n, r) => n + (r.unread || 0), 0)
  : chat.rooms.find((r) => r.channel === c)?.unread || 0);
const roomOf = (c: string) => chat.rooms.find((r) => r.channel === c);
const hrefOf = (w: DockItem) => chatPath(roomOf(w.channel) || w);

// The bubbles can be dragged up, down and across; let go, they go to the nearer side. Kept for next time.
type Spot = { side: 'l' | 'r'; y: number };
const spot = ref<Spot | null>((() => { try { const v = JSON.parse(load('zury.chat.spot') || 'null'); return v && (v.side === 'l' || v.side === 'r') && typeof v.y === 'number' ? v : null; } catch { return null; } })());
const stack = ref<HTMLElement | null>(null);
const drag = ref<{ x: number; y: number } | null>(null);
const vh = ref(window.innerHeight);
const stackStyle = computed(() => {
  if (drag.value) return { position: 'fixed', left: `${drag.value.x}px`, top: `${drag.value.y}px`, right: 'auto', paddingBottom: 0 } as Record<string, string | number>;
  if (!spot.value) return {};
  const h = stack.value?.offsetHeight || 60;
  const top = Math.max(8, Math.min(vh.value - h - 8, spot.value.y * vh.value));
  return { position: 'fixed', top: `${top}px`, paddingBottom: 0, ...(spot.value.side === 'l' ? { left: '.75rem', right: 'auto' } : { right: '.75rem', left: 'auto' }) } as Record<string, string | number>;
});
let press: { id: number; sx: number; sy: number; dx: number; dy: number } | null = null;
let moved = false;
function onDown(e: PointerEvent) {
  if (e.button !== 0 || !stack.value) return;
  const r = stack.value.getBoundingClientRect();
  press = { id: e.pointerId, sx: e.clientX, sy: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top };
  moved = false;
}
function onMove(e: PointerEvent) {
  if (!press || e.pointerId !== press.id || !stack.value) return;
  if (!moved && Math.hypot(e.clientX - press.sx, e.clientY - press.sy) < 6) return;
  if (!moved) { moved = true; stack.value.setPointerCapture(e.pointerId); }
  const w = stack.value.offsetWidth; const h = stack.value.offsetHeight;
  drag.value = { x: Math.max(0, Math.min(window.innerWidth - w, e.clientX - press.dx)), y: Math.max(0, Math.min(window.innerHeight - h, e.clientY - press.dy)) };
}
function onUp() {
  if (press && moved && drag.value && stack.value) {
    const w = stack.value.offsetWidth;
    spot.value = { side: drag.value.x + w / 2 < window.innerWidth / 2 ? 'l' : 'r', y: drag.value.y / window.innerHeight };
    store('zury.chat.spot', JSON.stringify(spot.value));
  }
  press = null; drag.value = null;
}
// A drag is not a tap: the bubble under the finger does not open.
function onClickCapture(e: MouseEvent) { if (moved) { e.stopPropagation(); e.preventDefault(); moved = false; } }

// Which room an event's window shows (everyone's, or the staff's: the lock before its write box), kept while it is open.
const evRoom = reactive<Record<string, string>>({});

function openItem(item: DockItem) {
  if (!chat.loaded) loadRooms();
  openWindow(item);
}

// A short, soft sound for a new message (no file to load); muted on request, kept for next time.
const muted = ref(load('zury.chat.mute') === '1');
watch(muted, (v) => store('zury.chat.mute', v ? '1' : '0'));
let audio: AudioContext | null = null;
function ding() {
  if (muted.value) return;
  try {
    audio = audio || new (window.AudioContext || (window as any).webkitAudioContext)();
    const now = audio.currentTime;
    for (const [i, f] of [880, 1320].entries()) {
      const o = audio.createOscillator(); const g = audio.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0, now + i * 0.09); g.gain.linearRampToValueAtTime(0.06, now + i * 0.09 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.09 + 0.22);
      o.connect(g).connect(audio.destination); o.start(now + i * 0.09); o.stop(now + i * 0.09 + 0.25);
    }
  } catch { /* no sound: fine */ }
}

// Live messages: counts, the bubble and the sound. Asks for the list only when a message comes.
let off: (() => void) | null = null;
async function onMessage(d: { channel: string; item: Message }) {
  if (!d?.channel || !d.item) return;
  if (!chat.loaded) await loadRooms().catch(() => undefined);
  roomGotMessage(d.channel, d.item);
  if (chat.me && d.item.userId === chat.me) return;
  const key = isEvent(d.channel) ? `e${evId(d.channel)}` : d.channel;
  if (shownInDock(key) || chat.open === d.channel) return;
  const item = isEvent(d.channel) ? { ...itemOf(key), kind: 'event' } : itemOf(d.channel);
  bubbleUp(item);
  ding();
}
watch(shown, (v) => {
  if (v && !off) off = onLive('message', onMessage);
  if (!v && off) { off(); off = null; }
}, { immediate: true });
// Open windows from before (another page, a reload) need the list for their names and counts.
watch(shown, (v) => { if (v && (dock.windows.length || dock.bubbles.length) && !chat.loaded) loadRooms(); }, { immediate: true });
onMounted(() => { fit(); window.addEventListener('resize', onResize); });
onBeforeUnmount(() => { window.removeEventListener('resize', onResize); if (off) off(); });
</script>

<template>
  <div v-if="shown" class="z-dock d-print-none" :class="{ 'is-phone': phone }">
    <div class="z-dock-row">
      <!-- Windows: side by side on wide screens; on phones one, as a sheet from the foot of the screen. -->
      <section v-for="w in dock.windows" :key="w.channel" class="z-dock-win" role="dialog" :aria-label="w.title">
        <header class="z-dock-head">
          <ChatAvatar :name="w.title" :url="w.avatarUrl || roomOf(w.channel)?.avatarUrl || roomOf(w.channel)?.peer?.avatarUrl" :kind="w.kind" :size="30" />
          <span class="z-dock-name">
            <b class="z-dock-title" :title="roomOf(w.channel)?.title || w.title">{{ roomOf(w.channel)?.title || w.title }}</b>
            <small v-if="!isEvent(w.channel) && roomOf(w.channel)?.sub" class="z-dock-sub">{{ roomOf(w.channel)?.sub }}</small>
          </span>
          <button type="button" class="z-dock-ib" :title="muted ? t('Sound off') : t('Sound on')" :aria-label="muted ? t('Sound off') : t('Sound on')" :aria-pressed="!muted" @click="muted = !muted"><i :class="`ti ti-${muted ? 'volume-off' : 'volume'}`"></i></button>
          <RouterLink class="z-dock-ib" :to="hrefOf(w)" :title="t('Open in full chat')" :aria-label="t('Open in full chat')"><i class="ti ti-arrows-maximize"></i></RouterLink>
          <button type="button" class="z-dock-ib" :title="t('Make small')" :aria-label="t('Make small')" @click="minimize(w.channel)"><i class="ti ti-minus"></i></button>
          <button type="button" class="z-dock-ib" :title="t('Close')" :aria-label="t('Close')" @click="closeChat(w.channel)"><i class="ti ti-x"></i></button>
        </header>
        <EvChatBox v-if="isEvent(w.channel)" :event="{ contest: { id: evId(w.channel), title: w.title } }" :room="evRoom[w.channel]" compact @room="(k) => (evRoom[w.channel] = k)" />
        <ChatThread v-else :channel="w.channel" :room="roomOf(w.channel)" :info="null" :info-open="false" bare />
      </section>
      <!-- Bubbles at the edge. -->
      <div v-if="bubbles.length" ref="stack" :class="['z-dock-bubbles', { 'is-free': spot || drag, 'is-left': spot?.side === 'l' && !drag, 'is-dragging': drag }]" :style="stackStyle" @pointerdown="onDown" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp" @click.capture="onClickCapture">
        <div v-for="b in seen" :key="b.channel" class="z-dock-bubble">
          <!-- An event: its logo, round, with a small chat badge so it reads as a chat; its name beside it when pointed at. -->
          <button v-if="isEvent(b.channel)" type="button" :class="['z-dock-bubble-btn is-event', { 'has-news': unreadOf(b.channel) > 0 }]" :aria-label="`${t('Chat')} · ${roomOf(b.channel)?.title || b.title}`" @click="openItem(b)">
            <img v-if="b.avatarUrl" class="z-dock-bubble-img" :src="b.avatarUrl" alt="">
            <span v-else class="z-dock-bubble-img is-letter">{{ (b.title || '?').trim().charAt(0) }}</span>
            <span :class="['z-dock-bubble-chat', { 'is-staff': b.channel.startsWith('j') }]"><i :class="`ti ti-${b.channel.startsWith('j') ? 'lock' : 'messages'}`"></i></span>
            <span v-if="unreadOf(b.channel)" class="z-dock-count">{{ text.digits(unreadOf(b.channel) > 99 ? 99 : unreadOf(b.channel)) }}</span>
            <span class="z-dock-bubble-name"><i class="ti ti-messages"></i>{{ roomOf(b.channel)?.title || b.title }}</span>
          </button>
          <button v-else type="button" :class="['z-dock-bubble-btn', { 'has-news': unreadOf(b.channel) > 0 }]" :title="roomOf(b.channel)?.title || b.title" :aria-label="roomOf(b.channel)?.title || b.title" @click="openItem(b)">
            <ChatAvatar :name="b.title" :url="b.avatarUrl || roomOf(b.channel)?.avatarUrl || roomOf(b.channel)?.peer?.avatarUrl" :kind="b.kind" :size="48" />
            <span v-if="unreadOf(b.channel)" class="z-dock-count">{{ text.digits(unreadOf(b.channel) > 99 ? 99 : unreadOf(b.channel)) }}</span>
          </button>
          <button v-if="b.channel !== evItem?.channel" type="button" class="z-dock-bubble-x" :title="t('Close')" :aria-label="t('Close')" @click="closeChat(b.channel)"><i class="ti ti-x"></i></button>
        </div>
        <div v-if="more.length" class="z-dock-bubble">
          <button type="button" :class="['z-dock-bubble-btn is-more', { 'has-news': moreUnread > 0 }]" :title="more.map((b) => roomOf(b.channel)?.title || b.title).join(', ')" :aria-label="t('All conversations')" @click.stop="openMore">+{{ text.digits(more.length) }}<span v-if="moreUnread" class="z-dock-count">{{ text.digits(moreUnread > 99 ? 99 : moreUnread) }}</span></button>
        </div>
      </div>
    </div>
  </div>
</template>
