<!-- Joining an event: the details the
     event asks for, a team and the wiki one takes part from. Data from /api/events/:id/join; sending it
     joins and goes back to the event page with the note. -->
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
const url = (q = '') => `/api/events/${contest.value.id}/join${[scopeQ.value, q].filter(Boolean).length ? '?' + [scopeQ.value, q].filter(Boolean).join('&') : ''}`;

const d = ref<Any | null>(null);
const values = ref<Record<string, string>>({});
const team = ref('');
const wiki = ref('');
const sending = ref(false);

const msg = (m: Any) => (typeof m === 'string' ? t(m) : m ? t(m.text, m.params || {}) : '');
function follow(r: Any) {
  if (r.success) say('success', msg(r.success));
  if (r.danger) say('error', msg(r.danger));
  if (r.redirect) router.replace(r.redirect);
}

async function send() {
  if (sending.value || !d.value) return;
  sending.value = true;
  let r: Any;
  try {
    r = await api(url(), { method: 'POST', body: { ...values.value, ...(d.value.teamMode !== 'individual' ? { team: team.value } : {}), ...(d.value.joinWikis.length ? { wiki: wiki.value } : {}) } });
  } catch (e) {
    sending.value = false;
    say('error', e instanceof ApiError ? t(e.message) : t('Not saved.'));
    return;
  }
  sending.value = false;
  follow(r);
}

onMounted(async () => {
  setTitle(`${t('Join this event')} — ${contest.value.title}`);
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
  values.value = { ...data.profile };
  if (data.joinWikis.length) wiki.value = data.joinWikis[0].wiki;
});
</script>

<template>
<EventHeader :event="event" active="overview" />
<div class="page-body"><div class="container-xl">
  <div class="row justify-content-center"><div class="col-lg-6">
    <form v-if="d" class="card" method="post" @submit.prevent="send">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-user-plus me-1"></i>{{ t("Join this event") }}</h3></div>
      <div class="card-body">
          <div v-for="k in d.ask" :key="k" class="mb-3">
            <label class="form-label required" :for="`j-${k}`">{{ t(d.ASK[k]) }}</label>
            <input :id="`j-${k}`" v-model="values[k]" class="form-control" :name="k" required :type="k === 'email' ? 'email' : k === 'phone' ? 'tel' : 'text'">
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
      </div>
      <div class="card-footer text-end"><button class="btn btn-primary" type="submit" :disabled="sending">{{ t("Join this event") }}</button></div>
    </form>
  </div></div>
</div></div>
</template>
