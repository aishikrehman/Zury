<!-- All notifications, in a mailbox look:
     the folders (all, unread) beside the list. Folders, pages and "mark all as read" change it in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, shallowRef, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { shell, text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { toLogin } from './signIn';

const route = useRoute();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const fmt = (n: unknown) => text.value.formatNumber(n);
const notes = shallowRef<Record<string, any> | null>(null);
setTitle('Notifications');

async function load() {
  const q = new URLSearchParams();
  if (route.query.f === 'unread') q.set('f', 'unread');
  if (route.query.page) q.set('page', String(route.query.page));
  try {
    notes.value = await api(`/api/notifications${q.toString() ? `?${q}` : ''}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) toLogin(); else throw e;
  }
}
watch(() => route.fullPath, () => { if (route.path === '/notifications') load(); }, { immediate: true });

const f = computed(() => notes.value?.f || 'all');
const folders = computed(() => [['all', '/notifications', 'inbox', t('All'), 0], ['unread', '/notifications?f=unread', 'mail', t('Unread'), notes.value?.unreadNotes || 0]] as [string, string, string, string, number][]);
const pages = computed(() => (notes.value ? Math.ceil(notes.value.total / notes.value.perPage) : 1));
const pageHref = (n: number) => `/notifications?${f.value === 'unread' ? 'f=unread&' : ''}page=${n}`;

async function readAll() {
  await api('/api/notifications/read-all', { method: 'POST', body: {} });
  shell.unreadNotifications = 0;
  (shell.bellNotes || []).forEach((n) => { n.unread = false; });
  await load();
}
</script>

<template>
<div v-if="notes" class="page-body"><div class="container-xl">
  <div class="card z-mailbox">
    <div class="row g-0">
      <aside class="col-lg-3 z-mail-side" id="z-mail-folders" :aria-label="t('Notifications')">
        <div class="p-3 pb-2 d-none d-lg-flex align-items-center gap-2">
          <b class="flex-fill fs-3">{{ t('Notifications') }}</b>
        </div>
        <nav class="z-mail-nav z-mail-strip pt-2 pt-lg-0 pb-2 pb-lg-3">
          <RouterLink v-for="[k, href, icon, label, n] in folders" :key="k" :class="f === k ? 'active' : ''" :to="href"><i :class="`ti ti-${icon}`"></i><span>{{ label }}</span><b v-if="n">{{ fmt(n) }}</b></RouterLink>
        </nav>
      </aside>
      <div class="col-lg-9 z-mail-main">
          <div class="z-mail-bar">
            <form v-if="notes.unreadNotes" method="post" action="/notifications/read-all" @submit.prevent="readAll"><button class="btn btn-icon" type="submit" :title="t('Mark all as read')" :aria-label="t('Mark all as read')"><i class="ti ti-checks"></i></button></form>
            <a class="btn btn-icon" :href="`/notifications${f === 'unread' ? '?f=unread' : ''}`" :title="t('Refresh')" :aria-label="t('Refresh')" @click.prevent="load"><i class="ti ti-refresh"></i></a>
            <template v-if="notes.total > notes.perPage">
              <span class="ms-auto small text-secondary">{{ fmt(notes.page) }} / {{ fmt(pages) }}</span>
              <RouterLink :class="`btn btn-icon${notes.page > 1 ? '' : ' disabled'}`" :to="pageHref(notes.page - 1)" :aria-label="t('Newer')"><i class="ti ti-chevron-left"></i></RouterLink>
              <RouterLink :class="`btn btn-icon${notes.page < pages ? '' : ' disabled'}`" :to="pageHref(notes.page + 1)" :aria-label="t('Older')"><i class="ti ti-chevron-right"></i></RouterLink>
            </template>
          </div>
          <div v-if="!notes.items.length" class="p-4 text-secondary">{{ t('Nothing yet.') }}</div>
          <div class="z-mail-list">
            <a v-for="n in notes.items" :key="n.id" :class="`z-mail-row${n.unread ? ' is-unread' : ''}`" :href="`/notifications/${n.id}`">
              <span class="z-mail-from"><i class="ti ti-bell"></i><span class="text-truncate">{{ n.event || t('Zury') }}</span></span>
              <span class="z-mail-subj text-truncate">{{ n.text }}</span>
              <i :class="`z-mail-dot ${n.unread ? 'bg-primary' : ''}`"></i>
              <span class="z-mail-date">{{ n.day }}</span>
            </a>
          </div>
      </div>
    </div>
  </div>
</div></div>
</template>

<style scoped>
/* Phones and tablets: the two folders as a strip above the list (no drawer to open). */
@media (max-width: 991.98px) {
  .z-mail-nav.z-mail-strip { flex-direction: row; flex-wrap: nowrap; gap: .25rem; overflow-x: auto; }
  .z-mail-nav.z-mail-strip a span { flex: none; }
}
</style>
