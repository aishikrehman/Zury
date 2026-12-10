<!-- One conversation: its header, the messages (grouped by sender and day), and the box to write in.
     New messages come in without moving the reader; older ones load at the top, keeping the place. -->
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { onLive } from '@/lib/live';
import { say } from '@/lib/toast';
import { zDialog } from '@/lib/dialog';
import { presence } from '@/lib/presence';
import { chat, dayLabel, pieces, presenceLine, roomGotMessage, roomRead, sameDay, timeOf, isDirect, type Info, type Message, type Person, type Room } from '@/lib/chat';
import ChatAvatar from './ChatAvatar.vue';

// bare: without its header (in an event page's chat card, which has its own).
const props = defineProps<{ channel: string; room?: Room; info: Info | null; infoOpen: boolean; bare?: boolean }>();
const emit = defineEmits<{ info: [] }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: number) => text.value.formatNumber(n);

const direct = computed(() => isDirect(props.channel));
const me = computed(() => chat.me || shell.user?.id || 0);
const peer = computed<Person | undefined>(() => props.room?.peer || (direct.value ? props.info?.members.find((m) => m.id !== me.value) : undefined));
const title = computed(() => props.room?.title || props.info?.title || peer.value?.username || '');
const avatar = computed(() => props.room?.avatarUrl || props.info?.avatarUrl || peer.value?.avatarUrl || null);
const kind = computed(() => (direct.value ? 'direct' : props.room?.kind || props.info?.kind || ''));
// An event, series or edition room: its page, one click away from the head.
const pageHref = computed(() => (direct.value ? '' : props.info?.href || props.room?.href || ''));
const status = computed(() => {
  if (peer.value) return presenceLine(presence[peer.value.id]);
  const n = props.info?.counts?.members ?? props.info?.members.length;
  return n != null ? tn('{n} member', '{n} members', n) : '';
});

// ---------------------------------------------------------------------------------------------------------
// The messages.
const items = ref<Message[]>([]);
const more = ref(false);
const canWrite = ref(false);
const canModerate = ref(false);
const readUpTo = ref(0);
const loading = ref(true);
const failed = ref(false);
// The room is not for this person (an event's chat is for its own people): said plainly, no "try again".
const closed = ref(false);
const loadingOlder = ref(false);
const scroller = ref<HTMLElement | null>(null);
const top = ref<HTMLElement | null>(null);
const stuck = ref(true); // the reader is at the bottom
const fresh = ref(0); // new messages below while the reader is up
const base = computed(() => `/api/chat/c/${encodeURIComponent(props.channel)}`);
const lastId = () => { for (let i = items.value.length - 1; i >= 0; i--) if (items.value[i].id > 0) return items.value[i].id; return 0; };

interface Page { items: Message[]; more: boolean; canWrite: boolean; canModerate: boolean; readUpTo: number }
const byId = (a: Message, b: Message) => a.id - b.id;

function merge(list: Message[]): number {
  const have = new Set(items.value.map((m) => m.id));
  const add = list.filter((m) => !have.has(m.id));
  if (add.length) items.value = [...items.value, ...add].sort((a, b) => (a.id < 0 || b.id < 0 ? (a.id < 0 ? 1 : -1) : byId(a, b)));
  return add.length;
}

function toBottom(smooth = false) {
  const el = scroller.value;
  if (!el) return;
  el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  stuck.value = true;
  fresh.value = 0;
}

async function first() {
  loading.value = true;
  failed.value = false;
  closed.value = false;
  try {
    const d = await api<Page>(`${base.value}/messages?take=50`);
    items.value = (d.items || []).slice().sort(byId);
    more.value = !!d.more;
    canWrite.value = !!d.canWrite;
    canModerate.value = !!d.canModerate;
    readUpTo.value = d.readUpTo || 0;
  } catch (e) {
    if (e instanceof ApiError && (e.status === 403 || e.status === 404)) closed.value = true;
    else failed.value = true;
  } finally {
    loading.value = false;
  }
  await nextTick();
  toBottom();
  markRead();
  watchTop();
}

