<!-- An entry's discussion between its participant and the event's reviewers and organizers: a button with the unread
     count, and a side panel with the conversation (the chat's own ChatThread on the entry's channel n<id>). -->
<script lang="ts">
import { reactive, ref } from 'vue';
import { api } from '@/lib/api';

type Count = { n: number; unread: number } | null;
const counts = reactive<Record<number, Count>>({});
const openId = ref(0);
const want = new Set<number>();
let timer: ReturnType<typeof setTimeout> | undefined;

async function flush() {
  const ids = [...want];
  want.clear();
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100);
    try {
      const d = await api<{ counts: Record<string, { n: number; unread: number }> }>(`/api/chat/entries?ids=${part.join(',')}`);
      for (const id of part) counts[id] = d.counts?.[id] || null;
    } catch {
      for (const id of part) delete counts[id];
    }
  }
}
function need(id: number) {
  if (!id || id in counts || want.has(id)) return;
  want.add(id);
  clearTimeout(timer);
  timer = setTimeout(flush, 30);
}
</script>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, watch } from 'vue';
import { shell, text } from '@/lib/shell';
import ChatThread from '@/components/chat/ChatThread.vue';
import '@/components/chat/chat.css';

const props = withDefaults(defineProps<{ entryId: number; title?: string; variant?: 'bar' | 'row' }>(), { title: '', variant: 'bar' });
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const fmt = (n: number) => text.value.formatNumber(n);

const channel = computed(() => `n${props.entryId}`);
const count = computed(() => counts[props.entryId]);
const unread = computed(() => count.value?.unread || 0);
const isOpen = computed(() => openId.value === props.entryId && !!props.entryId);

function toggle() {
  openId.value = isOpen.value ? 0 : props.entryId;
}
function close() { if (isOpen.value) openId.value = 0; }
watch(isOpen, (on) => { if (on && count.value) count.value.unread = 0; });
watch(() => props.entryId, (id, old) => {
  if (shell.user) need(id);
  if (old && openId.value === old) openId.value = id;
}, { immediate: true });

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && isOpen.value && !e.defaultPrevented) close();
}
onMounted(() => {
  window.addEventListener('keydown', onKey);
  if (new URLSearchParams(location.search).get('talk') === String(props.entryId)) openId.value = props.entryId;
});
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  close();
});
</script>

<template>
  <button v-if="count" type="button" :class="variant === 'row' ? 'btn btn-sm btn-ghost-secondary btn-icon z-etalk-btn' : 'z-etalk-btn'" :aria-pressed="isOpen" :title="unread ? `${t('Discussion')} · ${t('{n} new', { n: fmt(unread) })}` : t('Discussion')" :aria-label="t('Discussion')" @click="toggle">
    <i class="ti ti-messages"></i><span v-if="variant === 'bar'" class="z-link-label">{{ t('Discussion') }}</span><b v-if="unread" class="z-etalk-n">{{ fmt(unread) }}</b>
  </button>
  <Teleport v-if="isOpen && count" to="body">
    <aside class="z-etalk" role="dialog" :aria-label="t('Discussion')">
      <header class="z-etalk-head">
        <i class="ti ti-messages"></i>
        <span class="z-etalk-title"><b>{{ t('Discussion') }}</b><small v-if="title" dir="auto">{{ title }}</small></span>
        <button type="button" class="btn-close" :title="t('Close')" :aria-label="t('Close')" @click="close"></button>
      </header>
      <p class="z-etalk-who"><i class="ti ti-lock"></i>{{ t('Only the participant, reviewers and organizers see this.') }}</p>
      <ChatThread :key="channel" :channel="channel" :info="null" :info-open="false" bare />
    </aside>
  </Teleport>
</template>

<style>
.z-etalk-btn { position: relative; }
.z-etalk-n { position: absolute; top: -.35rem; inset-inline-end: -.45rem; min-width: 1.05rem; height: 1.05rem; padding: 0 .25rem; border-radius: 999px; background: var(--z-red); color: #fff; font: 700 .65rem/1.05rem var(--z-font); text-align: center; pointer-events: none; }
.z-etalk { position: fixed; top: 0; bottom: 0; inset-inline-end: 0; z-index: 1060; width: min(26rem, 100vw); height: 100dvh; display: flex; flex-direction: column; background: var(--z-surface); border-inline-start: 1px solid var(--z-border); box-shadow: var(--z-shadow-lg); font-family: var(--z-font); }
.z-etalk-head { display: flex; align-items: center; gap: .6rem; padding: .7rem .85rem; border-bottom: 1px solid var(--z-border); }
.z-etalk-head > .ti { font-size: 1.25rem; color: var(--z-brand); flex: none; }
.z-etalk-title { display: flex; flex-direction: column; min-width: 0; flex: 1 1 auto; line-height: 1.25; }
.z-etalk-title small { color: var(--z-fg-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.z-etalk-who { display: flex; align-items: center; gap: .35rem; margin: 0; padding: .4rem .85rem; font-size: .78rem; color: var(--z-fg-muted); border-bottom: 1px solid var(--z-border); }
.z-etalk > .zc-thread { flex: 1 1 auto; min-height: 0; background: var(--z-surface); }
@media (max-width: 575.98px) { .z-etalk { width: 100vw; border-inline-start: 0; } }
</style>
