<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, shallowRef, computed, nextTick, onMounted, onBeforeUnmount } from 'vue';
import { useRouter, onBeforeRouteLeave } from 'vue-router';
import { readDraft, dropDraft, watchDraft, fill } from '@/lib/draft';
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import { th, escapeHtml } from '@/lib/html';
import { configFormHtml, databasePane } from '@/components/event/orgConfigForm';
import { initEventFormPage } from '@/components/event/orgFormScripts';
import { sendForm, msgText, type Reply } from '@/components/event/orgPost';
import { inheritValueText } from '@/components/event/inheritValue';
import { initWikiAdd, addWikis, removeWiki } from '@/components/event/orgWikis';
import EvHistory from '@/components/event/EvHistory.vue';

type Any = any;
const props = defineProps<{ event: Record<string, Any> }>();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);

const d = shallowRef<Any | null>(null);
const gen = ref(0);
const failed = ref('');
const box = ref<HTMLElement | null>(null);
const base = computed(() => props.event.base as string);
const eventBase = computed(() => props.event.eventBase as string);
const scopeQ = computed(() => (props.event.wikiScope ? `?scope=${encodeURIComponent(props.event.wikiScope.code)}` : ''));
const can = (p: string) => !!(d.value && d.value.can && d.value.can[p]);

const wikiLabel = (db: string) => { const w = (d.value && d.value.wikiNames && d.value.wikiNames[db]) || { name: db, localName: '' }; return `<span title="${escapeHtml(db)}">${escapeHtml(w.name)}</span>${w.localName ? ` <span class="text-secondary">${escapeHtml(w.localName)}</span>` : ''}`; };
const wikiName = (db: string) => { const w = d.value && d.value.wikiNames && d.value.wikiNames[db]; return w ? w.name || db : db; };
const show = (v: unknown) => inheritValueText(v, t);
const lockedKeys = computed(() => JSON.stringify(((d.value && d.value.inherited) || []).filter((i: Any) => i.mode === 'locked').flatMap((i: Any) => i.fields || [i.key])));
const inheritedList = computed(() => [...((d.value && d.value.inherited) || [])].sort((a: Any, b: Any) => Number(!!b.pending) - Number(!!a.pending)));
const pendingCount = computed(() => inheritedList.value.filter((i: Any) => i.pending).length);

const formHtml = computed(() => (d.value ? configFormHtml({ d: d.value, base: base.value, eventBase: eventBase.value, action: `${base.value}/config`, submitLabel: 'Save settings' }) : ''));
const dbOnly = computed(() => (d.value && !can('editEvent') ? databasePane(d.value, base.value, eventBase.value) : ''));

const draftKey = computed(() => `config:${props.event.contest.id}:${props.event.wikiScope ? props.event.wikiScope.code : ''}`);
const draft = ref<{ at: number } | null>(null);
const dirty = ref(false);
let unwatch: (() => void) | null = null;
const mainForm = () => (box.value ? box.value.querySelector<HTMLFormElement>('form[data-event-form]') : null);
function track() {
  if (unwatch) unwatch();
  unwatch = null;
  dirty.value = false;
  const f = mainForm();
  if (!f) return;
  const old = readDraft(draftKey.value);
  draft.value = old ? { at: old.at } : null;
  unwatch = watchDraft(f, draftKey.value, (x) => { dirty.value = x; if (x) draft.value = null; });
}
function restoreDraft() { const old = readDraft(draftKey.value); const f = mainForm(); if (old && f) fill(f, old.v); draft.value = null; }
function discardDraft() { dropDraft(draftKey.value); draft.value = null; }
onBeforeRouteLeave(() => (dirty.value ? window.confirm(t('You have changes that are not saved. Leave this page?')) : true));
onBeforeUnmount(() => { if (unwatch) unwatch(); });

const inEvent = (): string[] => ((d.value && d.value.allWikis) || []).map((w: Any) => w.wiki);

