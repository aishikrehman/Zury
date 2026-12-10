<!-- "Busy now": one's own switch, for every event. While on (until a day, or until turned off) no new entries
     come to them when entries are shared out; what they already have stays. Saves in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { onMounted, ref } from 'vue';
import { api } from '@/lib/api';
import { text } from '@/lib/shell';
import { sayReply } from '@/components/event/orgPost';

const props = defineProps<{ busy?: { until: string | null } | null }>();
const emit = defineEmits<{ (e: 'change', busy: { until: string | null } | null): void }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const on = ref(!!props.busy);
const until = ref(props.busy?.until || '');
const sending = ref(false);
const today = new Date().toISOString().slice(0, 10);

onMounted(async () => {
  if (props.busy !== undefined) return;
  const r = await api<{ busy: { until: string | null } | null }>('/api/user/busy').catch(() => null);
  if (r) { on.value = !!r.busy; until.value = r.busy?.until || ''; }
});

async function save() {
  sending.value = true;
  const r = await api<any>('/api/user/busy', { method: 'POST', body: { on: on.value, until: on.value ? until.value : '' } }).catch(() => ({ ok: false, danger: 'Not saved.' }));
  sending.value = false;
  sayReply(r);
  if (r.ok === false) return;
  on.value = !!r.busy; until.value = r.busy?.until || '';
  emit('change', r.busy || null);
}
</script>

<template>
  <div class="d-flex flex-wrap align-items-center gap-2">
    <label class="form-check form-switch m-0">
      <input v-model="on" class="form-check-input" type="checkbox" :disabled="sending" @change="save">
      <span class="form-check-label"><i class="ti ti-coffee me-1"></i>{{ t('Busy now') }}</span>
    </label>
    <div v-if="on" class="input-group input-group-sm w-auto">
      <label class="input-group-text" for="busy-until">{{ t('Until') }}</label>
      <input id="busy-until" v-model="until" class="form-control" type="date" :min="today" :disabled="sending" :title="t('Left empty: until you turn it off')" @change="save">
    </div>
  </div>
</template>
