<!-- The review page's rail (the page is full screen, so the event header is not shown): the chat page's rail
     (logo; chat, notifications, display and user menu at the end) with the event header's tabs in the middle,
     from the same data as the header (lib/eventHead.ts); Review is the current one.
     Wide screens: a column at the window's start edge; phones: one scrolling row across the top. -->
<script setup lang="ts">
import { text } from '@/lib/shell';
import { useEventHead } from '@/lib/eventHead';
import ChatRail from '@/components/chat/ChatRail.vue';
import '@/components/chat/chat.css';

const props = defineProps<{ event: Record<string, any> }>(); // eslint-disable-line @typescript-eslint/no-explicit-any
const { head } = useEventHead(() => props.event, () => 'review');
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
</script>

<template>
  <ChatRail class="z-evrail d-print-none" :open="false" in-event>
    <template v-if="head">
      <template v-for="tab in head.tabs" :key="tab.key + tab.href + tab.team">
        <span v-if="tab.divider" class="z-evrail-sep" aria-hidden="true"></span>
        <a :class="['zc-rail-btn', tab.team ? 'is-team' : '']" :href="tab.href" :data-tab="tab.key" :title="t(tab.label)" :aria-label="t(tab.label)"><i :class="`ti ti-${tab.icon}`" aria-hidden="true"></i></a>
      </template>
      <template v-if="head.review">
        <span class="z-evrail-sep" aria-hidden="true"></span>
        <a class="zc-rail-btn active" :href="head.review.href" data-tab="review" aria-current="page" :title="t('Review')" :aria-label="t('Review')"><i class="ti ti-grid-scan" aria-hidden="true"></i></a>
      </template>
    </template>
  </ChatRail>
</template>
