// The filter bar of a list (partials/listFilter): search, choices and sort, all in the page, nothing reloads.
document.querySelectorAll('[data-lf]').forEach((bar) => {
  const lists = [...document.querySelectorAll(bar.dataset.lf)];
  const items = () => lists.flatMap((l) => [...l.querySelectorAll('[data-lf-text]')]);
  const none = bar.nextElementSibling && bar.nextElementSibling.matches('[data-lf-none]') ? bar.nextElementSibling : null;
  const q = bar.querySelector('[data-lf-q]'); const sort = bar.querySelector('[data-lf-sort]'); const reset = bar.querySelector('[data-lf-reset]');
  const order = new Map(items().map((el, i) => [el, i]));
  const run = () => {
    const words = (q.value || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    const picks = [...bar.querySelectorAll('[data-lf-k]')].map((s) => { s.closest('.z-pill').classList.toggle('is-on', !!s.value); return [s.dataset.lfK, s.value]; }).filter(([, v]) => v);
    let shown = 0;
    items().forEach((el) => {
      const ok = words.every((w) => el.dataset.lfText.includes(w)) && picks.every(([k, v]) => { const a = el.getAttribute('data-lf-' + k) || ''; return a === v || a.includes('|' + v + '|'); });
      el.hidden = !ok; if (ok) shown += 1;
    });
    if (sort) {
      sort.closest('.z-pill').classList.toggle('is-on', sort.selectedIndex > 0);
      const [attr, dir] = sort.value.split(':');
      lists.forEach((l) => {
        const kids = [...l.querySelectorAll(':scope > [data-lf-text], :scope > * > [data-lf-text]')];
        if (!kids.length) return;
        const box = kids[0].parentElement;
        const val = (el) => { const v = el.getAttribute('data-lf-' + attr); return v !== null && v !== '' && !isNaN(v) ? Number(v) : String(v || ''); };
        kids.sort((a, b) => {
          if (!sort.value) return order.get(a) - order.get(b);
          const x = val(a); const y = val(b); const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
          return dir === 'desc' ? -c : c;
        }).forEach((el) => box.appendChild(el));
      });
    }
    if (reset) reset.hidden = !(words.length || picks.length || (sort && sort.selectedIndex > 0));
    if (none) none.hidden = shown > 0;
    // Sections left empty go too.
    document.querySelectorAll('[data-lf-section]').forEach((s) => { s.hidden = !s.querySelector('[data-lf-text]:not([hidden])'); });
  };
  bar.addEventListener('input', run);
  bar.addEventListener('change', run);
  if (reset) reset.addEventListener('click', () => { q.value = ''; bar.querySelectorAll('select').forEach((s) => { s.selectedIndex = 0; }); run(); });
});
