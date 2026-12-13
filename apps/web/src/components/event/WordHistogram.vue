<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, ref } from 'vue';
import { evText } from '@/components/event/evKit';

type Band = { from: number; to: number | null; accepted: number; pending: number; rejected: number };
const props = defineProps<{ event: Record<string, any>; bands: Band[]; minWords?: number; below?: number }>();
const { t, fmt } = evText(props.event);

const KINDS = [['accepted', 'Accepted'], ['pending', 'Pending'], ['rejected', 'Not accepted']] as const;
const width = computed(() => (props.bands.length > 1 ? props.bands[1].from - props.bands[0].from : (props.bands[0]?.to || 1)));
const span = computed(() => props.bands.length * width.value);
const sum = (b: Band) => b.accepted + b.pending + b.rejected;
const peak = computed(() => Math.max(1, ...props.bands.map(sum)));
const shown = computed(() => KINDS.filter(([k]) => props.bands.some((b) => b[k] > 0)));
const minAt = computed(() => (props.minWords && props.minWords > 0 && props.minWords < span.value ? (props.minWords / span.value) * 100 : null));
const step = computed(() => Math.max(1, Math.ceil(props.bands.length / 6)));
const edges = computed(() => {
  const out: { at: number; label: string }[] = [];
  const n = props.bands.length;
  for (let i = 0; i <= n; i += step.value) {
    const last = props.bands[n - 1];
    if (i === n && last && last.to == null) continue;
    out.push({ at: (i / n) * 100, label: fmt(i * width.value) });
  }
  if (props.bands[n - 1]?.to == null && n) out.push({ at: 100, label: '+' });
  return out;
});
const range = (b: Band) => (b.to == null ? `${fmt(b.from)}+` : `${fmt(b.from)}–${fmt(b.to - 1)}`);
const tip = (b: Band) => `${range(b)} · ${shown.value.map(([k, l]) => `${t(l)}: ${fmt(b[k])}`).join(', ')}`;
const asTable = ref(false);
const shift = (at: number) => (at <= 0 ? 'none' : at >= 100 ? 'translateX(-100%)' : 'translateX(-50%)');
</script>

<template>
  <div class="z-chart-tools"><button type="button" :class="['z-chart-btn', { 'is-on': asTable }]" :aria-pressed="asTable" @click="asTable = !asTable"><i class="ti ti-table" aria-hidden="true"></i>{{ t('Show as table') }}</button></div>
  <div v-if="asTable" class="table-responsive z-chart-table"><table class="table table-sm mb-0"><caption class="visually-hidden">{{ t('Article length') }}</caption>
    <thead><tr><th scope="col">{{ t('Words') }}</th><th v-for="[k, l] in shown" :key="k" scope="col" class="text-end">{{ t(l) }}</th><th scope="col" class="text-end">{{ t('Total') }}</th></tr></thead>
    <tbody><tr v-for="b in bands" :key="b.from"><th scope="row" class="fw-normal">{{ range(b) }}</th><td v-for="[k] in shown" :key="k" class="text-end">{{ fmt(b[k]) }}</td><td class="text-end">{{ fmt(sum(b)) }}</td></tr></tbody>
  </table></div>
  <div v-else class="z-whist" role="img" :aria-label="bands.map((b) => `${range(b)}: ${fmt(sum(b))}`).join('; ')">
    <div class="z-whist-plot">
      <div v-for="b in bands" :key="b.from" class="z-whist-col" :title="tip(b)">
        <span v-if="sum(b)" class="z-whist-n" :style="`bottom:calc(${(sum(b) / peak) * 100}% + 3px)`">{{ fmt(sum(b)) }}</span>
        <div v-if="sum(b)" class="z-whist-bar" :style="`height:${(sum(b) / peak) * 100}%`">
          <i v-for="[k] in shown" :key="k" :class="`is-${k}`" :style="`flex:${b[k]}`"></i>
        </div>
      </div>
      <div v-if="minAt != null" class="z-whist-min" :style="`left:${minAt}%`"><span :class="minAt > 60 ? 'is-left' : ''">{{ t('Minimum: {n}', { n: fmt(minWords) }) }}</span></div>
    </div>
    <div class="z-whist-axis" aria-hidden="true"><span v-for="e in edges" :key="e.at" :style="`left:${e.at}%;transform:${shift(e.at)}`">{{ e.label }}</span></div>
    <div class="z-whist-key small text-secondary">
      <span v-for="[k, l] in shown" :key="k"><i :class="`is-${k}`"></i>{{ t(l) }}</span>
      <span v-if="minAt != null" class="ms-auto">{{ t('{n} below the minimum', { n: fmt(below || 0) }) }}</span>
    </div>
  </div>
</template>

<style>
.z-whist { font-family: var(--z-font); }
.z-whist-plot { position: relative; display: flex; align-items: flex-end; gap: 3px; height: 190px; padding-top: 18px; border-bottom: 1px solid var(--z-border); }
.z-whist-col { position: relative; flex: 1 1 0; min-width: 0; height: 100%; display: flex; flex-direction: column; justify-content: flex-end; align-items: stretch; }
.z-whist-n { position: absolute; left: 50%; transform: translateX(-50%); font-size: .7rem; line-height: 1; color: var(--z-fg-muted); white-space: nowrap; }
.z-whist-bar { display: flex; flex-direction: column-reverse; min-height: 2px; border-radius: 3px 3px 0 0; overflow: hidden; }
.z-whist-bar i, .z-whist-key i { display: block; min-height: 0; }
.z-whist .is-accepted { background: var(--z-green); }
.z-whist .is-pending { background: var(--z-amber); }
.z-whist .is-rejected { background: var(--z-red); }
.z-whist-min { position: absolute; top: 0; bottom: 0; width: 0; border-left: 2px dashed var(--z-brand); pointer-events: none; }
.z-whist-min span { position: absolute; top: 0; left: 4px; font-size: .7rem; line-height: 1.2; color: var(--z-brand); background: var(--z-surface, #fff); padding: 0 3px; white-space: nowrap; }
.z-whist-min span.is-left { left: auto; right: 4px; }
.z-whist-axis { position: relative; height: 1.4em; margin-top: 3px; font-size: .7rem; color: var(--z-fg-muted); }
.z-whist-axis span { position: absolute; top: 0; white-space: nowrap; }
.z-whist-key { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 14px; margin-top: 10px; }
.z-whist-key span { display: inline-flex; align-items: center; gap: 6px; }
.z-whist-key i { width: 10px; height: 10px; border-radius: 50%; }
@media (max-width: 480px) {
  .z-whist-plot { gap: 2px; height: 160px; }
  .z-whist-n { font-size: .6rem; }
}
</style>
