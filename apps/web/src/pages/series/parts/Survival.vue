<!-- Of the accepted articles, how many still stand on their wikis. -->
<script setup lang="ts">
import { computed } from 'vue';
import { t, fmt } from '../srcKit';

const props = defineProps<{ sv: { accepted: number; checked: number; deleted: number; redirect: number; stand: number } | null | undefined }>();
const pct = computed(() => (props.sv && props.sv.checked ? Math.round((props.sv.stand / props.sv.checked) * 100) : 0));
</script>

<template>
  <div v-if="sv && sv.checked" class="card card-sm mb-3 z-survival">
    <div class="card-body d-flex flex-wrap align-items-center gap-3">
      <span class="avatar bg-green-lt"><i class="ti ti-building-lighthouse"></i></span>
      <div class="flex-fill min-w-0">
        <div class="fw-medium">{{ t('Articles still standing') }} · {{ fmt(pct) }}%</div>
        <div class="small text-secondary">{{ t('{n} of {m} accepted articles still stand', { n: fmt(sv.stand), m: fmt(sv.checked) }) }}<template v-if="sv.accepted > sv.checked"> · {{ t('{n} not checked yet', { n: fmt(sv.accepted - sv.checked) }) }}</template><template v-if="sv.deleted"> · <span class="text-red">{{ t('{n} deleted', { n: fmt(sv.deleted) }) }}</span></template><template v-if="sv.redirect"> · <span class="text-orange">{{ t('{n} redirected', { n: fmt(sv.redirect) }) }}</span></template></div>
        <div class="z-sv-bar" aria-hidden="true"><i class="is-ok" :style="`width:${pct}%`"></i><i class="is-bad" :style="`width:${Math.round((sv.deleted / sv.checked) * 100)}%`"></i><i class="is-wait" :style="`width:${Math.round((sv.redirect / sv.checked) * 100)}%`"></i></div>
      </div>
    </div>
  </div>
</template>
