<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { useRouter } from 'vue-router';
import { shell } from '@/lib/shell';
import { api } from '@/lib/api';
import { useNav } from '@/lib/nav';

type Item = { key: string; label: string; to: string; icon: string; sub?: string };
const { t } = useNav();
const router = useRouter();
const q = ref('');
const open = ref(false);
const at = ref(-1);
const events = ref<{ title: string; path: string; results: boolean }[]>([]);

const ACTIONS: { label: string; to: string; icon: string; user?: boolean; words: string }[] = [
  { label: 'New event', to: '/create/event', icon: 'circle-plus', user: true, words: 'new create event start organise' },
  { label: 'New series', to: '/create/series', icon: 'stack-push', user: true, words: 'new create series' },
  { label: 'Import an event', to: '/create/import', icon: 'file-import', user: true, words: 'import fountain feather campwiz' },
  { label: 'My reviews waiting', to: '/review', icon: 'checks', user: true, words: 'review reviews jury waiting pending' },
  { label: 'Dashboard', to: '/dashboard', icon: 'layout-dashboard', user: true, words: 'dashboard my entries progress' },
  { label: 'Notifications', to: '/notifications', icon: 'bell', user: true, words: 'notifications alerts bell' },
  { label: 'Settings', to: '/user/settings', icon: 'settings', user: true, words: 'settings preferences account language' },
  { label: 'Active events', to: '/events/active', icon: 'calendar-event', words: 'events active running now' },
  { label: 'Organizers', to: '/organizers', icon: 'building-community', words: 'organizers organisations groups' },
  { label: 'Certificates', to: '/tools/certificates', icon: 'certificate', words: 'certificates certificate tool' },
  { label: 'Tracking', to: '/tools/tracking', icon: 'radar', words: 'tracking track fountain feather' },
];

const fold = (s: string) => s.toLocaleLowerCase().normalize('NFKC');
const items = computed<Item[]>(() => {
  const s = fold(q.value.trim());
  if (!s) return [];
  const acts = ACTIONS.filter((a) => (!a.user || shell.user) && (fold(a.words).includes(s) || fold(t(a.label)).includes(s) || s.split(/\s+/).every((w) => fold(a.words + ' ' + t(a.label)).includes(w))))
    .slice(0, 4).map((a) => ({ key: a.to, label: t(a.label), to: a.to, icon: a.icon }));
  const evs: Item[] = [];
  for (const e of events.value) {
    evs.push({ key: e.path, label: e.title, to: `/${e.path}`, icon: 'calendar' });
    if (e.results) evs.push({ key: `${e.path}/results`, label: e.title, sub: t('Results'), to: `/${e.path}/results`, icon: 'trophy' });
  }
  return [...acts, ...evs.slice(0, 8)];
});

let timer = 0;
let seq = 0;
watch(q, (v) => {
  at.value = -1;
  window.clearTimeout(timer);
  const s = v.trim();
  if (s.length < 2) { events.value = []; return; }
  timer = window.setTimeout(async () => {
    const my = ++seq;
    try {
      const r = await api<{ events: { title: string; path: string; results: boolean }[] }>(`/api/tools/suggest?q=${encodeURIComponent(s)}`);
      if (my === seq) events.value = r.events;
    } catch { if (my === seq) events.value = []; }
  }, 180);
});

function go(i: Item) { open.value = false; q.value = ''; void router.push(i.to); }
function key(e: KeyboardEvent) {
  const n = items.value.length;
  if (e.key === 'Escape') { open.value = false; return; }
  if (!n) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); open.value = true; at.value = (at.value + 1) % n; }
  else if (e.key === 'ArrowUp') { e.preventDefault(); at.value = (at.value - 1 + n) % n; }
  else if (e.key === 'Enter' && at.value >= 0 && open.value) { e.preventDefault(); go(items.value[at.value]); }
}
function leave() { window.setTimeout(() => { open.value = false; }, 150); }
</script>

<template>
  <input v-model="q" type="search" name="q" autocomplete="off" role="combobox" :aria-expanded="open && items.length > 0" aria-controls="z-suggest" :aria-activedescendant="at >= 0 ? `z-sg-${at}` : undefined" :placeholder="t('Search events…')" :aria-label="t('Search events')" data-hotkey="/" @focus="open = true" @input="open = true" @blur="leave" @keydown="key">
  <kbd>/</kbd>
  <ul v-show="open && items.length" id="z-suggest" class="z-suggest" role="listbox">
    <li v-for="(i, n) in items" :id="`z-sg-${n}`" :key="i.key" role="option" :aria-selected="n === at" :class="{ 'is-on': n === at }" @mousedown.prevent="go(i)" @mouseenter="at = n">
      <i :class="`ti ti-${i.icon}`"></i><span class="z-suggest-l">{{ i.label }}</span><span v-if="i.sub" class="z-suggest-s">{{ i.sub }}</span>
    </li>
  </ul>
</template>
