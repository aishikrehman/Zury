<!-- A chart: ApexCharts with Zury's defaults,
     its script fetched only on pages that have a chart. With tools: drag to zoom on time charts, a log scale
     where the numbers vary widely, and the same data as a table. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { text } from '@/lib/shell';

const props = defineProps<{ spec: Record<string, any>; label?: string; tools?: boolean }>();
const box = ref<HTMLElement | null>(null);
let chart: any = null;
const t = (s: string) => text.value.t(s);
const asTable = ref(false);
const logScale = ref(false);
const zoomed = ref(false);
const withTools = computed(() => !!props.tools && !props.spec.sparkline);
const isTime = computed(() => ['area', 'line'].includes(props.spec.type) && !props.spec.steps);
const canZoom = computed(() => withTools.value && isTime.value && (props.spec.labels || []).length > 7 && window.matchMedia('(pointer: fine)').matches);
const canLog = computed(() => {
  const s = props.spec;
  if (!withTools.value || s.stacked || s.horizontal || !['area', 'line', 'bar'].includes(s.type)) return false;
  const vals = (s.series || []).flatMap((x: any) => (Array.isArray(x.data) ? x.data : [])).filter((v: unknown) => typeof v === 'number' && v > 0) as number[];
  return vals.length > 1 && Math.max(...vals) / Math.min(...vals) >= 50;
});
const table = computed(() => {
  const s = props.spec;
  const day = new Intl.DateTimeFormat(text.value.lang.locale || undefined, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const label = (v: unknown) => (isTime.value ? day.format(new Date(v as string)) : text.value.digits(String(v ?? '')));
  const labels: unknown[] = s.labels || [];
  const n = (v: unknown) => text.value.formatNumber(v ?? 0);
  if (s.type === 'donut' || s.type === 'pie') return { head: ['', t('Number')], rows: labels.map((l, i) => [label(l), n((s.series || [])[i])]) };
  const series: any[] = s.series || [];
  return { head: ['', ...series.map((x) => String(x.name || ''))], rows: labels.map((l, i) => [label(l), ...series.map((x) => n((x.data || [])[i]))]) };
});

let loading: Promise<void> | null = null;
function apex(): Promise<void> {
  if ((window as any).ApexCharts) return Promise.resolve();
  if (!loading) {
    loading = new Promise((done, fail) => {
      const s = document.createElement('script');
      s.src = '/vendor/apexcharts/apexcharts.min.js';
      s.onload = () => done();
      s.onerror = () => fail(new Error('ApexCharts'));
      document.head.appendChild(s);
    });
  }
  return loading;
}

function build(spec: Record<string, any>, log = false, zoom = false): Record<string, any> {
  const locale = text.value.lang.locale || undefined;
  const NUM = new Intl.NumberFormat(locale);
  const num = (v: unknown) => (typeof v === 'number' ? NUM.format(v) : v);
  const ZERO = NUM.format(0).charCodeAt(0) - 48;
  const digits = (s: unknown) => (ZERO ? String(s).replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + ZERO)) : String(s));
  const DAY = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const color = (name: string) => (name.startsWith('#') || name.startsWith('var(') ? name : `var(--zury-${name})`);
  const sparkline = Boolean(spec.sparkline);
  const config: Record<string, any> = {
    chart: {
      type: spec.type, height: spec.height || 240, fontFamily: 'inherit', parentHeightOffset: 0, toolbar: { show: false },
      zoom: { enabled: false }, selection: { enabled: false }, sparkline: { enabled: sparkline },
      animations: { enabled: !window.matchMedia('(prefers-reduced-motion: reduce)').matches, speed: 600 },
    },
    series: spec.series,
    colors: (spec.colors || ['primary']).map(color),
    dataLabels: { enabled: false },
    legend: { show: Boolean(spec.legend), position: 'bottom', offsetY: 8, markers: { width: 10, height: 10, radius: 100 }, itemMargin: { horizontal: 8, vertical: 6 } },
    tooltip: { theme: 'dark', fillSeriesColor: false, y: { formatter: num } },
    grid: { strokeDashArray: 4, padding: sparkline ? {} : { top: -20, right: 0, left: -4, bottom: -4 } },
  };
  if (spec.type === 'area' || spec.type === 'line') {
    config.stroke = { width: 2, lineCap: 'round', curve: 'smooth' };
    if (spec.type === 'area') config.fill = { opacity: 0.16, type: 'solid' };
    config.xaxis = { type: 'datetime', categories: spec.labels, labels: { padding: 0, formatter: (v: any, ts: any) => DAY.format(new Date(ts || v)) }, tooltip: { enabled: false }, axisBorder: { show: false } };
    config.tooltip = { ...config.tooltip, x: { formatter: (v: any) => DAY.format(new Date(v)) } };
    config.yaxis = { min: 0, forceNiceScale: true, labels: { padding: 4, formatter: (v: number) => (Number.isInteger(v) ? num(v) : '') } };
    if (spec.steps) {
      config.xaxis = { categories: spec.labels, labels: { padding: 0, formatter: (v: any) => digits(v) }, tooltip: { enabled: false }, axisBorder: { show: false } };
      config.tooltip = { ...config.tooltip, x: { formatter: (v: any) => digits(v) } };
      config.markers = { size: 4 };
    }
  }
  if (spec.type === 'bar') {
    config.plotOptions = { bar: { columnWidth: (spec.labels || []).length < 4 ? '22%' : '50%', barHeight: '62%', borderRadius: 4, horizontal: Boolean(spec.horizontal), distributed: Boolean(spec.distributed) } };
    if (spec.stacked) { config.chart.stacked = true; config.plotOptions.bar.borderRadius = 2; }
    config.xaxis = { categories: spec.labels, labels: { padding: 0, formatter: (v: any) => digits(v) }, tooltip: { enabled: false }, axisBorder: { show: false } };
    config.yaxis = { min: 0, forceNiceScale: true, labels: { padding: 4, formatter: (v: number) => (Number.isInteger(v) ? num(v) : '') } };
    const cats: unknown[] = spec.labels || [];
    const room = (box.value?.clientWidth || window.innerWidth) - 40;
    const step = spec.horizontal || room >= 576 ? 1 : Math.ceil(cats.length / Math.max(2, Math.floor(room / 64)));
    if (step > 1) config.xaxis.labels = { padding: 0, rotate: 0, hideOverlappingLabels: false, formatter: (v: any) => (cats.indexOf(v) % step === 0 ? digits(v) : '') };
    if (spec.distributed) config.legend.show = false;
    if (spec.horizontal) {
      config.yaxis = { labels: { maxWidth: 150, style: { fontSize: '13px' }, formatter: (v: any) => { const s = digits(v); return s.length > 14 ? s.slice(0, 13) + '…' : s; } } };
      config.grid = { ...(config.grid || {}), padding: { left: 8, right: 8 } };
      config.xaxis.labels = { padding: 0, formatter: (v: any) => (Number.isInteger(Number(v)) ? num(Number(v)) : '') };
    }
  }
  if (log && config.yaxis) {
    config.series = (spec.series || []).map((x: any) => ({ ...x, data: (x.data || []).map((v: unknown) => (typeof v === 'number' && v > 0 ? v : null)) }));
    config.yaxis = { logarithmic: true, logBase: 10, forceNiceScale: false, labels: { padding: 4, formatter: (v: number) => (v >= 1 && Number.isInteger(Math.round(Math.log10(v) * 1e6) / 1e6) ? num(v) : '') } };
  }
  if (zoom) {
    config.chart.zoom = { enabled: true, type: 'x', autoScaleYaxis: false };
    config.chart.toolbar = { show: false, autoSelected: 'zoom' };
    config.chart.events = { zoomed: () => { zoomed.value = true; } };
  }
  if (spec.type === 'donut' || spec.type === 'pie') {
    config.labels = (spec.labels || []).map(digits);
    config.stroke = { width: 0 };
    config.plotOptions = { pie: { donut: { size: '72%', labels: { show: true, total: { show: true, label: spec.totalLabel || 'Total', fontWeight: 500, formatter: (w: any) => num(w.globals.seriesTotals.reduce((a: number, b: number) => a + b, 0)) }, value: { formatter: (v: any) => num(Number(v)) } } } } };
    config.legend.show = spec.legend !== false;
  }
  return config;
}

