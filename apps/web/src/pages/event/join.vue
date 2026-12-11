<!-- Joining an event: the details the
     event asks for, a team and the wiki one takes part from. Data from /api/events/:id/join; sending it
     joins and goes back to the event page with the note. A participant gets the same form to fix their
     own registration details (posted to /api/events/:id/join/details).
     A detail saved on one's profile is shown partly hidden with a "share it with the organizers" box; the
     server puts the saved one in only when that is ticked. Or one types another (optionally saved too). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import { wikiLocal as wikiName } from '@/lib/reviewText';
import EventHeader from '@/components/EventHeader.vue';

type Any = any;
const props = defineProps<{ event: Record<string, Any> }>();
const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const wikiLocal = (db: string) => wikiName(db, text.value.lang.locale, (s) => t(s));

const contest = computed(() => props.event.contest as Any);
const scopeQ = computed(() => { const c = props.event.wikiScope && props.event.wikiScope.code; return c ? `scope=${encodeURIComponent(c)}` : ''; });
const url = (q = '', path = '') => `/api/events/${contest.value.id}/join${path}${[scopeQ.value, q].filter(Boolean).length ? '?' + [scopeQ.value, q].filter(Boolean).join('&') : ''}`;

const d = ref<Any | null>(null);
const values = ref<Record<string, string>>({});
// Per detail: use the saved one (and the share box ticked), or type one (and maybe save it too).
const useSaved = ref<Record<string, boolean>>({});
const share = ref<Record<string, boolean>>({});
const saveToo = ref<Record<string, boolean>>({});
const team = ref('');
const wiki = ref('');
const sending = ref(false);
const title = computed(() => (d.value && d.value.edit ? t('My details') : t('Join this event')));

const msg = (m: Any) => (typeof m === 'string' ? t(m) : m ? t(m.text, m.params || {}) : '');
function follow(r: Any) {
  if (r.success) say('success', msg(r.success));
  if (r.danger) say('error', msg(r.danger));
  if (r.redirect) router.replace(r.redirect);
}

function detailsBody() {
  const out: Record<string, string> = {};
  for (const k of d.value.ask as string[]) {
    if (d.value.saved[k] && useSaved.value[k]) { if (share.value[k]) out[k + '_share'] = 'on'; continue; }
    out[k] = values.value[k] || '';
    if (saveToo.value[k]) out[k + '_save'] = 'on';
  }
  return out;
}

async function send() {
  if (sending.value || !d.value) return;
  sending.value = true;
  let r: Any;
  try {
    r = d.value.edit
      ? await api(url('', '/details'), { method: 'POST', body: detailsBody() })
      : await api(url(), { method: 'POST', body: { ...detailsBody(), ...(d.value.teamMode !== 'individual' ? { team: team.value } : {}), ...(d.value.joinWikis.length ? { wiki: wiki.value } : {}) } });
  } catch (e) {
    sending.value = false;
    say('error', e instanceof ApiError ? t(e.message) : t('Not saved.'));
    return;
  }
  sending.value = false;
  follow(r);
}

onMounted(async () => {
  let data: Any;
  try {
    data = await api(url(`back=${encodeURIComponent(route.fullPath)}`));
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { window.location.href = '/login'; return; }
    say('error', e instanceof ApiError ? t(e.message) : t('Could not load.'));
    return;
  }
  if (data.redirect) { router.replace(data.redirect); return; }
  d.value = data;
  setTitle(`${title.value} — ${contest.value.title}`);
  values.value = { ...data.values };
  // Joining: a saved detail is offered first. Changing: what the registration has is shown to edit.
  for (const k of data.ask as string[]) useSaved.value[k] = !!data.saved[k] && !data.edit;
  if (data.joinWikis.length) wiki.value = data.joinWikis[0].wiki;
});
</script>

