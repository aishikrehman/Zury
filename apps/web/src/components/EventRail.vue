<!-- The review page's rail (the page is full screen, so the event header is not shown): the chat page's rail
     (logo; chat, notifications, display and user menu at the end) with the event header's tabs in the middle,
     from the same data as the header (lib/eventHead.ts); Review is the current one.
     Wide screens: a column at the window's start edge; phones: one scrolling row across the top. -->
<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount } from 'vue';
import { useRouter } from 'vue-router';
import { text } from '@/lib/shell';
import { useEventHead } from '@/lib/eventHead';
import ChatRail from '@/components/chat/ChatRail.vue';
import '@/components/chat/chat.css';

const props = defineProps<{ event: Record<string, any> }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
const { head } = useEventHead(() => props.event, () => 'review');
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
// The back arrow at the top: to the page the reviewer came from in this event (not another review page);
// otherwise, or when they came from elsewhere, the event's entries.
const router = useRouter();
const back = computed(() => {
  const base = String(props.event.base || '').replace(/\/+$/, '');
  const href = `${base}/submissions`;
  return {
    href,
    label: `${t('All entries')} · ${props.event.contest?.title || ''}`,
    name: String(props.event.contest?.title || ''),
    go(e: MouseEvent) {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
      const prev = String((window.history.state as { back?: string } | null)?.back || '');
      const p = prev.split('?')[0].replace(/\/+$/, '');
      if (prev && (p === base || p.startsWith(base + '/')) && !p.startsWith(base + '/review')) { e.preventDefault(); router.back(); }
    },
  };
});
// Phones: the bar is not shown; the menu button before the entry's title (data-evmenu) opens the tabs as a
// list on top (html.z-evmenu); a tap on a tab, outside the list or on the button again closes it.
const html = () => document.documentElement;
const close = () => html().classList.remove('z-evmenu');
function onDoc(e: MouseEvent) {
  const el = e.target as HTMLElement;
  const btn = el.closest('[data-evmenu]');
  if (btn) {
    // The list opens just under the button, from its start edge.
    const r = btn.getBoundingClientRect();
    html().style.setProperty('--z-evmenu-top', `${Math.round(r.bottom + 6)}px`);
    html().style.setProperty('--z-evmenu-x', `${Math.round(getComputedStyle(btn).direction === 'rtl' ? window.innerWidth - r.right : r.left)}px`);
    html().classList.toggle('z-evmenu');
    return;
  }
  if (!el.closest('.z-evrail-tabs') || el.closest('a[href]')) close();
}
onMounted(() => document.addEventListener('click', onDoc));
onBeforeUnmount(() => { document.removeEventListener('click', onDoc); close(); });
</script>

<template>
  <ChatRail class="z-evrail d-print-none" :open="false" in-event :back="back">
    <template v-if="head">
      <div class="z-evrail-tabs">
        <template v-for="tab in head.tabs" :key="tab.key + tab.href + tab.team">
          <span v-if="tab.divider" class="z-evrail-sep" aria-hidden="true"></span>
          <a :class="['zc-rail-btn', tab.team ? 'is-team' : '']" :href="tab.href" :data-tab="tab.key" :title="t(tab.label)" :aria-label="t(tab.label)"><i :class="`ti ti-${tab.icon}`" aria-hidden="true"></i><span class="z-evrail-name">{{ t(tab.label) }}</span></a>
        </template>
        <template v-if="head.review">
          <span class="z-evrail-sep" aria-hidden="true"></span>
          <a class="zc-rail-btn active" :href="head.review.href" data-tab="review" aria-current="page" :title="t('Review')" :aria-label="t('Review')"><i class="ti ti-grid-scan" aria-hidden="true"></i><span class="z-evrail-name">{{ t('Review') }}</span></a>
        </template>
      </div>
    </template>
  </ChatRail>
</template>
