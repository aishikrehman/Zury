<!-- The account pages' frame, shared by Profile, Dashboard and Settings: one sidebar card (who you are,
     then the page's own sections) beside the page (the dashboard: no sidebar, its section links in the top bar); the Profile / Dashboard / Settings switch above, at the end.
     Slots: default (the page), side (replaces the plain "who" block), nav (the page's own section links), actions. -->
<script setup lang="ts">
import { computed } from 'vue';
import { shell, text } from '@/lib/shell';

const props = defineProps<{ tab: 'profile' | 'dashboard' | 'settings' }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tabs = computed(() => [
  ['profile', `/users/${encodeURIComponent(shell.user?.username || '')}`, 'user', t('Profile')],
  ['dashboard', '/dashboard', 'layout-dashboard', t('Dashboard')],
  ['settings', '/user/settings', 'settings', t('Settings')],
]);
const me = computed(() => shell.user);
const current = computed(() => tabs.value.find(([key]) => key === props.tab));
</script>

<template>
<div class="page-body">
  <div class="container-xl">
    <div class="z-account-bar mb-4">
      <div v-if="tab === 'dashboard'" class="z-acct-jump"><slot name="nav" /></div>
      <h1 v-if="tab !== 'dashboard' && current" class="z-account-title"><i :class="`ti ti-${current[2]}`"></i>{{ current[3] }}</h1>
      <nav class="z-seg ms-auto" :aria-label="t('Account')">
        <RouterLink v-for="[key, href, icon, label] in tabs" :key="key" :to="href" :class="key === tab ? 'active' : ''" :aria-current="key === tab ? 'page' : undefined"><i :class="`ti ti-${icon}`"></i>{{ label }}</RouterLink>
      </nav>
      <div v-if="$slots.actions" class="btn-list"><slot name="actions" /></div>
    </div>
    <div v-if="tab === 'dashboard'" data-live><slot /></div>
    <div v-else class="row g-4 z-prof-layout z-acct">
      <aside class="col-lg-4 col-xl-3">
        <div class="card z-prof-side">
          <slot name="side">
            <div v-if="me" class="z-prof-id">
              <span v-if="me.avatarUrl" class="avatar avatar-xl rounded-circle" :style="`background-image: url('${me.avatarUrl}')`" role="img" :aria-label="me.username"></span>
              <span v-else class="avatar avatar-xl rounded-circle bg-primary-lt">{{ me.username.charAt(0).toUpperCase() }}</span>
              <div class="z-prof-side-name">{{ me.username }}</div>
            </div>
          </slot>
          <slot name="nav" />
        </div>
      </aside>
      <div class="col-lg-8 col-xl-9">
        <slot />
      </div>
    </div>
  </div>
</div>
</template>
