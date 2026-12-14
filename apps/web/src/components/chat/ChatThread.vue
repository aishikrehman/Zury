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
import { EMOJIS, commonsFiles, shrinkPhoto, chat, dayLabel, presenceLine, roomGotMessage, roomRead, sameDay, timeOf, isDirect, type Info, type Message, type Person, type Room } from '@/lib/chat';
import ChatAvatar from './ChatAvatar.vue';

const props = defineProps<{ channel: string; room?: Room; info: Info | null; infoOpen: boolean; bare?: boolean }>();
const emit = defineEmits<{ info: [] }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const fmt = (n: number) => text.value.formatNumber(n);
const nameOf = (p?: { username: string; masked?: string } | null) => (p ? (p.masked ? t(p.masked) : p.username) : '');

const direct = computed(() => isDirect(props.channel));
const me = computed(() => chat.me || shell.user?.id || 0);
const peer = computed<Person | undefined>(() => props.room?.peer || (direct.value ? props.info?.members.find((m) => m.id !== me.value) : undefined));
const title = computed(() => props.room?.title || props.info?.title || peer.value?.username || '');
const avatar = computed(() => props.room?.avatarUrl || props.info?.avatarUrl || peer.value?.avatarUrl || null);
const kind = computed(() => (direct.value ? 'direct' : props.room?.kind || props.info?.kind || ''));
const pageHref = computed(() => (direct.value ? '' : props.info?.href || props.room?.href || ''));
const status = computed(() => {
  if (peer.value) return presenceLine(presence[peer.value.id]);
  const n = props.info?.counts?.members ?? props.info?.members.length;
  return n != null ? tn('{n} member', '{n} members', n) : '';
});

const items = ref<Message[]>([]);
const more = ref(false);
const canWrite = ref(false);
const canModerate = ref(false);
const team = ref<number[]>([]);
const readUpTo = ref(0);
const loading = ref(true);
const failed = ref(false);
const closed = ref(false);
const loadingOlder = ref(false);
const scroller = ref<HTMLElement | null>(null);
const top = ref<HTMLElement | null>(null);
const stuck = ref(true);
const fresh = ref(0);
const base = computed(() => `/api/chat/c/${encodeURIComponent(props.channel)}`);
const lastId = () => { for (let i = items.value.length - 1; i >= 0; i--) if (items.value[i].id > 0) return items.value[i].id; return 0; };

interface Mute { action: 'timeout' | 'ban'; until: string | null; reason: string; scope: 'room' | 'event' }
interface Page { items: Message[]; more: boolean; canWrite: boolean; canModerate: boolean; team?: number[]; canPin?: boolean; readUpTo: number; pinned?: Message[]; mute?: Mute | null }
const mute = ref<Mute | null>(null);
const muteLine = computed(() => {
  const m = mute.value;
  if (!m) return '';
  const where = m.scope === 'event' ? t('in this event’s chats') : t('in this chat');
  return m.action === 'ban' ? t('A moderator has banned you from writing {where}.', { where }) : t('A moderator has timed you out {where} until {time}.', { where, time: `${dayLabel(m.until || '')} ${timeOf(m.until || '')}` });
});
interface ModItem { id: number; action: string; at: string; by: string; user: Person; scope: string; until: string | null; reason: string; room: string }
const modOpen = ref(false);
const modWho = ref<Person | null>(null);
const modForm = ref({ action: 'warn', duration: '1h', scope: 'room', reason: '' });
const modLog = ref<{ items: ModItem[]; active: { user: Person; mute: Mute }[] } | null>(null);
const modBusy = ref(false);
const MOD_TIMES = [['15m', '15 minutes'], ['1h', '1 hour'], ['24h', '24 hours'], ['7d', '7 days']];
async function loadModLog() {
  try { modLog.value = await api(`${base.value}/moderation`); } catch { modLog.value = { items: [], active: [] }; }
}
function openMod(who: Person | null) {
  modWho.value = who;
  modForm.value = { action: 'warn', duration: '1h', scope: 'room', reason: '' };
  modOpen.value = true;
  void loadModLog();
}
async function sendMod(action?: string, who?: Person) {
  const target = who || modWho.value;
  if (!target || modBusy.value) return;
  const body = { ...modForm.value, ...(action ? { action } : {}), userId: target.id };
  if (body.action !== 'unban' && body.reason.trim().length < 3) { say('error', t('Give a reason.')); return; }
  modBusy.value = true;
  try {
    const d = await api<{ ok: boolean; message?: { text: string; params?: Record<string, unknown> } }>(`${base.value}/moderate`, { method: 'POST', body });
    if (!d.ok) { say('error', t(d.message?.text || 'Could not do that.', d.message?.params)); return; }
    say('success', t('Done.'));
    if (!who) modWho.value = null;
    modForm.value.reason = '';
    await loadModLog();
  } catch { say('error', t('Could not do that.')); } finally { modBusy.value = false; }
}
const modLabel: Record<string, string> = { warn: 'Warned', timeout: 'Timed out', ban: 'Banned', unban: 'Allowed again' };
const pins = ref<Message[]>([]);
const canPin = ref(false);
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
    team.value = Array.isArray(d.team) ? d.team : [];
    canPin.value = !!d.canPin;
    mute.value = d.mute || null;
    pins.value = d.pinned || [];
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
    more.value = false;
  } finally {
    loadingOlder.value = false;
    if (more.value && top.value && io) { io.unobserve(top.value); io.observe(top.value); }
  }
}

