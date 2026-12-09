// Date picker: every date and date-time field opens Zury's own calendar
// panel instead of the browser's. The field itself stays and carries the value (it is only hidden); a button in
// its place shows the date in the page's language and opens the panel. A start and an end field side by side are
// a pair: the panel shades the days between them, an end can't fall before its start, and the end's panel
// offers lengths from the start (+7, +15, +30 days) and says how long the event runs.
import { escapeHtml as esc } from './html';
import { appear, zt, REFRESHED } from './uiBase';

type DateInput = HTMLInputElement;
const SELECTOR = 'input[type="date"], input[type="datetime-local"]';
const PAIRS: Record<string, string> = { startDate: 'endDate', startsAt: 'endsAt', from: 'to', start: 'end' };
const buttons = new WeakMap<DateInput, HTMLButtonElement>();

const pad = (n: number): string => String(n).padStart(2, '0');
const ymd = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = (v: string | null | undefined): Date | null => {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(v || '');
  return m ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
};
const dayOnly = (d: Date): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate());

// The other field of a start/end pair, and whether this one is the end.
function pairOf(input: DateInput): { other: DateInput | null; isEnd: boolean } {
  const form: ParentNode = input.form || input.closest('form') || document;
  const name = input.name || '';
  for (const [a, b] of Object.entries(PAIRS)) {
    const other = name.endsWith(a) ? name.slice(0, -a.length) + b : name.endsWith(b) ? name.slice(0, -b.length) + a : '';
    if (other) {
      const o = form.querySelector<DateInput>(`[name="${CSS.escape(other)}"]`);
      if (o && o.matches(SELECTOR)) return { other: o, isEnd: name.endsWith(b) };
    }
  }
  const box = input.closest('.z-set-control, .z-dp-pair');
  const both = box ? [...box.querySelectorAll<DateInput>(SELECTOR)] : [];
  if (both.length === 2) return { other: both[0] === input ? both[1] : both[0], isEnd: both[1] === input };
  return { other: null, isEnd: false };
}

let refreshFn: (input: DateInput) => void = () => {};
// A value set by a script shows on the button too.
export function dateRefresh(input: HTMLInputElement): void { refreshFn(input); }

