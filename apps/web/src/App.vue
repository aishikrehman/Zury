<!-- The page frame: skip link, top bar, the page, the foot. -->
<script setup lang="ts">
import TopBar from '@/components/TopBar.vue';
import SiteFooter from '@/components/SiteFooter.vue';
import ToastNote from '@/components/ToastNote.vue';
import type { RouteLocationNormalizedLoaded } from 'vue-router';
import { shell, text } from '@/lib/shell';

// A page is made anew when its address changes (another person, another organizer), except the pages that
// follow the address themselves: the chat, and an event's or series' pages (EventPage resolves the address).
const pageKey = (r: RouteLocationNormalizedLoaded): string => (r.path === '/chat' || r.path.startsWith('/chat/') ? 'chat' : r.matched[0]?.path === '/:path(.*)*' ? 'event' : r.path);
</script>

<template>
  <template v-if="shell.ready">
    <a href="#content" class="visually-hidden-focusable skip-link">{{ text.t('Skip to main content') }}</a>
    <TopBar />
    <main id="content" class="z-main">
      <ToastNote />
      <RouterView v-slot="{ Component, route }"><component :is="Component" :key="pageKey(route)" /></RouterView>
    </main>
    <SiteFooter />
  </template>
</template>
