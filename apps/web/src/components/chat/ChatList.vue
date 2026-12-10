<!-- The conversations, filtered as on the big chat sites: All, Unread, People (direct), Events (an event's, a series',
     an edition's and the site's rooms) and Staff (the private rooms of organizers and reviewers); a search box that
     filters them, and a new chat that finds people.
     In the floating chat box (dock): a row opens its conversation in the box (open) instead of the chat page. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, nextTick } from 'vue';
import { RouterLink } from 'vue-router';
import { text, shell } from '@/lib/shell';
import { chat, chatPath, directWith, listTime, personChat, type Person, type Room } from '@/lib/chat';
import { presence, needPresence } from '@/lib/presence';
import { load, store } from '@/lib/uiBase';
import ChatAvatar from './ChatAvatar.vue';

const props = defineProps<{ channel: string; dock?: boolean }>();
const emit = defineEmits<{ menu: []; open: [channel: string, title: string] }>();
// A row: a link to the chat page, or in the dock a link that opens the conversation in the box.
const Row = computed(() => (props.dock ? 'a' : RouterLink));
const rowAttrs = (to: string) => (props.dock ? { href: to } : { to });
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const fmt = (n: number) => text.value.formatNumber(n);

const isPeople = (r: Room) => r.kind === 'direct' || !!r.peer;
type Filter = 'all' | 'unread' | 'people' | 'events' | 'staff';
const FILTERS: [Filter, string][] = [['all', 'All'], ['unread', 'Unread'], ['people', 'People'], ['events', 'Events'], ['staff', 'Staff rooms']];
const kept = load('zury.chat.tab');
const tab = ref<Filter>(FILTERS.some(([k]) => k === kept) ? (kept as Filter) : 'all');
watch(tab, (v) => store('zury.chat.tab', v));
const isStaff = (r: Room) => r.kind === 'jury';
const inTab = (r: Room, f: Filter): boolean => (f === 'all' ? true : f === 'unread' ? r.unread > 0 : f === 'people' ? isPeople(r) : f === 'staff' ? isStaff(r) : !isPeople(r) && !isStaff(r));
// The open conversation stays in sight: a filter that hides it gives way to All.
watch([() => props.channel, () => chat.loaded], ([c]) => {
  if (!c) return;
  const r = chat.rooms.find((x) => x.channel === c);
  if (r && !inTab(r, tab.value)) tab.value = 'all';
}, { immediate: true });

const q = ref('');
const finding = ref(false); // the new chat: the box searches people
const box = ref<HTMLInputElement | null>(null);

const unreadOf = (f: Filter) => (f === 'all' || f === 'unread' ? 0 : chat.rooms.filter((r) => inTab(r, f) && r.unread > 0).length);
const shown = computed(() => {
  const needle = q.value.trim().toLowerCase();
  return chat.rooms.filter((r) => ((r.pinned && tab.value === 'all') || inTab(r, tab.value)) && (!needle || `${r.title} ${r.sub || ''} ${r.peer?.username || ''}`.toLowerCase().includes(needle)));
});
watch(() => chat.rooms.map((r) => r.peer?.id), (ids) => needPresence(ids), { immediate: true });

const preview = (r: Room) => {
  if (!r.last) return r.sub ? t(r.sub) : '';
  const who = r.last.userId === chat.me ? t('You') : r.kind === 'direct' || r.peer ? '' : r.last.username;
  return (who ? `${who}: ` : '') + r.last.body.replace(/\s+/g, ' ');
};

// People search for a new chat: one request at a time, the latest wins.
const people = ref<Person[]>([]);
const searching = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
let ctl: AbortController | null = null;
watch([q, finding], () => {
  clearTimeout(timer);
  if (!finding.value) return;
  timer = setTimeout(async () => {
    ctl?.abort();
    ctl = new AbortController();
    const mine = ctl;
    searching.value = true;
    try {
      const res = await fetch(`/api/chat/people?q=${encodeURIComponent(q.value.trim())}`, { credentials: 'same-origin', headers: { Accept: 'application/json' }, signal: mine.signal });
      const d = await res.json();
      if (mine === ctl) people.value = (d.people || []).filter((p: Person) => p.id !== chat.me);
      needPresence(people.value.map((p) => p.id));
    } catch { /* stopped or failed: the list stays */ } finally {
      if (mine === ctl) searching.value = false;
    }
  }, 250);
});
onBeforeUnmount(() => { clearTimeout(timer); ctl?.abort(); });

