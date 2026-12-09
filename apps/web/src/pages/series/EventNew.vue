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
async function drawn() {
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
}
onBeforeUnmount(() => watcher?.disconnect());

async function load() {
  if (!shell.user) { void toLogin(); return; }
  if (!allowed.value) return;
  setTitle(`${t('Create an event')} — Zury`);
  try {
    const q = new URLSearchParams(route.query as Record<string, string>);
    const r = await api<any>(props.event ? `/api/events/${props.event.contest.id}/clone-form?${q}` : `/api/create-event?${q}`);
    if (r.redirect) { await router.replace(r.redirect); return; }
    d.value = r;
    page.value = r.page;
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
