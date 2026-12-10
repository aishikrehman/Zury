<!-- A new event (/create/event, or <event>/clone): first a card per kind of event, then that
     kind's settings form step by step (components/event/orgConfigForm.ts, creating), ending on a review of what was
     filled in. The form goes to the API; problems come back marked on it, a new draft opens at its settings. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, shallowRef, computed, watch, nextTick, onBeforeUnmount } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api, ApiError } from '@/lib/api';
import { shell, can } from '@/lib/shell';
import { setTitle } from '@/lib/title';
import { say } from '@/lib/toast';
import { postTo } from '@/pages/admin/kit';
import { toLogin } from '@/pages/home/signIn';
import { configFormHtml } from '@/components/event/orgConfigForm';
import { initEventFormPage } from '@/components/event/orgFormScripts';
import NotFound from '@/pages/NotFound.vue';
import { t } from './srcKit';
import CreateTabs from './parts/CreateTabs.vue';
import CreateArt from './parts/CreateArt.vue';
import { buildReview } from './createReview';

// With an event: its copy (<event>/clone), the form filled from it.
const props = defineProps<{ event?: Record<string, any> }>();
const route = useRoute();
const router = useRouter();
const d = shallowRef<any | null>(null);
const page = shallowRef<any | null>(null);
const gen = ref(0);
const box = ref<HTMLElement | null>(null);
const missing = ref(false);
const allowed = computed(() => !!props.event || can('createEvent'));

// One card per kind, each with its own colour; kinds that don't fully work yet come last.
const CARDS = [
  { key: 'writing', icon: 'writing', color: 'var(--z-brand)', name: 'Writing contest', desc: 'Wikipedia, Wiktionary, Wikibooks or any text wiki; words or entries counted' },
  { key: 'data', icon: 'database', color: 'var(--z-red)', name: 'Data/Lexeme event', desc: 'Wikidata items and lexemes, many at a time' },
  { key: 'photo', icon: 'camera', color: 'var(--z-green)', name: 'Photo contest', desc: 'Photos on Commons, judged in rounds' },
  { key: 'audio', icon: 'microphone', color: 'var(--z-pink)', name: 'Audio edit-a-thon', desc: 'Recordings on Commons: pronunciations, spoken articles, songs' },
  { key: 'proofread', project: 'wikisource', icon: 'book', color: 'var(--z-teal)', name: 'Wikisource proofreading', desc: 'Proofread scanned pages for points' },
  { key: 'workshop', icon: 'presentation', color: 'var(--z-wait)', name: 'Sessions', desc: 'Registration and attendance, certificates' },
  { key: 'editathon', icon: 'edit', color: 'var(--z-fg-muted)', name: 'Edit-a-thon', desc: 'Edits counted over the dates', soon: true },
  { key: 'photowalk', icon: 'walk', color: 'var(--z-fg-muted)', name: 'Photowalk', desc: 'A walk with a meeting point', soon: true },
  { key: 'glam', icon: 'building-bank', color: 'var(--z-fg-muted)', name: 'Commons collections', desc: 'GLAM and scanning', soon: true },
  { key: 'training', icon: 'school', color: 'var(--z-fg-muted)', name: 'Training course', desc: 'Topics and levels', soon: true },
];
const cards = computed(() => CARDS.filter((c) => (d.value?.kinds || []).includes(c.key)));
const link = (c: { key: string; project?: string }) => {
  const keep = new URLSearchParams();
  for (const k of ['series', 'edition']) if (typeof route.query[k] === 'string') keep.set(k, route.query[k] as string);
  keep.set('type', c.key);
  if (c.project) keep.set('project', c.project);
  return `/create/event?${keep}`;
};

const formHtml = computed(() => (page.value ? configFormHtml({ d: page.value, base: '', eventBase: '', creating: true, action: '/events/create', submitLabel: 'Create draft' }) : ''));

// The review step is filled in each time it opens.
let watcher: MutationObserver | null = null;
async function drawn(step = 0) {
  gen.value += 1;
  await nextTick();
  if (!box.value) return;
  initEventFormPage(box.value);
  watcher?.disconnect();
  const pane = box.value.querySelector<HTMLElement>('#step-review');
  if (pane) {
    watcher = new MutationObserver(() => { if (!pane.classList.contains('d-none')) buildReview(box.value!); });
    watcher.observe(pane, { attributes: true, attributeFilter: ['class'] });
  }
  if (step) toStep(step);
  keepDraft();
}
onBeforeUnmount(() => { watcher?.disconnect(); flushDraft(); window.removeEventListener('pagehide', flushDraft); });

