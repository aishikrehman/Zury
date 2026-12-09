<!-- The groups running a series or an edition: organizers,
     partners and sponsors; supporters show and save as partners. The page turns the lists into pickers. -->
<script setup lang="ts">
import { t } from '../srcKit';

const props = defineProps<{ orgs: { role: string; name: string }[] }>();
const ROWS: [string, string][] = [['organizer', 'Organizers'], ['partner', 'Partners'], ['sponsor', 'Sponsors']];
const mine = (role: string) => props.orgs.filter((e) => e.role === role || (role === 'partner' && e.role === 'supporter'));
</script>

<template>
<div v-for="[role, label] in ROWS" :key="role" class="z-set-row">
  <label class="z-set-label" :for="`lvl_org_${role}`">{{ t(label) }}</label>
  <div class="z-set-control is-stack">
    <input type="hidden" :name="`org_${role}`" value="">
    <select class="form-select" :id="`lvl_org_${role}`" :name="`org_${role}`" multiple data-picker="community" :placeholder="t('Choose or type a name…')">
      <option v-for="e in mine(role)" :key="e.name" :value="e.name" selected>{{ e.name }}</option>
    </select>
  </div>
</div>
</template>
