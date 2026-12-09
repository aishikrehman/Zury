<!-- Mass message on one page: who gets it (left)
     and the message (right), then a check before sending. Left: every source. Right: recipients above, the
     message below, one open at a time. The check step keeps the answers in hidden fields; the server gathers
     the people again. The form goes to /api/tools/mass in place; the reply is the next step. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed, onMounted } from 'vue';
import { api, ApiError } from '@/lib/api';
import { text } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import ErrorPage from '@/pages/admin/ErrorPage.vue';

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, many: string, n: number) => text.value.tn(one, many, n);
const num = (n: number) => text.value.formatNumber(n);

const NOTE: Record<string, [string, string, string, string]> = { massmessage: ['robot', 'Posted by the MassMessage bot', 'Recommended', 'green'], bell: ['bell', 'Zury users only', '', ''], talk: ['message', 'From your account, up to 200', 'Risky', 'red'], email: ['mail', 'From your account, up to 200', 'Risky', 'red'] };
const note = (k: string) => NOTE[k] || ['send', '', '', ''];
const FIELDS = ['audience', 'names', 'pageWiki', 'pageTitle', 'activeWiki', 'activeDays', 'activeMin', 'quarry', 'quarryColumn', 'exclude', 'wiki', 'method', 'subject', 'body'];
const PERIODS: [string, string][] = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year'], ['730', 'Last two years']];

const d = ref<any>(null);
const failed = ref<{ status: number; message: string } | null>(null);
const busy = ref(false);
const root = ref<HTMLElement | null>(null);

const form = computed(() => (d.value && d.value.form) || {});
const evOn = computed(() => ([] as string[]).concat(form.value.events || []).map(String));
const carry = computed(() => (d.value && d.value.step !== 'compose' ? FIELDS.filter((k) => form.value[k] != null && form.value[k] !== '').map((k) => [k, String(form.value[k])]) : []));
// Left: a source is open when it holds something; the typed list is open when nothing is.
const open = computed(() => {
  const f = form.value;
  const any = evOn.value.length || f.names || f.activeWiki || f.pageTitle || f.quarry || f.exclude;
  return { events: !!evOn.value.length, names: !!(f.names || !any), active: !!f.activeWiki, page: !!f.pageTitle, quarry: !!f.quarry, exclude: !!f.exclude };
});
const methodLabel = computed(() => (d.value && d.value.methods[form.value.method] ? t(d.value.methods[form.value.method]) : ''));
const errorText = computed(() => (d.value && d.value.error ? t(d.value.error.text, d.value.error.params || {}) : ''));

async function load(): Promise<void> {
  try {
    d.value = await api('/api/tools/mass');
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) { location.assign('/login'); return; }
    if (e instanceof ApiError) { failed.value = { status: e.status, message: e.message }; return; }
    throw e;
  }
}
onMounted(() => { setTitle('Mass message'); void load(); });

// The form as posted: every field, events and drop as lists, and the button's step.
async function submit(e: SubmitEvent): Promise<void> {
  const el = e.target as HTMLFormElement;
  if (busy.value) return;
  const by = e.submitter as HTMLButtonElement | null;
  const body: Record<string, unknown> = { events: [], drop: [] };
  for (const [k, v] of new FormData(el, by && by.name ? by : undefined).entries()) {
    if (typeof v !== 'string') continue;
    if (k === 'events' || k === 'drop') (body[k] as string[]).push(v); else body[k] = v;
  }
  busy.value = true;
  if (by) by.classList.add('btn-loading');
  try {
    const r = await api('/api/tools/mass', { method: 'POST', body });
    const moved = r.step !== d.value.step;
    d.value = r;
    if (moved || r.error) window.scrollTo({ top: 0 });
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) { location.assign('/login'); return; }
    if (err instanceof ApiError) { failed.value = { status: err.status, message: err.message }; return; }
    throw err;
  } finally {
    busy.value = false;
    if (by) by.classList.remove('btn-loading');
  }
}
function fresh(): void { d.value = null; void load(); window.scrollTo({ top: 0 }); }
</script>

