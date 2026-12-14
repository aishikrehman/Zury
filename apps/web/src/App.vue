<!-- The page frame: skip link, top bar, the page, the foot. While a page waits for its first answers and has
     nothing to show yet, grey shapes stand in for it (no white page); if they did not come, a small card offers
     to try again. With no connection a small mark says so (pages seen before still open: public/sw.js). -->
<script setup lang="ts">
import { defineAsyncComponent, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import TopBar from '@/components/TopBar.vue';
import SiteFooter from '@/components/SiteFooter.vue';
import ToastNote from '@/components/ToastNote.vue';
const SetupAsk = defineAsyncComponent(() => import('@/components/SetupAsk.vue'));
const ChatDock = defineAsyncComponent(() => import('@/components/chat/ChatDock.vue'));
import type { RouteLocationNormalizedLoaded } from 'vue-router';
import { shell, text } from '@/lib/shell';
import { pageLoading, pageFresh, pageFailed, arrived } from '@/lib/api';
import { useRoute } from 'vue-router';

const pageKey = (r: RouteLocationNormalizedLoaded): string => `${r.path === '/chat' || r.path.startsWith('/chat/') ? 'chat' : r.matched[0]?.path === '/:path(.*)*' ? 'event' : r.matched[0]?.path === '/admin' ? 'admin' : r.path.startsWith('/series/') ? 'series:' + r.path.split('/')[2] : r.path.startsWith('/organizers/') ? 'org:' + r.path.split('/')[2] : r.path}:${pageFresh.value}`;

const main = ref<HTMLElement | null>(null);
const skel = ref(false);
let timer = 0;
const drawn = (): number => {
  const el = main.value;
  if (!el) return 0;
  const parts = [...el.children].filter((c) => !c.classList.contains('z-skel') && !c.classList.contains('z-toast') && !c.classList.contains('z-failed'));
  const head = [...el.querySelectorAll<HTMLElement>('.z-evhead')].reduce((h, x) => h + x.offsetHeight, 0);
  return parts.reduce((h, c) => h + (c as HTMLElement).offsetHeight, 0) - head;
};
const first = ref(true);
const check = () => { skel.value = pageLoading.value > 0 && drawn() < 160; };
let firstTimer = 0;
onMounted(() => {
  const t0 = Date.now();
  let calm = 0;
  const step = () => {
    const d = drawn();
    calm = pageLoading.value === 0 && d > 0 ? calm + 1 : 0;
    if (d >= 160 || failed.value || calm >= 5 || Date.now() - t0 > 15000) { first.value = false; clearInterval(firstTimer); }
  };
  step();
  if (first.value) firstTimer = window.setInterval(step, 60);
});
onBeforeUnmount(() => clearInterval(firstTimer));
watch(pageLoading, (n) => {
  clearInterval(timer);
  if (!n) { skel.value = false; return; }
  timer = window.setInterval(check, 120);
});
onBeforeUnmount(() => clearInterval(timer));

const route = useRoute();
const failed = ref(false);
watch([pageFailed, pageLoading], () => { setTimeout(() => { failed.value = pageFailed.value > 0 && pageLoading.value === 0 && drawn() < 160; }, 50); });
watch(() => route.path, () => { failed.value = false; });
function again() { failed.value = false; arrived(route.path); pageFresh.value += 1; }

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
      <div v-if="skel || first" :class="['z-skel container-xl', first ? 'is-now' : '']" aria-busy="true">
        <div class="z-skel-line is-title"></div>
        <div class="z-skel-line is-short"></div>
        <div class="z-skel-row"><div class="z-skel-card"></div><div class="z-skel-card"></div><div class="z-skel-card"></div></div>
        <div class="z-skel-card is-wide"></div>
        <div class="z-skel-card is-wide"></div>
      </div>
      <div v-if="failed && !skel && !first" class="z-failed container-xl" role="alert">
        <div class="z-failed-card"><i class="ti ti-cloud-off"></i><span>{{ text.t('Could not load') }}</span><button type="button" class="btn btn-sm" @click="again"><i class="ti ti-refresh me-1"></i>{{ text.t('Try again') }}</button></div>
      </div>
    </main>
    <div v-if="offline" class="z-offline-mark" role="status"><i class="ti ti-wifi-off"></i>{{ text.t('Offline') }}</div>
    <SiteFooter />
    <ChatDock />
    <SetupAsk v-if="shell.user && shell.askSetup" />
  </template>
</template>
