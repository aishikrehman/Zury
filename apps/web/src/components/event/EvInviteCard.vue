<!-- The signed-in person's invitation to this event (from /api/events/:id/invitation), with Accept and
     Decline. Accepting a role reloads the event (its tabs and rights change); a participant whose event
     asks for details goes to the join form first. Nothing shows when no invitation is waiting. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { shell } from '@/lib/shell';
import { say } from '@/lib/toast';
import { evApi, evText } from './evKit';

const props = defineProps<{ event: Record<string, any> }>();
const { t, fd } = evText(props.event);
const router = useRouter();
const inv = ref<any>(null);
const busy = ref(false);

const NOTE: Record<string, string> = {
  participant: '{by} invited you to take part in this event.',
  jury: '{by} invited you to review entries in this event.',
  organizer: '{by} invited you to organize this event.',
};

onMounted(async () => {
  if (!shell.user) return;
  try { inv.value = (await api<any>(evApi(props.event, 'invitation'))).invitation; } catch { inv.value = null; }
});

async function answer(what: 'accept' | 'decline') {
  if (busy.value) return;
  busy.value = true;
  let r: any;
  try { r = await api(evApi(props.event, `invitation/${what}`), { method: 'POST', body: {} }); } catch (e) {
    busy.value = false;
    say('error', e instanceof ApiError ? t(e.message) : t('Not saved.'));
    return;
  }
  busy.value = false;
  if (r.danger) { say('error', t(r.danger.text, r.danger.params)); return; }
  inv.value = null;
  if (r.success) say('success', t(r.success.text, r.success.params));
  if (r.reload) window.location.assign(r.redirect);
  else if (r.redirect) void router.push(r.redirect);
}
</script>

<template>
  <div v-if="inv" class="card mb-3 z-invite">
    <div class="card-body d-flex flex-wrap align-items-center gap-3">
      <span class="z-create-ico"><i class="ti ti-mail-opened"></i></span>
      <div class="flex-fill" style="min-width: 12rem">
        <div class="fw-medium">{{ t(NOTE[inv.role] || NOTE.participant, { by: inv.by }) }}</div>
        <div v-if="inv.message" class="text-secondary text-break">“{{ inv.message }}”</div>
        <small class="text-secondary"><i class="ti ti-hourglass me-1"></i>{{ t('Open until {d}', { d: fd(inv.until) }) }}</small>
      </div>
      <div class="d-flex gap-2 ms-auto">
        <button class="btn" type="button" :disabled="busy" @click="answer('decline')"><i class="ti ti-x me-1"></i>{{ t('Decline') }}</button>
        <button class="btn btn-primary" type="button" :disabled="busy" @click="answer('accept')"><i class="ti ti-check me-1"></i>{{ t('Accept') }}</button>
      </div>
    </div>
  </div>
</template>
