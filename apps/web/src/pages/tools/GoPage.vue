<!-- An address that only leads elsewhere: the API says
     where (go), or why not (danger: shown, then the tracking tool). -->
<script setup lang="ts">
import { onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '@/lib/api';
import { text } from '@/lib/shell';
import { say } from '@/lib/toast';

const props = defineProps<{ api: string }>();
const route = useRoute();
const router = useRouter();
onMounted(async () => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(route.query)) if (v != null) q.set(k, String(Array.isArray(v) ? v[0] : v));
  const r = await api(`${props.api}?${q.toString()}`).catch(() => ({ go: '/tools/tracking' }));
  if (r.danger) say('error', text.value.t(r.danger.text, r.danger.params));
  void router.replace(r.go || '/tools/tracking');
});
</script>

<template><div class="page-body"><div class="container-xl"></div></div></template>
