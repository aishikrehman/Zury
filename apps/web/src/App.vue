<!-- The page frame: skip link, top bar, the page, the foot. While a page waits for its first answers and has
     nothing to show yet, grey shapes stand in for it (no white page); if they did not come, a small card offers
     to try again. With no connection a small mark says so (pages seen before still open: public/sw.js). -->
<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import TopBar from '@/components/TopBar.vue';
import SiteFooter from '@/components/SiteFooter.vue';
import ToastNote from '@/components/ToastNote.vue';
import ChatDock from '@/components/chat/ChatDock.vue';
import type { RouteLocationNormalizedLoaded } from 'vue-router';
import { shell, text } from '@/lib/shell';
import { pageLoading, pageFresh, pageFailed, arrived } from '@/lib/api';
import { useRoute } from 'vue-router';

// A page is made anew when its address changes (another person, another organizer), except the pages that
// follow the address themselves: the chat, and an event's or series' pages (EventPage resolves the address).
// A page shown from remembered answers that turned out old is made anew too (pageFresh).
const pageKey = (r: RouteLocationNormalizedLoaded): string => `${r.path === '/chat' || r.path.startsWith('/chat/') ? 'chat' : r.matched[0]?.path === '/:path(.*)*' ? 'event' : r.path}:${pageFresh.value}`;

// The shapes: only after a moment (a quick answer shows no flicker), and only while the page is nearly empty.
const main = ref<HTMLElement | null>(null);
const skel = ref(false);
let timer = 0;
// How much of the page is drawn, below an event's header (the header alone is not the page).
const drawn = (): number => {
  const el = main.value;
  if (!el) return 0;
  const parts = [...el.children].filter((c) => !c.classList.contains('z-skel') && !c.classList.contains('z-toast') && !c.classList.contains('z-failed'));
  const head = [...el.querySelectorAll<HTMLElement>('.z-evhead')].reduce((h, x) => h + x.offsetHeight, 0);
  return parts.reduce((h, c) => h + (c as HTMLElement).offsetHeight, 0) - head;
};
const check = () => { skel.value = pageLoading.value > 0 && drawn() < 160; };
watch(pageLoading, (n) => {
  clearInterval(timer);
  if (!n) { skel.value = false; return; }
  timer = window.setInterval(check, 120);
});
onBeforeUnmount(() => clearInterval(timer));

// "Could not load · Try again": the page's answers did not come and it is nearly empty. Trying again makes
// the page anew (its questions are asked again).
const route = useRoute();
const failed = ref(false);
watch([pageFailed, pageLoading], () => { setTimeout(() => { failed.value = pageFailed.value > 0 && pageLoading.value === 0 && drawn() < 160; }, 50); });
watch(() => route.path, () => { failed.value = false; });
function again() { failed.value = false; arrived(route.path); pageFresh.value += 1; }

// No connection: a small mark at the foot of the screen.
const offline = ref(typeof navigator !== 'undefined' && navigator.onLine === false);
const onNet = () => { offline.value = navigator.onLine === false; };
onMounted(() => { window.addEventListener('online', onNet); window.addEventListener('offline', onNet); });
onBeforeUnmount(() => { window.removeEventListener('online', onNet); window.removeEventListener('offline', onNet); });
</script>

<template>
  <template v-if="shell.ready">
    <a href="#content" class="visually-hidden-focusable skip-link">{{ text.t('Skip to main content') }}</a>
    <TopBar />
    <main id="content" ref="main" class="z-main">
      <ToastNote />
      <RouterView v-slot="{ Component, route }"><component :is="Component" :key="pageKey(route)" /></RouterView>
      <div v-if="skel" class="z-skel container-xl" aria-busy="true">
        <div class="z-skel-line is-title"></div>
        <div class="z-skel-line is-short"></div>
        <div class="z-skel-row"><div class="z-skel-card"></div><div class="z-skel-card"></div><div class="z-skel-card"></div></div>
        <div class="z-skel-card is-wide"></div>
        <div class="z-skel-card is-wide"></div>
      </div>
      <div v-if="failed && !skel" class="z-failed container-xl" role="alert">
        <div class="z-failed-card"><i class="ti ti-cloud-off"></i><span>{{ text.t('Could not load') }}</span><button type="button" class="btn btn-sm" @click="again"><i class="ti ti-refresh me-1"></i>{{ text.t('Try again') }}</button></div>
      </div>
    </main>
    <div v-if="offline" class="z-offline-mark" role="status"><i class="ti ti-wifi-off"></i>{{ text.t('Offline') }}</div>
    <SiteFooter />
    <ChatDock />
  </template>
</template>