// ---- The unfinished event (api: /api/create-event/draft): saved a moment after each change and on each step,
// so it can be taken up later, here or on another device. Not for copies of an event.
const unfinished = ref<{ title: string; typeLabel: string; href: string } | null>(null);
const DRAFT_URL = '/api/create-event/draft';
let saveTimer: number | undefined;
let dirty = false;
let saving: Promise<unknown> = Promise.resolve();
const theForm = () => box.value?.querySelector<HTMLFormElement>('form[data-event-form]') || null;
const panesOf = (f: HTMLFormElement) => [...f.querySelectorAll<HTMLElement>('.wizard-pane')];
function draftBody(): Record<string, unknown> | null {
  const f = theForm();
  if (!f || !d.value?.type) return null;
  const fields: [string, string][] = [];
  for (const [k, v] of new FormData(f).entries()) if (typeof v === 'string' && k !== '_csrf') fields.push([k, v]);
  const q = route.query;
  const s = (k: string) => (typeof q[k] === 'string' ? (q[k] as string) : '');
  return { type: d.value.type, project: s('project'), series: s('series'), edition: s('edition'), step: Math.max(0, panesOf(f).findIndex((p) => !p.classList.contains('d-none'))), fields };
}
function saveDraft(): void {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const body = dirty ? draftBody() : null;
  if (!body) return;
  saving = saving.then(() => api(DRAFT_URL, { method: 'PUT', body }).catch(() => null));
}
// Leaving the page: what is waiting goes at once (and still arrives as the tab closes).
function flushDraft(): void {
  if (saveTimer === undefined) return;
  clearTimeout(saveTimer);
  saveTimer = undefined;
  const body = dirty ? draftBody() : null;
  if (body) void fetch(DRAFT_URL, { method: 'PUT', keepalive: true, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-csrf-token': shell.csrfToken || '' }, body: JSON.stringify(body) }).catch(() => null);
}
window.addEventListener('pagehide', flushDraft);
function keepDraft(): void {
  const f = theForm();
  if (props.event || !f) return;
  const later = (e: Event) => {
    if (e.isTrusted) { dirty = true; unfinished.value = null; }
    if (!dirty) return;
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(saveDraft, 1500);
  };
  f.addEventListener('input', later);
  f.addEventListener('change', later);
  f.addEventListener('click', (e) => {
    if ((e.target as Element).closest?.('[data-wizard-next], [data-wizard-back], [data-step-link]')) window.setTimeout(saveDraft, 0);
  });
}
// The step it was left on: forward one step at a time, as far as the filled fields allow.
function toStep(step: number): void {
  const f = theForm();
  const next = f?.querySelector<HTMLButtonElement>('[data-wizard-next]');
  if (!f || !next) return;
  const at = () => panesOf(f).findIndex((p) => !p.classList.contains('d-none'));
  for (let i = 0; i < step; i += 1) {
    const was = at();
    next.click();
    if (at() === was) break;
  }
}
async function askDraft(): Promise<void> {
  unfinished.value = null;
  if (props.event) return;
  const r = await fetch(DRAFT_URL, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  unfinished.value = r?.draft || null;
}
async function startNew(): Promise<void> {
  unfinished.value = null;
  await api(DRAFT_URL, { method: 'DELETE' }).catch(() => null);
}

async function load() {
  if (!shell.user) { void toLogin(); return; }
  if (!allowed.value) return;
  setTitle(`${t('Create an event')} — Zury`);
  clearTimeout(saveTimer);
  saveTimer = undefined;
  dirty = false;
  try {
    // ?draft=1: the unfinished event, as it was left (or a fresh form when there is none any more).
    if (!props.event && route.query.draft === '1') {
      unfinished.value = null;
      const r = await fetch(`${DRAFT_URL}/form`, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (r?.page) {
        d.value = r;
        page.value = r.page;
        await drawn(Number(r.step) || 0);
        return;
      }
    }
    const q = new URLSearchParams(route.query as Record<string, string>);
    q.delete('draft');
    const r = await api<any>(props.event ? `/api/events/${props.event.contest.id}/clone-form?${q}` : `/api/create-event?${q}`);
    if (r.redirect) { await router.replace(r.redirect); return; }
    d.value = r;
    page.value = r.page;
    if (route.query.draft !== '1') void askDraft();
    if (r.page) await drawn();
  } catch (e) {
    if (e instanceof ApiError && (e.status === 403 || e.status === 404)) missing.value = true;
  }
}
watch(() => route.fullPath, () => { void load(); }, { immediate: true });

const busy = ref(false);
async function onSubmit(e: Event) {
  const form = e.target as HTMLFormElement;
  if (!(form instanceof HTMLFormElement) || e.defaultPrevented || !form.hasAttribute('data-event-form')) return;
  e.preventDefault();
  if (busy.value) return;
  busy.value = true;
  // Nothing more is kept once the event is asked for (a save still on its way arrives first).
  clearTimeout(saveTimer);
  saveTimer = undefined;
  await saving;
  const params = new URLSearchParams();
  for (const [k, v] of new FormData(form).entries()) if (typeof v === 'string') params.append(k, v);
  const r: any = await postTo('/events/create', params);
  busy.value = false;
  if (r.page) {
    // Problems: the form again, as sent, with them marked.
    page.value = r.page;
    await drawn();
    box.value?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return;
  }
  if (r.ok === false) { say('error', typeof r.danger === 'string' ? t(r.danger) : t(r.danger?.text || 'Not saved.', r.danger?.params)); return; }
  const notes: any[] = r.notes || [];
  const texts = [r.success, ...notes].filter(Boolean).map((m: any) => (typeof m === 'string' ? t(m) : t(m.text, m.params || {})));
  say(notes.some((n) => n.kind === 'warning') ? 'warn' : 'success', texts.join(' '));
  if (typeof r.to === 'string') await router.push(r.to);
}
</script>

<template>
<NotFound v-if="shell.user && (!allowed || missing)" />
<div v-else-if="shell.user && d">
<CreateTabs kind="event" />
<div class="page-body z-create-body">
  <div class="container-xl" ref="box" @submit="onSubmit">
    <div v-if="unfinished" class="z-unfinished mb-3">
      <span class="z-unfinished-t"><i class="ti ti-file-pencil"></i><span>{{ unfinished.title || t(unfinished.typeLabel) }}</span></span>
      <span class="z-unfinished-acts">
        <RouterLink class="btn btn-primary btn-sm" :to="unfinished.href"><i class="ti ti-player-play me-1"></i>{{ t('Continue the unfinished event') }}</RouterLink>
        <button type="button" class="btn btn-sm" @click="startNew"><i class="ti ti-plus me-1"></i>{{ t('Start new') }}</button>
      </span>
    </div>
    <template v-if="!d.type">
      <div class="z-pick-cards">
        <template v-for="c in cards" :key="c.key">
          <div v-if="c.soon" class="z-pick-card is-soon" :style="`--g: ${c.color}`" aria-disabled="true">
            <span class="z-pick-icon"><i :class="`ti ti-${c.icon}`"></i></span>
            <span class="z-pick-name">{{ t(c.name) }}</span>
            <span class="z-pick-desc">{{ t(c.desc) }}</span>
            <span class="z-pick-soon" :title="t('Coming soon')" :aria-label="t('Coming soon')"><i class="ti ti-hourglass"></i></span>
          </div>
          <RouterLink v-else class="z-pick-card" :style="`--g: ${c.color}`" :to="link(c)">
            <span class="z-pick-icon"><i :class="`ti ti-${c.icon}`"></i></span>
            <span class="z-pick-name">{{ t(c.name) }}</span>
            <span class="z-pick-desc">{{ t(c.desc) }}</span>
            <span class="z-pick-go"><i class="ti ti-arrow-right"></i></span>
          </RouterLink>
        </template>
      </div>
      <CreateArt />
    </template>
    <template v-else-if="page">
      <div v-if="d.cloneOf" class="z-clone-note mb-3"><i class="ti ti-copy"></i><span>{{ t('A copy of') }} <RouterLink :to="d.cloneOf.href">{{ d.cloneOf.title }}</RouterLink> — {{ t('settings, dates and team; give it its own name and wiki.') }}</span></div>
      <div :key="gen" v-html="formHtml"></div>
    </template>
  </div>
</div>
</div>
</template>

<style scoped>
/* The unfinished event: one line (two on a phone), plain white. */
.z-unfinished { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem .75rem; padding: .625rem .875rem; background: #fff; border: 1px solid var(--tblr-border-color, #e6e7e9); border-radius: 8px; }
.z-unfinished-t { display: flex; align-items: center; gap: .5rem; min-width: 0; flex: 1 1 12rem; font-weight: 500; }
.z-unfinished-t > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.z-unfinished-acts { display: flex; flex-wrap: wrap; gap: .5rem; }
</style>
