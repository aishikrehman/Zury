<!-- A person in one event (/<event>/user/<name> by agent 2): someone with
     entries is sent to the entries list filtered to them; otherwise their roles and the reviews they gave. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import NotFound from '@/pages/NotFound.vue';
import PersonTop from '@/pages/series/parts/PersonTop.vue';
import PersonEntries from '@/pages/series/parts/PersonEntries.vue';

const props = defineProps<{ event: Record<string, any> }>();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const v = ref<any | null>(null);
const missing = ref(false);

onMounted(async () => {
  const name = String(props.event.page || '').split('?')[0].replace(/^\/+user\/+/, '').replace(/\/+$/, '');
  try {
    const r = await api<any>(`/api/events/${props.event.contest.id}/person/${encodeURIComponent(decodeURIComponent(name))}`);
    if (r.redirect) { await router.replace(r.redirect); return; }
    v.value = r;
    setTitle(`${r.person.username} — ${props.event.contest.title}`);
  } catch (e) {
    if (e instanceof ApiError && (e.status === 404 || e.status === 403)) missing.value = true; else throw e;
  }
});
</script>

<template>
<NotFound v-if="missing" />
<div v-else-if="v" class="page-body"><div class="container-xl">
  <PersonTop :person="v.person" :totals="v.data.totals" :reviews="v.data.reviews" :rank="v.data.rank" :ranked="v.data.ranked" :roles="v.data.roles" :since="v.data.since" :is-self="v.isSelf" />
  <div class="card mt-3">
    <div class="card-header"><h3 class="card-title"><i class="ti ti-files me-2"></i>{{ v.isSelf ? t('My entries') : t('Entries') }}</h3><div class="card-actions"><a class="small" :href="`${v.data.path}/submissions?participant=${v.person.id}`">{{ t('In the list') }} <i class="ti ti-arrow-right"></i></a></div></div>
    <PersonEntries :entries="v.data.entries" />
  </div>
</div></div>
</template>