async function draw() {
  if (!box.value) return;
  try {
    await apex();
    if (chart) { chart.destroy(); chart = null; }
    if (!box.value) return;
    zoomed.value = false;
    chart = new (window as any).ApexCharts(box.value, build(props.spec, canLog.value && logScale.value, canZoom.value));
    chart.render();
  } catch (err) {
    if (box.value) box.value.textContent = t('The chart could not be shown.');
    console.error(err);
  }
}
let seen: IntersectionObserver | null = null;
const later = (fn: () => void) => ((window as any).requestIdleCallback ? (window as any).requestIdleCallback(fn, { timeout: 400 }) : setTimeout(fn, 60));
onMounted(() => {
  if (!box.value || !('IntersectionObserver' in window)) { later(draw); return; }
  seen = new IntersectionObserver((list) => { if (list.some((e) => e.isIntersecting)) { seen?.disconnect(); seen = null; later(draw); } }, { rootMargin: '300px' });
  seen.observe(box.value);
});
watch(() => JSON.stringify(props.spec), () => { if (chart) draw(); });
watch(logScale, () => { if (chart) draw(); });
watch(asTable, (on) => { if (!on && chart) later(() => chart && chart.updateOptions({}, false, false)); });
onBeforeUnmount(() => { seen?.disconnect(); if (chart) chart.destroy(); chart = null; box.value = null; });
</script>

