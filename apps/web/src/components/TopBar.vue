<!-- The top bar and the navigation under it. -->
<script setup lang="ts">
import { shell } from '@/lib/shell';
import { useNav, startBell } from '@/lib/nav';
import { startPwa } from '@/pages/home/pwa';
import DisplayMenu from '@/components/DisplayMenu.vue';
import BellMenu from '@/components/BellMenu.vue';
import ChatMenu from '@/components/chat/ChatMenu.vue';
import UserMenu from '@/components/UserMenu.vue';
import UserAvatar from '@/components/UserAvatar.vue';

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
        <svg class="z-logo" viewBox="-1.09 0 23.56 23.56" width="28" height="28" aria-hidden="true"><path fill="currentColor" d="M0 0V23.56H20.62C20.32 22.92 20.03 22.4 19.74 22.01 18.73 20.66 17.54 19.48 16.16 18.48 14.83 17.44 13.34 16.63 11.69 16.04 10.08 15.4 8.41 15 6.67 14.82l-5.71-5.84c1.83-1.31 3.58-2.51 5.23-3.6 1.7-1.13 3.28-2.11 4.75-2.92-1.19-.91-2.43-1.54-3.71-1.9-.68-.22-1.37-.4-2.06-.55zm14.84 0c1.3 1.42 2.57 3.1 3.8 5.03l-8.25 4.69c1.19.59 2.29 1.2 3.3 1.83 1.01.63 1.95 1.34 2.82 2.11.87.72 1.7 1.54 2.48 2.45.78.86 1.58 1.81 2.41 2.85V0z" /></svg>
        <span>{{ t('Zury') }}</span>
      </a>

      <form action="/events" method="get" role="search" class="z-search">
        <i class="ti ti-search"></i>
        <input type="search" name="q" :placeholder="t('Search events…')" :aria-label="t('Search events')" data-hotkey="/">
        <kbd>/</kbd>
      </form>

      <div class="z-topbar-end">
        <div class="dropdown">
          <button class="z-bell-btn" type="button" data-bs-toggle="dropdown" data-bs-auto-close="outside" aria-expanded="false" :aria-label="t('Display')" :title="`${t('Display')} · ${shell.lang?.native}`"><i class="ti ti-palette"></i></button>
          <div class="dropdown-menu dropdown-menu-end z-dpick-menu">
            <DisplayMenu />
          </div>
        </div>

        <template v-if="shell.user">
          <ChatMenu v-if="shell.features?.inbox" />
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
              <UserAvatar class="avatar avatar-sm rounded-circle bg-primary-lt" :name="shell.user.username" :url="shell.user.avatarUrl" :title="shell.user.username" />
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