// Older messages: at most one request at a time, only when the top comes into view; the place is kept.
let io: IntersectionObserver | null = null;
function watchTop() {
  io?.disconnect();
  if (!scroller.value || !top.value || typeof IntersectionObserver === 'undefined') return;
  io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) older(); }, { root: scroller.value, rootMargin: '300px 0px 0px 0px' });
  io.observe(top.value);
}
async function older() {
  if (loadingOlder.value || loading.value || !more.value || !items.value.length) return;
  const el = scroller.value;
  if (!el) return;
  loadingOlder.value = true;
  const channel = props.channel;
  try {
    const firstId = items.value.find((m) => m.id > 0)?.id || 0;
    const d = await api<Page>(`${base.value}/messages?before=${firstId}&take=50`);
    if (channel !== props.channel) return;
    const h = el.scrollHeight;
    const y = el.scrollTop;
    const have = new Set(items.value.map((m) => m.id));
    items.value = [...(d.items || []).filter((m) => !have.has(m.id)).sort(byId), ...items.value];
    more.value = !!d.more;
    await nextTick();
    el.scrollTop = y + (el.scrollHeight - h);
  } catch {
    more.value = false; // no storm: a failed load waits for the next visit
  } finally {
    loadingOlder.value = false;
    // Still at the top (a short page): look again, once, now that this load is done.
    if (more.value && top.value && io) { io.unobserve(top.value); io.observe(top.value); }
  }
}

function onScroll() {
  const el = scroller.value;
  if (!el) return;
  stuck.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  if (stuck.value) { fresh.value = 0; markRead(); }
}

// Size changes (the keyboard, the box growing, a narrower window): the bottom stays in view if it was.
let ro: ResizeObserver | null = null;
// "Mention here" from the members list (ChatInfo.vue): @name goes into this conversation's write box.
function onMention(e: Event) {
  const d = (e as CustomEvent<{ channel: string; username: string }>).detail;
  if (!d || d.channel !== props.channel) return;
  const tag = `@${d.username} `;
  draft.value = draft.value && !/\s$/.test(draft.value) ? `${draft.value} ${tag}` : draft.value + tag;
  nextTick(() => { box.value?.focus(); const n = box.value?.value.length || 0; box.value?.setSelectionRange(n, n); });
}
onMounted(() => window.addEventListener('zury:chat-mention', onMention));
onBeforeUnmount(() => window.removeEventListener('zury:chat-mention', onMention));
onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && scroller.value) {
    ro = new ResizeObserver(() => { if (stuck.value) toBottom(); });
    ro.observe(scroller.value);
  }
});

// Read: told once per new last message, when it is seen.
let readSent = 0;
let reading = false;
async function markRead() {
  const id = lastId();
  if (!id || id <= readSent || reading || !stuck.value || document.visibilityState === 'hidden') return;
  reading = true;
  readSent = id;
  roomRead(props.channel);
  try { await api(`${base.value}/read`, { method: 'POST', body: { lastId: id } }); } catch { readSent = 0; } finally { reading = false; }
}
const onVisible = () => { if (document.visibilityState === 'visible') markRead(); };

// ---------------------------------------------------------------------------------------------------------
// Live news for this conversation.
async function arrived(item: Message) {
  const el = scroller.value;
  const wasStuck = stuck.value || (el ? el.scrollHeight - el.scrollTop - el.clientHeight < 48 : true);
  // The viewer's own message sent from here: the waiting copy gives way.
  if (item.userId === me.value) {
    const i = items.value.findIndex((m) => m.pending && m.body === item.body);
    if (i >= 0) items.value.splice(i, 1);
  }
  if (!merge([item])) return;
  await nextTick();
  if (wasStuck || item.userId === me.value) { toBottom(); markRead(); } else fresh.value++;
}

const stops: (() => void)[] = [];
onMounted(() => {
  stops.push(
    onLive('message', (d: { channel: string; item: Message }) => { if (d?.channel === props.channel && d.item) arrived(d.item); }),
    onLive('hide', (d: { channel: string; id: number }) => {
      if (d?.channel !== props.channel) return;
      if (canModerate.value) { const m = items.value.find((x) => x.id === d.id); if (m) m.hidden = true; } else items.value = items.value.filter((x) => x.id !== d.id);
    }),
    onLive('read', (d: { channel: string; userId: number; lastId: number }) => {
      if (d?.channel === props.channel && d.userId !== me.value && d.lastId > readUpTo.value) readUpTo.value = d.lastId;
    }),
    // Back after a break: only what came meanwhile.
    onLive('open', async () => {
      const after = lastId();
      if (!after) return;
      try {
        const d = await api<Page>(`${base.value}/messages?after=${after}&take=100`);
        const add = merge(d.items || []);
        if (d.readUpTo > readUpTo.value) readUpTo.value = d.readUpTo;
        if (add) { await nextTick(); if (stuck.value) { toBottom(); markRead(); } else fresh.value += add; }
      } catch { /* the next break tries again */ }
    }),
  );
  document.addEventListener('visibilitychange', onVisible);
});
onBeforeUnmount(() => {
  stops.forEach((s) => s());
  io?.disconnect();
  ro?.disconnect();
  document.removeEventListener('visibilitychange', onVisible);
});

