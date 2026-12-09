// Page scripts for lists of events, editions and series, done on the elements a page draws:
// the filter bar (public/js/listfilter.js) and the source chips and their shortcuts (public/js/sources.js).

/** The filter bar of a list (ListFilter.vue): search, choices and sort, all in the page. Returns an undo. */
export function installListFilter(bar: HTMLElement): () => void {
  const lists = [...document.querySelectorAll<HTMLElement>(bar.dataset.lf || '')];
  const items = () => lists.flatMap((l) => [...l.querySelectorAll<HTMLElement>('[data-lf-text]')]);
  const none = bar.nextElementSibling && bar.nextElementSibling.matches('[data-lf-none]') ? bar.nextElementSibling as HTMLElement : null;
  const q = bar.querySelector<HTMLInputElement>('[data-lf-q]')!;
  const sort = bar.querySelector<HTMLSelectElement>('[data-lf-sort]');
  const reset = bar.querySelector<HTMLElement>('[data-lf-reset]');
  const order = new Map(items().map((el, i) => [el, i]));
  const run = () => {
    const words = (q.value || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const picks = [...bar.querySelectorAll<HTMLSelectElement>('[data-lf-k]')].map((s) => { s.closest('.z-pill')!.classList.toggle('is-on', !!s.value); return [s.dataset.lfK || '', s.value]; }).filter(([, v]) => v);
    let shown = 0;
    items().forEach((el) => {
      const ok = words.every((w) => (el.dataset.lfText || '').includes(w)) && picks.every(([k, v]) => { const a = el.getAttribute('data-lf-' + k) || ''; return a === v || a.includes('|' + v + '|'); });
      el.hidden = !ok; if (ok) shown += 1;
    });
    if (sort) {
      sort.closest('.z-pill')!.classList.toggle('is-on', sort.selectedIndex > 0);
      const [attr, dir] = sort.value.split(':');
      lists.forEach((l) => {
        const kids = [...l.querySelectorAll<HTMLElement>(':scope > [data-lf-text], :scope > * > [data-lf-text]')];
        if (!kids.length) return;
        const box = kids[0].parentElement!;
        const val = (el: HTMLElement) => { const v = el.getAttribute('data-lf-' + attr); return v !== null && v !== '' && !isNaN(Number(v)) ? Number(v) : String(v || ''); };
        kids.sort((a, b) => {
          if (!sort.value) return (order.get(a) ?? 0) - (order.get(b) ?? 0);
          const x = val(a); const y = val(b);
          const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
          return dir === 'desc' ? -c : c;
        }).forEach((el) => box.appendChild(el));
      });
    }
    if (reset) reset.hidden = !(words.length || picks.length || (sort && sort.selectedIndex > 0));
    if (none) none.hidden = shown > 0;
    document.querySelectorAll<HTMLElement>('[data-lf-section]').forEach((s) => { s.hidden = !s.querySelector('[data-lf-text]:not([hidden])'); });
  };
  const onReset = () => { q.value = ''; bar.querySelectorAll('select').forEach((s) => { s.selectedIndex = 0; }); run(); };
  bar.addEventListener('input', run);
  bar.addEventListener('change', run);
  reset?.addEventListener('click', onReset);
  return () => { bar.removeEventListener('input', run); bar.removeEventListener('change', run); reset?.removeEventListener('click', onReset); };
}

/** The events' source chips (all / bundle / Feather / Fountain / tracked / made in Zury), for cards and table alike. */
export function srcChip(e: MouseEvent) {
  const b = (e.target as Element).closest<HTMLElement>('[data-src-k]');
  const bar = b && b.closest<HTMLElement>('[data-src-filter]');
  if (!b || !bar) return;
  bar.querySelectorAll('[data-src-k]').forEach((x) => x.classList.toggle('is-on', x === b));
  const k = b.dataset.srcK || 'all';
  const sel = (bar.dataset.srcFilter || '').split(',').map((x) => x.trim() + ' > [data-src]').join(', ');
  document.querySelectorAll<HTMLElement>(sel).forEach((el) => el.classList.toggle('is-src-off', k !== 'all' && !(el.dataset.src || '').split(' ').includes(k)));
}

/** The sync panel's counts: show just those events in the list below. */
export function srcGo(e: MouseEvent) {
  const go = (e.target as Element).closest<HTMLElement>('[data-src-go]');
  if (!go) return;
  const chip = document.querySelector<HTMLElement>(`[data-src-filter] [data-src-k="${go.dataset.srcGo}"]`);
  if (chip) chip.click();
  const to = document.querySelector('[data-src-filter]') || document.querySelector('#ed-list, #ed-events, #sr-eds, #sr-evs');
  if (to) to.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/** A form's fields as an object (repeated names become lists). */
export function formBody(form: HTMLFormElement, by?: HTMLElement | null): Record<string, unknown> {
  const fd = by ? new (FormData as unknown as new (f: HTMLFormElement, s: HTMLElement) => FormData)(form, by) : new FormData(form);
  const out: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) {
    if (k === '_csrf') continue;
    const val = String(v);
    if (k in out) out[k] = ([] as unknown[]).concat(out[k], val);
    else out[k] = val;
  }
  return out;
}
