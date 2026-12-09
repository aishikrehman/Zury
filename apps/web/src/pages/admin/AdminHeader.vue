<!-- Administration's header and tabs. pendingCount: the number
     waiting for approval, shown beside the first tab (null: not shown). -->
<script setup lang="ts">
import { computed } from 'vue';
import { can } from '@/lib/shell';
import { t, fmt } from './kit';

const props = withDefaults(defineProps<{ tab: string; pendingCount?: number | null }>(), { pendingCount: null });
const tabs = computed(() => [
  ['approvals', '/admin', t('Waiting for approval')],
  ['overview', '/admin/overview', t('Overview')],
  ['users', '/admin/users', t('Users')],
  ['permissions', '/admin/permissions', t('Permissions')],
  ['links', '/admin/links', t('Links')],
  ...(can('maintainSite') ? [['features', '/admin/features', t('Features')]] : []),
  ...(can('viewDatabase') ? [['database', '/admin/database', t('Database and maintenance')]] : []),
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
      <a v-for="[key, href, label] in tabs" :key="key" :class="key === tab ? 'active' : ''" :href="href" :aria-current="key === tab ? 'page' : undefined">{{ label }}<template v-if="key === 'approvals' && pendingN"> <span class="badge bg-orange text-white ms-1">{{ fmt(pendingN) }}</span></template></a>
    </nav>
  </div>
</header>
</template>