async function load() {
  try {
    d.value = await api(`/api/events/${props.event.contest.id}/org/config${scopeQ.value}`);
    gen.value += 1;
    await nextTick();
    if (box.value) { initEventFormPage(box.value); initWikiAdd(box.value, inEvent()); track(); }
  } catch (e) {
    failed.value = e instanceof ApiError ? e.message : 'Could not load.';
  }
}

async function after(r: Reply & { page?: Any; notes?: Any[] }) {
  if (r.page) {
    d.value = r.page;
    gen.value += 1;
    await nextTick();
    if (box.value) { initEventFormPage(box.value); initWikiAdd(box.value, inEvent()); track(); }
    draft.value = null;
    return;
  }
  if (r.notes && r.notes.length) {
    const worst = r.notes.find((n: Any) => n.kind === 'danger') || r.notes.find((n: Any) => n.kind === 'warning');
    const texts = r.notes.filter((n: Any) => !worst || n.kind === worst.kind).map((n: Any) => {
      const params = { ...(n.params || {}) };
      if (Array.isArray(params.list) && (n.translate || []).includes('list')) params.list = params.list.map((x: string) => t(x)).join(', ');
      return msgText({ text: n.text, params });
    });
    say(worst ? (worst.kind === 'danger' ? 'error' : 'warn') : 'success', texts.join(' '));
  }
  if (r.ok !== false) { dropDraft(draftKey.value); dirty.value = false; await load(); }
}

async function onSubmit(e: Event) {
  const form = e.target as HTMLFormElement;
  if (!(form instanceof HTMLFormElement) || e.defaultPrevented) return;
  e.preventDefault();
  const by = (e as SubmitEvent).submitter as HTMLElement | null;
  if (form.hasAttribute('data-move-start')) {
    const target = (form.querySelector('[name="target"]') as HTMLSelectElement).value;
    if (target) router.push(`${base.value}/move?target=${encodeURIComponent(target)}`);
    return;
  }
  const action = (by && by.getAttribute('formaction')) || form.getAttribute('action') || '';
  if (form.hasAttribute('data-wikis-add')) { if (await addWikis(props.event as Any, form, wikiName)) await load(); return; }
  const rm = /\/wikis\/(\d+)\/remove$/.exec(action);
  if (rm) { if (await removeWiki(props.event as Any, form, rm[1], wikiName)) await load(); return; }
  if (action !== form.getAttribute('action')) form.setAttribute('action', action);
  await sendForm(props.event as Any, form, by, after);
}

onMounted(() => { setTitle(`Configuration — ${props.event.contest.title}`); void load(); });
</script>

