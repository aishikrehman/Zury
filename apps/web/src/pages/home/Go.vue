<!-- Addresses that only do something and then go elsewhere (open a notification, save a display or
     language choice): the API does it and answers where to go; the page goes there without a step in history.
     A notification's target opens in place; a display or language choice loads the page anew (its frame changes). -->
<script setup lang="ts">
import { onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api } from '@/lib/api';
import { shell } from '@/lib/shell';
import { leaveFor } from './signIn';

const props = defineProps<{ api: string; note?: number; inPlace?: boolean }>();
const router = useRouter();
onMounted(async () => {
  const r = await api<{ go?: string }>(props.api).catch(() => ({ go: '/' }));
  const go = r.go || '/';
  if (props.note || props.inPlace) {
    const n = props.note ? (shell.bellNotes || []).find((x) => x.id === props.note) : null;
    if (n && n.unread) { n.unread = false; shell.unreadNotifications = Math.max(0, (shell.unreadNotifications || 0) - 1); }
    // A page of this site: in place. Anything the server answers itself (a file, the login): a real load.
    if (go.startsWith('/') && !go.startsWith('//') && !/^\/(api|login|logout|auth|calendar|preferences)(\/|$)|\.[a-z0-9]{2,5}$|\/export\//i.test(go)) {
      await router.replace(go);
      return;
    }
  }
  await leaveFor(go);
});
</script>

<template><div class="page-body"></div></template>
