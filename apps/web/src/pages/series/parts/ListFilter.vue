<!-- One filter bar for a list on the page:
     search, choices and sort, done in the browser on the list's elements (each carries data-lf-*). -->
<script setup lang="ts">
import { ref, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { t, asTable, setView, type LfField } from '../srcKit';
import { installListFilter } from '../behave';

defineProps<{ target: string; fields: LfField[]; sorts?: [string, string][]; views?: boolean }>();
const emit = defineEmits<{ (e: 'view', v: 'cards' | 'table'): void }>();
const bar = ref<HTMLElement | null>(null);
const table = ref(asTable());
let undo: (() => void) | null = null;
onMounted(() => { void nextTick(() => { if (bar.value) undo = installListFilter(bar.value); }); });
onBeforeUnmount(() => { if (undo) undo(); });
const VIEWS: ['cards' | 'table', string, string][] = [['cards', 'layout-grid', 'Cards'], ['table', 'table', 'Table']];
function pick(e: MouseEvent, v: 'cards' | 'table') { e.preventDefault(); setView(v); table.value = v === 'table'; emit('view', v); }
</script>

<template>
<div ref="bar" class="z-events-toolbar z-lf" :data-lf="target">
  <div class="input-icon z-events-search"><span class="input-icon-addon"><i class="ti ti-search"></i></span><input type="search" class="form-control form-control-sm" data-lf-q :placeholder="t('Search')" :aria-label="t('Search')"></div>
  <div class="z-events-pills">
    <label v-for="f in fields" :key="f.key" class="z-pill" :title="t(f.label)"><i :class="`ti ti-${f.icon}`" aria-hidden="true"></i><select class="form-select form-select-sm" :data-lf-k="f.key" :aria-label="t(f.label)"><option value="">{{ t(f.all) }}</option><option v-for="[v, l] in f.opts" :key="v" :value="v">{{ l }}</option></select></label>
    <label v-if="sorts && sorts.length > 1" class="z-pill" :title="t('Sort')"><i class="ti ti-sort-descending" aria-hidden="true"></i><select class="form-select form-select-sm" data-lf-sort :aria-label="t('Sort')"><option v-for="[v, l] in sorts" :key="v" :value="v">{{ t(l) }}</option></select></label>
    <button type="button" class="z-pill is-reset" data-lf-reset hidden :title="t('Reset')" :aria-label="t('Reset')"><i class="ti ti-x"></i></button>
  </div>
  <span v-if="views" class="z-ed-view" role="group" :aria-label="t('View')"><a v-for="[v, ic, l] in VIEWS" :key="v" :class="(v === 'table') === table ? 'is-on' : ''" :href="`?view=${v}`" :title="t(l)" :aria-label="t(l)" :aria-current="(v === 'table') === table ? 'true' : undefined" @click="pick($event, v)"><i :class="`ti ti-${ic}`"></i></a></span>
</div>
<div class="text-secondary text-center py-4" data-lf-none hidden>{{ t('No matches') }}</div>
</template>
