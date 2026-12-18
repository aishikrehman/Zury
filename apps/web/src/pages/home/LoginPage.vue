<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import LoginWall from '@/components/LoginWall.vue';
import { setTitle } from '@/lib/title';
import { shell } from '@/lib/shell';

const route = useRoute();
const back = computed(() => (typeof route.query.to === 'string' ? route.query.to : null));
if (shell.user) void useRouter().replace(back.value && back.value.startsWith('/') && !back.value.startsWith('//') ? back.value : '/dashboard');
setTitle('Log in');
</script>

<template>
  <LoginWall v-if="!shell.user" :back="back" />
</template>
