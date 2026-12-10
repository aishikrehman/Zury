<!-- The chat page's rail: the site's main navigation and the top bar's buttons as icons. On a phone the same
     rail slides in from the side, with the names shown. Also the review page's rail (EventRail.vue), whose
     slot puts the event's tabs where the site's navigation is. -->
<script setup lang="ts">
import { shell } from '@/lib/shell';
import { useNav } from '@/lib/nav';
import DisplayMenu from '@/components/DisplayMenu.vue';
import BellMenu from '@/components/BellMenu.vue';
import UserMenu from '@/components/UserMenu.vue';
import UserAvatar from '@/components/UserAvatar.vue';

// back: the review page's rail starts with a back arrow (to that address, or the page before it) instead of the logo.
const props = defineProps<{ open: boolean; inEvent?: boolean; back?: { href: string; label: string; name?: string; go?: (e: MouseEvent) => void } }>();
const emit = defineEmits<{ close: [] }>();
const { t, fmt, navItems, unread } = useNav();
// Menus open beside the rail and are never clipped by it.
const popper = JSON.stringify({ strategy: 'fixed' });
</script>

<template>
  <nav :class="['zc-rail', { 'is-open': open }]" :aria-label="props.inEvent ? t('Event') : t('Primary')" @click="($event.target as HTMLElement).closest('a[href]:not([data-bs-toggle])') && emit('close')">
    <a v-if="props.back" :href="props.back.href" class="zc-rail-logo zc-rail-back" :title="props.back.label" :aria-label="props.back.label" @click="props.back.go && props.back.go($event)"><i class="ti ti-arrow-left" aria-hidden="true"></i><span v-if="props.back.name" class="zc-rail-label">{{ props.back.name }}</span></a>
    <a v-else :href="shell.user ? '/dashboard' : '/'" class="zc-rail-logo" :title="t('Zury')" :aria-label="t('Zury')">
      <svg viewBox="0 0 64 64" width="26" height="26" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="13"><path d="M12 52 L49 15" /><path d="M42 53 L52 43" /></g><circle cx="15" cy="15" r="8" fill="currentColor" /></svg>
      <span class="zc-rail-label">{{ t('Zury') }}</span>
    </a>

    <div class="zc-rail-main">
      <slot>
      <div class="dropend">
        <button class="zc-rail-btn" type="button" data-bs-toggle="dropdown" data-bs-auto-close="outside" :data-bs-popper-config="popper" aria-expanded="false" :title="t('Search events')" :aria-label="t('Search events')"><i class="ti ti-search"></i><span class="zc-rail-label">{{ t('Search') }}</span></button>
        <div class="dropdown-menu zc-rail-menu p-2">
          <form action="/events" method="get" role="search" class="z-search m-0">
            <i class="ti ti-search"></i>
            <input type="search" name="q" :placeholder="t('Search events…')" :aria-label="t('Search events')">
          </form>
        </div>
      </div>
      <template v-for="item in navItems" :key="item.label">
        <div v-if="item.children" class="dropend">
          <button :class="['zc-rail-btn', { active: item.active }]" type="button" data-bs-toggle="dropdown" :data-bs-popper-config="popper" aria-expanded="false" :title="item.label" :aria-label="item.label"><i :class="`ti ti-${item.icon}`"></i><span class="zc-rail-label">{{ item.label }}</span></button>
          <div class="dropdown-menu zc-rail-menu">
            <h6 class="dropdown-header">{{ item.label }}</h6>
            <a v-for="c in item.children" :key="c.href" :class="`dropdown-item${c.active ? ' active' : ''}`" :href="c.href"><i :class="`ti ti-${c.icon} me-2`"></i>{{ c.label }}</a>
          </div>
        </div>
        <a v-else :href="item.href" :class="['zc-rail-btn', { active: item.active }]" :title="item.label" :aria-label="item.label" :aria-current="item.active ? 'page' : undefined"><i :class="`ti ti-${item.icon}`"></i><span class="zc-rail-label">{{ item.label }}</span><span v-if="item.count" class="zc-rail-count" :title="item.countTitle || ''">{{ fmt(item.count) }}</span></a>
      </template>
      </slot>
    </div>

    <div class="zc-rail-end">
      <RouterLink v-if="shell.user" to="/chat" :class="['zc-rail-btn', { active: !props.inEvent }]" :title="t('Chat')" :aria-label="t('Chat')" :aria-current="props.inEvent ? undefined : 'page'"><i class="ti ti-messages"></i><span class="zc-rail-label">{{ t('Chat') }}</span><span v-if="shell.unreadRooms" class="zc-rail-count">{{ fmt(shell.unreadRooms) }}</span></RouterLink>
      <div v-if="shell.user" class="dropend" data-notifications :data-bell-known="unread">
        <button class="zc-rail-btn" type="button" data-bs-toggle="dropdown" data-bs-auto-close="outside" :data-bs-popper-config="popper" aria-expanded="false" :title="t('Notifications')" :aria-label="t('Notifications') + (unread ? ` (${unread})` : '')"><i class="ti ti-bell"></i><span class="zc-rail-label">{{ t('Notifications') }}</span><span v-if="unread" class="zc-rail-count" data-bell-count>{{ unread > 99 ? '99+' : fmt(unread) }}</span></button>
        <div class="dropdown-menu z-bell-menu zc-rail-menu"><BellMenu /></div>
      </div>
      <div class="dropend">
        <button class="zc-rail-btn" type="button" data-bs-toggle="dropdown" data-bs-auto-close="outside" :data-bs-popper-config="popper" aria-expanded="false" :title="`${t('Display')} · ${shell.lang?.native}`" :aria-label="t('Display')"><i class="ti ti-palette"></i><span class="zc-rail-label">{{ t('Display') }}</span></button>
        <div class="dropdown-menu z-dpick-menu zc-rail-menu"><DisplayMenu /></div>
      </div>
      <div v-if="shell.user" class="dropend">
        <button class="zc-rail-btn zc-rail-me" type="button" data-bs-toggle="dropdown" :data-bs-popper-config="popper" aria-expanded="false" :title="shell.user.username" :aria-label="t('Open user menu')">
          <UserAvatar class="avatar avatar-sm rounded-circle bg-primary-lt" :name="shell.user.username" :url="shell.user.avatarUrl" />
          <span class="zc-rail-label">{{ shell.user.username }}</span>
        </button>
        <div class="dropdown-menu zc-rail-menu"><UserMenu /></div>
      </div>
      <a v-else href="/login" class="zc-rail-btn" :title="t('Log in')" :aria-label="t('Log in')"><i class="ti ti-login"></i><span class="zc-rail-label">{{ t('Log in') }}</span></a>
    </div>
  </nav>
</template>
