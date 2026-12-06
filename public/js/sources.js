// Sync and track: each tracked item's numbers (and whether it is an umbrella), read after the page.
// The sync panel's counts: show just those events in the list below.
document.addEventListener('click', (e) => {
  const go = e.target.closest('[data-src-go]');
  if (!go) return;
  const chip = document.querySelector(`[data-src-filter] [data-src-k="${go.dataset.srcGo}"]`);
  if (chip) chip.click();
  const to = document.querySelector('[data-src-filter]') || document.querySelector('#ed-list, #ed-events, #sr-eds, #sr-evs');
  if (to) to.scrollIntoView({ behavior: 'smooth', block: 'center' });
});
// The events' source filter (all / umbrella / single / tracked / made in Zury), for cards and table alike.
(function () {
  const bar = document.querySelector('[data-src-filter]');
  if (!bar) return;
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('[data-src-k]');
    if (!b) return;
    bar.querySelectorAll('[data-src-k]').forEach((x) => x.classList.toggle('is-on', x === b));
    const k = b.dataset.srcK;
    const sel = bar.dataset.srcFilter.split(',').map((x) => x.trim() + ' > [data-src]').join(', ');
    document.querySelectorAll(sel).forEach((el) => el.classList.toggle('is-src-off', k !== 'all' && !el.dataset.src.split(' ').includes(k)));
  });
})();
(function () {
  const list = document.querySelector('[data-src-nums]');
  if (!list) return;
  const fmt = (n) => Number(n || 0).toLocaleString(window.zuryLocale || undefined);
  const read = (again) => fetch(list.dataset.srcNums, { headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : {}))
    .then((all) => {
      list.querySelectorAll('[data-trk]').forEach((li) => {
        const d = all[li.dataset.trk];
        if (!d) return;
        const n = li.querySelector('[data-trk-n]');
        // Still being read: once more a little later. Not readable: said so.
        if (d.pending) { if (again) setTimeout(() => read(false), 6000); return; }
        if (d.failed) { const why = window.zEsc(zt('Could not read it now. Try again later.')); n.innerHTML = ' · <span class="text-danger" title="' + why + '" aria-label="' + why + '" role="img"><i class="ti ti-alert-triangle"></i></span>'; return; }
        if (d.name) li.querySelector('[data-trk-name]').textContent = d.name;
        const size = li.querySelector('[data-trk-size]');
        if (d.umbrella) size.textContent = zt('Feather bundle');
        const parts = [];
        if (d.participants != null) parts.push(zt('{n} people', { n: fmt(d.participants) }));
        if (d.articles != null) parts.push(zt('{n} articles', { n: fmt(d.articles) }));
        if (d.accepted != null) parts.push(zt('{n} accepted', { n: fmt(d.accepted) }));
        n.textContent = parts.length ? ' · ' + parts.join(' · ') : '';
      });
    })
    .catch(() => {});
  read(true);
})();

// A form already open (nothing added yet): its menu item just takes you there instead of closing it.
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-bs-toggle="collapse"][data-bs-target]');
  const f = b && document.querySelector(b.getAttribute('data-bs-target') + '.is-first');
  if (!f) return;
  e.preventDefault(); e.stopPropagation();
  f.scrollIntoView({ block: 'center', behavior: 'smooth' });
  const box = f.querySelector('textarea'); if (box) box.focus({ preventScroll: true });
}, true);
