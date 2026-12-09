<!-- The top bar and the navigation under it. -->
<script setup lang="ts">
import { shell } from '@/lib/shell';
import { useNav, startBell } from '@/lib/nav';
import { startPwa } from '@/pages/home/pwa';
import DisplayMenu from '@/components/DisplayMenu.vue';
import BellMenu from '@/components/BellMenu.vue';
import UserMenu from '@/components/UserMenu.vue';

const { t, fmt, navItems, unread } = useNav();
// Once for the tab: the bell's quiet check, and the app's service worker (install, push).
startBell();
startPwa();
</script>

<template>
  <header class="z-topbar d-print-none">
    <div class="container-xl z-topbar-inner">
      <button class="z-icon-btn z-menu-btn" type="button" data-bs-toggle="collapse" data-bs-target="#z-navbar" aria-controls="z-navbar" aria-expanded="false" :aria-label="t('Toggle primary navigation')">
        <i class="ti ti-menu-2"></i>
      </button>
      <a :href="shell.user ? '/dashboard' : '/'" class="z-brand" :aria-label="t('Zury')">
        <svg class="z-logo" viewBox="0 0 64 64" width="28" height="28" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="13"><path d="M12 52 L49 15" /><path d="M42 53 L52 43" /></g><circle cx="15" cy="15" r="8" fill="currentColor" /></svg>
        <span>{{ t('Zury') }}</span>
      </a>

      <form action="/events" method="get" role="search" class="z-search">
        <i class="ti ti-search"></i>
        <input type="search" name="q" :placeholder="t('Search events…')" :aria-label="t('Search events')" data-hotkey="/">
        <kbd>/</kbd>
      </form>

      <div class="z-topbar-end">
        <div class="dropdown">
          <button class="z-bell-btn" type="button" data-bs-toggle="dropdown" data-bs-auto-close="outside" aria-expanded="false" :aria-label="t('Display')" :title="`${t('Display')} · ${shell.lang?.native}`"><i class="ti ti-language"></i></button>
          <div class="dropdown-menu dropdown-menu-end z-dpick-menu">
            <DisplayMenu />
          </div>
        </div>

        <template v-if="shell.user">
          <a v-if="shell.features?.inbox" class="z-bell-btn" href="/chat" :aria-label="t('Chat')" :title="t('Chat')"><i class="ti ti-messages"></i><span class="z-chat-dot" data-chat-dot :hidden="!shell.unreadRooms"></span></a>
          <div class="dropdown" data-notifications :data-bell-known="unread">
            <button class="z-bell-btn" type="button" data-bs-toggle="dropdown" data-bs-auto-close="outside" aria-expanded="false" :aria-label="t('Notifications') + (unread ? ` (${unread})` : '')" :title="t('Notifications')">
              <i class="ti ti-bell"></i><span v-if="unread" class="z-bell-count" data-bell-count>{{ unread > 99 ? '99+' : fmt(unread) }}</span>
            </button>
            <div class="dropdown-menu dropdown-menu-end z-bell-menu">
              <BellMenu />
            </div>
          </div>
          <div class="dropdown">
            <button class="z-user-btn" type="button" data-bs-toggle="dropdown" aria-expanded="false" :aria-label="t('Open user menu')">
              <span v-if="shell.user.avatarUrl" class="avatar avatar-sm rounded-circle" :style="{ backgroundImage: `url('${shell.user.avatarUrl}')` }" :title="shell.user.username" role="img" :aria-label="shell.user.username"></span>
              <span v-else class="avatar avatar-sm rounded-circle bg-primary-lt" :title="shell.user.username">{{ shell.user.username.charAt(0).toUpperCase() }}</span>
              <span class="d-none d-md-inline text-truncate">{{ shell.user.username }}</span>
              <i class="ti ti-chevron-down d-none d-md-inline"></i>
            </button>
            <div class="dropdown-menu dropdown-menu-end">
              <UserMenu />
            </div>
          </div>
        </template>
        <a v-else href="/login" class="btn btn-primary"><i class="ti ti-brand-wikipedia me-1"></i>{{ t('Log in') }}</a>
      </div>
    </div>
  </header>

  <div class="z-navbar d-print-none">
    <div class="container-xl">
      <nav id="z-navbar" class="collapse z-navbar-collapse" :aria-label="t('Primary')">
        <ul class="z-navbar-list">
          <template v-for="item in navItems" :key="item.label">
            <li v-if="item.children" class="dropdown">
              <a href="#" :class="`z-navlink dropdown-toggle${item.active ? ' active' : ''}`" data-bs-toggle="dropdown" role="button" aria-expanded="false">
                <i :class="`ti ti-${item.icon}`"></i><span>{{ item.label }}</span>
              </a>
              <div class="dropdown-menu">
                <a v-for="c in item.children" :key="c.href" :class="`dropdown-item${c.active ? ' active' : ''}`" :href="c.href"><i :class="`ti ti-${c.icon} me-2`"></i>{{ c.label }}</a>
              </div>
            </li>
            <li v-else><a :href="item.href" :class="`z-navlink${item.active ? ' active' : ''}`" :aria-current="item.active ? 'page' : undefined"><i :class="`ti ti-${item.icon}`"></i><span>{{ item.label }}</span><span v-if="item.count" class="z-nav-count" :title="item.countTitle || ''">{{ fmt(item.count) }}</span></a></li>
          </template>
        </ul>
      </nav>
    </div>
  </div>
</template>
