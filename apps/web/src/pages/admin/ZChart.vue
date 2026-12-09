<!-- A chart: ApexCharts with Tabler's defaults,
     its script fetched only on pages that have a chart. -->
<script setup lang="ts">
/* eslint-disable @typescript-eslint/no-explicit-any */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { text } from '@/lib/shell';

const props = defineProps<{ spec: Record<string, any>; label?: string }>();
const box = ref<HTMLElement | null>(null);
let chart: any = null;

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

function build(spec: Record<string, any>): Record<string, any> {
  const locale = text.value.lang.locale || undefined;
  const NUM = new Intl.NumberFormat(locale);
  const num = (v: unknown) => (typeof v === 'number' ? NUM.format(v) : v);
  const ZERO = NUM.format(0).charCodeAt(0) - 48;
  const digits = (s: unknown) => (ZERO ? String(s).replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + ZERO)) : String(s));
  const DAY = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const color = (name: string) => (name.startsWith('#') || name.startsWith('var(') ? name : `var(--tblr-${name})`);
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
    if (spec.distributed) config.legend.show = false;
    // Horizontal bars: the names on the left axis as they are; numbers along the bottom.
    if (spec.horizontal) {
      config.yaxis = { labels: { maxWidth: 150, style: { fontSize: '13px' }, formatter: (v: any) => { const s = digits(v); return s.length > 14 ? s.slice(0, 13) + '…' : s; } } };
      config.grid = { ...(config.grid || {}), padding: { left: 8, right: 8 } };
      config.xaxis.labels = { padding: 0, formatter: (v: any) => (Number.isInteger(Number(v)) ? num(Number(v)) : '') };
    }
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
    chart = new (window as any).ApexCharts(box.value, build(props.spec));
    chart.render();
  } catch (err) {
    if (box.value) box.value.textContent = 'চার্ট দেখানো গেল না।';
    console.error(err);
  }
}
// Drawn once the page is on screen and the chart comes near it, when the browser is free: drawing a chart is
// slow, and a page that waits for it feels stuck.
let seen: IntersectionObserver | null = null;
const later = (fn: () => void) => ((window as any).requestIdleCallback ? (window as any).requestIdleCallback(fn, { timeout: 400 }) : setTimeout(fn, 60));
onMounted(() => {
  if (!box.value || !('IntersectionObserver' in window)) { later(draw); return; }
  seen = new IntersectionObserver((list) => { if (list.some((e) => e.isIntersecting)) { seen?.disconnect(); seen = null; later(draw); } }, { rootMargin: '300px' });
  seen.observe(box.value);
});
watch(() => JSON.stringify(props.spec), () => { if (chart) draw(); });
onBeforeUnmount(() => { seen?.disconnect(); if (chart) chart.destroy(); chart = null; box.value = null; });
</script>

<template><div ref="box" class="position-relative" role="img" :aria-label="label || text.t('Chart')" :style="`min-height: ${spec.height || 240}px`"></div></template>
