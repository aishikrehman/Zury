// The statistics' impact card: asks for its numbers once the page is up (they come from the wikis).
(function () {
  const card = document.querySelector('[data-impact-src]');
  if (!card || card.dataset.done) return;
  card.dataset.done = '1';
  const zt = window.zt || ((s, p) => String(s).replace(/\{(\w+)\}/g, (m, k) => (p && k in p ? p[k] : m)));
  const esc = window.zEsc || ((s) => String(s));
  const nf = new Intl.NumberFormat(document.documentElement.lang || undefined);
  const $ = (k) => card.querySelector(`[data-im="${k}"]`);
  const fail = (msg) => { $('wait').textContent = msg; };
  fetch(card.dataset.impactSrc, { headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((d) => {
      if (!d.articles) return fail(zt('No accepted articles yet.'));
      $('wait').hidden = true;
      $('body').hidden = false;
      $('note').textContent = zt('{n} articles', { n: nf.format(d.articles) });
      if (d.views) {
        $('views').textContent = nf.format(d.views.total);
        $('viewsNote').textContent = zt('times, the {n} biggest articles, since the event began', { n: nf.format(d.views.of) });
        $('top').innerHTML = d.views.top.map((x) => `<li><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.title)}</a><b>${nf.format(x.n)}</b></li>`).join('');
      } else $('viewsNote').textContent = zt('Not yet: the event has only begun.');
      const g = d.gender || { women: 0, men: 0, other: 0 };
      const all = g.women + g.men + g.other;
      const bar = $('bar').children;
      [g.women, g.men, g.other].forEach((n, i) => { bar[i].style.flex = String(n || 0); });
      if (!all) $('bar').classList.add('is-empty');
      $('w').textContent = nf.format(g.women) + (all ? ` (${nf.format(Math.round((g.women / all) * 100))}%)` : '');
      $('m').textContent = nf.format(g.men) + (all ? ` (${nf.format(Math.round((g.men / all) * 100))}%)` : '');
      $('o').textContent = nf.format(g.other);
    })
    .catch(() => fail(zt('Could not read it now. Try again later.')));
})();
