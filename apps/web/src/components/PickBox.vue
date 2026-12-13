<!-- A box that opens a list on click and filters it as one types: the suggestions first, then everything else in
     order. free: what is typed is kept too (e.g. a wiki not in the list). -->
<script setup lang="ts">
import { ref, computed, watch } from 'vue';

export interface PickItem { value: string; label: string; sub?: string; search?: string }
const props = defineProps<{ id: string; items: PickItem[]; first?: string[]; modelValue: string; placeholder?: string; free?: boolean; disabled?: boolean }>();
const emit = defineEmits<{ 'update:modelValue': [string] }>();

const query = ref('');
const open = ref(false);
const at = ref(0);
const typing = ref(false);
const byValue = computed(() => new Map(props.items.map((i) => [i.value, i])));
const shown = (v: string) => (byValue.value.get(v) || { label: v }).label;
watch(() => [props.modelValue, props.items.length], () => { if (!typing.value) query.value = props.modelValue ? shown(props.modelValue) : ''; }, { immediate: true });

const norm = (s: string) => s.toLocaleLowerCase().normalize('NFC');
const lists = computed(() => {
  const q = typing.value ? norm(query.value.trim()) : '';
  const hit = (i: PickItem) => !q || norm(i.search || i.label + ' ' + (i.sub || '') + ' ' + i.value).includes(q);
  const firstSet = new Set(props.first || []);
  const top = (props.first || []).map((v) => byValue.value.get(v) || { value: v, label: v }).filter(hit);
  const rest = props.items.filter((i) => !firstSet.has(i.value) && hit(i));
  // Closest first: the exact value, a value or name that starts with what was typed, then the rest.
  const rank = (i: PickItem) => { const v = norm(i.value); const l = norm(i.label); return v === q || l === q ? 0 : v.startsWith(q) || l.startsWith(q) ? 1 : v.replace(/wiki$/, '') === q.replace(/wiki$/, '') ? 0 : 2; };
  if (q) rest.sort((a, b) => rank(a) - rank(b));
  return { top, rest: rest.slice(0, 150) };
});
const all = computed(() => [...lists.value.top, ...lists.value.rest]);

function show(): void { open.value = true; at.value = 0; }
function input(): void {
  typing.value = true;
  show();
  if (props.free) emit('update:modelValue', query.value.trim().toLowerCase());
}
function pick(i: PickItem): void {
  typing.value = false;
  emit('update:modelValue', i.value);
  query.value = i.label;
  open.value = false;
}
function leave(): void {
  open.value = false;
  if (!props.free || !query.value.trim()) { typing.value = false; query.value = props.modelValue ? shown(props.modelValue) : ''; }
  else { typing.value = false; query.value = shown(props.modelValue); }
}
function keys(e: KeyboardEvent): void {
  if (e.key === 'ArrowDown') { if (!open.value) show(); else at.value = Math.min(all.value.length - 1, at.value + 1); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { at.value = Math.max(0, at.value - 1); e.preventDefault(); }
  else if (e.key === 'Enter' && open.value && all.value[at.value]) { pick(all.value[at.value]); e.preventDefault(); }
  else if (e.key === 'Escape') open.value = false;
}
</script>

<template>
<div class="dropdown z-pickbox">
  <input :id="id" v-model="query" type="search" class="form-control" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" :aria-controls="id + '-list'" :aria-expanded="open" :placeholder="placeholder" :disabled="disabled" @focus="($event.target as HTMLInputElement).select()" @click="show" @input="input" @keydown="keys" @blur="leave">
  <div :id="id + '-list'" :class="['dropdown-menu w-100 overflow-auto', { show: open && all.length }]" role="listbox">
    <button v-for="(i, n) in lists.top" :key="'f' + i.value" type="button" role="option" :aria-selected="n === at" :class="['dropdown-item', { active: n === at, 'is-on': i.value === modelValue }]" @mousedown.prevent="pick(i)"><span class="text-truncate">{{ i.label }}</span><small v-if="i.sub" class="text-secondary ms-auto text-nowrap">{{ i.sub }}</small></button>
    <div v-if="lists.top.length && lists.rest.length" class="dropdown-divider"></div>
    <button v-for="(i, n) in lists.rest" :key="i.value" type="button" role="option" :aria-selected="n + lists.top.length === at" :class="['dropdown-item', { active: n + lists.top.length === at, 'is-on': i.value === modelValue }]" @mousedown.prevent="pick(i)"><span class="text-truncate">{{ i.label }}</span><small v-if="i.sub" class="text-secondary ms-auto text-nowrap">{{ i.sub }}</small></button>
  </div>
</div>
</template>
