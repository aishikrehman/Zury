<!-- Invitations on an event's People page (/api/events/:id/people/invitations): the team invites a
     Wikimedia user by name with a role (only the roles they may give) and an optional short message; the
     list shows who was invited and how they answered, and a waiting one can be withdrawn. Hidden from
     those who may not add people. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, onMounted, ref } from 'vue';
import { api, ApiError } from '@/lib/api';
import { say } from '@/lib/toast';
import { zDialog } from '@/lib/dialog';
import EvAvatar from './EvAvatar.vue';
import { evApi, evText } from './evKit';

const props = defineProps<{ event: Record<string, any> }>();
const { t, fd } = evText(props.event);
const tid = 'iv' + Math.random().toString(36).slice(2, 7);
const d = ref<any>(null);
const open = ref(false);
const who = ref('');
const role = ref('');
const wiki = ref('');
const message = ref('');
const busy = ref(false);
const found = ref<string[]>([]);

async function load() {
  try { d.value = await api<any>(evApi(props.event, 'people/invitations')); } catch { d.value = null; }
  if (d.value && !role.value) role.value = (d.value.roleOpts[0] || {}).key || '';
}
onMounted(load);

// The username field suggests Wikimedia users as one types (as on the Add person form).
let sTimer = 0;
function suggest() {
  clearTimeout(sTimer);
  const s = who.value.trim();
  sTimer = window.setTimeout(() => {
    fetch('/api/users?q=' + encodeURIComponent(s), { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : [])).catch(() => [])
      .then((items: { value: string }[]) => { found.value = (Array.isArray(items) ? items : []).slice(0, 50).map((x) => String(x.value)); });
  }, 200);
}

async function post(path: string, body: Record<string, unknown>) {
  if (busy.value) return null;
  busy.value = true;
  try {
    const r: any = await api(evApi(props.event, path), { method: 'POST', body });
    if (r.danger) say('error', t(r.danger.text, r.danger.params));
    else if (r.success) say('success', t(r.success.text, r.success.params));
    return r;
  } catch (e) {
    say('error', e instanceof ApiError ? t(e.message) : t('Not saved.'));
    return null;
  } finally { busy.value = false; }
}
async function send() {
  const r = await post('people/invitations', { username: who.value, role: role.value, wiki: role.value === 'participant' ? '' : wiki.value, message: message.value });
  if (r && r.ok) { who.value = ''; message.value = ''; await load(); }
}
async function withdraw(x: any) {
  if (!(await zDialog.confirm(t('Withdraw the invitation to {user}?', { user: x.username })))) return;
  const r = await post(`people/invitations/${x.userId}/withdraw`, {});
  if (r) await load();
}

const STATE: Record<string, [string, string]> = {
  pending: ['Waiting', 'hourglass'], accepted: ['Accepted', 'check'], declined: ['Declined', 'x'], withdrawn: ['Withdrawn', 'arrow-back-up'], expired: ['Expired', 'clock-off'],
};
const waiting = computed(() => (d.value ? d.value.items.filter((x: any) => x.state === 'pending').length : 0));
</script>

<template>
  <div v-if="d && (d.items.length || d.canInvite)" class="card mt-3">
    <div class="card-header">
      <h3 class="card-title"><i class="ti ti-mail-forward me-2"></i>{{ t('Invitations') }}<span v-if="waiting" class="z-ev-count">{{ waiting }}</span></h3>
      <button v-if="d.canInvite" class="btn btn-primary ms-auto" type="button" :aria-expanded="open" :aria-controls="`${tid}-form`" @click="open = !open"><i class="ti ti-send me-1"></i>{{ t('Invite') }}</button>
    </div>
    <div v-if="open && d.canInvite" :id="`${tid}-form`" class="card-body border-bottom">
      <form class="row g-2 align-items-end" @submit.prevent="send">
        <div class="col-sm-6 col-lg-4">
          <label class="form-label" :for="`${tid}-u`">{{ t('Wikimedia username') }}</label>
          <input :id="`${tid}-u`" v-model="who" class="form-control" name="username" required autocomplete="off" :placeholder="t('Search Wikimedia users…')" :list="`${tid}-ul`" @input="suggest">
          <datalist :id="`${tid}-ul`"><option v-for="n in found" :key="n" :value="n"></option></datalist>
        </div>
        <div class="col-sm-6 col-lg-3">
          <label class="form-label" :for="`${tid}-r`">{{ t('Role') }}</label>
          <select :id="`${tid}-r`" v-model="role" class="form-select" name="role">
            <option v-for="r in d.roleOpts" :key="r.key" :value="r.key">{{ t(r.label) }}</option>
          </select>
        </div>
        <div v-if="d.memberWikis.length && role !== 'participant'" class="col-sm-6 col-lg-3">
          <label class="form-label" :for="`${tid}-w`">{{ t('For') }}</label>
          <select :id="`${tid}-w`" v-model="wiki" class="form-select" name="wiki">
            <option value="">{{ t('Whole event') }}</option>
            <option v-for="w in d.memberWikis" :key="w.wiki" :value="w.wiki">{{ w.name }}</option>
          </select>
        </div>
        <div class="col-12">
          <label class="form-label" :for="`${tid}-m`">{{ t('Message (optional)') }}</label>
          <textarea :id="`${tid}-m`" v-model="message" class="form-control" name="message" rows="2" maxlength="300"></textarea>
          <small class="form-hint">{{ t('They get a notification; the invitation is open for {n} days.', { n: d.keepDays }) }}</small>
        </div>
        <div class="col-12 text-end"><button class="btn btn-primary" type="submit" :disabled="busy"><i class="ti ti-send me-1"></i>{{ t('Send invitation') }}</button></div>
      </form>
    </div>
    <div v-if="d.items.length" class="list-group list-group-flush">
      <div v-for="x in d.items" :key="x.userId" class="list-group-item d-flex flex-wrap align-items-center gap-2">
        <EvAvatar :u="{ username: x.username, avatarUrl: x.avatarUrl }" />
        <div class="flex-fill" style="min-width: 10rem">
          <a :href="`/users/${encodeURIComponent(x.username)}`" class="fw-medium">{{ x.username }}</a>
          <div class="small text-secondary">{{ t(x.roleLabel) }}<template v-if="x.wiki"> · {{ x.wiki }}</template> · {{ t('by {user}', { user: x.by }) }} · {{ fd(x.at) }}</div>
          <div v-if="x.message" class="small text-secondary text-break">“{{ x.message }}”</div>
        </div>
        <span class="badge bg-transparent text-secondary border" :title="x.state === 'pending' ? t('Open until {d}', { d: fd(x.until) }) : (x.answeredAt ? fd(x.answeredAt) : '')"><i :class="`ti ti-${STATE[x.state][1]} me-1`"></i>{{ t(STATE[x.state][0]) }}</span>
        <button v-if="x.canWithdraw" class="btn btn-sm" type="button" :disabled="busy" @click="withdraw(x)"><i class="ti ti-arrow-back-up me-1"></i>{{ t('Withdraw') }}</button>
      </div>
    </div>
    <div v-else class="card-body text-secondary">{{ t('No invitations yet.') }}</div>
  </div>
</template>
