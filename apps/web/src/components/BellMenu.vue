<!-- The notifications menu's inside (the bell's list): in the top bar and the chat rail. -->
<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref } from 'vue';
import { shell } from '@/lib/shell';
import { useNav, bell, loadBell, toggleSound, closeOnPageChange } from '@/lib/nav';
import { api } from '@/lib/api';

const { t, unread, noteIcon } = useNav();
const root = ref<HTMLElement | null>(null);
closeOnPageChange(root);

// Everything read, here and now: the count and the dots go without a reload.
async function readAll() {
  try { await api('/api/notifications/read-all', { method: 'POST', body: {} }); } catch { return; }
  shell.unreadNotifications = 0;
  for (const n of shell.bellNotes || []) n.unread = false;
}

// The menu around this list: its list is fetched again each time it opens.
let box: Element | null = null;
const onShow = () => { void loadBell(); };
onMounted(() => {
  box = root.value?.closest('.dropdown, .dropend, .dropup, .dropstart') || null;
  box?.addEventListener('show.bs.dropdown', onShow);
});
onBeforeUnmount(() => box?.removeEventListener('show.bs.dropdown', onShow));
</script>

<template>
  <div ref="root" class="z-bell-head">
    <b class="flex-fill">{{ t('Notifications') }}</b>
    <button class="z-bell-sound" type="button" data-bell-sound :title="t('Sound')" :aria-label="t('Sound')" :aria-pressed="bell.sound" @click.stop="toggleSound"><i :class="`ti ti-${bell.sound ? 'volume' : 'volume-off'}`"></i></button>
  </div>
  <div data-bell-list>
    <div v-if="!shell.bellNotes?.length" class="z-bell-empty">{{ t('No notifications yet') }}</div>
    <a v-for="n in shell.bellNotes" :key="n.id" :class="`dropdown-item z-bell-item z-note-${n.level}${n.unread ? ' z-unread' : ''}`" :href="n.href"><span :class="`z-note-icon ti ti-${noteIcon(n.level)}`"></span><div class="min-w-0"><div class="z-bell-text">{{ n.text }}</div><div class="text-secondary small">{{ n.when }}</div></div></a>
  </div>
  <div class="z-bell-foot">
    <button class="z-bell-readall" type="button" data-bell-read-all :hidden="!unread" @click="readAll"><i class="ti ti-checks me-1"></i>{{ t('Mark all as read') }}</button>
    <a class="z-bell-link ms-auto" href="/notifications">{{ t('All notifications') }}</a>
  </div>
</template>
