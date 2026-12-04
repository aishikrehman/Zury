// Renders [data-chart] elements with ApexCharts using Tabler's chart defaults.
// ApexCharts is only downloaded on pages that actually contain a chart.
(function () {

  // Numbers in the page's language (Bangla digits on the Bangla interface).
  const NUM = new Intl.NumberFormat(document.documentElement.dataset.locale || document.documentElement.lang || undefined);
  const num = (v) => (typeof v === 'number' ? NUM.format(v) : v);
  // Digits inside labels (years, dates) in the page's digits too.
  const LOCALE = document.documentElement.dataset.locale || document.documentElement.lang || undefined;
  const ZERO = NUM.format(0).charCodeAt(0) - 48;
  const digits = (s) => (ZERO ? String(s).replace(/[0-9]/g, (d) => String.fromCharCode(d.charCodeAt(0) + ZERO)) : String(s));
  const DAY = new Intl.DateTimeFormat(LOCALE, { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const color = (name) => (name.startsWith('#') || name.startsWith('var(') ? name : `var(--tblr-${name})`);

  function build(spec) {
    const sparkline = Boolean(spec.sparkline);
    const config = {
      chart: {
        type: spec.type,
        height: spec.height || 240,
        fontFamily: 'inherit',
        parentHeightOffset: 0,
        toolbar: { show: false },
        // No zooming or selecting: a touch on a phone used to zoom in with no way back.
        zoom: { enabled: false },
        selection: { enabled: false },
        sparkline: { enabled: sparkline },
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
      config.xaxis = { type: 'datetime', categories: spec.labels, labels: { padding: 0, formatter: (v, ts) => DAY.format(new Date(ts || v)) }, tooltip: { enabled: false }, axisBorder: { show: false } };
      config.tooltip = { ...config.tooltip, x: { formatter: (v) => DAY.format(new Date(v)) } };
      config.yaxis = { min: 0, forceNiceScale: true, labels: { padding: 4, formatter: (v) => (Number.isInteger(v) ? num(v) : '') } };
      // Named steps (editions) instead of days along the bottom.
      if (spec.steps) {
        config.xaxis = { categories: spec.labels, labels: { padding: 0, formatter: (v) => digits(v) }, tooltip: { enabled: false }, axisBorder: { show: false } };
        config.tooltip = { ...config.tooltip, x: { formatter: (v) => digits(v) } };
        config.markers = { size: 4 };
      }
      if (spec.dualAxis && spec.series.length > 1) {
        const fmt = (v) => (Number.isInteger(v) ? num(v) : '');
        config.yaxis = [
          { seriesName: spec.series[0].name, min: 0, forceNiceScale: true, labels: { padding: 4, formatter: fmt }, title: { text: spec.series[0].name, style: { fontWeight: 500 } } },
          { seriesName: spec.series[1].name, opposite: true, min: 0, forceNiceScale: true, labels: { padding: 4, formatter: fmt }, title: { text: spec.series[1].name, style: { fontWeight: 500 } } },
          // Any further series (reviews per day) share the first axis.
          ...spec.series.slice(2).map(() => ({ seriesName: spec.series[0].name, show: false, min: 0, forceNiceScale: true })),
        ];
        config.legend.show = true;
        config.legend.position = 'top';
        config.legend.horizontalAlign = 'right';
        config.fill = { opacity: spec.series.map((x, i) => (i === 0 ? 0.16 : 0)), type: 'solid' };
        config.stroke = { width: spec.series.map(() => 2), curve: 'smooth', dashArray: spec.series.map((x, i) => (i === 1 ? 4 : 0)) };
      }
    }
    if (spec.type === 'bar') {
      config.plotOptions = { bar: { columnWidth: (spec.labels || []).length < 4 ? '22%' : '50%', barHeight: '62%', borderRadius: 4, horizontal: Boolean(spec.horizontal), distributed: Boolean(spec.distributed) } };
      if (spec.stacked) { config.chart.stacked = true; config.plotOptions.bar.borderRadius = 2; }
      config.xaxis = { categories: spec.labels, labels: { padding: 0, formatter: (v) => digits(v) }, tooltip: { enabled: false }, axisBorder: { show: false } };
      config.yaxis = { min: 0, forceNiceScale: true, labels: { padding: 4, formatter: (v) => (Number.isInteger(v) ? num(v) : '') } };
      if (spec.distributed) config.legend.show = false;
      // Horizontal bars: the names on the left axis as they are; numbers along the bottom.
      if (spec.horizontal) { config.yaxis = { labels: { maxWidth: 150, style: { fontSize: '13px' }, formatter: (v) => { const s = digits(v); return s.length > 14 ? s.slice(0, 13) + '…' : s; } } }; config.grid = { ...(config.grid || {}), padding: { left: 8, right: 8 } }; config.xaxis.labels = { padding: 0, formatter: (v) => (Number.isInteger(Number(v)) ? num(Number(v)) : '') }; }
    }
    if (spec.type === 'donut' || spec.type === 'pie') {
      config.labels = (spec.labels || []).map(digits);
      config.stroke = { width: 0 };
      config.plotOptions = { pie: { donut: { size: '72%', labels: { show: true, total: { show: true, label: spec.totalLabel || 'Total', fontWeight: 500, formatter: (w) => num(w.globals.seriesTotals.reduce((a, b) => a + b, 0)) }, value: { formatter: (v) => num(Number(v)) } } } } };
      config.legend.show = spec.legend !== false;
    }
    if (spec.type === 'radialBar') {
      config.plotOptions = {
        radialBar: {
          hollow: { size: '62%' },
          track: { background: 'var(--tblr-gray-200)' },
          dataLabels: { name: { show: Boolean(spec.label), offsetY: 20 }, value: { offsetY: -8, fontSize: '1.5rem', fontWeight: 600, formatter: (v) => `${num(Math.round(v))}%` } },
        },
      };
      config.labels = [spec.label || ''];
      config.stroke = { lineCap: 'round' };
    }
    return config;
  }

  // Draws every chart not drawn yet, in root (the page, or a part put in later: window.zuryCharts(part)).
  function render(root) {
    (root || document).querySelectorAll('[data-chart]:not([data-chart-done])').forEach((el) => {
      el.dataset.chartDone = '1';
      try {
        const chart = new window.ApexCharts(el, build(JSON.parse(el.dataset.chart)));
        chart.render();
      } catch (err) {
        el.textContent = 'চার্ট দেখানো গেল না।';
        console.error(err);
      }
    });
  }

  let loading = null;
  function go(root) {
    if (window.ApexCharts) return render(root);
    if (!loading) {
      loading = new Promise((done) => {
        const script = document.createElement('script');
        script.src = '/vendor/apexcharts/apexcharts.min.js';
        script.onload = done;
        document.head.appendChild(script);
      });
    }
    loading.then(() => render(root));
  }
  window.zuryCharts = go;
  go(document);
})();
