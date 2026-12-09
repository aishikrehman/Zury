<!-- One filter bar for a list on the page:
     search, choices and sort, all in the page, nothing reloads. The page filters its items with lfApply() over
     each item's values (data-lf-* attributes); views adds the cards / table switch. -->
<script lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface LfField { key: string; icon: string; label: string; all: string; opts: [string, string][] }
export interface LfState { q: string; picks: Record<string, string>; sort: string }

/** The items that pass the bar, in its order (the list's own order when no sort is chosen). */
export function lfApply<T>(items: T[], lf: (x: T) => Record<string, any>, s: LfState): T[] {
  const words = (s.q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  const picks = Object.entries(s.picks).filter(([, v]) => v);
  const out = items.filter((x) => {
    const a = lf(x);
    return words.every((w) => String(a.text || '').includes(w)) && picks.every(([k, v]) => { const val = String(a[k] ?? ''); return val === v || val.includes('|' + v + '|'); });
  });
  if (!s.sort) return out;
  const [attr, dir] = s.sort.split(':');
  const val = (x: T) => { const v = lf(x)[attr]; return v !== null && v !== undefined && v !== '' && !isNaN(v) ? Number(v) : String(v ?? ''); };
  return out.map((x, i) => [x, i] as [T, number]).sort(([a], [b]) => {
    const x = val(a); const y = val(b);
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return dir === 'desc' ? -c : c;
  }).map(([x]) => x);
}
</script>

<script setup lang="ts">
import { computed } from 'vue';
import { text } from '@/lib/shell';

const props = withDefaults(defineProps<{ state: LfState; fields?: LfField[]; sorts?: [string, string][]; views?: boolean; asTable?: boolean; shown?: number }>(), { fields: () => [], sorts: () => [], views: false, asTable: false, shown: 1 });
const emit = defineEmits<{ view: [v: 'cards' | 'table'] }>();
const t = (s: string) => text.value.t(s);
const busy = computed(() => !!(props.state.q.trim() || Object.values(props.state.picks).some(Boolean) || (props.sorts.length > 1 && props.state.sort)));
function reset() { props.state.q = ''; for (const k of Object.keys(props.state.picks)) props.state.picks[k] = ''; props.state.sort = ''; }
function pick(key: string, e: Event) { props.state.picks[key] = (e.target as HTMLSelectElement).value; }
function view(v: 'cards' | 'table', e: Event) { e.preventDefault(); emit('view', v); }
</script>

<template>
<div class="z-events-toolbar z-lf">
  <div class="input-icon z-events-search"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input v-model="state.q" type="search" class="form-control form-control-sm" data-lf-q :placeholder="t('Search')" :aria-label="t('Search')"></div>
  <div class="z-events-pills">
    <label v-for="f in fields" :key="f.key" :class="`z-pill${state.picks[f.key] ? ' is-on' : ''}`" :title="t(f.label)"><i :class="`ti ti-${f.icon}`" aria-hidden="true"></i><select class="form-select form-select-sm" :data-lf-k="f.key" :aria-label="t(f.label)" :value="state.picks[f.key] || ''" @change="pick(f.key, $event)"><option value="">{{ t(f.all) }}</option><option v-for="[v, l] in f.opts" :key="v" :value="v">{{ l }}</option></select></label>
    <label v-if="sorts.length > 1" :class="`z-pill${state.sort ? ' is-on' : ''}`" :title="t('Sort')"><i class="ti ti-sort-descending" aria-hidden="true"></i><select v-model="state.sort" class="form-select form-select-sm" data-lf-sort :aria-label="t('Sort')"><option v-for="[v, l] in sorts" :key="v" :value="v">{{ t(l) }}</option></select></label>
    <button type="button" class="z-pill is-reset" data-lf-reset :hidden="!busy" :title="t('Reset')" :aria-label="t('Reset')" @click="reset"><i class="ti ti-x"></i></button>
  </div>
  <span v-if="views" class="z-ed-view" role="group" :aria-label="t('View')"><a v-for="[v, ic, l, on] in ([['cards', 'layout-grid', 'Cards', !asTable], ['table', 'table', 'Table', asTable]] as [('cards' | 'table'), string, string, boolean][])" :key="v" :class="on ? 'is-on' : ''" :href="`?view=${v}`" :title="t(l)" :aria-label="t(l)" :aria-current="on ? 'true' : undefined" @click="view(v, $event)"><i :class="`ti ti-${ic}`"></i></a></span>
</div>
<div class="text-secondary text-center py-4" data-lf-none :hidden="shown > 0">{{ t('No matches') }}</div>
</template>