export function installDatePicker(): void {
  const loc = document.documentElement.dataset.locale || document.documentElement.lang || 'en-GB';
  const fmtDay = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtTime = new Intl.DateTimeFormat(loc, { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' });
  const period = (h: number): string => (new Intl.DateTimeFormat(loc, { hour: 'numeric', hourCycle: 'h12' }).formatToParts(new Date(2026, 0, 1, h)).find((x) => x.type === 'dayPeriod') || { value: h < 12 ? 'AM' : 'PM' }).value;
  const AMPM = [period(0), period(12)];
  const fmtNum = new Intl.NumberFormat(loc);
  const monthNames = [...Array(12)].map((_, i) => new Intl.DateTimeFormat(loc, { month: 'long' }).format(new Date(2026, i, 1)));
  let weekStart = 0;
  try {
    const wi = new Intl.Locale(loc) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const info = wi.getWeekInfo ? wi.getWeekInfo() : wi.weekInfo;
    if (info) weekStart = info.firstDay % 7;
  } catch { /* Sunday */ }
  const dayNames = [...Array(7)].map((_, i) => new Intl.DateTimeFormat(loc, { weekday: 'narrow' }).format(new Date(2026, 1, 1 + ((i + weekStart) % 7))));

  function label(input: DateInput): string {
    const d = parse(input.value);
    if (!d) return '';
    return input.type === 'datetime-local' ? `${fmtDay.format(d)}, ${fmtTime.format(d)}` : fmtDay.format(d);
  }

  function refresh(input: DateInput): void {
    const btn = buttons.get(input);
    if (!btn) return;
    const txt = label(input);
    btn.querySelector('span')!.textContent = txt || '—';
    btn.classList.toggle('is-empty', !txt);
    btn.classList.toggle('is-invalid', input.classList.contains('is-invalid'));
    btn.disabled = input.disabled || input.readOnly;
  }
  refreshFn = refresh;

  function enhance(input: DateInput): void {
    if (buttons.has(input) || input.closest('[data-native-date]')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = [...input.classList].filter((c) => c !== 'z-dp-in').join(' ') + ' z-dp-btn';
    if (!btn.classList.contains('form-control')) btn.classList.add('form-control');
    btn.innerHTML = '<i class="ti ti-calendar"></i><span></span>';
    const name = input.getAttribute('aria-label') || input.title;
    if (name) { btn.title = name; btn.setAttribute('aria-label', name); }
    btn.setAttribute('aria-haspopup', 'dialog');
    input.classList.add('z-dp-in');
    input.tabIndex = -1;
    input.after(btn);
    buttons.set(input, btn);
    btn.addEventListener('click', () => open(input));
    input.addEventListener('focus', () => btn.focus());
    input.addEventListener('change', () => refresh(input));
    input.addEventListener('invalid', () => btn.classList.add('is-invalid'));
    refresh(input);
  }

  // The panel: one at a time, made fresh on each opening.
  let panel: HTMLDivElement | null = null;
  let state: { input: DateInput; year: number; month: number; focus: Date } | null = null;

  function close(back?: boolean): void {
    if (!panel) return;
    panel.remove();
    panel = null;
    const inp = state && state.input;
    state = null;
    const btn = inp && buttons.get(inp);
    if (back && btn) btn.focus();
  }

  function set(input: DateInput, d: Date, keepTime: boolean): void {
    const old = parse(input.value);
    if (input.type === 'datetime-local') {
      const { isEnd } = pairOf(input);
      const h = keepTime && old ? old.getHours() : isEnd ? 23 : 0;
      const m = keepTime && old ? old.getMinutes() : isEnd ? 59 : 0;
      input.value = `${ymd(d)}T${pad(h)}:${pad(m)}`;
    } else input.value = ymd(d);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function open(input: DateInput): void {
    if (panel && state && state.input === input) return close(true);
    close();
    const sel = parse(input.value);
    const today = dayOnly(new Date());
    const view = sel || today;
    state = { input, year: view.getFullYear(), month: view.getMonth(), focus: dayOnly(sel || today) };
    panel = document.createElement('div');
    panel.className = 'z-dp';
    panel.setAttribute('role', 'dialog');
    document.body.append(panel);
    draw();
    place();
    panel.querySelector<HTMLElement>('.z-dp-day.is-focus')?.focus();
  }

  function place(): void {
    if (!panel || !state) return;
    const btn = buttons.get(state.input);
    if (!btn) return;
    const r = btn.getBoundingClientRect();
    if (innerWidth < 576) { panel.classList.add('is-sheet'); panel.style.left = panel.style.top = ''; return; }
    panel.classList.remove('is-sheet');
    const w = panel.offsetWidth;
    const h = panel.offsetHeight;
    const left = Math.min(Math.max(8, r.left), innerWidth - w - 8);
    let top = r.bottom + 6;
    if (top + h > innerHeight - 8 && r.top - h - 6 > 8) top = r.top - h - 6;
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }

  function draw(): void {
    if (!panel || !state) return;
    const { input, year, month, focus } = state;
    const sel = parse(input.value);
    const selDay = sel && dayOnly(sel);
    const { other, isEnd } = pairOf(input);
    const otherParsed = other ? parse(other.value) : null;
    const otherDay = otherParsed ? dayOnly(otherParsed) : null;
    const rangeA = isEnd ? otherDay : selDay;
    const rangeB = isEnd ? selDay : otherDay;
    const minP = parse(input.min); const maxP = parse(input.max);
    const minD = minP ? dayOnly(minP) : null;
    const maxD = maxP ? dayOnly(maxP) : null;
    const lo = [minD, isEnd ? otherDay : null].filter((x): x is Date => !!x).sort((a, b) => +b - +a)[0] || null;
    const hi = maxD;
    const today = dayOnly(new Date());
    const first = new Date(year, month, 1);
    const lead = (first.getDay() - weekStart + 7) % 7;
    const start = new Date(year, month, 1 - lead);
    const years: number[] = [];
    for (let y = Math.min(year, today.getFullYear()) - 10; y <= Math.max(year, today.getFullYear()) + 10; y++) years.push(y);
    let days = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const t = +d;
      const cls = ['z-dp-day'];
      if (d.getMonth() !== month) cls.push('is-out');
      if (t === +today) cls.push('is-today');
      if (selDay && t === +selDay) cls.push('is-sel');
      if (otherDay && t === +otherDay) cls.push('is-other');
      if (rangeA && rangeB && t > +rangeA && t < +rangeB) cls.push('is-range');
      if (t === +focus) cls.push('is-focus');
      const off = (lo && t < +lo) || (hi && t > +hi);
      days += `<button type="button" class="${cls.join(' ')}" data-day="${ymd(d)}" tabindex="${t === +focus ? 0 : -1}"${off ? ' disabled' : ''} aria-label="${fmtDay.format(d)}"${selDay && t === +selDay ? ' aria-pressed="true"' : ''}>${fmtNum.format(d.getDate())}</button>`;
      if (i === 34 && new Date(start.getFullYear(), start.getMonth(), start.getDate() + 35).getMonth() !== month) break;
    }
    const isTime = input.type === 'datetime-local';
    const lengths = isEnd && otherDay ? [7, 15, 30] : [];
    const span = isEnd && otherDay && selDay ? Math.round((+selDay - +otherDay) / 864e5) + 1 : 0;
    const two = (n: number): string => fmtNum.format(100 + n).slice(-2);
    const dis = sel ? '' : ' disabled';
    const clear = input.required || !input.value ? '' : `<button type="button" class="z-dp-nav" data-clear title="${esc(zt('Clear'))}"><i class="ti ti-x"></i></button>`;
    const hh = sel ? sel.getHours() % 12 || 12 : 12;
    const mm = sel ? sel.getMinutes() : 0;
    panel.innerHTML = `
      <div class="z-dp-head">
        <button type="button" class="z-dp-nav" data-move="-1" title="${esc(zt('Previous month'))}"><i class="ti ti-chevron-left"></i></button>
        <select class="z-dp-month">${monthNames.map((m, i) => `<option value="${i}"${i === month ? ' selected' : ''}>${esc(m)}</option>`).join('')}</select>
        <select class="z-dp-year">${years.map((y) => `<option value="${y}"${y === year ? ' selected' : ''}>${fmtNum.format(y).replace(/[,٬]/g, '')}</option>`).join('')}</select>
        <button type="button" class="z-dp-nav" data-move="1" title="${esc(zt('Next month'))}"><i class="ti ti-chevron-right"></i></button>
        <button type="button" class="z-dp-today" data-today>${esc(zt('Today'))}</button>
      </div>
      <div class="z-dp-grid">${dayNames.map((n) => `<span class="z-dp-wd">${esc(n)}</span>`).join('')}${days}</div>
      ${lengths.length ? `<div class="z-dp-len">${span > 0 ? `<span class="z-dp-span">${esc(zt('{n} days', { n: span }))}</span>` : ''}${lengths.map((n) => `<button type="button" class="z-dp-chip" data-len="${n}">+${fmtNum.format(n)}</button>`).join('')}</div>` : ''}
      ${isTime ? `<div class="z-dp-foot">
        <select class="z-dp-hm" data-hm="h" aria-label="hh"${dis}>${[...Array(12)].map((_, i) => `<option value="${i + 1}"${i + 1 === hh ? ' selected' : ''}>${two(i + 1)}</option>`).join('')}</select><b>:</b><select class="z-dp-hm" data-hm="m" aria-label="mm"${dis}>${[...Array(60)].map((_, i) => `<option value="${i}"${i === mm ? ' selected' : ''}>${two(i)}</option>`).join('')}</select>
        <span class="z-dp-ampm">${AMPM.map((x, i) => `<button type="button" data-ampm="${i}" class="${sel && (sel.getHours() >= 12) === !!i ? 'is-on' : ''}"${dis}>${esc(x)}</button>`).join('')}</span>
        <span class="ms-auto"></span>${clear}
        <button type="button" class="btn btn-primary btn-icon z-dp-ok" data-done title="${esc(zt('Done'))}"><i class="ti ti-check"></i></button>
      </div>` : clear ? `<div class="z-dp-foot"><span class="ms-auto"></span>${clear}</div>` : ''}`;
  }

  function go(d: Date): void {
    if (!panel || !state) return;
    state.focus = dayOnly(d);
    state.year = d.getFullYear();
    state.month = d.getMonth();
    draw();
    place();
    panel.querySelector<HTMLElement>('.z-dp-day.is-focus')?.focus();
  }

  document.addEventListener('click', (e) => {
    if (!panel || !state) return;
    const target = e.target as Node;
    if (!panel.contains(target)) {
      const btn = buttons.get(state.input);
      if (!btn || !btn.contains(target)) close();
      return;
    }
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!b || b.disabled) return;
    const inp = state.input;
    const cur = (): Date => parse(inp.value) || dayOnly(new Date());
    if (b.dataset.day) {
      set(inp, parse(b.dataset.day)!, true);
      if (inp.type === 'date') return close(true);
      state.focus = parse(b.dataset.day)!;
      draw();
    } else if (b.dataset.move) {
      go(new Date(state.year, state.month + +b.dataset.move, Math.min(state.focus.getDate(), 28)));
    } else if ('today' in b.dataset) {
      go(dayOnly(new Date()));
    } else if (b.dataset.len) {
      const { other } = pairOf(inp);
      const o = other && parse(other.value);
      if (!o) return;
      const s = dayOnly(o);
      set(inp, new Date(s.getFullYear(), s.getMonth(), s.getDate() + +b.dataset.len - 1), true);
      go(cur());
    } else if (b.dataset.time) {
      inp.value = `${ymd(cur())}T${b.dataset.time}`;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      draw();
    } else if (b.dataset.ampm) {
      const d = cur();
      const h = (d.getHours() % 12) + (+b.dataset.ampm ? 12 : 0);
      inp.value = `${ymd(d)}T${pad(h)}:${pad(d.getMinutes())}`;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      draw();
    } else if ('clear' in b.dataset) {
      inp.value = '';
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      close(true);
    } else if ('done' in b.dataset) close(true);
  });

  document.addEventListener('change', (e) => {
    if (!panel || !state || !panel.contains(e.target as Node)) return;
    const t = e.target as HTMLElement;
    if (t.matches('.z-dp-month, .z-dp-year')) {
      go(new Date(+panel.querySelector<HTMLSelectElement>('.z-dp-year')!.value, +panel.querySelector<HTMLSelectElement>('.z-dp-month')!.value, Math.min(state.focus.getDate(), 28)));
    } else if (t.dataset.hm) {
      const d = parse(state.input.value) || dayOnly(new Date());
      const h12 = Math.min(12, Math.max(1, +panel.querySelector<HTMLSelectElement>('[data-hm=h]')!.value || 12));
      const h = (h12 % 12) + (d.getHours() >= 12 ? 12 : 0);
      const m = Math.min(59, Math.max(0, +panel.querySelector<HTMLSelectElement>('[data-hm=m]')!.value || 0));
      state.input.value = `${ymd(d)}T${pad(h)}:${pad(m)}`;
      state.input.dispatchEvent(new Event('change', { bubbles: true }));
      draw();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!panel || !state) return;
    if (e.key === 'Escape') { e.preventDefault(); return close(true); }
    const t = e.target as Element | null;
    if (!t || !t.classList || !t.classList.contains('z-dp-day')) return;
    const f = state.focus;
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 } as Record<string, number>)[e.key];
    if (step) { e.preventDefault(); go(new Date(f.getFullYear(), f.getMonth(), f.getDate() + step)); }
    else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); go(new Date(f.getFullYear(), f.getMonth() + (e.key === 'PageUp' ? -1 : 1), Math.min(f.getDate(), 28))); }
  });

  addEventListener('resize', place);
  addEventListener('scroll', place, true);

  // Every such field, also those a page draws later.
  appear(SELECTOR, (el) => enhance(el as DateInput));
  document.addEventListener(REFRESHED, () => { close(); document.querySelectorAll<DateInput>(SELECTOR).forEach(enhance); });
  // A value set by a script (copying dates, a form reset) shows on the button too.
  document.addEventListener('reset', (e) => setTimeout(() => (e.target as Element).querySelectorAll<DateInput>(SELECTOR).forEach(refresh)));
}