async function startFinding() {
  finding.value = !finding.value;
  q.value = '';
  people.value = [];
  if (finding.value) { await nextTick(); box.value?.focus(); }
}
const personLink = (p: Person) => personChat(p.username);
function picked(e?: MouseEvent, p?: Person) {
  if (props.dock && e && p) { e.preventDefault(); emit('open', directWith(chat.me || 0, p.id), p.username); }
  finding.value = false; q.value = '';
}
function openRoom(e: MouseEvent, r: Room) { if (props.dock) { e.preventDefault(); emit('open', r.channel, r.title); } }
</script>

<template>
  <section class="zc-list" :aria-label="t('Chat')">
    <header class="zc-head">
      <button v-if="!dock" class="zc-ib zc-only-phone" type="button" :aria-label="t('Toggle primary navigation')" @click="emit('menu')"><i class="ti ti-menu-2"></i></button>
      <h1 class="zc-head-title">{{ t('Chat') }}</h1>
      <button v-if="chat.can.directMessages !== false" :class="['zc-ib', { active: finding }]" type="button" :title="t('New chat')" :aria-label="t('New chat')" :aria-pressed="finding" @click="startFinding"><i :class="`ti ti-${finding ? 'x' : 'message-plus'}`"></i></button>
      <slot name="tools"></slot>
    </header>

    <div class="zc-search">
      <i :class="`ti ti-${finding ? 'user-plus' : 'search'}`"></i>
      <input ref="box" v-model="q" type="search" enterkeyhint="search" :placeholder="finding ? t('Search people') : t('Search')" :aria-label="finding ? t('Search people') : t('Search')" @keydown.esc="finding ? startFinding() : (q = '')">
    </div>

    <div v-if="!finding" class="zc-filters" role="tablist" :aria-label="t('Chat')">
      <button v-for="[key, label] in FILTERS" :key="key" type="button" role="tab" :aria-selected="tab === key" :class="['zc-filter', { active: tab === key }]" @click="tab = key">
        <span>{{ t(label) }}</span><span v-if="unreadOf(key)" class="zc-filter-dot">{{ fmt(unreadOf(key)) }}</span>
      </button>
    </div>

    <div class="zc-rows">
      <template v-if="finding">
        <component :is="Row" v-for="p in people" :key="p.id" v-bind="rowAttrs(personLink(p))" class="zc-row" @click="picked($event, p)">
          <ChatAvatar :name="p.username" :url="p.avatarUrl" :online="presence[p.id]?.online || null" />
          <span class="zc-row-main"><span class="zc-row-top"><b class="zc-row-name">{{ p.username }}</b></span></span>
        </component>
        <div v-if="!people.length && !searching" class="zc-empty-note"><i class="ti ti-user-plus"></i></div>
      </template>
      <template v-else>
        <component :is="Row" v-for="r in shown" :key="r.channel" v-bind="rowAttrs(chatPath(r))" :class="['zc-row', { active: r.channel === channel, unread: r.unread > 0 }]" @click="openRoom($event, r)">
          <span class="zc-row-av">
            <ChatAvatar :name="r.title" :url="r.avatarUrl || r.peer?.avatarUrl" :kind="r.peer ? 'direct' : r.kind" :online="r.peer ? presence[r.peer.id]?.online || null : null" />
            <span v-if="!r.peer && r.kind !== 'direct' && (r.avatarUrl || r.kind === 'jury')" :class="['zc-row-kind', { 'is-staff': r.kind === 'jury' }]"><i :class="`ti ti-${r.kind === 'jury' ? 'lock' : 'messages'}`"></i></span>
          </span>
          <span class="zc-row-main">
            <span class="zc-row-top"><b class="zc-row-name">{{ r.title }}</b><i v-if="r.pinned" class="ti ti-pin zc-row-pin" :title="t('Pinned')" :aria-label="t('Pinned')"></i><time v-if="r.last" class="zc-row-time" :datetime="r.last.at">{{ listTime(r.last.at) }}</time></span>
            <span class="zc-row-bottom"><span class="zc-row-last">{{ preview(r) }}</span><span v-if="r.unread" class="zc-badge">{{ r.unread > 99 ? '99+' : fmt(r.unread) }}</span></span>
          </span>
        </component>
        <div v-if="chat.loaded && !shown.length" class="zc-empty-note"><i :class="`ti ti-${q ? 'search' : tab === 'people' ? 'user' : tab === 'unread' ? 'checks' : tab === 'staff' ? 'lock' : 'users-group'}`"></i></div>
        <div v-if="!chat.loaded && !chat.failed" class="zc-empty-note"><span class="spinner-border spinner-border-sm text-secondary"></span></div>
        <div v-if="chat.failed" class="zc-empty-note"><i class="ti ti-alert-circle"></i></div>
      </template>
    </div>
  </section>
</template>