<template>
  <div v-if="withTools" class="z-chart">
    <div class="z-chart-tools" role="toolbar" :aria-label="label || t('Chart')">
      <span v-if="canZoom && !asTable && !zoomed" class="z-chart-hint"><i class="ti ti-zoom-in" aria-hidden="true"></i>{{ t('Drag across the chart to zoom in') }}</span>
      <button v-if="zoomed && !asTable" type="button" class="z-chart-btn" @click="draw"><i class="ti ti-zoom-reset" aria-hidden="true"></i>{{ t('Reset zoom') }}</button>
      <button v-if="canLog && !asTable" type="button" :class="['z-chart-btn', { 'is-on': logScale }]" :aria-pressed="logScale" @click="logScale = !logScale"><i class="ti ti-math-function" aria-hidden="true"></i>{{ t('Log scale') }}</button>
      <button type="button" :class="['z-chart-btn', { 'is-on': asTable }]" :aria-pressed="asTable" @click="asTable = !asTable"><i class="ti ti-table" aria-hidden="true"></i>{{ t('Show as table') }}</button>
    </div>
    <div v-show="!asTable" ref="box" class="position-relative" role="img" :aria-label="label || t('Chart')" :style="`min-height: ${spec.height || 240}px`"></div>
    <div v-if="asTable" class="table-responsive z-chart-table">
      <table class="table table-sm mb-0">
        <caption class="visually-hidden">{{ label || t('Chart') }}</caption>
        <thead><tr><th v-for="(h, i) in table.head" :key="i" scope="col" :class="i ? 'text-end' : ''">{{ h }}</th></tr></thead>
        <tbody><tr v-for="(r, i) in table.rows" :key="i"><th scope="row" class="fw-normal">{{ r[0] }}</th><td v-for="(c, j) in r.slice(1)" :key="j" class="text-end">{{ c }}</td></tr></tbody>
      </table>
    </div>
  </div>
  <div v-else ref="box" class="position-relative" role="img" :aria-label="label || t('Chart')" :style="`min-height: ${spec.height || 240}px`"></div>
</template>
