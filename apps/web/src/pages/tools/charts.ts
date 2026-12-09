// Charts put in as HTML ([data-chart] with its spec as JSON), drawn with ApexCharts and Tabler's defaults
//. drawCharts(root) draws those in root not drawn yet; ApexCharts is fetched once.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { text } from '@/lib/shell';

function build(spec: any): any {
  const locale = document.documentElement.dataset.locale || text.value.lang.locale || undefined;
  const NUM = new Intl.NumberFormat(locale);
  const num = (v: unknown) => (typeof v === 'number' ? NUM.format(v) : v);
  const ZERO = NUM.format(0).charCodeAt(0) - 48;
  const digits = (s: unknown) => (ZERO ? String(s).replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + ZERO)) : String(s));
  const DAY = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const color = (name: string) => (name.startsWith('#') || name.startsWith('var(') ? name : `var(--tblr-${name})`);
  const sparkline = Boolean(spec.sparkline);
  const config: any = {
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
  const intOnly = (v: number) => (Number.isInteger(v) ? num(v) : '');
  if (spec.type === 'area' || spec.type === 'line') {
    config.stroke = { width: 2, lineCap: 'round', curve: 'smooth' };
    if (spec.type === 'area') config.fill = { opacity: 0.16, type: 'solid' };
    config.xaxis = { type: 'datetime', categories: spec.labels, labels: { padding: 0, formatter: (v: any, ts: any) => DAY.format(new Date(ts || v)) }, tooltip: { enabled: false }, axisBorder: { show: false } };
    config.tooltip = { ...config.tooltip, x: { formatter: (v: any) => DAY.format(new Date(v)) } };
    config.yaxis = { min: 0, forceNiceScale: true, labels: { padding: 4, formatter: intOnly } };
    if (spec.steps) {
      config.xaxis = { categories: spec.labels, labels: { padding: 0, formatter: (v: any) => digits(v) }, tooltip: { enabled: false }, axisBorder: { show: false } };
      config.tooltip = { ...config.tooltip, x: { formatter: (v: any) => digits(v) } };
      config.markers = { size: 4 };
    }
    if (spec.dualAxis && spec.series.length > 1) {
      config.yaxis = [
        { seriesName: spec.series[0].name, min: 0, forceNiceScale: true, labels: { padding: 4, formatter: intOnly }, title: { text: spec.series[0].name, style: { fontWeight: 500 } } },
        { seriesName: spec.series[1].name, opposite: true, min: 0, forceNiceScale: true, labels: { padding: 4, formatter: intOnly }, title: { text: spec.series[1].name, style: { fontWeight: 500 } } },
        ...spec.series.slice(2).map(() => ({ seriesName: spec.series[0].name, show: false, min: 0, forceNiceScale: true })),
      ];
      config.legend.show = true;
      config.legend.position = 'top';
      config.legend.horizontalAlign = 'right';
      config.fill = { opacity: spec.series.map((_: unknown, i: number) => (i === 0 ? 0.16 : 0)), type: 'solid' };
      config.stroke = { width: spec.series.map(() => 2), curve: 'smooth', dashArray: spec.series.map((_: unknown, i: number) => (i === 1 ? 4 : 0)) };
    }
  }
  if (spec.type === 'bar') {
    config.plotOptions = { bar: { columnWidth: (spec.labels || []).length < 4 ? '22%' : '50%', barHeight: '62%', borderRadius: 4, horizontal: Boolean(spec.horizontal), distributed: Boolean(spec.distributed) } };
    if (spec.stacked) { config.chart.stacked = true; config.plotOptions.bar.borderRadius = 2; }
    config.xaxis = { categories: spec.labels, labels: { padding: 0, formatter: (v: any) => digits(v) }, tooltip: { enabled: false }, axisBorder: { show: false } };
    config.yaxis = { min: 0, forceNiceScale: true, labels: { padding: 4, formatter: intOnly } };
    if (spec.distributed) config.legend.show = false;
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
  if (spec.type === 'radialBar') {
    config.plotOptions = { radialBar: { hollow: { size: '62%' }, track: { background: 'var(--tblr-gray-200)' }, dataLabels: { name: { show: Boolean(spec.label), offsetY: 20 }, value: { offsetY: -8, fontSize: '1.5rem', fontWeight: 600, formatter: (v: number) => `${num(Math.round(v))}%` } } } };
    config.labels = [spec.label || ''];
    config.stroke = { lineCap: 'round' };
  }
  return config;
}

function render(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-chart]:not([data-chart-done])').forEach((el) => {
    el.dataset.chartDone = '1';
    try {
      const chart = new (window as any).ApexCharts(el, build(JSON.parse(el.dataset.chart || '{}')));
      chart.render();
    } catch (err) {
      el.textContent = 'চার্ট দেখানো গেল না।';
      console.error(err);
    }
  });
}

let loading: Promise<void> | null = null;
export function drawCharts(root: ParentNode = document): void {
  if ((window as any).ApexCharts) { render(root); return; }
  if (!loading) {
    loading = new Promise((done) => {
      const s = document.createElement('script');
      s.src = '/vendor/apexcharts/apexcharts.min.js';
      s.onload = () => done();
      document.head.appendChild(s);
    });
  }
  void loading.then(() => render(root));
}