<template>
  <div class="page-body"><div class="container-xl" ref="box" @submit="onSubmit">
    <div v-if="failed" class="alert alert-danger">{{ t(failed) }}</div>
    <template v-if="d">
      <div v-if="d.todo" class="card mb-3 z-todo">
        <div class="card-body d-flex flex-wrap align-items-center gap-3">
          <div class="me-auto">
            <div class="fw-bold"><i :class="`ti ti-${d.todo.length ? 'list-check' : 'circle-check'} me-1 text-${d.todo.length ? 'orange' : 'green'}`"></i>{{ d.todo.length ? t('Before publishing') : t('Ready to publish') }}</div>
            <ul v-if="d.todo.length" class="z-todo-list"><li v-for="[label, pane] in d.todo" :key="label"><a :href="`#step-${pane}`" :data-open-step="pane">{{ t(label) }}</a></li></ul>
          </div>
        </div>
      </div>

      <div v-if="d.wikiMode && can('editEvent')" class="alert alert-info d-flex align-items-center">
        <div class="flex-fill"><span v-html="th(t, 'Settings for {wiki}. Anything you change here applies to this wiki only; everything else follows the event.', { wiki: '<strong>' + wikiLabel(d.wikiScope.wiki) + '</strong>' })"></span> <span v-if="d.overridden.length" class="badge bg-orange-lt ms-1">{{ t('{n} own', { n: d.overridden.length }) }}</span></div>
        <form v-if="d.overridden.length" method="post" :action="`${base}/config`" class="ms-3">
          <input type="hidden" name="_csrf" :value="shell.csrfToken">
          <input type="hidden" name="reset" value="1">
          <button class="btn btn-sm btn-outline-secondary" type="submit">{{ t('Follow the event again') }}</button>
        </form>
      </div>

      <div v-if="d.inherited.length" class="card mb-3" id="inherited" :data-locked-settings="lockedKeys">
        <div class="card-header"><h3 class="card-title"><i class="ti ti-hierarchy-2 me-2"></i>{{ t('From the series') }}</h3><span v-if="pendingCount" class="badge bg-orange-lt ms-2"><i class="ti ti-refresh me-1"></i>{{ t('{n} updates', { n: pendingCount }) }}</span></div>
        <div class="list-group list-group-flush">
          <div v-for="i in inheritedList" :key="i.key" class="list-group-item"><div class="row align-items-center g-2">
            <div class="col-12 col-sm"><span class="fw-medium">{{ t(i.label) }}</span>: {{ show(i.following && !i.pending ? i.value : i.own) }}
              <div class="text-secondary small">
                <template v-if="i.mode === 'locked'"><i class="ti ti-lock me-1"></i>{{ t('Locked by {name}; it cannot be changed here.', { name: i.name }) }}</template>
                <template v-else-if="i.pending"><i class="ti ti-refresh me-1 text-orange"></i>{{ t('{name} changed it: {from} → {to}', { name: i.name, from: show(i.own), to: show(i.value) }) }}</template>
                <template v-else-if="i.mode === 'optional'">{{ t('{name} suggests {value}.', { name: i.name, value: show(i.value) }) }}</template>
                <template v-else-if="i.following">{{ t('Default from {name}.', { name: i.name }) }}</template>
                <template v-else>{{ t('This event’s own value; the default from {name} is {value}.', { name: i.name, value: show(i.value) }) }}</template>
              </div></div>
            <div v-if="i.pending && can('editEvent')" class="col-auto d-flex gap-2">
              <form method="post" :action="`${eventBase}/config/follow`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="key" :value="i.key"><button class="btn btn-sm btn-primary" type="submit"><i class="ti ti-check me-1"></i>{{ t('Take it') }}</button></form>
              <form method="post" :action="`${eventBase}/config/keep`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="key" :value="i.key"><button class="btn btn-sm" type="submit"><i class="ti ti-x me-1"></i>{{ t('Keep mine') }}</button></form>
            </div>
            <div v-if="i.mode !== 'locked' && !i.following && can('editEvent') && JSON.stringify(i.own) !== JSON.stringify(i.value)" class="col-auto"><form method="post" :action="`${eventBase}/config/follow`"><input type="hidden" name="_csrf" :value="shell.csrfToken"><input type="hidden" name="key" :value="i.key"><button class="btn btn-sm" type="submit">{{ t(i.mode === 'optional' ? 'Use it' : 'Use the default') }}</button></form></div>
          </div></div>
        </div>
      </div>

      <div v-if="draft && can('editEvent')" class="alert alert-warning d-flex flex-wrap align-items-center gap-2 z-draft-bar"><i class="ti ti-device-floppy"></i><span class="me-auto">{{ t('Changes from {when} were not saved.', { when: text.formatDateTime(new Date(draft.at)) }) }}</span><button class="btn btn-sm btn-warning" type="button" @click="restoreDraft">{{ t('Bring them back') }}</button><button class="btn btn-sm" type="button" @click="discardDraft">{{ t('Discard') }}</button></div>
      <div v-if="can('editEvent')" :key="`f${gen}`" v-html="formHtml"></div>
      <div v-else :key="`db${gen}`" v-html="dbOnly"></div>
      <EvHistory v-if="d.canHistory" :event-id="props.event.contest.id" :scope="props.event.wikiScope ? props.event.wikiScope.code : ''" />
    </template>
  </div>
  </div>
</template>
