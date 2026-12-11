<!-- All notifications: a head (title, unread count, all or unread, actions) over the list.
     The switch, pages and "mark all as read" change it in place. -->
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
  <div class="z-nt">
    <header class="z-nt-head">
      <h1 class="z-nt-title">{{ t('Notifications') }}<span v-if="notes.unreadNotes" class="z-nt-count">{{ fmt(notes.unreadNotes) }}</span></h1>
      <nav class="z-nt-tabs" :aria-label="t('Notifications')">
        <RouterLink v-for="[k, href, icon, label, n] in folders" :key="k" :class="f === k ? 'active' : ''" :to="href" :aria-current="f === k ? 'page' : undefined"><i :class="`ti ti-${icon}`"></i><span>{{ label }}</span><b v-if="n">{{ fmt(n) }}</b></RouterLink>
      </nav>
      <div class="z-nt-acts">
        <form v-if="notes.unreadNotes" method="post" action="/notifications/read-all" @submit.prevent="readAll"><button class="btn btn-icon" type="submit" :title="t('Mark all as read')" :aria-label="t('Mark all as read')"><i class="ti ti-checks"></i></button></form>
        <a class="btn btn-icon" :href="`/notifications${f === 'unread' ? '?f=unread' : ''}`" :title="t('Refresh')" :aria-label="t('Refresh')" @click.prevent="load"><i class="ti ti-refresh"></i></a>
      </div>
    </header>

    <div v-if="!notes.items.length" class="z-nt-empty">
      <span class="z-nt-empty-ico"><i :class="`ti ti-${f === 'unread' ? 'mail-opened' : 'bell'}`"></i></span>
      <p>{{ t('Nothing yet.') }}</p>
    </div>
    <div v-else class="z-nt-list">
      <a v-for="n in notes.items" :key="n.id" :class="`z-nt-row${n.unread ? ' is-unread' : ''}`" :href="`/notifications/${n.id}`">
        <span class="z-nt-ico"><i class="ti ti-bell"></i></span>
        <span class="z-nt-body">
          <small v-if="n.event" class="z-nt-ev text-truncate">{{ n.event }}</small>
          <span class="z-nt-text">{{ n.text }}</span>
        </span>
        <span class="z-nt-side"><time class="z-nt-date">{{ n.day }}</time><i v-if="n.unread" class="z-nt-dot" :title="t('Unread')"></i></span>
      </a>
    </div>

    <nav v-if="notes.total > notes.perPage" class="z-nt-pager" :aria-label="t('Pages')">
      <RouterLink :class="`btn btn-icon${notes.page > 1 ? '' : ' disabled'}`" :to="pageHref(notes.page - 1)" :aria-label="t('Newer')"><i class="ti ti-chevron-left"></i></RouterLink>
      <span>{{ fmt(notes.page) }} / {{ fmt(pages) }}</span>
      <RouterLink :class="`btn btn-icon${notes.page < pages ? '' : ' disabled'}`" :to="pageHref(notes.page + 1)" :aria-label="t('Older')"><i class="ti ti-chevron-right"></i></RouterLink>
    </nav>
  </div>
</div></div>
</template>