<template>
<EventHeader :event="event" active="overview" />
<div class="page-body"><div class="container-xl">
  <div class="row justify-content-center"><div class="col-lg-6">
    <form v-if="d" class="card" method="post" @submit.prevent="send">
      <div class="card-header"><h3 class="card-title"><i :class="`ti ti-${d.edit ? 'id' : 'user-plus'} me-1`"></i>{{ title }}</h3></div>
      <div class="card-body">
          <div v-if="d.invitedBy" class="text-secondary mb-3"><i class="ti ti-mail-opened me-1 text-primary"></i>{{ t('{by} invited you to this event.', { by: d.invitedBy }) }}</div>
          <div v-for="k in d.ask" :key="k" class="mb-3">
            <label class="form-label required" :for="`j-${k}`">{{ t(d.ASK[k]) }}</label>
            <template v-if="d.saved[k] && useSaved[k]">
              <div class="z-join-saved">
                <div class="d-flex align-items-center gap-2 flex-wrap">
                  <i class="ti ti-lock text-secondary"></i>
                  <span class="text-break" :title="t('From your profile')">{{ d.saved[k] }}</span>
                  <button type="button" class="btn btn-link btn-sm p-0 ms-auto" @click="useSaved[k] = false"><i class="ti ti-pencil me-1"></i>{{ t('Enter a different one') }}</button>
                </div>
                <label class="form-check mb-0 mt-2">
                  <input :id="`j-${k}`" v-model="share[k]" class="form-check-input" type="checkbox" required>
                  <span class="form-check-label">{{ t('Share this with the organizers of this event') }}</span>
                </label>
              </div>
            </template>
            <template v-else>
              <input :id="`j-${k}`" v-model="values[k]" class="form-control" :name="k" required :type="k === 'email' ? 'email' : k === 'phone' ? 'tel' : 'text'" maxlength="200" :autocomplete="k === 'email' ? 'email' : k === 'phone' ? 'tel' : k === 'legalName' ? 'name' : 'off'">
              <div class="d-flex align-items-center gap-3 flex-wrap mt-1">
                <label class="form-check mb-0"><input v-model="saveToo[k]" class="form-check-input" type="checkbox"><span class="form-check-label small">{{ t('Save to my profile too') }}</span></label>
                <button v-if="d.saved[k]" type="button" class="btn btn-link btn-sm p-0 ms-auto" @click="useSaved[k] = true"><i class="ti ti-id me-1"></i>{{ t('Use my saved one') }}</button>
              </div>
            </template>
          </div>

          <div v-if="d.teamMode !== 'individual'" class="mb-3">
            <label :class="['form-label', { required: d.teamMode === 'team' }]" for="j-team">{{ t("Team") }}</label>
            <input id="j-team" v-model="team" class="form-control" name="team" list="j-teams" maxlength="100" :required="d.teamMode === 'team'" :placeholder="t('Choose a team, or type a new name')">
            <datalist id="j-teams"><option v-for="tm in d.teams" :key="tm.name" :value="tm.name"></option></datalist>
          </div>
          <div v-if="d.joinWikis.length" class="mb-3">
            <label class="form-label required" for="j-wiki">{{ t("Your wiki") }}</label>
            <select id="j-wiki" v-model="wiki" class="form-select" name="wiki" required><option v-for="w in d.joinWikis" :key="w.wiki" :value="w.wiki">{{ wikiLocal(w.wiki) }}</option></select>
          </div>
          <div v-if="d.ask.length" class="small text-secondary"><i class="ti ti-shield-check me-1"></i>{{ t("This event's organizers see these details.") }}</div>
      </div>
      <div class="card-footer d-flex justify-content-end gap-2">
        <a v-if="d.edit" class="btn" :href="event.base">{{ t('Cancel') }}</a>
        <button class="btn btn-primary" type="submit" :disabled="sending"><i :class="`ti ti-${d.edit ? 'device-floppy' : 'user-plus'} me-1`"></i>{{ d.edit ? t('Save') : t('Join this event') }}</button>
      </div>
    </form>
  </div></div>
</div></div>
</template>

<style scoped>
.z-join-saved { border: 1px solid var(--zury-border-color); border-radius: var(--zury-border-radius); padding: .5rem .75rem; background: #fff; }
</style>
