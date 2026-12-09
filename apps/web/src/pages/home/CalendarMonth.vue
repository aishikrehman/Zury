<!-- One month of events, on the home page and the dashboard. The month
     buttons change the address's ?month= in place; the page loads that month (emit `month`). -->
<script setup lang="ts">
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { i18n } from '@zury/shared';
import { shell, text } from '@/lib/shell';

interface CalEvent { id: number; title: string; startDate: string; endDate: string; href: string; color: string }
const props = defineProps<{ cal: { year: number; month: number; events: CalEvent[] }; lang?: string; extra?: Record<string, string> }>();
const emit = defineEmits<{ (e: 'month', month: string | null): void }>();
const route = useRoute();
const router = useRouter();
const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const fmtN = (n: unknown) => text.value.formatNumber(n);

const v = computed(() => {
  const cal = props.cal;
  const loc = (i18n.LANGUAGES[props.lang || ''] || shell.lang || i18n.LANGUAGES.en).locale;
  const first = new Date(Date.UTC(cal.year, cal.month, 1));
  const daysIn = new Date(Date.UTC(cal.year, cal.month + 1, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // weeks start on Monday
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysIn }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const ym = (y: number, m: number) => `${y}-${String(m + 1).padStart(2, '0')}`;
  const prev = cal.month === 0 ? ym(cal.year - 1, 11) : ym(cal.year, cal.month - 1);
  const next = cal.month === 11 ? ym(cal.year + 1, 0) : ym(cal.year, cal.month + 1);
  const fmt = (opts: Intl.DateTimeFormatOptions, d: Date) => new Intl.DateTimeFormat(loc, { timeZone: 'UTC', ...opts }).format(d);
  const dayStart = (d: number) => Date.UTC(cal.year, cal.month, d);
  const on = (d: number) => cal.events.filter((e) => new Date(e.startDate).getTime() < dayStart(d) + 86400000 && new Date(e.endDate).getTime() >= dayStart(d));
  const now = new Date();
  const monthStart = first.getTime();
  const monthEnd = Date.UTC(cal.year, cal.month + 1, 1);
  const short = (d: string) => fmt({ day: 'numeric', month: 'short' }, new Date(d));
  return {
    prev, next,
    monthTitle: fmt({ month: 'long', year: 'numeric' }, first),
    weekdays: Array.from({ length: 7 }, (_, i) => fmt({ weekday: 'short' }, new Date(Date.UTC(2024, 0, 1 + i)))),
    cells: cells.map((d, i) => ({ d, i, evs: d ? on(d) : [], today: !!d && now.getUTCFullYear() === cal.year && now.getUTCMonth() === cal.month && now.getUTCDate() === d, start: d ? dayStart(d) : 0 })),
    starting: cal.events.filter((e) => new Date(e.startDate).getTime() >= monthStart).length,
    ending: cal.events.filter((e) => new Date(e.endDate).getTime() < monthEnd).length,
    running: cal.events.filter((e) => new Date(e.startDate).getTime() <= now.getTime() && new Date(e.endDate).getTime() >= now.getTime()).length,
    short,
  };
});
const qs = (m: string | null) => `?${new URLSearchParams({ ...(m ? { month: m } : {}), ...(props.extra || {}) }).toString()}`;
function go(m: string | null) {
  const query = { ...route.query };
  if (m) query.month = m; else delete query.month;
  router.replace({ query, hash: route.hash });
  emit('month', m);
}
</script>

<template>
<div class="card z-month" id="calendar">
  <div class="card-header">
    <h3 class="card-title">{{ v.monthTitle }}</h3>
    <div class="card-actions btn-list">
      <a class="btn btn-sm btn-icon" data-swap="calendar" :href="qs(v.prev)" :aria-label="t('Previous month')" @click.prevent="go(v.prev)"><i class="ti ti-chevron-left"></i></a>
      <a class="btn btn-sm" data-swap="calendar" :href="qs(null)" @click.prevent="go(null)">{{ t('Today') }}</a>
      <a class="btn btn-sm btn-icon" data-swap="calendar" :href="qs(v.next)" :aria-label="t('Next month')" @click.prevent="go(v.next)"><i class="ti ti-chevron-right"></i></a>
    </div>
  </div>
  <div class="z-month-body">
    <div class="z-cal">
      <div v-for="(w, i) in v.weekdays" :key="`h${i}`" :class="`z-cal-head${i > 4 ? ' is-weekend' : ''}`">{{ w }}</div>
      <div v-for="cell in v.cells" :key="`c${cell.i}`" :class="`z-cal-day${cell.d ? '' : ' z-cal-empty'}${cell.today ? ' z-cal-today' : ''}${cell.i % 7 > 4 ? ' is-weekend' : ''}`">
        <template v-if="cell.d">
          <span class="z-cal-num">{{ fmtN(cell.d) }}</span>
          <a v-for="e in cell.evs.slice(0, 2)" :key="e.id" :class="`z-cal-ev${new Date(e.startDate).getTime() >= cell.start ? ' is-start' : ''}`" :style="`--z-proj: ${e.color}`" :href="e.href" :title="`${e.title} · ${v.short(e.startDate)} – ${v.short(e.endDate)}`">{{ e.title }}</a>
          <span v-if="cell.evs.length > 2" class="z-cal-more">{{ t('+{n} more', { n: cell.evs.length - 2 }) }}</span>
        </template>
      </div>
    </div>
    <aside class="z-month-side">
      <div class="z-month-stats">
        <div><b>{{ fmtN(cal.events.length) }}</b><span>{{ t('This month') }}</span></div>
        <div><b>{{ fmtN(v.running) }}</b><span>{{ t('Running now') }}</span></div>
        <div><b>{{ fmtN(v.starting) }}</b><span>{{ t('Starting') }}</span></div>
        <div><b>{{ fmtN(v.ending) }}</b><span>{{ t('Ending') }}</span></div>
      </div>
      <p v-if="!cal.events.length" class="text-secondary small m-0">{{ t('No events this month.') }}</p>
      <template v-else>
        <ol class="z-month-list">
          <li v-for="e in cal.events.slice(0, 8)" :key="e.id" :style="`--z-proj: ${e.color}`"><a :href="e.href"><span class="z-month-dot"></span><span class="text-truncate">{{ e.title }}</span></a><small>{{ v.short(e.startDate) }} – {{ v.short(e.endDate) }}</small></li>
        </ol>
        <a v-if="cal.events.length > 8" class="small" href="/events">{{ t('+{n} more', { n: cal.events.length - 8 }) }}</a>
      </template>
    </aside>
  </div>
</div>
</template>