function onScroll() {
  const el = scroller.value;
  if (!el) return;
  stuck.value = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
  if (stuck.value) { fresh.value = 0; markRead(); }
}

let ro: ResizeObserver | null = null;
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

async function arrived(item: Message) {
  const el = scroller.value;
  const wasStuck = stuck.value || (el ? el.scrollHeight - el.scrollTop - el.clientHeight < 48 : true);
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
      pins.value = pins.value.filter((x) => x.id !== d.id);
      if (canModerate.value) { const m = items.value.find((x) => x.id === d.id); if (m) m.hidden = true; } else items.value = items.value.filter((x) => x.id !== d.id);
    }),
    onLive('react', (d: { channel: string; id: number; reactions: Message['reactions'] }) => {
      if (d?.channel !== props.channel) return;
      const m = items.value.find((x) => x.id === d.id); if (m) m.reactions = d.reactions || [];
    }),
    onLive('edit', (d: { channel: string; item: Message }) => {
      if (d?.channel !== props.channel || !d.item) return;
      const i = items.value.findIndex((x) => x.id === d.item.id); if (i >= 0) items.value[i] = { ...items.value[i], ...d.item };
      const p = pins.value.findIndex((x) => x.id === d.item.id); if (p >= 0) pins.value[p] = { ...pins.value[p], ...d.item };
    }),
    onLive('pin', (d: { channel: string; id: number; on: boolean }) => {
      if (d?.channel !== props.channel) return;
      const m = items.value.find((x) => x.id === d.id); if (m) m.pinned = d.on;
      void loadPins();
    }),
    onLive('typing', (d: { channel: string; userId: number; username: string; masked?: string }) => {
      if (d?.channel !== props.channel || d.userId === me.value) return;
      typers.value = { ...typers.value, [d.userId]: { name: nameOf(d), until: Date.now() + 5000 } };
      window.setTimeout(pruneTypers, 5200);
    }),
    onLive('mod', async (d: { channel: string; userId: number }) => {
      if (d?.channel !== props.channel) return;
      if (modOpen.value) void loadModLog();
      if (d.userId !== me.value) return;
      try { const p = await api<Page>(`${base.value}/messages?take=1`); mute.value = p.mute || null; canWrite.value = !!p.canWrite; } catch {}
    }),
    onLive('read', (d: { channel: string; userId: number; lastId: number }) => {
      if (d?.channel === props.channel && d.userId !== me.value && d.lastId > readUpTo.value) readUpTo.value = d.lastId;
    }),
    onLive('open', async () => {
      const after = lastId();
      if (!after) return;
      try {
        const d = await api<Page>(`${base.value}/messages?after=${after}&take=100`);
        const add = merge(d.items || []);
        if (d.readUpTo > readUpTo.value) readUpTo.value = d.readUpTo;
        if (add) { await nextTick(); if (stuck.value) { toBottom(); markRead(); } else fresh.value += add; }
      } catch {}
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

watch(() => props.channel, () => { modOpen.value = false; modLog.value = null; items.value = []; readSent = 0; fresh.value = 0; stuck.value = true; first(); }, { immediate: true });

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

const mayDelete = (m: Message) => m.id > 0 && m.userId !== me.value && canModerate.value;
const mayUnsend = (m: Message) => m.id > 0 && m.userId === me.value && !m.hidden;
const replying = ref<Message | null>(null);
function replyTo(m: Message) { editing.value = null; replying.value = m; nextTick(() => box.value?.focus()); }
async function copy(m: Message) { try { await navigator.clipboard.writeText(m.body); say('success', t('Copied')); } catch { say('error', t('Could not do that.')); } }
function jump(id: number) {
  const el = scroller.value?.querySelector<HTMLElement>(`[data-mid="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('is-flash'); void el.offsetWidth; el.classList.add('is-flash');
}
const mayHide = (m: Message) => m.id > 0 && canModerate.value && !m.hidden;
const mayEdit = (m: Message) => m.id > 0 && m.userId === me.value && !m.hidden && Date.now() - Date.parse(m.createdAt) < 15 * 60_000;
const editing = ref<Message | null>(null);
function startEdit(m: Message) { replying.value = null; editing.value = m; draft.value = m.body; nextTick(() => { box.value?.focus(); const n = box.value?.value.length || 0; box.value?.setSelectionRange(n, n); }); }
function stopEdit() { editing.value = null; draft.value = ''; }
const mine = (r: { users: number[] }) => r.users.includes(me.value);
async function react(m: Message, e: string) {
  try {
    const d = await api<{ ok: boolean; result?: Message['reactions']; message?: { text: string; params?: Record<string, unknown> } }>(`${base.value}/messages/${m.id}/react`, { method: 'POST', body: { emoji: e } });
    if (!d.ok) { say('error', t(d.message?.text || 'Could not do that.', d.message?.params)); return; }
    m.reactions = d.result || [];
  } catch { say('error', t('Could not do that.')); }
}
async function loadPins() {
  try { const d = await api<Page>(`${base.value}/messages?take=1`); pins.value = d.pinned || []; } catch {}
}
async function togglePin(m: Message) {
  try {
    const d = await api<{ ok: boolean; message?: { text: string; params?: Record<string, unknown> } }>(`${base.value}/messages/${m.id}/pin`, { method: 'POST', body: { on: !m.pinned } });
    if (!d.ok) { say('error', t(d.message?.text || 'Could not do that.', d.message?.params)); return; }
    m.pinned = !m.pinned;
    await loadPins();
  } catch { say('error', t('Could not do that.')); }
}
const pinAt = ref(0);
const pinShown = computed(() => pins.value[pinAt.value % Math.max(1, pins.value.length)] || null);
function openPin() { const p = pinShown.value; if (!p) return; void goTo(p.id); if (pins.value.length > 1) pinAt.value++; }
async function goTo(id: number) {
  for (let n = 0; n < 20 && !items.value.some((m) => m.id === id) && more.value; n++) await older();
  await nextTick();
  jump(id);
}
const finding = ref(false);
const query = ref('');
const found = ref<Message[] | null>(null);
let findTimer = 0;
function toggleFind() { finding.value = !finding.value; query.value = ''; found.value = null; if (finding.value) nextTick(() => document.getElementById(`zc-find-${props.channel}`)?.focus()); }
watch(query, (q) => {
  clearTimeout(findTimer);
  if (q.trim().length < 2) { found.value = null; return; }
  findTimer = window.setTimeout(async () => {
    try { const d = await api<{ items: Message[] }>(`${base.value}/search?q=${encodeURIComponent(q.trim())}`); if (query.value === q) found.value = d.items || []; } catch { found.value = []; }
  }, 300);
});
function pickFound(m: Message) { finding.value = false; found.value = null; void goTo(m.id); }
const typers = ref<Record<number, { name: string; until: number }>>({});
function pruneTypers() { const now = Date.now(); typers.value = Object.fromEntries(Object.entries(typers.value).filter(([, v]) => v.until > now)); }
const typingLine = computed(() => { const names = Object.values(typers.value).map((v) => v.name); if (!names.length) return ''; return names.length === 1 ? t('{name} is typing…', { name: names[0] }) : t('{n} people are typing…', { n: names.length }); });
let typedAt = 0;
function sayTyping() { if (Date.now() - typedAt < 3000 || !draft.value.trim() || editing.value) return; typedAt = Date.now(); api(`${base.value}/typing`, { method: 'POST', body: {} }).catch(() => null); }
const photoInput = ref<HTMLInputElement | null>(null);
const sendingPhoto = ref(false);
async function onPhoto(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file || !canWrite.value) return;
  sendingPhoto.value = true;
  try {
    let data = '';
    try { data = await shrinkPhoto(file); } catch { say('error', t('The photo is too large.')); return; }
    const to = replying.value;
    const body = draft.value.trim();
    const d = await api<{ ok: boolean; item?: Message; message?: { text: string; params?: Record<string, unknown> } }>(`${base.value}/photo`, { method: 'POST', body: { data, body, ...(to ? { replyTo: to.id } : {}) } });
    if (!d.ok || !d.item) { say('error', t(d.message?.text || 'Could not send.', d.message?.params)); return; }
    draft.value = ''; replying.value = null;
    merge([d.item]);
    roomGotMessage(props.channel, d.item);
    await nextTick();
    toBottom();
  } catch { say('error', t('Could not send.')); } finally { sendingPhoto.value = false; }
}
const statusLook: Record<string, [string, string]> = { approved: ['Accepted', 'is-good'], rejected: ['Not accepted', 'is-bad'], pending: ['Waiting', ''], under_review: ['Under review', ''], validated: ['Accepted', 'is-good'] };

async function hide(m: Message) {
  try {
    const d = await api(`${base.value}/messages/${m.id}/hide`, { method: 'POST' });
    if (d && d.ok === false) { say('error', t(d.message?.text || 'Could not do that.', d.message?.params)); return; }
    m.hidden = true;
    pins.value = pins.value.filter((x) => x.id !== m.id);
  } catch { say('error', t('Could not do that.')); }
}
async function remove(m: Message) {
  if (!(await zDialog.confirm(t(m.userId === me.value ? 'Unsend this message?' : 'Delete this message?'), { danger: true }))) return;
  try {
    const d = await api(`${base.value}/messages/${m.id}/delete`, { method: 'POST' });
    if (d && d.ok === false) { say('error', t(d.message?.text || 'Could not do that.', d.message?.params)); return; }
    items.value = items.value.filter((x) => x.id !== m.id);
    pins.value = pins.value.filter((x) => x.id !== m.id);
  } catch { say('error', t('Could not do that.')); }
}

const draft = ref('');
const box = ref<HTMLTextAreaElement | null>(null);
let tempId = -1;
function grow() {
  const el = box.value;
  if (!el) return;
  el.style.height = 'auto';
  const full = el.scrollHeight + el.offsetHeight - el.clientHeight;
  el.style.height = `${Math.min(full, 160)}px`;
  el.style.overflowY = full > 160 ? 'auto' : 'hidden';
}
watch(draft, () => nextTick(grow));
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
  } catch {}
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
  if (e.key === 'Escape' && editing.value) { e.preventDefault(); stopEdit(); return; }
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); send(); }
}
async function send() {
  const body = draft.value.trim();
  if (!body || !canWrite.value) return;
  if (editing.value) {
    const m = editing.value;
    if (body === m.body) { stopEdit(); return; }
    try {
      const d = await api<{ ok: boolean; result?: Message; message?: { text: string; params?: Record<string, unknown> } }>(`${base.value}/messages/${m.id}/edit`, { method: 'POST', body: { body } });
      if (!d.ok || !d.result) { say('error', t(d.message?.text || 'Could not do that.', d.message?.params)); return; }
      const i = items.value.findIndex((x) => x.id === m.id); if (i >= 0) items.value[i] = { ...items.value[i], ...d.result };
      stopEdit();
    } catch { say('error', t('Could not do that.')); }
    return;
  }
  const to = replying.value;
  const reply = to ? { id: to.id, userId: to.userId, username: to.user?.username || '', body: to.body.slice(0, 200), hidden: false } : null;
  replying.value = null;
  const temp: Message = { id: tempId--, reply, userId: me.value, body, createdAt: new Date().toISOString(), pending: true, user: shell.user ? { id: shell.user.id, username: shell.user.username, avatarUrl: shell.user.avatarUrl } : null };
  items.value = [...items.value, temp];
  draft.value = '';
  await nextTick();
  toBottom();
  try {
    const d = await api<{ ok: boolean; item?: Message; message?: { text: string; params?: Record<string, unknown> } }>(`${base.value}/messages`, { method: 'POST', body: { body, ...(to ? { replyTo: to.id } : {}) } });
    items.value = items.value.filter((m) => m !== temp && m.id !== temp.id);
    if (!d.ok || !d.item) {
      if (!draft.value) { draft.value = body; replying.value = to; }
      say('error', t(d.message?.text || 'Could not send.', d.message?.params));
      return;
    }
    merge([d.item]);
    roomGotMessage(props.channel, d.item);
    await nextTick();
    if (stuck.value) toBottom();
  } catch {
    items.value = items.value.filter((m) => m.id !== temp.id);
    if (!draft.value) { draft.value = body; replying.value = to; }
    say('error', t('Could not send.'));
  }
}
</script>

<template>
  <section class="zc-thread" :aria-label="title">
    <header v-if="!bare" class="zc-head zc-thread-head">
      <RouterLink to="/chat" class="zc-ib zc-only-phone" :title="t('Back')" :aria-label="t('Back')"><i class="ti ti-arrow-left"></i></RouterLink>
      <component :is="pageHref ? 'a' : 'button'" v-bind="pageHref ? { href: pageHref } : { type: 'button', 'aria-label': t('Details') }" class="zc-who" :title="pageHref ? title : undefined" @click="pageHref ? undefined : emit('info')">
        <ChatAvatar :name="title" :url="avatar" :kind="kind" :size="40" :online="peer ? presence[peer.id]?.online || null : null" />
        <span class="zc-who-text">
          <b class="zc-who-name">{{ title }}</b>
          <span :class="['zc-who-status', { 'is-on': peer && presence[peer.id]?.online }]">{{ status }}</span>
        </span>
      </component>
      <button type="button" :class="['zc-ib', { active: finding }]" :title="t('Search')" :aria-label="t('Search')" :aria-pressed="finding" @click="toggleFind"><i class="ti ti-search"></i></button>
      <button v-if="canModerate && !direct" type="button" :class="['zc-ib', { active: modOpen }]" :title="t('Moderation')" :aria-label="t('Moderation')" :aria-pressed="modOpen" @click="modOpen ? (modOpen = false) : openMod(null)"><i class="ti ti-shield"></i></button>
      <button type="button" :class="['zc-ib', { active: infoOpen }]" :title="t('Details')" :aria-label="t('Details')" :aria-pressed="infoOpen" @click="emit('info')"><i class="ti ti-layout-sidebar-right"></i></button>
    </header>

    <div class="zc-stage">
    <div v-if="finding" class="zc-find">
      <i class="ti ti-search"></i>
      <input :id="`zc-find-${channel}`" v-model="query" type="search" class="zc-find-input" :placeholder="t('Search this chat')" :aria-label="t('Search this chat')" @keydown.esc="toggleFind">
      <button type="button" class="zc-ib" :title="t('Close')" :aria-label="t('Close')" @click="toggleFind"><i class="ti ti-x"></i></button>
      <ul v-if="found" class="zc-found">
        <li v-if="!found.length" class="zc-found-none">{{ t('Nothing found') }}</li>
        <li v-for="m in found" :key="m.id"><button type="button" @click="pickFound(m)"><b>{{ nameOf(m.user) }}</b><span dir="auto">{{ m.body }}</span><time :datetime="m.createdAt">{{ dayLabel(m.createdAt) }} · {{ timeOf(m.createdAt) }}</time></button></li>
      </ul>
    </div>
    <button v-if="pinShown" type="button" class="zc-pinbar" @click="openPin"><i class="ti ti-pin"></i><span dir="auto"><b>{{ pins.length > 1 ? t('Pinned ({n})', { n: pins.length }) : t('Pinned') }}</b>{{ pinShown.body || t('Photo') }}</span></button>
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
          <li v-else-if="r.m" :data-mid="r.m.id" :class="['zc-msg', r.mine ? 'is-mine' : 'is-theirs', { 'is-head': r.head, 'is-tail': r.tail, 'is-hidden': r.m.hidden, 'is-pending': r.m.pending }]">
            <span v-if="!r.mine && !direct" class="zc-msg-av"><ChatAvatar v-if="r.head" :name="nameOf(r.m.user)" :url="r.m.user?.avatarUrl" :size="28" /></span>
            <div class="zc-msg-col">
            <div v-if="r.m.reply && !r.m.hidden" class="zc-reply-to">
              <span class="zc-reply-label"><i class="ti ti-arrow-back-up"></i>{{ r.m.reply.userId === me ? t('Replied to you') : t('Replied to {name}', { name: nameOf(r.m.reply) }) }}</span>
              <button type="button" class="zc-quote" dir="auto" @click="jump(r.m.reply.id)">{{ r.m.reply.hidden ? t('This message was removed') : r.m.reply.body }}</button>
            </div>
            <div class="zc-line">
              <div class="zc-bubble" :title="r.tail ? undefined : timeOf(r.m.createdAt)">
                <b v-if="r.head && !r.mine && !direct && r.m.user?.masked" class="zc-msg-name">{{ nameOf(r.m.user) }}</b>
                <a v-else-if="r.head && !r.mine && !direct && r.m.user" class="zc-msg-name" :href="`/users/${encodeURIComponent(r.m.user.username).replace(/%20/g, '_')}`">{{ r.m.user.username }}</a>
                <i v-if="r.m.hidden && !r.m.body" class="zc-msg-gone">{{ t('This message was removed') }}</i>
                <span v-if="r.m.body" class="zc-msg-body" dir="auto">{{ r.m.body }}</span>
                <template v-if="r.m.photo && !r.m.hidden">
                  <a v-if="r.m.photo.url" class="zc-photo" :href="r.m.photo.url" target="_blank" rel="noopener"><img :src="r.m.photo.url" :alt="t('Photo')" loading="lazy" @load="stuck && toBottom()"></a>
                  <span v-else class="zc-photo-gone"><i class="ti ti-photo-off"></i>{{ t('This photo has expired') }}</span>
                </template>
                <a v-for="c in (r.m.hidden ? [] : commonsFiles(r.m.body))" :key="c.name" :class="['zc-photo zc-commons', { 'is-svg': /\.svg$/i.test(c.name) }]" :href="c.href" target="_blank" rel="noopener noreferrer" :title="c.name"><img :src="c.src" :alt="c.name" loading="lazy" referrerpolicy="no-referrer" @load="stuck && toBottom()" @error="($event.target as HTMLElement).closest('a')?.classList.add('is-broken')"><span class="zc-commons-name"><i class="ti ti-photo" aria-hidden="true"></i>{{ c.name }}</span></a>
                <a v-for="c in r.m.cards || []" :key="c.id" class="zc-entry" :href="c.href">
                  <i class="ti ti-file-text"></i>
                  <span><b dir="auto">{{ c.title }}</b><small dir="auto">{{ c.event }}<template v-if="c.words != null"> · {{ t('{n} words', { n: c.words }) }}</template></small></span>
                  <em v-if="c.status && statusLook[c.status]" :class="statusLook[c.status][1]">{{ t(statusLook[c.status][0]) }}</em>
                </a>
              </div>
              <div v-if="r.m.id > 0 && !r.m.hidden || mayHide(r.m) || mayDelete(r.m)" class="dropdown zc-msg-menu">
                <button type="button" class="zc-msg-more" data-bs-toggle="dropdown" :data-bs-popper-config="JSON.stringify({ strategy: 'fixed' })" aria-expanded="false" :aria-label="t('More')" :title="t('More')"><i class="ti ti-dots-vertical"></i></button>
                <div :class="['dropdown-menu', { 'dropdown-menu-end': r.mine }]">
                  <div v-if="canWrite && !r.m.hidden" class="zc-emoji-row"><button v-for="e in EMOJIS" :key="e" type="button" :class="{ on: r.m.reactions?.some((x) => x.e === e && mine(x)) }" :aria-label="e" @click="react(r.m, e)">{{ e }}</button></div>
                  <button v-if="canWrite && !r.m.hidden" type="button" class="dropdown-item" @click="replyTo(r.m)"><i class="ti ti-arrow-back-up me-2"></i>{{ t('Reply') }}</button>
                  <button v-if="!r.m.hidden" type="button" class="dropdown-item" @click="copy(r.m)"><i class="ti ti-copy me-2"></i>{{ t('Copy') }}</button>
                  <button v-if="mayEdit(r.m)" type="button" class="dropdown-item" @click="startEdit(r.m)"><i class="ti ti-pencil me-2"></i>{{ t('Edit') }}</button>
                  <button v-if="canPin && !r.m.hidden" type="button" class="dropdown-item" @click="togglePin(r.m)"><i :class="r.m.pinned ? 'ti ti-pinned-off me-2' : 'ti ti-pin me-2'"></i>{{ t(r.m.pinned ? 'Unpin' : 'Pin') }}</button>
                  <button v-if="mayUnsend(r.m)" type="button" class="dropdown-item text-danger" @click="remove(r.m)"><i class="ti ti-arrow-back-up me-2"></i>{{ t('Unsend') }}</button>
                  <button v-if="canModerate && !direct && !r.mine && r.m.userId > 0 && r.m.user && !team.includes(r.m.userId)" type="button" class="dropdown-item" @click="openMod(r.m.user)"><i class="ti ti-shield me-2"></i>{{ t('Moderate {name}', { name: r.m.user.username }) }}</button>
                  <button v-if="mayHide(r.m)" type="button" class="dropdown-item" @click="hide(r.m)"><i class="ti ti-eye-off me-2"></i>{{ t('Hide') }}</button>
                  <button v-if="mayDelete(r.m)" type="button" class="dropdown-item text-danger" @click="remove(r.m)"><i class="ti ti-trash me-2"></i>{{ t('Delete') }}</button>
                </div>
              </div>
            </div>
            <div v-if="r.m.reactions?.length && !r.m.hidden" class="zc-reacts">
              <button v-for="x in r.m.reactions" :key="x.e" type="button" :class="['zc-react', { 'is-mine': mine(x) }]" :aria-pressed="mine(x)" :disabled="!canWrite" @click="react(r.m, x.e)">{{ x.e }}<span v-if="x.users.length > 1">{{ fmt(x.users.length) }}</span></button>
            </div>
            <span v-if="r.tail || r.m.pending" class="zc-msg-meta">
              <span v-if="r.m.editedAt && !r.m.hidden" class="zc-edited">{{ t('edited') }}</span>
              <i v-if="r.m.pinned" class="ti ti-pin" :title="t('Pinned')"></i>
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

    <div v-if="modOpen" class="zc-mod" role="dialog" :aria-label="t('Moderation')">
      <div class="zc-mod-head"><i class="ti ti-shield"></i><b>{{ modWho ? t('Moderate {name}', { name: modWho.username }) : t('Moderation') }}</b><button type="button" class="zc-ib ms-auto" :title="t('Close')" :aria-label="t('Close')" @click="modOpen = false"><i class="ti ti-x"></i></button></div>
      <form v-if="modWho" class="zc-mod-form" @submit.prevent="sendMod()">
        <div class="zc-mod-acts" role="radiogroup" :aria-label="t('Action')">
          <label v-for="[v, l, ic] in [['warn', 'Warn', 'alert-triangle'], ['timeout', 'Time out', 'clock-pause'], ['ban', 'Ban', 'ban'], ['unban', 'Allow again', 'circle-check']]" :key="v" :class="{ 'is-on': modForm.action === v }"><input v-model="modForm.action" type="radio" name="zc-mod-act" :value="v"><i :class="`ti ti-${ic}`"></i>{{ t(l) }}</label>
        </div>
        <div v-if="modForm.action === 'timeout'" class="zc-mod-acts" role="radiogroup" :aria-label="t('How long')">
          <label v-for="[v, l] in MOD_TIMES" :key="v" :class="{ 'is-on': modForm.duration === v }"><input v-model="modForm.duration" type="radio" name="zc-mod-time" :value="v">{{ t(l) }}</label>
        </div>
        <select v-if="modForm.action !== 'warn' && modForm.action !== 'unban' && (kind === 'event' || kind === 'jury' || kind === 'entry')" v-model="modForm.scope" class="form-select form-select-sm" :aria-label="t('Where')"><option value="room">{{ t('This chat only') }}</option><option value="event">{{ t('All of this event’s chats') }}</option></select>
        <input v-if="modForm.action !== 'unban'" v-model="modForm.reason" class="form-control form-control-sm" maxlength="500" :placeholder="t('Reason (they will see it)')" :aria-label="t('Reason')">
        <button type="submit" class="btn btn-sm btn-primary" :disabled="modBusy">{{ t('Send') }}</button>
      </form>
      <div class="zc-mod-log">
        <template v-if="modLog && modLog.active.length">
          <h4>{{ t('Stopped from writing') }}</h4>
          <div v-for="x in modLog.active" :key="x.user.id" class="zc-mod-row"><b>{{ x.user.username }}</b><span>{{ x.mute.action === 'ban' ? t('Banned') : t('Until {time}', { time: `${dayLabel(x.mute.until || '')} ${timeOf(x.mute.until || '')}` }) }}<template v-if="x.mute.scope === 'event'"> · {{ t('All of this event’s chats') }}</template></span><button type="button" class="btn btn-sm" :disabled="modBusy" @click="sendMod('unban', x.user)">{{ t('Allow again') }}</button></div>
        </template>
        <h4>{{ t('Moderation log') }}</h4>
        <div v-if="!modLog" class="zc-mod-row"><span class="spinner-border spinner-border-sm"></span></div>
        <div v-else-if="!modLog.items.length" class="zc-mod-row text-secondary">{{ t('Nothing yet.') }}</div>
        <div v-for="x in (modLog ? modLog.items : [])" :key="x.id" class="zc-mod-row"><span class="zc-mod-what"><b>{{ x.user.username }}</b> · {{ t(modLabel[x.action] || x.action) }}<template v-if="x.until"> · {{ t('Until {time}', { time: `${dayLabel(x.until)} ${timeOf(x.until)}` }) }}</template><template v-if="x.scope === 'event'"> · {{ t('All of this event’s chats') }}</template></span><span v-if="x.reason" class="zc-mod-why" dir="auto">{{ x.reason }}</span><small>{{ x.by }} · {{ dayLabel(x.at) }} {{ timeOf(x.at) }}<template v-if="x.room"> · {{ x.room }}</template></small></div>
      </div>
    </div>

    <button v-if="fresh > 0 && !stuck" type="button" class="zc-pill" @click="toBottom(true)"><i class="ti ti-arrow-down"></i>{{ t('New messages') }}<span class="zc-badge">{{ fmt(fresh) }}</span></button>
    </div>

    <form v-if="canWrite" class="zc-compose" @submit.prevent="send">
      <ul v-if="sugg.length" class="zc-mention" role="listbox" :aria-label="t('Mention')">
        <li v-for="(p, i) in sugg" :key="p.id" role="option" :aria-selected="i === sel" :class="{ on: i === sel }" @mousedown.prevent="pick(p)" @mouseenter="sel = i"><ChatAvatar :name="p.username" :url="p.avatarUrl" kind="direct" :size="28" /><span>{{ p.username }}</span></li>
      </ul>
      <div v-if="typingLine" class="zc-typing"><span class="zc-dots"><i></i><i></i><i></i></span>{{ typingLine }}</div>
      <div v-if="editing" class="zc-replying"><i class="ti ti-pencil"></i><span><b>{{ t('Editing') }}</b><span dir="auto">{{ editing.body }}</span></span><button type="button" class="zc-ib" :title="t('Cancel')" :aria-label="t('Cancel')" @click="stopEdit"><i class="ti ti-x"></i></button></div>
      <div v-if="replying" class="zc-replying"><i class="ti ti-arrow-back-up"></i><span><b>{{ nameOf(replying.user) }}</b><span dir="auto">{{ replying.body }}</span></span><button type="button" class="zc-ib" :title="t('Cancel')" :aria-label="t('Cancel')" @click="replying = null"><i class="ti ti-x"></i></button></div>
      <slot name="compose-start"></slot>
      <template v-if="chat.can.photos && !editing"><input ref="photoInput" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="onPhoto"><button type="button" class="zc-ib zc-photo-btn" :disabled="sendingPhoto" :title="t('Send a photo')" :aria-label="t('Send a photo')" @click="photoInput?.click()"><span v-if="sendingPhoto" class="spinner-border spinner-border-sm"></span><i v-else class="ti ti-photo"></i></button></template>
      <textarea ref="box" v-model="draft" rows="1" class="zc-input" dir="auto" enterkeyhint="send" maxlength="1000" :placeholder="t('Write a message')" :aria-label="t('Write a message')" @keydown="onKey" @input="suggest(); sayTyping()" @click="suggest" @blur="sugg = []"></textarea>
      <button type="submit" class="zc-send" :disabled="!draft.trim()" :title="t('Send')" :aria-label="t('Send')" @mousedown.prevent @touchstart.prevent="send"><i class="ti ti-send"></i></button>
    </form>
    <div v-else-if="!loading && !failed && !closed && mute" class="zc-compose zc-readonly zc-muted"><i :class="`ti ti-${mute.action === 'ban' ? 'ban' : 'clock-pause'}`"></i><span>{{ muteLine }}<template v-if="mute.reason"> {{ t('Reason: {reason}', { reason: mute.reason }) }}</template></span></div>
    <div v-else-if="!loading && !failed && !closed" class="zc-compose zc-readonly"><i class="ti ti-lock"></i><span>{{ t('You can only read here') }}</span></div>
  </section>
</template>
