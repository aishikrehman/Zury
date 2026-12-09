<!-- A conversation's details: who or what it is, the event it belongs to, its members (with presence) and counts. -->
<script setup lang="ts">
import { computed, watch } from 'vue';
import { text, shell } from '@/lib/shell';
import { presence, needPresence } from '@/lib/presence';
import { chat, directWith, isDirect, presenceLine, type Info, type Room } from '@/lib/chat';
import ChatAvatar from './ChatAvatar.vue';

const props = defineProps<{ channel: string; room?: Room; info: Info | null }>();
const emit = defineEmits<{ close: [] }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: number) => text.value.formatNumber(n);

const me = computed(() => chat.me || shell.user?.id || 0);
const direct = computed(() => isDirect(props.channel));
const peer = computed(() => props.room?.peer || (direct.value ? props.info?.members.find((m) => m.id !== me.value) : undefined));
const title = computed(() => props.room?.title || props.info?.title || peer.value?.username || '');
const sub = computed(() => (props.info?.sub || props.room?.sub) ? text.value.t(props.info?.sub || props.room?.sub || '') : '');
const href = computed(() => props.info?.href || props.room?.href || '');
const kind = computed(() => (direct.value ? 'direct' : props.info?.kind || props.room?.kind || ''));
const members = computed(() => {
  const list = [...(props.info?.members || [])];
  // Online first, then by name.
  return list.sort((a, b) => Number(!!presence[b.id]?.online || b.id === me.value) - Number(!!presence[a.id]?.online || a.id === me.value) || a.username.localeCompare(b.username));
});
watch(() => props.info?.members.map((m) => m.id), (ids) => needPresence(ids || []), { immediate: true });
// Role names as the site says them elsewhere.
const ROLE: Record<string, string> = { participant: 'Participant', organizer: 'Organizer', jury: 'Reviewer', reviewer: 'Reviewer' };
const roleName = (r: string) => t(ROLE[r] || r);
// A member's menu: their page, a mention in this conversation (ChatThread puts it in the write box), or a direct chat.
const mention = (username: string) => window.dispatchEvent(new CustomEvent('zury:chat-mention', { detail: { channel: props.channel, username } }));
const popper = JSON.stringify({ strategy: 'fixed' });

const COUNT: Record<string, [string, string, string]> = {
  members: ['users', '{n} member', '{n} members'],
  messages: ['message', '{n} message', '{n} messages'],
  online: ['point', '{n} online', '{n} online'],
};
const counts = computed(() => Object.entries(props.info?.counts || {}).filter(([k, n]) => COUNT[k] && typeof n === 'number'));
</script>

<template>
  <aside class="zc-info" :aria-label="t('Details')">
    <header class="zc-head">
      <button type="button" class="zc-ib" :title="t('Close')" :aria-label="t('Close')" @click="emit('close')"><i class="ti ti-x"></i></button>
      <h2 class="zc-head-title">{{ t('Details') }}</h2>
    </header>
    <div class="zc-info-body">
      <div class="zc-info-card">
        <ChatAvatar :name="title" :url="room?.avatarUrl || info?.avatarUrl || peer?.avatarUrl" :kind="kind" :size="88" :online="peer ? presence[peer.id]?.online || null : null" />
        <b class="zc-info-name">{{ title }}</b>
        <span v-if="peer" :class="['zc-who-status', { 'is-on': presence[peer.id]?.online }]">{{ presenceLine(presence[peer.id]) }}</span>
        <span v-if="sub" class="zc-info-sub">{{ sub }}</span>
        <div class="zc-info-links">
          <a v-if="peer" class="zc-ib" :href="`/users/${encodeURIComponent(peer.username)}`" :title="t('Profile')" :aria-label="t('Profile')"><i class="ti ti-user"></i></a>
          <a v-if="href" class="zc-ib" :href="href" :title="kind === 'event' || kind === 'jury' ? t('Event') : t('Open page')" :aria-label="kind === 'event' || kind === 'jury' ? t('Event') : t('Open page')"><i :class="`ti ti-${kind === 'series' ? 'stack-2' : 'calendar-event'}`"></i></a>
        </div>
      </div>

      <div v-if="counts.length" class="zc-info-counts">
        <span v-for="[k, n] in counts" :key="k" :title="tn(COUNT[k][1], COUNT[k][2], n)"><i :class="`ti ti-${COUNT[k][0]}`"></i>{{ fmt(n) }}</span>
      </div>

      <div v-if="!direct && members.length" class="zc-info-sec">
        <h3 class="zc-info-h"><i class="ti ti-users"></i>{{ tn('{n} member', '{n} members', members.length) }}</h3>
        <ul class="zc-members">
          <li v-for="m in members" :key="m.id">
            <div class="dropdown">
              <button type="button" class="zc-member" data-bs-toggle="dropdown" :data-bs-popper-config="popper" aria-expanded="false">
                <ChatAvatar :name="m.username" :url="m.avatarUrl" :size="32" :online="m.id === me ? true : !!presence[m.id]?.online" />
                <span class="zc-member-name">{{ m.username }}</span>
                <span v-if="m.role" class="zc-member-role">{{ roleName(m.role) }}</span>
              </button>
              <div class="dropdown-menu dropdown-menu-end">
                <a class="dropdown-item" :href="`/users/${encodeURIComponent(m.username)}`"><i class="ti ti-user me-2"></i>{{ t('User page') }}</a>
                <button v-if="m.id !== me" type="button" class="dropdown-item" @click="mention(m.username)"><i class="ti ti-at me-2"></i>{{ t('Mention here') }}</button>
                <a v-if="m.id !== me && me && chat.can.directMessages" class="dropdown-item" :href="`/chat/${directWith(me, m.id)}`"><i class="ti ti-message-circle me-2"></i>{{ t('Inbox') }}</a>
              </div>
            </div>
          </li>
        </ul>
      </div>
      <div v-if="!info" class="zc-empty-note"><span class="spinner-border spinner-border-sm text-secondary"></span></div>
    </div>
  </aside>
</template>
