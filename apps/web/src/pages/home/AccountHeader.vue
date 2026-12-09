<!-- The account pages' frame: title, the Profile / Dashboard / Settings switch, then the page
     Slots: default (the page), actions. -->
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
const current = computed(() => tabs.value.find(([key]) => key === props.tab));
</script>

<template>
<div class="page-body">
  <div class="container-xl">
    <div class="row g-4 z-account-row">
      <div class="col-12">
        <div class="z-account-bar mb-3">
          <h1 v-if="tab !== 'dashboard'" class="z-account-title"><template v-if="current"><i :class="`ti ti-${current[2]}`"></i>{{ current[3] }}</template></h1>
          <nav class="z-seg ms-auto" :aria-label="t('Account')">
            <RouterLink v-for="[key, href, icon, label] in tabs" :key="key" :to="href" :class="key === tab ? 'active' : ''" :aria-current="key === tab ? 'page' : undefined"><i :class="`ti ti-${icon}`"></i>{{ label }}</RouterLink>
          </nav>
          <div v-if="$slots.actions" class="btn-list"><slot name="actions" /></div>
        </div>
      </div>
      <div class="col-12" :data-live="tab === 'dashboard' ? '' : undefined">
        <slot />
      </div>
    </div>
  </div>
</div>
</template>
