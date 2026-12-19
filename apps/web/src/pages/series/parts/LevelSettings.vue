<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ref, computed } from 'vue';
import { shell } from '@/lib/shell';
import { t, tn, fd } from '../srcKit';
import { inheritValueText } from '@/components/event/inheritValue';

const props = defineProps<{ seriesSlug: string; editionId: number | null; rules: any[]; history: any[]; KEYS: Record<string, any>; events?: { id: number; title: string }[] }>();
const csrf = computed(() => shell.csrfToken || '');
const shown = computed(() => Object.fromEntries(Object.entries(props.KEYS).filter(([, d]) => props.editionId || !d.editionOnly)));
const GROUPS: [string, string, string[]][] = [
  ['users', 'Taking part', ['registrationRequired', 'participationMode', 'minAccountAgeDays', 'minEditCount', 'participantLimit', 'allowJuryParticipation', 'allowOrganizerParticipation', 'anonymousParticipants']],
  ['file-text', 'Entries', ['participationRules', 'entryChecklist', 'eligibleNamespaces', 'minRefs', 'noDisambig', 'rejectRedirects', 'mustBeCreator', 'createdFrom', 'createdUntil', 'wordCountMethod']],
  ['hash', 'Tracking', ['trackHashtags', 'trackCategories', 'editSummary']],
  ['scan', 'Review', ['requiredReviews', 'decisionRule', 'passScore', 'tieBreak', 'secretBallot', 'reviewAssignment', 'assignPerJuror', 'reviewMethod', 'scoreMin', 'scoreMax', 'marks', 'rounds', 'selfReview', 'bulkReviewEnabled', 'juryStatsEnabled']],
  ['trophy', 'Results', ['rankBy', 'certificateMin', 'prizes']],
];
const ICON: Record<string, string> = { bool: 'toggle-right', enum: 'list', int: 'number', float: 'number', list: 'list-details', text: 'pencil', date: 'calendar', copy: 'copy' };
const groups = computed(() => {
  const keys = Object.keys(shown.value);
  const used = new Set<string>();
  const out = GROUPS.map(([icon, label, ks]) => { const list = ks.filter((k) => keys.includes(k)); list.forEach((k) => used.add(k)); return { icon, label, keys: list }; });
  const rest = keys.filter((k) => !used.has(k));
  if (rest.length) out.push({ icon: 'adjustments', label: 'Other', keys: rest });
  return out.filter((g) => g.keys.length);
});
const ruleOf = (k: string) => props.rules.find((r) => r.key === k);
const listHint = (d: any) => (d.item === 'prize' ? t('Place | prize, one per line') : d.item === 'category' ? t('One per line') : d.item === 'ns' ? '0 6' : '#');
const asText = (v: unknown) => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? Object.values(x).join(' | ') : String(x))).join('\n') : v == null ? '' : String(v));
const modeLabel = (m: string) => t(m === 'locked' ? 'Locked' : m === 'default' ? 'Default' : 'Suggested');
const valText = (v: unknown) => inheritValueText(v, t);
const detailsOf = (h: any) => { try { return JSON.parse(h.details || '{}'); } catch { return {}; } };
const show = (x: any) => (x ? `${valText(x.value)} (${modeLabel(x.mode)})` : '—');
</script>

