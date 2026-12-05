// Photo events' reach card: asks for its numbers once the page is up (they come from Commons).
(function () {
  const card = document.querySelector('[data-reach-src]');
  if (!card || card.dataset.done) return;
  card.dataset.done = '1';
  const zt = window.zt || ((s, p) => String(s).replace(/\{(\w+)\}/g, (m, k) => (p && k in p ? p[k] : m)));
  const esc = window.zEsc || ((s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]));
  const nf = new Intl.NumberFormat(document.documentElement.lang || undefined);
  const df = new Intl.DateTimeFormat(document.documentElement.lang || undefined, { dateStyle: 'medium' });
  const $ = (k) => card.querySelector('[data-rc="' + k + '"]');
  const pct = (a, b) => (b ? ' (' + nf.format(Math.round((a / b) * 100)) + '%)' : '');
  fetch(card.dataset.reachSrc, { headers: { Accept: 'application/json' } })
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((d) => {
      if (!d.uploads) { $('wait').textContent = zt('No photos yet.'); return; }
      $('wait').hidden = true;
      $('body').hidden = false;
      $('uploads').textContent = nf.format(d.uploads);
      $('used').textContent = nf.format(d.used) + pct(d.used, d.uploads);
      $('usedNote').textContent = zt('on {n} pages', { n: nf.format(d.pages) });
      $('uploaders').textContent = nf.format(d.uploaders);
      $('newcomers').textContent = nf.format(d.newcomers) + pct(d.newcomers, d.uploaders);
      if (d.since) $('newNote').textContent = zt('joined since {date}', { date: df.format(new Date(d.since)) });
      $('top').innerHTML = (d.top || []).map((x) => '<li><a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title.replace(/^File:/, '')) + '</a><b>' + nf.format(x.pages) + '</b></li>').join('');
      const list = card.dataset.reachSrc.replace(/\/statistics\/reach$/,'/submissions?q=');
      $('people').innerHTML = (d.people || []).map((p) => '<tr><td><a href="https://commons.wikimedia.org/wiki/Special:ListFiles/' + encodeURIComponent(p.name.replace(/ /g, '_')) + '" target="_blank" rel="noopener">' + esc(p.name) + '</a>' + (p.isNew ? ' <span class="badge bg-green-lt">' + esc(zt('New')) + '</span>' : '') + '</td><td class="text-end"><a href="' + esc(list + encodeURIComponent(p.name)) + '">' + nf.format(p.images) + '</a></td><td class="text-end">' + nf.format(p.used) + '</td><td class="text-secondary">' + (p.registered ? df.format(new Date(p.registered)) : '—') + '</td></tr>').join('');
    })
    .catch(() => { $('wait').textContent = zt('Commons could not be read just now.'); });
})();

// The country table of an edition or series, and a series' year table: each country row asks its
// event, each year row adds up its events; a total sums the country rows (a photographer in two
// countries is counted in both). Each address is asked once, a few at a time (each reads Commons).
(function () {
  const rows = [...document.querySelectorAll('[data-reach-row], [data-reach-many]')];
  if (!rows.length) return;
  const nf = new Intl.NumberFormat(document.documentElement.lang || undefined);
  const pct = (a, b) => (b ? ' <span class="text-secondary small">' + nf.format(Math.round((a / b) * 100)) + '%</span>' : '');
  const asked = new Map();
  const queue = [];
  let running = 0;
  const pump = () => {
    while (running < 3 && queue.length) {
      const job = queue.shift();
      running += 1;
      fetch(job.url, { headers: { Accept: 'application/json' } })
        .then((r) => (r.ok ? r.json() : null)).catch(() => null)
        .then((d) => { running -= 1; job.done(d); pump(); });
    }
  };
  const get = (url) => {
    if (!asked.has(url)) asked.set(url, new Promise((done) => { queue.push({ url, done }); pump(); }));
    return asked.get(url);
  };
  const fill = (tr, d) => {
    const cell = (k) => tr.querySelector('[data-rr="' + k + '"]');
    const u = d.uploads || 0;
    cell('uploads').innerHTML = d.none ? '—' : nf.format(u);
    cell('used').innerHTML = u ? nf.format(d.used) + pct(d.used, u) : '—';
    cell('uploaders').innerHTML = u ? nf.format(d.uploaders) : '—';
    cell('newcomers').innerHTML = u ? nf.format(d.newcomers) + pct(d.newcomers, d.uploaders) : '—';
  };
  const add = (list) => list.reduce((a, d) => { if (!d) return a; a.none = false; a.uploads += d.uploads || 0; a.used += d.used || 0; a.uploaders += d.uploaders || 0; a.newcomers += d.newcomers || 0; return a; }, { none: true, uploads: 0, used: 0, uploaders: 0, newcomers: 0 });
  const countryRows = rows.filter((tr) => tr.dataset.reachRow);
  Promise.all(countryRows.map((tr) => get(tr.dataset.reachRow).then((d) => { fill(tr, add([d])); return d; }))).then((all) => {
    const t = document.querySelector('[data-rr-total]');
    if (!t || countryRows.length < 2) return;
    const sum = add(all);
    t.hidden = false;
    t.querySelector('[data-rt="uploads"]').innerHTML = nf.format(sum.uploads);
    t.querySelector('[data-rt="used"]').innerHTML = nf.format(sum.used) + pct(sum.used, sum.uploads);
    t.querySelector('[data-rt="uploaders"]').innerHTML = nf.format(sum.uploaders);
    t.querySelector('[data-rt="newcomers"]').innerHTML = nf.format(sum.newcomers) + pct(sum.newcomers, sum.uploaders);
  });
  rows.filter((tr) => tr.dataset.reachMany).forEach((tr) => {
    Promise.all(tr.dataset.reachMany.split(' ').filter(Boolean).map(get)).then((list) => fill(tr, add(list)));
  });
})();
