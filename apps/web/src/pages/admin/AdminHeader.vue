<!-- Administration's header and tabs, then the page. pendingCount: the number waiting for approval, shown beside
     its tab (null: not shown). Slot: default (the page). -->
<script setup lang="ts">
import { computed } from 'vue';
import { can } from '@/lib/shell';
import { t, fmt } from './kit';

const props = withDefaults(defineProps<{ tab: string; pendingCount?: number | null }>(), { pendingCount: null });
type Tab = [key: string, href: string, icon: string, label: string];
// In the order of the day's work: the overview with what to decide, the events, the people, then the site itself.
const tabs = computed<Tab[]>(() => [
  ['approvals', '/admin', 'chart-bar', t('Overview')],
  ['events', '/admin/events', 'calendar-event', t('All events')],
  ['users', '/admin/users', 'users', t('Users')],
  ['permissions', '/admin/permissions', 'lock-access', t('Permissions')],
  ['activity', '/admin/activity', 'history', t('Activity')],
  ...(can('maintainSite') ? [['features', '/admin/features', 'toggle-right', t('Features')] as Tab] : []),
  ['links', '/admin/links', 'link', t('Links')],
  ...(can('viewDatabase') ? [['database', '/admin/database', 'database', t('Database and maintenance')] as Tab] : []),
]);
const pendingN = computed(() => (typeof props.pendingCount === 'number' ? props.pendingCount : null));
</script>

<template>
<header class="z-evhead d-print-none" style="--z-proj: var(--z-brand)">
  <div class="container-xl">
    <div class="z-evhead-main">
      <span class="z-evhead-logo is-icon"><i class="ti ti-shield-lock"></i></span>
      <div class="z-evhead-text"><h1 class="z-evhead-title">{{ t('Administration') }}</h1></div>
    </div>
    <nav class="z-evhead-tabs" :aria-label="t('Administration')">
      <RouterLink v-for="[key, href, icon, label] in tabs" :key="key" :to="href" :class="key === tab ? 'active' : ''" :aria-current="key === tab ? 'page' : undefined"><i :class="`ti ti-${icon} me-1`"></i>{{ label }}<template v-if="key === 'approvals' && pendingN"> <span class="badge bg-orange text-white ms-1">{{ fmt(pendingN) }}</span></template></RouterLink>
    </nav>
  </div>
</header>
<div class="page-body">
  <div class="container-xl"><slot /></div>
</div>
</template>
