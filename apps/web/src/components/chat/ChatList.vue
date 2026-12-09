<!-- The conversations: People (direct) and Groups, a search box that filters them, and a new chat that finds people. -->
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, nextTick } from 'vue';
import { text, shell } from '@/lib/shell';
import { chat, directWith, listTime, type Person, type Room } from '@/lib/chat';
import { presence, needPresence } from '@/lib/presence';
import { load, store } from '@/lib/uiBase';
import ChatAvatar from './ChatAvatar.vue';

const props = defineProps<{ channel: string }>();
const emit = defineEmits<{ menu: [] }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const fmt = (n: number) => text.value.formatNumber(n);

const isPeople = (r: Room) => r.kind === 'direct' || !!r.peer;
const tab = ref<'people' | 'groups'>(load('zury.chat.tab') === 'groups' ? 'groups' : 'people');
watch(tab, (v) => store('zury.chat.tab', v));
// The open conversation's own tab comes forward.
watch([() => props.channel, () => chat.loaded], ([c]) => {
  if (!c) return;
  const r = chat.rooms.find((x) => x.channel === c);
  if (r || /^d/.test(c)) tab.value = (r ? isPeople(r) : true) ? 'people' : 'groups';
}, { immediate: true });

const q = ref('');
const finding = ref(false); // the new chat: the box searches people
const box = ref<HTMLInputElement | null>(null);

const unreadOf = (people: boolean) => chat.rooms.filter((r) => isPeople(r) === people && r.unread > 0).length;
const shown = computed(() => {
  const needle = q.value.trim().toLowerCase();
  return chat.rooms.filter((r) => (r.pinned || isPeople(r) === (tab.value === 'people')) && (!needle || `${r.title} ${r.sub || ''} ${r.peer?.username || ''}`.toLowerCase().includes(needle)));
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
  if (finding.value) { tab.value = 'people'; await nextTick(); box.value?.focus(); }
}
const personLink = (p: Person) => `/chat/${directWith(p.id, chat.me || shell.user?.id || 0)}`;
function picked() { finding.value = false; q.value = ''; }
</script>

<template>
  <section class="zc-list" :aria-label="t('Chat')">
    <header class="zc-head">
      <button class="zc-ib zc-only-phone" type="button" :aria-label="t('Toggle primary navigation')" @click="emit('menu')"><i class="ti ti-menu-2"></i></button>
      <h1 class="zc-head-title">{{ t('Chat') }}</h1>
      <button v-if="chat.can.directMessages !== false" :class="['zc-ib', { active: finding }]" type="button" :title="t('New chat')" :aria-label="t('New chat')" :aria-pressed="finding" @click="startFinding"><i :class="`ti ti-${finding ? 'x' : 'message-plus'}`"></i></button>
    </header>

    <div class="zc-search">
      <i :class="`ti ti-${finding ? 'user-plus' : 'search'}`"></i>
      <input ref="box" v-model="q" type="search" enterkeyhint="search" :placeholder="finding ? t('Search people') : t('Search')" :aria-label="finding ? t('Search people') : t('Search')" @keydown.esc="finding ? startFinding() : (q = '')">
    </div>

    <div v-if="!finding" class="zc-tabs" role="tablist">
      <button v-for="[key, label, icon] in ([['people', t('People'), 'user'], ['groups', t('Groups'), 'users-group']] as const)" :key="key" type="button" role="tab" :aria-selected="tab === key" :class="['zc-tab', { active: tab === key }]" @click="tab = key">
        <i :class="`ti ti-${icon}`"></i><span>{{ label }}</span><span v-if="unreadOf(key === 'people')" class="zc-badge">{{ fmt(unreadOf(key === 'people')) }}</span>
      </button>
    </div>

    <div class="zc-rows">
      <template v-if="finding">
        <RouterLink v-for="p in people" :key="p.id" :to="personLink(p)" class="zc-row" @click="picked">
          <ChatAvatar :name="p.username" :url="p.avatarUrl" :online="presence[p.id]?.online || null" />
          <span class="zc-row-main"><span class="zc-row-top"><b class="zc-row-name">{{ p.username }}</b></span></span>
        </RouterLink>
        <div v-if="!people.length && !searching" class="zc-empty-note"><i class="ti ti-user-plus"></i></div>
      </template>
      <template v-else>
        <RouterLink v-for="r in shown" :key="r.channel" :to="`/chat/${r.channel}`" :class="['zc-row', { active: r.channel === channel, unread: r.unread > 0 }]">
          <ChatAvatar :name="r.title" :url="r.avatarUrl || r.peer?.avatarUrl" :kind="r.peer ? 'direct' : r.kind" :online="r.peer ? presence[r.peer.id]?.online || null : null" />
          <span class="zc-row-main">
            <span class="zc-row-top"><b class="zc-row-name">{{ r.title }}</b><i v-if="r.pinned" class="ti ti-pin zc-row-pin" :title="t('Pinned')" :aria-label="t('Pinned')"></i><time v-if="r.last" class="zc-row-time" :datetime="r.last.at">{{ listTime(r.last.at) }}</time></span>
            <span class="zc-row-bottom"><span class="zc-row-last">{{ preview(r) }}</span><span v-if="r.unread" class="zc-badge">{{ r.unread > 99 ? '99+' : fmt(r.unread) }}</span></span>
          </span>
        </RouterLink>
        <div v-if="chat.loaded && !shown.length" class="zc-empty-note"><i :class="`ti ti-${q ? 'search' : tab === 'people' ? 'user' : 'users-group'}`"></i></div>
        <div v-if="!chat.loaded && !chat.failed" class="zc-empty-note"><span class="spinner-border spinner-border-sm text-secondary"></span></div>
        <div v-if="chat.failed" class="zc-empty-note"><i class="ti ti-alert-circle"></i></div>
      </template>
    </div>
  </section>
</template>
