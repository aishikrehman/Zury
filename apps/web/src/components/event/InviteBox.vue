<!-- Invite someone to an event with a message on their talk page on the event's wiki. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref, watch } from 'vue';
import { text } from '@/lib/shell';
import { api } from '@/lib/api';
import { say } from '@/lib/toast';

const props = defineProps<{ eventId: number }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const to = ref('');
const data = ref<any>(null);
const busy = ref(false);
let timer = 0;

async function load() {
  const q = to.value.trim();
  if (!q) { data.value = null; return; }
  try { data.value = await api(`/api/events/${props.eventId}/invite?to=${encodeURIComponent(q)}`); } catch (e) { data.value = null; say('error', (e as Error).message); }
}
watch(to, () => { clearTimeout(timer); timer = window.setTimeout(load, 500); });
const srcdoc = computed(() => (data.value && data.value.html ? `<!doctype html><base href="https://${data.value.host}/wiki/" target="_blank"><style>body{font:14px/1.6 'Google Sans',sans-serif;margin:12px;color:#202122}a{color:#36c}h2{font-size:1.2em;border-bottom:1px solid #a2a9b1;margin:0 0 .5em}</style>${data.value.html}` : ''));
async function send() {
  busy.value = true;
  try {
    const r: any = await api(`/api/events/${props.eventId}/invite`, { method: 'POST', body: { to: to.value.trim() } });
    const m = r.success || r.danger;
    say(r.ok ? 'success' : 'error', m ? t(m.text, m.params) : '');
    if (r.ok) { to.value = ''; data.value = null; }
  } finally { busy.value = false; }
}
</script>

<template>
<div class="z-invite-body">
  <label class="form-label" for="z-invite-to">{{ t('Username') }}</label>
  <input id="z-invite-to" v-model="to" class="form-control" autocomplete="off" maxlength="85" :placeholder="t('Their username on the wiki')">
  <iframe v-if="srcdoc" class="z-invite-preview" sandbox="allow-popups" :srcdoc="srcdoc" :title="t('Preview')"></iframe>
  <div class="d-flex align-items-center gap-2 mt-3">
    <small v-if="data && !data.canPost" class="text-secondary">{{ t('Log in with your Wikimedia account to send messages.') }}</small>
    <button type="button" class="btn btn-primary ms-auto" :disabled="!data || !data.canPost || !to.trim() || busy" @click="send"><i class="ti ti-send me-1"></i>{{ t('Post on their talk page') }}</button>
  </div>
</div>
</template>
