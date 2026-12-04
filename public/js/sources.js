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
        if (d.failed) { n.innerHTML = ' · <span class="text-danger"><i class="ti ti-alert-triangle"></i> ' + window.zEsc(zt('Could not read it now. Try again later.')) + '</span>'; return; }
        if (d.name) li.querySelector('[data-trk-name]').textContent = d.name;
        const size = li.querySelector('[data-trk-size]');
        if (d.umbrella != null && !li.querySelector('.z-src2-tag + .z-src2-tag')) {
          const tag = document.createElement('span');
          tag.className = 'z-src2-tag' + (d.umbrella ? ' is-umb' : '');
          tag.innerHTML = '<i class="ti ti-feather"></i>' + window.zEsc(zt(d.umbrella ? 'Feather bundle' : 'Feather'));
          size.after(tag);
        }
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