watch(() => props.channel, () => { items.value = []; readSent = 0; fresh.value = 0; stuck.value = true; first(); }, { immediate: true });

// ---------------------------------------------------------------------------------------------------------
// Rows: day separators, and messages grouped by sender (a new group after five quiet minutes).
interface Row { key: string; day?: string; m?: Message; mine?: boolean; head?: boolean; tail?: boolean }
const rows = computed<Row[]>(() => {
  const out: Row[] = [];
  const list = items.value;
  list.forEach((m, i) => {
    const prev = list[i - 1];
    const next = list[i + 1];
    const newDay = !prev || !sameDay(prev.createdAt, m.createdAt);
    if (newDay) out.push({ key: `d${m.createdAt.slice(0, 10)}-${m.id}`, day: dayLabel(m.createdAt) });
    const joined = (a?: Message, b?: Message) => !!a && !!b && a.userId === b.userId && sameDay(a.createdAt, b.createdAt) && Math.abs(Date.parse(b.createdAt) - Date.parse(a.createdAt)) < 5 * 60_000;
    out.push({ key: String(m.id), m, mine: m.userId === me.value, head: !joined(prev, m), tail: !joined(m, next) });
  });
  return out;
});

const mayDelete = (m: Message) => m.id > 0 && (m.userId === me.value || canModerate.value);
const mayHide = (m: Message) => m.id > 0 && canModerate.value && !m.hidden;
async function hide(m: Message) {
  try {
    const d = await api(`${base.value}/messages/${m.id}/hide`, { method: 'POST' });
    if (d && d.ok === false) { say('error', t(d.message?.text || 'Could not do that.', d.message?.params)); return; }
    m.hidden = true;
  } catch { say('error', t('Could not do that.')); }
}
async function remove(m: Message) {
  if (!(await zDialog.confirm(t('Delete this message?'), { danger: true }))) return;
  try {
    const d = await api(`${base.value}/messages/${m.id}/delete`, { method: 'POST' });
    if (d && d.ok === false) { say('error', t(d.message?.text || 'Could not do that.', d.message?.params)); return; }
    items.value = items.value.filter((x) => x.id !== m.id);
  } catch { say('error', t('Could not do that.')); }
}

// ---------------------------------------------------------------------------------------------------------
// Writing.
const draft = ref('');
const box = ref<HTMLTextAreaElement | null>(null);
let tempId = -1;
function grow() {
  const el = box.value;
  if (!el) return;
  // The text's height and the border (the box counts it): no scroll bar until it is as tall as it may be.
  el.style.height = 'auto';
  const full = el.scrollHeight + el.offsetHeight - el.clientHeight;
  el.style.height = `${Math.min(full, 160)}px`;
  el.style.overflowY = full > 160 ? 'auto' : 'hidden';
}
watch(draft, () => nextTick(grow));
// @ in the write box: names to pick from, this conversation's people first, then anyone by name.
// A name goes in as @User_name (spaces as _), as the server reads mentions.
const sugg = ref<Person[]>([]);
const sel = ref(0);
let atFrom = -1;
let askSeq = 0;
async function suggest() {
  const el = box.value;
  if (!el) return;
  const before = el.value.slice(0, el.selectionStart ?? el.value.length);
  const m = before.match(/(^|[\s(])@([^\s@]{0,40})$/);
  if (!m) { sugg.value = []; atFrom = -1; return; }
  atFrom = before.length - m[2].length - 1;
  const term = m[2].replace(/_/g, ' ').toLowerCase();
  const near: Person[] = [...(props.info?.members || []), ...(props.room?.peer ? [props.room.peer] : [])].filter((p) => p.id !== me.value);
  const seen = new Set<number>();
  const mine = near.filter((p) => p.username.toLowerCase().startsWith(term) && !seen.has(p.id) && seen.add(p.id)).slice(0, 6);
  sugg.value = mine; sel.value = 0;
  if (mine.length >= 6 || term.length < 2 || !chat.can.directMessages) return;
  const n = ++askSeq;
  try {
    const d = await api<{ people: Person[] }>(`/api/chat/people?q=${encodeURIComponent(term)}`);
    if (n !== askSeq || atFrom < 0) return;
    sugg.value = [...mine, ...(d.people || []).filter((p) => p.id !== me.value && !seen.has(p.id))].slice(0, 6);
  } catch { /* the names near at hand stay */ }
}
function pick(p: Person) {
  const el = box.value;
  if (!el || atFrom < 0) return;
  const end = el.selectionStart ?? el.value.length;
  const tag = `@${p.username.replace(/ /g, '_')} `;
  draft.value = el.value.slice(0, atFrom) + tag + el.value.slice(end);
  const at = atFrom + tag.length;
  sugg.value = []; atFrom = -1;
  nextTick(() => { el.focus(); el.setSelectionRange(at, at); });
}
function onKey(e: KeyboardEvent) {
  if (sugg.value.length) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel.value = (sel.value + (e.key === 'ArrowDown' ? 1 : sugg.value.length - 1)) % sugg.value.length; return; }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.isComposing) { e.preventDefault(); pick(sugg.value[sel.value]); return; }
    if (e.key === 'Escape') { e.preventDefault(); sugg.value = []; atFrom = -1; return; }
  }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); }
}
async function send() {
  const body = draft.value.trim();
  if (!body || !canWrite.value) return;
  const temp: Message = { id: tempId--, userId: me.value, body, createdAt: new Date().toISOString(), pending: true, user: shell.user ? { id: shell.user.id, username: shell.user.username, avatarUrl: shell.user.avatarUrl } : null };
  items.value = [...items.value, temp];
  draft.value = '';
  await nextTick();
  toBottom();
  try {
    const d = await api<{ ok: boolean; item?: Message; message?: { text: string; params?: Record<string, unknown> } }>(`${base.value}/messages`, { method: 'POST', body: { body } });
    items.value = items.value.filter((m) => m !== temp && m.id !== temp.id);
    if (!d.ok || !d.item) {
      if (!draft.value) draft.value = body;
      say('error', t(d.message?.text || 'Could not send.', d.message?.params));
      return;
    }
    merge([d.item]);
    roomGotMessage(props.channel, d.item);
    await nextTick();
    if (stuck.value) toBottom();
  } catch {
    items.value = items.value.filter((m) => m.id !== temp.id);
    if (!draft.value) draft.value = body;
    say('error', t('Could not send.'));
  }
}
</script>