<template>
<div class="card mb-3" id="settings">
  <div class="card-header"><h3 class="card-title"><i class="ti ti-adjustments me-2"></i>{{ t('Settings for the events below') }}</h3></div>
  <div class="card-body">
    <p class="text-secondary small mb-3">{{ t('Nothing set here yet; each event has its own settings.') }}</p>
    <template v-for="g in groups" :key="g.label">
      <div class="z-feat-head"><i :class="`ti ti-${g.icon}`"></i>{{ t(g.label) }}</div>
      <div class="z-feats z-lvl-feats mb-3">
        <form v-for="k in g.keys" :key="k" method="post" :action="`/series/${seriesSlug}/settings`" :class="['z-feat', 'z-lvl-rule', { 'is-set': ruleOf(k) }]" data-level-setting>
          <input type="hidden" name="_csrf" :value="csrf"><input v-if="editionId" type="hidden" name="editionId" :value="editionId"><input type="hidden" name="key" :value="k">
          <span class="z-feat-ico is-blue"><i :class="`ti ti-${ICON[KEYS[k].type] || 'adjustments'}`"></i></span>
          <span class="z-feat-txt"><b>{{ t(KEYS[k].label) }}</b><small v-if="ruleOf(k)"><span :class="`badge ${ruleOf(k).mode === 'locked' ? 'bg-red-lt' : ruleOf(k).mode === 'default' ? 'bg-blue-lt' : 'bg-secondary-lt'}`"><i v-if="ruleOf(k).mode === 'locked'" class="ti ti-lock me-1"></i>{{ modeLabel(ruleOf(k).mode) }}</span> {{ valText(ruleOf(k).value) }}</small></span>
          <span class="z-feat-ctl z-lvl-ctl">
            <select v-if="KEYS[k].type === 'bool'" class="form-select form-select-sm" name="value" :aria-label="t(KEYS[k].label)"><option value="true" :selected="ruleOf(k) && String(ruleOf(k).value) === 'true'">{{ t('Yes') }}</option><option value="false" :selected="ruleOf(k) && String(ruleOf(k).value) === 'false'">{{ t('No') }}</option></select>
            <select v-else-if="KEYS[k].type === 'enum'" class="form-select form-select-sm" name="value" :aria-label="t(KEYS[k].label)"><option v-for="o in KEYS[k].options || []" :key="o" :value="o" :selected="ruleOf(k) && ruleOf(k).value === o">{{ o }}</option></select>
            <input v-else-if="KEYS[k].type === 'date'" class="form-control form-control-sm" type="datetime-local" name="value" :value="ruleOf(k) ? String(ruleOf(k).value || '').slice(0, 16) : ''" :title="t('In each event’s own time zone')" :aria-label="t(KEYS[k].label)">
            <input v-else-if="KEYS[k].type === 'text'" class="form-control form-control-sm" type="text" name="value" :value="ruleOf(k) ? asText(ruleOf(k).value) : ''" :maxlength="KEYS[k].max || 1000" :aria-label="t(KEYS[k].label)">
            <textarea v-else-if="KEYS[k].type === 'list'" class="form-control form-control-sm" name="value" rows="2" :placeholder="listHint(KEYS[k])" :value="ruleOf(k) ? asText(ruleOf(k).value) : ''" :aria-label="t(KEYS[k].label)"></textarea>
            <select v-else-if="KEYS[k].type === 'copy'" class="form-select form-select-sm" name="value" required :disabled="!(events || []).length" :aria-label="t('Take it from')">
              <option v-if="!(events || []).length" value="">{{ t('No events below yet') }}</option>
              <option v-for="e in events || []" :key="e.id" :value="e.id">{{ e.title }}</option>
            </select>
            <input v-else class="form-control form-control-sm" type="number" name="value" :value="ruleOf(k) ? ruleOf(k).value : ''" :min="KEYS[k].min" :max="KEYS[k].max" :step="KEYS[k].type === 'float' ? 'any' : 1" :required="!KEYS[k].optional" :aria-label="t(KEYS[k].label)">
            <select class="form-select form-select-sm z-lvl-mode" name="mode" :aria-label="t('How')"><option value="default" :selected="ruleOf(k) && ruleOf(k).mode === 'default'">{{ t('Default') }}</option><option value="locked" :selected="ruleOf(k) && ruleOf(k).mode === 'locked'">{{ t('Locked') }}</option><option value="optional" :selected="ruleOf(k) && ruleOf(k).mode === 'optional'">{{ t('Suggested') }}</option></select>
            <button class="btn btn-sm btn-primary" type="submit" :title="t('Save')" :aria-label="t('Save')"><i class="ti ti-check"></i></button>
            <button v-if="ruleOf(k)" class="btn btn-sm btn-icon btn-ghost-danger" type="submit" :formaction="`/series/${seriesSlug}/settings/${ruleOf(k).id}/remove`" formnovalidate :data-confirm="t('Remove this setting? Events below keep their current values.')" :title="t('Remove')" :aria-label="t('Remove')"><i class="ti ti-x"></i></button>
          </span>
        </form>
      </div>
    </template>
  </div>
  <details v-if="history.length" class="card-footer"><summary class="text-secondary">{{ t('History') }}</summary>
    <ul class="list-unstyled small m-0 mt-2">
      <li v-for="h in history" :key="h.id" class="mb-1"><span class="text-secondary">{{ fd(h.createdAt) }} · {{ h.actor ? h.actor.username : '' }}:</span> {{ KEYS[detailsOf(h).key] ? t(KEYS[detailsOf(h).key].label) : detailsOf(h).key }} {{ show(detailsOf(h).from) }} → {{ h.action === 'levelSetting.removed' ? t('removed') : show(detailsOf(h).to) }}<template v-if="detailsOf(h).eventsChanged"> · {{ tn('{n} event changed', '{n} events changed', detailsOf(h).eventsChanged) }}</template></li>
    </ul>
  </details>
</div>
</template>
