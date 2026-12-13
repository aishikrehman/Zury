<!-- What an edition is, at the top of its Statistics tab: how many articles survived, its team, description and
     prizes. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed } from 'vue';
import { t } from '../srcKit';
import InlineEdit from './InlineEdit.vue';
import TeamStrip from './TeamStrip.vue';
import PrizeList from './PrizeList.vue';
import Survival from './Survival.vue';

const props = defineProps<{ v: any }>();
const sr = computed(() => props.v.sr);
const ed = computed(() => props.v.edition);
const base = computed(() => `/series/${sr.value.slug}/${ed.value.slug}`);
const totals = computed(() => props.v.totals);
const day = (d: unknown) => (d ? new Date(d as string).toISOString().slice(0, 10) : '');
const prizeGroups = computed(() => [{ label: sr.value.title, icon: 'stack-2', prizes: sr.value.prizesList || [] }, { label: ed.value.identifier || ed.value.title, icon: 'calendar', prizes: ed.value.prizesList || [] }]);
</script>

<template>
<div class="z-lvl-about">
      <div class="z-ed-top mb-3">
        <div v-if="totals && totals.survival && totals.survival.checked" class="z-ed-top-sv"><Survival :sv="totals.survival" /></div>
      </div>
      <div class="z-lvl-bar">
        <TeamStrip :team="v.team || []" :groups="v.groups" />
      </div>
      <template v-if="v.canRun">
        <div class="mb-3"><InlineEdit :action="`${base}/update`" name="description" :value="ed.description" :label="t('Description')" multiline :maxlength="2000" :hidden="{ title: ed.title, startDate: day(ed.startDate), endDate: day(ed.endDate), back: 'statistics' }" view-tag="p" view-class="text-secondary m-0" :empty-text="t('Add a description')" /></div>
      </template>
      <p v-else-if="ed.description" class="text-secondary" style="white-space: pre-line">{{ ed.description }}</p>
      <div v-if="prizeGroups.some((g) => g.prizes.length)" class="mb-3"><PrizeList :groups="prizeGroups" /></div>
</div>
</template>
