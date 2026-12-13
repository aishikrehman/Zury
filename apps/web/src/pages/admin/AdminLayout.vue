<!-- Administration: the header and tabs stay put while only the page under them changes. -->
<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import AdminHeader from './AdminHeader.vue';
import { adminPending } from './kit';

const route = useRoute();
const tab = computed(() => { const p = route.path.replace(/\/+$/, '').split('/')[2] || ''; return !p || p === 'overview' ? 'approvals' : p; });
</script>

<template>
<AdminHeader :tab="tab" :pending-count="adminPending">
  <RouterView v-slot="{ Component }"><component :is="Component" :key="route.path" /></RouterView>
</AdminHeader>
</template>
