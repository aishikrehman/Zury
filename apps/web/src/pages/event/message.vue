<!-- Messaging the event's people: the list, the way of sending, the words; who gets it beside them "Show recipients" and
     "Send" answer in place. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import EventHeader from '@/components/EventHeader.vue';
import { post, formParams, apiFor } from '@/components/event/orgPost';

const props = defineProps<{ event: Record<string, any> }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n);
const d = ref<any | null>(null);
const busy = ref(false);
const base = computed(() => props.event.base as string);
// Ways of sending as choice cards, each with a one-line note: [icon, note, badge, colour].
const NOTE: Record<string, [string, string, string, string]> = { massmessage: ['robot', 'Posted by the MassMessage bot', 'Recommended', 'green'], bell: ['bell', 'Zury users only', '', ''], talk: ['message', 'From your account, up to 200', 'Risky', 'red'], email: ['mail', 'From your account, up to 200', 'Risky', 'red'] };
const note = (k: string) => NOTE[k] || ['send', '', '', ''];

onMounted(async () => {
  setTitle(`Message — ${props.event.contest.title}`);
  try { d.value = await api(apiFor(props.event as any, '/org/message')); } catch (e) { d.value = { error: e instanceof ApiError ? e.message : 'Could not load.', form: {}, methods: {}, audiences: {}, people: null }; }
});

async function onSubmit(e: SubmitEvent) {
  e.preventDefault();
  const form = e.target as HTMLFormElement;
  busy.value = true;
  const r: any = await post(props.event as any, '/message', formParams(form, e.submitter as HTMLElement | null));
  busy.value = false;
  if (r && r.form) d.value = r;
  else if (d.value) d.value = { ...d.value, error: r && r.danger ? (typeof r.danger === 'string' ? r.danger : r.danger.text) : 'Not sent.', result: null };
}
</script>

<template>
  <EventHeader :key="`head-${event.contest.id}`" :event="event" active="people" />
  <div class="page-body"><div class="container-xl">

  <div v-if="d" class="row row-cards">
    <div class="col-lg-8">
      <div v-if="d.error" class="alert alert-danger" role="alert">{{ t(d.error) }}</div>
      <div v-if="d.result && d.result.list" class="alert alert-success" role="status">
        {{ t('List of {n} people saved on the wiki.', { n: text.formatNumber(d.result.list.people) }) }}
        <a :href="d.result.list.pageUrl" target="_blank" rel="noopener">{{ d.result.list.title }}</a>
        <div class="mt-2"><a class="btn btn-primary" :href="d.result.list.sendUrl" target="_blank" rel="noopener"><i class="ti ti-send me-1"></i>{{ t('Send with Special:MassMessage') }}</a></div>
      </div>
      <div v-else-if="d.result" :class="`alert alert-${d.result.failed.length ? 'warning' : 'success'}`" role="status">
        {{ tn('Sent to {n} person.', 'Sent to {n} people.', d.result.sent) }}
        <template v-if="d.result.failed.length">
          {{ t('Not sent to:') }}
          <ul class="mb-0"><li v-for="f in d.result.failed" :key="f.username">{{ f.username }} — {{ f.error }}</li></ul>
        </template>
      </div>
      <div v-if="!d.hasToken" class="alert alert-warning" role="alert">{{ t("Log in with Wikimedia to send messages.") }}</div>
      <form method="post" :action="`${base}/message`" class="card" @submit="onSubmit">
        <input type="hidden" name="_csrf" :value="shell.csrfToken">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-mail me-2"></i>{{ d.scopeWiki ? t('Message people on {wiki}', { wiki: d.scopeWiki }) : t('Message people in this event') }}</h3></div>
        <div class="card-body">
          <div class="row g-3">
            <div class="col-md-6">
              <label class="form-label" for="audience">{{ t("To") }}</label>
              <select class="form-select" id="audience" name="audience">
                <option v-for="(label, k) in d.audiences" :key="k" :value="k" :selected="d.form.audience === k">{{ t(label) }}</option>
              </select>
            </div>
            <div class="col-md-6">
              <span class="form-label d-block">{{ t("Send as") }}</span>
              <div class="z-mways">
                <label v-for="(label, k) in d.methods" :key="k" :class="`z-mway${note(String(k))[3] === 'red' ? ' is-risk' : ''}`"><input type="radio" name="method" :value="k" :checked="d.form.method === k">
                  <i :class="`ti ti-${note(String(k))[0]}`"></i><span><b>{{ t(label) }}</b><template v-if="note(String(k))[2]"> <span :class="`badge bg-${note(String(k))[3]}-lt`">{{ t(note(String(k))[2]) }}</span></template><small>{{ t(note(String(k))[1]) }}</small></span></label>
              </div>
            </div>
            <div class="col-12">
              <label class="form-label" for="only">{{ t("Only these people (optional)") }}</label>
              <textarea class="form-control" id="only" name="only" rows="2" :placeholder="t('One username per line')" :value="d.form.only || ''"></textarea>
            </div>
            <div class="col-12">
              <label class="form-label" for="subject">{{ t("Subject") }}</label>
              <input class="form-control" id="subject" name="subject" maxlength="200" :value="d.form.subject || ''">
            </div>
            <div class="col-12">
              <label class="form-label" for="body">{{ t("Message") }}</label>
              <textarea class="form-control" id="body" name="body" rows="8" maxlength="10000" :value="d.form.body || ''"></textarea>
            </div>
          </div>
        </div>
        <div class="card-footer d-flex gap-2 justify-content-end">
          <button class="btn" type="submit" name="step" value="preview" :disabled="busy"><i class="ti ti-users me-1"></i>{{ t("Show recipients") }}</button>
          <button class="btn btn-primary" type="submit" name="step" value="send" :disabled="!d.hasToken || busy"><i class="ti ti-send me-1"></i>{{ t("Send") }}</button>
        </div>
      </form>
    </div>
    <div class="col-lg-4">
      <div class="card">
        <div class="card-header"><h3 class="card-title">{{ t("Recipients") }}</h3><div class="card-actions text-secondary small">{{ t('{n} / {max} max', { n: d.people ? d.people.length : 0, max: d.maxRecipients }) }}</div></div>
        <div v-if="d.people && d.people.length" class="list-group list-group-flush" style="max-height: 420px; overflow: auto">
          <div v-for="u in d.people" :key="u.username" class="list-group-item py-2 d-flex justify-content-between"><a :href="`/users/${encodeURIComponent(u.username)}`">{{ u.username }}</a><span class="text-secondary small">{{ u.wiki }}</span></div>
        </div>
        <div v-else class="card-body text-secondary">{{ t("Nobody yet.") }}</div>
      </div>
    </div>
  </div>
</div>
</div>
</template>