<template>
  <section class="zc-thread" :aria-label="title">
    <header v-if="!bare" class="zc-head zc-thread-head">
      <RouterLink to="/chat" class="zc-ib zc-only-phone" :title="t('Back')" :aria-label="t('Back')"><i class="ti ti-arrow-left"></i></RouterLink>
      <!-- The name leads to the event's (or room's) page when there is one; in a direct chat it opens the details. -->
      <component :is="pageHref ? 'a' : 'button'" v-bind="pageHref ? { href: pageHref } : { type: 'button', 'aria-label': t('Details') }" class="zc-who" :title="pageHref ? title : undefined" @click="pageHref ? undefined : emit('info')">
        <ChatAvatar :name="title" :url="avatar" :kind="kind" :size="40" :online="peer ? presence[peer.id]?.online || null : null" />
        <span class="zc-who-text">
          <b class="zc-who-name">{{ title }}</b>
          <span :class="['zc-who-status', { 'is-on': peer && presence[peer.id]?.online }]">{{ status }}</span>
        </span>
      </component>
      <button type="button" :class="['zc-ib', { active: infoOpen }]" :title="t('Details')" :aria-label="t('Details')" :aria-pressed="infoOpen" @click="emit('info')"><i class="ti ti-layout-sidebar-right"></i></button>
    </header>

    <div class="zc-stage">
    <div ref="scroller" class="zc-scroll" @scroll.passive="onScroll">
      <div ref="top" class="zc-top">
        <span v-if="loadingOlder" class="spinner-border spinner-border-sm text-secondary"></span>
      </div>
      <div v-if="loading && !items.length" class="zc-empty-note"><span class="spinner-border spinner-border-sm text-secondary"></span></div>
      <div v-else-if="closed" class="zc-empty-note"><i class="ti ti-lock"></i><span>{{ t('Only this event’s participants, reviewers and organizers can see its chat.') }}</span></div>
      <div v-else-if="failed" class="zc-empty-note"><i class="ti ti-alert-circle"></i><button type="button" class="btn btn-sm" @click="first"><i class="ti ti-refresh me-1"></i>{{ t('Try again') }}</button></div>
      <div v-else-if="!items.length" class="zc-empty-note"><i class="ti ti-message-circle"></i></div>
      <ol class="zc-msgs">
        <template v-for="r in rows" :key="r.key">
          <li v-if="r.day" class="zc-day"><span>{{ r.day }}</span></li>
          <li v-else-if="r.m" :class="['zc-msg', r.mine ? 'is-mine' : 'is-theirs', { 'is-head': r.head, 'is-tail': r.tail, 'is-hidden': r.m.hidden, 'is-pending': r.m.pending }]">
            <span v-if="!r.mine && !direct" class="zc-msg-av"><ChatAvatar v-if="r.head" :name="r.m.user?.username" :url="r.m.user?.avatarUrl" :size="28" /></span>
            <div class="zc-msg-col">
            <div class="zc-bubble" :title="r.tail ? undefined : timeOf(r.m.createdAt)">
              <a v-if="r.head && !r.mine && !direct && r.m.user" class="zc-msg-name" :href="`/users/${encodeURIComponent(r.m.user.username)}`">{{ r.m.user.username }}</a>
              <span class="zc-msg-body" dir="auto"><template v-for="(p, i) in pieces(r.m.body)" :key="i"><a v-if="p.href" :href="p.href" target="_blank" rel="noopener noreferrer nofollow">{{ p.text }}</a><template v-else>{{ p.text }}</template></template></span>
              <div v-if="mayHide(r.m) || mayDelete(r.m)" class="dropdown zc-msg-menu">
                <button type="button" class="zc-msg-more" data-bs-toggle="dropdown" :data-bs-popper-config="JSON.stringify({ strategy: 'fixed' })" aria-expanded="false" :aria-label="t('More')" :title="t('More')"><i class="ti ti-chevron-down"></i></button>
                <div :class="['dropdown-menu', { 'dropdown-menu-end': r.mine }]">
                  <button v-if="mayHide(r.m)" type="button" class="dropdown-item" @click="hide(r.m)"><i class="ti ti-eye-off me-2"></i>{{ t('Hide') }}</button>
                  <button v-if="mayDelete(r.m)" type="button" class="dropdown-item text-danger" @click="remove(r.m)"><i class="ti ti-trash me-2"></i>{{ t('Delete') }}</button>
                </div>
              </div>
            </div>
            <!-- The time (and the read mark) under the last bubble of a run; the others show it when pointed at. -->
            <span v-if="r.tail || r.m.pending" class="zc-msg-meta">
              <i v-if="r.m.hidden" class="ti ti-eye-off" :title="t('Hidden')"></i>
              <time :datetime="r.m.createdAt">{{ timeOf(r.m.createdAt) }}</time>
              <template v-if="r.mine && direct">
                <i v-if="r.m.pending" class="ti ti-clock zc-tick" :title="t('Sending')"></i>
                <i v-else-if="r.m.id <= readUpTo" class="ti ti-checks zc-tick is-read" :title="t('Read')"></i>
                <i v-else class="ti ti-check zc-tick" :title="t('Sent')"></i>
              </template>
            </span>
            </div>
          </li>
        </template>
      </ol>
    </div>

    <button v-if="fresh > 0 && !stuck" type="button" class="zc-pill" @click="toBottom(true)"><i class="ti ti-arrow-down"></i>{{ t('New messages') }}<span class="zc-badge">{{ fmt(fresh) }}</span></button>
    </div>

    <form v-if="canWrite" class="zc-compose" @submit.prevent="send">
      <ul v-if="sugg.length" class="zc-mention" role="listbox" :aria-label="t('Mention')">
        <li v-for="(p, i) in sugg" :key="p.id" role="option" :aria-selected="i === sel" :class="{ on: i === sel }" @mousedown.prevent="pick(p)" @mouseenter="sel = i"><ChatAvatar :name="p.username" :url="p.avatarUrl" kind="direct" :size="28" /><span>{{ p.username }}</span></li>
      </ul>
      <!-- Before the write box: what the page puts there (an event's lock switch, components/event/EvChatBox.vue). -->
      <slot name="compose-start"></slot>
      <textarea ref="box" v-model="draft" rows="1" class="zc-input" dir="auto" enterkeyhint="send" maxlength="1000" :placeholder="t('Write a message')" :aria-label="t('Write a message')" @keydown="onKey" @input="suggest" @click="suggest" @blur="sugg = []"></textarea>
      <button type="submit" class="zc-send" :disabled="!draft.trim()" :title="t('Send')" :aria-label="t('Send')" @mousedown.prevent @touchstart.prevent="send"><i class="ti ti-send"></i></button>
    </form>
    <div v-else-if="!loading && !failed && !closed" class="zc-compose zc-readonly"><i class="ti ti-lock"></i><span>{{ t('You can only read here') }}</span></div>
  </section>
</template>