<template>
<ErrorPage v-if="failed" :status="failed.status" :message="failed.message" />
<div v-else-if="d" ref="root" class="page-body"><div class="container-xl">
  <div class="d-flex align-items-center gap-2 mb-3"><h2 class="m-0"><i class="ti ti-speakerphone me-1"></i>{{ t('Mass message') }}</h2><span class="badge bg-purple-lt">{{ t('Beta') }}</span></div>
  <div v-if="errorText" class="alert alert-danger">{{ errorText }}</div>
  <form :key="d.step" method="post" action="/tools/mass" class="z-mass-form" data-no-busy @submit.prevent="submit">
    <template v-for="[k, v] in carry" :key="k"><input type="hidden" :name="k" :value="v"></template>
    <template v-if="d.step !== 'compose'"><input v-for="v in evOn" :key="'e' + v" type="hidden" name="events" :value="v"></template>

    <div v-if="d.step === 'compose'" class="row g-3">
      <div class="col-lg-5">
        <div class="card">
          <div class="card-header"><h3 class="card-title"><i class="ti ti-users me-2"></i>{{ t('To') }}</h3></div>
          <div class="z-src-list">
            <details v-if="d.events.length" class="z-src" :open="open.events">
              <summary><span class="z-src-ico"><i class="ti ti-calendar-event"></i></span><span class="z-src-name">{{ t('From your events') }}</span><b v-if="evOn.length">{{ num(evOn.length) }}</b><i class="ti ti-chevron-down z-src-caret"></i></summary>
              <div class="z-src-body">
                <select class="form-select form-select-sm mb-2" name="audience" :aria-label="t('To')"><option v-for="(label, k) in d.audiences" :key="k" :value="k" :selected="form.audience === k">{{ t(label) }}</option></select>
                <div class="z-mass-events"><label v-for="e in d.events" :key="e.id" class="form-check m-0"><input class="form-check-input" type="checkbox" name="events" :value="e.id" :checked="evOn.includes(String(e.id))"><span class="form-check-label">{{ e.title }}</span></label></div>
              </div>
            </details>
            <details class="z-src" :open="open.names">
              <summary><span class="z-src-ico"><i class="ti ti-list"></i></span><span class="z-src-name">{{ t('These people') }}</span><i class="ti ti-chevron-down z-src-caret"></i></summary>
              <div class="z-src-body"><textarea class="form-control" name="names" rows="4" :placeholder="t('One username per line')" :aria-label="t('These people')" :value="form.names || ''"></textarea></div>
            </details>
            <details class="z-src" :open="open.active">
              <summary><span class="z-src-ico"><i class="ti ti-activity"></i></span><span class="z-src-name">{{ t('Active editors of a wiki (no bots)') }}</span><i class="ti ti-chevron-down z-src-caret"></i></summary>
              <div class="z-src-body z-src-row">
                <input class="form-control" name="activeWiki" :value="form.activeWiki || ''" :placeholder="t('Wiki, e.g. bnwiki')" :aria-label="t('Wiki')">
                <select class="form-select" name="activeDays" :aria-label="t('Period')"><option v-for="[v, l] in PERIODS" :key="v" :value="v" :selected="String(form.activeDays || '365') === v">{{ t(l) }}</option></select>
                <div class="input-group"><span class="input-group-text">{{ t('at least') }}</span><input class="form-control" type="number" min="1" name="activeMin" :value="form.activeMin || 10" :aria-label="t('edits')"><span class="input-group-text">{{ t('edits') }}</span></div>
              </div>
            </details>
            <details class="z-src" :open="open.page">
              <summary><span class="z-src-ico"><i class="ti ti-file-text"></i></span><span class="z-src-name">{{ t('Everyone linked on a wiki page') }}</span><i class="ti ti-chevron-down z-src-caret"></i></summary>
              <div class="z-src-body z-src-row">
                <input class="form-control" name="pageWiki" :value="form.pageWiki || ''" :placeholder="t('Wiki, e.g. bnwiki')" :aria-label="t('Wiki')">
                <input class="form-control z-src-grow" name="pageTitle" :value="form.pageTitle || ''" :placeholder="t('Page, e.g. a sign-up page')" :aria-label="t('Page')">
              </div>
            </details>
            <details class="z-src" :open="open.quarry">
              <summary><span class="z-src-ico"><i class="ti ti-sql"></i></span><span class="z-src-name">{{ t('From a Quarry query') }}</span><i class="ti ti-chevron-down z-src-caret"></i></summary>
              <div class="z-src-body">
                <div class="z-src-row">
                  <input class="form-control z-src-grow" name="quarry" :value="form.quarry || ''" placeholder="https://quarry.wmcloud.org/query/12345" :aria-label="t('From a Quarry query')">
                  <input class="form-control" name="quarryColumn" :value="form.quarryColumn || ''" :placeholder="t('Column (optional)')" :aria-label="t('Column')">
                </div>
                <div class="form-hint">{{ t('Uses the latest result.') }}</div>
              </div>
            </details>
            <details class="z-src z-src-minus" :open="open.exclude">
              <summary><span class="z-src-ico"><i class="ti ti-user-minus"></i></span><span class="z-src-name">{{ t('Leave out') }}</span><i class="ti ti-chevron-down z-src-caret"></i></summary>
              <div class="z-src-body"><textarea class="form-control" name="exclude" rows="2" :placeholder="t('One username per line')" :aria-label="t('Leave out')" :value="form.exclude || ''"></textarea></div>
            </details>
          </div>
          <div class="card-footer d-flex justify-content-end"><button class="btn btn-primary" type="submit" name="step" value="people" formnovalidate>{{ t('Next') }}<i class="ti ti-arrow-right ms-1"></i></button></div>
        </div>
      </div>
      <!-- Right: who it will reach (gathered from the sources; ticks join "Leave out") above, the message below;
           one of the two open at a time. -->
      <div class="col-lg-7">
        <div class="card z-mass-right">
          <details name="z-mass-right" class="z-src" :open="!!d.people">
            <summary><span class="z-src-ico"><i class="ti ti-users"></i></span><span class="z-src-name">{{ t('Recipients') }}</span><b v-if="d.people">{{ num(d.people.length) }}</b><i class="ti ti-chevron-down z-src-caret"></i></summary>
            <template v-if="d.people">
              <div class="z-mass-who-head"><span class="small text-secondary">{{ t('Tick to leave out') }}</span></div>
              <div class="z-mass-plist"><label v-for="u in d.people" :key="u.username" class="z-mass-person"><input class="form-check-input" type="checkbox" name="drop" :value="u.username"><span class="text-truncate">{{ u.username }}</span><span v-if="!u.onZury" class="badge bg-secondary-lt">{{ t('wiki only') }}</span></label></div>
              <div v-if="d.left.length" class="small text-secondary px-3 pb-2"><i class="ti ti-user-off me-1"></i>{{ t('Left out: automated tools/bots') }}: {{ d.left.map((u: any) => u.username).join(', ') }}</div>
              <div class="card-footer d-flex justify-content-end"><button class="btn btn-primary" type="button" data-open-details="#z-mass-msg">{{ t('Next') }}<i class="ti ti-arrow-right ms-1"></i></button></div>
            </template>
            <div v-else class="card-body text-secondary"><i class="ti ti-arrow-left me-1"></i>{{ t('Choose who on the left, then Next.') }}</div>
          </details>
          <details id="z-mass-msg" name="z-mass-right" class="z-src" :open="!d.people">
            <summary><span class="z-src-ico"><i class="ti ti-pencil"></i></span><span class="z-src-name">{{ t('Message') }}</span><i class="ti ti-chevron-down z-src-caret"></i></summary>
            <div class="card-body">
              <div class="z-mways">
                <label v-for="(label, k) in d.methods" :key="k" class="z-mway" :class="{ 'is-risk': note(String(k))[3] === 'red' }"><input type="radio" name="method" :value="k" :checked="form.method === k">
                  <i class="ti" :class="'ti-' + note(String(k))[0]"></i><span><b>{{ t(label) }}</b><template v-if="note(String(k))[2]"> <span class="badge" :class="`bg-${note(String(k))[3]}-lt`">{{ t(note(String(k))[2]) }}</span></template><small>{{ t(note(String(k))[1]) }}</small></span></label>
              </div>
              <div class="z-mass-line mt-3">
                <input class="form-control z-mass-wiki" name="wiki" :value="form.wiki" :aria-label="t('Wiki')" :title="t('Wiki')">
                <input class="form-control" name="subject" maxlength="200" :value="form.subject || ''" :placeholder="t('Subject')" :aria-label="t('Subject')" required>
              </div>
              <textarea class="form-control mt-2" name="body" rows="9" maxlength="10000" :placeholder="t('Message')" :aria-label="t('Message')" required :value="form.body || ''"></textarea>
              <div v-if="!d.hasToken" class="text-warning small mt-2"><i class="ti ti-alert-triangle me-1"></i>{{ t('Log in again with Wikimedia to send on the wiki.') }}</div>
            </div>
            <div class="card-footer d-flex justify-content-end"><button class="btn btn-primary" type="submit" name="step" value="preview"><i class="ti ti-eye me-1"></i>{{ t('Preview') }}</button></div>
          </details>
        </div>
      </div>
    </div>

    <div v-else-if="d.step === 'preview'" class="card">
      <div class="card-header"><h3 class="card-title"><i class="ti ti-eye me-2"></i>{{ t('Check before sending') }}</h3></div>
      <div class="card-body">
        <div class="z-mass-sum">
          <div><small><i class="ti ti-users me-1"></i>{{ t('To') }}</small><b>{{ t('{n} people', { n: num(d.people.length) }) }}</b></div>
          <div><small><i class="ti ti-send me-1"></i>{{ t('Send as') }}</small><b>{{ methodLabel }}</b></div>
          <div v-if="form.method !== 'bell'"><small><i class="ti ti-world me-1"></i>{{ t('Wiki') }}</small><b>{{ form.wiki }}</b></div>
        </div>
        <div v-if="['talk', 'email'].includes(form.method)" class="alert alert-danger py-2"><i class="ti ti-alert-triangle me-1"></i>{{ t('{n} messages from your account', { n: num(d.people.length) }) }}</div>
        <div v-if="form.method === 'bell' && d.notOnZury" class="alert alert-warning py-2"><i class="ti ti-info-circle me-1"></i>{{ t('{n} people not on Zury will not get it', { n: num(d.notOnZury) }) }}</div>
        <div class="z-mass-preview-box">
          <div class="fw-bold mb-2">{{ form.subject }}</div>
          <div v-if="d.preview && d.preview.html" class="z-mass-preview" v-html="d.preview.html"></div>
          <div v-else style="white-space: pre-line">{{ d.preview ? d.preview.text : form.body }}</div>
        </div>
      </div>
      <details class="z-src" open>
        <summary><span class="z-src-ico"><i class="ti ti-users"></i></span><span class="z-src-name">{{ t('{n} people', { n: num(d.people.length) }) }}</span><span class="small text-secondary">{{ t('Tick to leave out') }}</span><i class="ti ti-chevron-down z-src-caret"></i></summary>
        <div class="z-mass-plist"><label v-for="u in d.people" :key="u.username" class="z-mass-person"><input class="form-check-input" type="checkbox" name="drop" :value="u.username"><span class="text-truncate">{{ u.username }}</span><span v-if="!u.onZury" class="badge bg-secondary-lt">{{ t('wiki only') }}</span></label></div>
      </details>
      <details v-if="d.left.length" class="z-src"><summary><span class="z-src-ico" style="background:var(--z-hover);color:var(--z-fg-muted)"><i class="ti ti-user-off"></i></span><span class="z-src-name">{{ t('Left out: automated tools/bots') }}</span><b>{{ num(d.left.length) }}</b><i class="ti ti-chevron-down z-src-caret"></i></summary>
        <div class="z-mass-plist"><div v-for="u in d.left" :key="u.username" class="z-mass-person"><span class="text-truncate">{{ u.username }}</span><span class="badge bg-secondary-lt">{{ t(u.why) }}</span></div></div></details>
      <div class="card-footer z-mass-nav">
        <button class="btn" type="submit" name="step" value="compose" formnovalidate><i class="ti ti-arrow-left me-1"></i>{{ t('Back') }}</button>
        <button class="btn btn-primary" type="submit" name="step" value="send" :data-confirm="t('Send this message to everyone listed?')"><i class="ti ti-send me-1"></i>{{ t('Send to {n} people', { n: num(d.people.length) }) }}</button>
      </div>
    </div>

    <div v-else-if="d.step === 'status'" class="card"><div class="card-body text-center py-5">
      <template v-if="d.result && d.result.list">
        <i class="ti ti-alert-triangle text-warning" style="font-size: 3rem"></i>
        <h3 class="mt-2">{{ t('Not sent: the wiki refused the MassMessage bot') }}</h3>
        <p v-if="d.result.list.why" class="small text-danger mb-1">{{ d.result.list.why }}</p>
        <p class="small text-secondary">{{ t('The list of {n} people is on {page}. Someone with the massmessage-sender right can send it.', { n: num(d.result.list.people), page: d.result.list.title }) }} <a :href="d.result.list.pageUrl" target="_blank" rel="noopener"><i class="ti ti-external-link"></i></a></p>
        <a class="btn btn-primary" :href="d.result.list.sendUrl" target="_blank" rel="noopener"><i class="ti ti-send me-1"></i>{{ t('Send with Special:MassMessage') }}</a>
      </template>
      <template v-else-if="d.result">
        <i class="ti" :class="d.result.failed.length ? 'ti-alert-triangle text-warning' : 'ti-circle-check text-green'" style="font-size: 3rem"></i>
        <h3 class="mt-2">{{ d.result.bot ? t('The MassMessage bot is delivering to {n} people', { n: num(d.result.sent) }) : tn('Sent to {n} person.', 'Sent to {n} people.', d.result.sent) }}</h3>
        <div v-if="d.result.failed.length" class="text-start mx-auto" style="max-width: 32rem"><div class="fw-bold mb-1">{{ t('Not sent to:') }}</div><ul><li v-for="f in d.result.failed" :key="f.username">{{ f.username }} — {{ f.error }}</li></ul></div>
      </template>
      <div class="mt-3"><a class="btn" href="/tools/mass" @click.prevent="fresh"><i class="ti ti-plus me-1"></i>{{ t('New mass message') }}</a></div>
    </div></div>
  </form>
</div></div>
</template>
