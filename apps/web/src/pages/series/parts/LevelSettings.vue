<!-- Settings a series or an edition gives the events below it: the value box follows the chosen setting (a switch, a list or a number). -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed } from 'vue';
import { shell } from '@/lib/shell';
import { t, tn, fd } from '../srcKit';
import { inheritValueText } from '@/components/event/inheritValue';

const props = defineProps<{ seriesSlug: string; editionId: number | null; rules: any[]; history: any[]; KEYS: Record<string, any>; events?: { id: number; title: string }[] }>();
const csrf = computed(() => shell.csrfToken || '');
// Dates are set on an edition only.
const shown = computed(() => Object.fromEntries(Object.entries(props.KEYS).filter(([, d]) => props.editionId || !d.editionOnly)));
const key = ref(Object.keys(shown.value)[0] || '');
const def = computed(() => props.KEYS[key.value] || { type: 'int' });
// Lists, dates and "from an event" take the whole row on phones.
const wide = computed(() => ['list', 'copy', 'date', 'text'].includes(def.value.type));
const listHint = computed(() => (def.value.item === 'prize' ? t('Place | prize, one per line') : def.value.item === 'category' ? t('One per line') : def.value.item === 'ns' ? '0 6' : '#'));
const modeLabel = (m: string) => t(m === 'locked' ? 'Locked' : m === 'default' ? 'Default' : 'Suggested');
const valText = (v: unknown) => inheritValueText(v, t);
const detailsOf = (h: any) => { try { return JSON.parse(h.details || '{}'); } catch { return {}; } };
const show = (x: any) => (x ? `${valText(x.value)} (${modeLabel(x.mode)})` : '—');
</script>

<template>
<div class="card mb-3" id="settings">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-adjustments me-2"></i>{{ t('Settings for the events below') }}</h3></div>
  <form method="post" :action="`/series/${seriesSlug}/settings`" class="card-body border-bottom" data-level-setting>
    <input type="hidden" name="_csrf" :value="csrf">
    <input v-if="editionId" type="hidden" name="editionId" :value="editionId">
    <div class="row g-2 align-items-end">
      <div class="col-12 col-md-4"><label class="form-label" for="ls-key">{{ t('Setting') }}</label><select v-model="key" class="form-select" id="ls-key" name="key"><option v-for="(d, k) in shown" :key="k" :value="k">{{ t(d.label) }}</option></select></div>
      <div :class="wide ? 'col-12 col-md-3' : 'col-6 col-md-3'"><label class="form-label" for="ls-value">{{ def.type === 'copy' ? t('Take it from') : t('Value') }}</label><div data-value-slot :key="`slot-${def.type}`">
        <select v-if="def.type === 'bool'" :key="`b-${key}`" class="form-select" name="value" id="ls-value"><option value="true">{{ t('Yes') }}</option><option value="false">{{ t('No') }}</option></select>
        <select v-else-if="def.type === 'enum'" :key="`e-${key}`" class="form-select" name="value" id="ls-value"><option v-for="o in def.options || []" :key="o" :value="o">{{ o }}</option></select>
        <input v-else-if="def.type === 'date'" :key="`d-${key}`" class="form-control" type="datetime-local" name="value" id="ls-value" :title="t('In each event’s own time zone')">
        <input v-else-if="def.type === 'text'" :key="`t-${key}`" class="form-control" type="text" name="value" id="ls-value" :maxlength="def.max || 1000">
        <textarea v-else-if="def.type === 'list'" :key="`l-${key}`" class="form-control" name="value" id="ls-value" rows="3" :placeholder="listHint"></textarea>
        <select v-else-if="def.type === 'copy'" :key="`c-${key}`" class="form-select" name="value" id="ls-value" required :disabled="!(events || []).length">
          <option v-if="!(events || []).length" value="">{{ t('No events below yet') }}</option>
          <option v-for="e in events || []" :key="e.id" :value="e.id">{{ e.title }}</option>
        </select>
        <input v-else :key="`n-${key}`" class="form-control" type="number" name="value" id="ls-value" :min="def.min" :max="def.max" :step="def.type === 'float' ? 'any' : 1" :required="!def.optional">
      </div></div>
      <div class="col-6 col-md-3"><label class="form-label" for="ls-mode">{{ t('How') }}</label><select class="form-select" id="ls-mode" name="mode"><option value="default">{{ t('Default') }}</option><option value="locked">{{ t('Locked') }}</option><option value="optional">{{ t('Suggested') }}</option></select></div>
      <div :class="wide ? 'col-6 col-md-2' : 'col-12 col-md-2'"><button class="btn btn-primary w-100" type="submit">{{ t('Save') }}</button></div>
    </div>
  </form>
  <div v-if="!rules.length" class="card-body text-secondary">{{ t('Nothing set here yet; each event has its own settings.') }}</div>
  <div v-else class="list-group list-group-flush">
    <div v-for="r in rules" :key="r.id" class="list-group-item"><div class="row align-items-center">
      <div class="col"><span class="fw-medium">{{ KEYS[r.key] ? t(KEYS[r.key].label) : r.key }}</span>: {{ valText(r.value) }}
        <span :class="`badge ${r.mode === 'locked' ? 'bg-red-lt' : r.mode === 'default' ? 'bg-blue-lt' : 'bg-secondary-lt'} ms-1`"><i v-if="r.mode === 'locked'" class="ti ti-lock me-1"></i>{{ modeLabel(r.mode) }}</span></div>
      <div class="col-auto"><form method="post" :action="`/series/${seriesSlug}/settings/${r.id}/remove`" :data-confirm="t('Remove this setting? Events below keep their current values.')"><input type="hidden" name="_csrf" :value="csrf"><input v-if="editionId" type="hidden" name="editionId" :value="editionId"><button class="btn btn-sm btn-icon btn-ghost-danger" type="submit" :title="t('Remove')" :aria-label="t('Remove')"><i class="ti ti-x"></i></button></form></div>
    </div></div>
  </div>
  <details v-if="history.length" class="card-footer"><summary class="text-secondary">{{ t('History') }}</summary>
    <ul class="list-unstyled small m-0 mt-2">
      <li v-for="h in history" :key="h.id" class="mb-1"><span class="text-secondary">{{ fd(h.createdAt) }} · {{ h.actor ? h.actor.username : '' }}:</span> {{ KEYS[detailsOf(h).key] ? t(KEYS[detailsOf(h).key].label) : detailsOf(h).key }} {{ show(detailsOf(h).from) }} → {{ h.action === 'levelSetting.removed' ? t('removed') : show(detailsOf(h).to) }}<template v-if="detailsOf(h).eventsChanged"> · {{ tn('{n} event changed', '{n} events changed', detailsOf(h).eventsChanged) }}</template></li>
    </ul>
  </details>
</div>
</template>
