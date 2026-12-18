<script setup lang="ts">
import { shell } from '@/lib/shell';
import { useNav } from '@/lib/nav';

const { t } = useNav();
</script>

<template>
  <template v-if="shell.user">
    <a :href="`/users/${encodeURIComponent(shell.user.username).replace(/%20/g, '_')}`" class="dropdown-item"><i class="ti ti-user me-2"></i>{{ t('Profile') }}</a>
    <a href="/dashboard" class="dropdown-item"><i class="ti ti-layout-dashboard me-2"></i>{{ t('Dashboard') }}</a>
    <a href="/user/settings" class="dropdown-item"><i class="ti ti-settings me-2"></i>{{ t('Settings') }}</a>
    <div class="dropdown-divider"></div>
    <form action="/logout" method="post" class="m-0">
      <input type="hidden" name="_csrf" :value="shell.csrfToken">
      <button type="submit" class="dropdown-item"><i class="ti ti-logout me-2"></i>{{ t('Log out') }}</button>
    </form>
  </template>
</template>
