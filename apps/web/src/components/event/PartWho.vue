<!-- The submit page's "whose entries" box: "For someone else" opens a name box; the event's
     own participants come first (from an empty box), then wiki usernames that start with what is typed.
     A name loads when it is picked from the list or the box is left (Enter too): the page hears `pick`. -->
<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { api } from '@/lib/api';
import { text } from '@/lib/shell';

const props = defineProps<{ me: string; initial: string; peopleUrl: string; userHost: string }>();
const emit = defineEmits<{ (e: 'who', name: string): void; (e: 'pick', name: string): void }>();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);

const other = ref(!!(props.initial && props.initial !== props.me));
const name = ref(other.value ? props.initial : '');
const box = ref<HTMLInputElement | null>(null);
// What the form sends: the name typed, when the box is on (an empty or switched-off box means oneself).
const who = computed(() => (other.value ? name.value.trim() : ''));
let lastWho = who.value;
// The page may fill the box itself (an article typed that someone else created): it opens with that name.
watch(() => props.initial, (v) => { if (v && v !== props.me && v !== name.value) { other.value = true; name.value = v; lastWho = v; } });
const whoChanged = () => { emit('who', who.value); const v = who.value; if (v === lastWho) return; lastWho = v; emit('pick', v); };

// Usernames that start with what is typed, in a list under the box; arrows and Enter to pick.
const ours = ref<[string, number][]>([]);
const wiki = ref<string[]>([]);
const open = ref(false);
const act = ref(-1);
let wt = 0;
let wn = 0;
let people: Promise<[string, number][]> | null = null;
const loadPeople = () => people || (people = props.peopleUrl ? api<{ people?: [string, number][] }>(props.peopleUrl).then((d) => d.people || []).catch(() => []) : Promise.resolve([]));
const fmtN = (n: number) => text.value.formatNumber(n);
const count = computed(() => ours.value.length + wiki.value.length);
function showW() {
  clearTimeout(wt);
  const q = name.value.trim().replace(/_/g, ' ');
  wt = window.setTimeout(async () => {
    const my = ++wn;
    const ql = q.toLowerCase();
    const all = await loadPeople();
    const mine = (q ? [...all.filter(([u]) => u.toLowerCase().startsWith(ql)), ...all.filter(([u]) => !u.toLowerCase().startsWith(ql) && u.toLowerCase().includes(ql))] : all).slice(0, q ? 8 : 300);
    let found: string[] = [];
    if (q && props.userHost && mine.length < 8) {
      const pre = q.charAt(0).toUpperCase() + q.slice(1);
      const r = await fetch(`https://${props.userHost}/w/api.php?action=query&list=allusers&auprefix=${encodeURIComponent(pre)}&aulimit=8&format=json&origin=*`).then((x) => x.json()).catch(() => null);
      const seen = new Set(mine.map(([u]) => u));
      found = ((r && r.query && r.query.allusers) || []).map((u: { name: string }) => u.name).filter((u: string) => !seen.has(u)).slice(0, 8 - mine.length);
    }
    if (my !== wn) return;
    ours.value = mine;
    wiki.value = found;
    open.value = !!(mine.length + found.length) && document.activeElement === box.value;
    act.value = -1;
  }, q ? 200 : 0);
}
const hideW = () => { open.value = false; act.value = -1; };
const blurW = () => { setTimeout(hideW, 100); };
const pick = (u: string) => { name.value = u; hideW(); whoChanged(); };
function onKey(e: KeyboardEvent) {
  const n = open.value ? count.value : 0;
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) { e.preventDefault(); act.value = (act.value + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; return; }
  if (e.key === 'Escape') { hideW(); return; }
  if (e.key === 'Enter') {
    e.preventDefault();
    const all = [...ours.value.map(([u]) => u), ...wiki.value];
    if (act.value >= 0 && all[act.value]) pick(all[act.value]); else { hideW(); whoChanged(); }
  }
}
// "For someone else": on opens the name box for a username; off goes back to one's own entries.
function toggle() {
  other.value = !other.value;
  emit('who', who.value);
  if (other.value) { setTimeout(() => box.value?.focus()); return; }
  name.value = '';
  if (lastWho) { lastWho = ''; emit('pick', ''); }
}
</script>

<template><button type="button" :class="['z-who-other', { 'is-on': other }]" data-who-other :aria-pressed="other" :title="t('For someone else')" @click="toggle"><i class="ti ti-users"></i><span>{{ t('For someone else') }}</span></button><label class="z-who-field"><i class="ti ti-user-share" aria-hidden="true"></i><input ref="box" v-model="name" class="form-control form-control-sm" name="participant" data-behalf-name autocomplete="off" spellcheck="false" :disabled="!other" :placeholder="other ? t('Username') : me" :aria-label="t('Participant')" @focus="showW" @input="showW(); emit('who', who)" @blur="blurW" @change="whoChanged" @keydown="onKey"><div class="z-suggest-list list-group" data-who-list :hidden="!open" @mousedown.prevent><button v-for="([u, n], i) in ours" :key="'o' + u" type="button" :class="['list-group-item list-group-item-action z-who-ours', { active: i === act }]" :data-name="u" @mousedown.prevent="pick(u)"><i class="ti ti-user-check"></i><span class="text-truncate">{{ u }}</span><span v-if="n" class="z-who-n">{{ fmtN(n) }}</span></button><button v-for="(u, i) in wiki" :key="'w' + u" type="button" :class="['list-group-item list-group-item-action', { active: ours.length + i === act }]" :data-name="u" @mousedown.prevent="pick(u)">{{ u }}</button></div></label></template>
