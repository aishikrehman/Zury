// Plain pickers (native <select> / <input list>) styled like the rest of Zury, filled from Zury's lookup APIs:
// data-picker="wiki" | "language" | "namespace" | "user" | "series" | "community".
(function () {
  const json = (url) => fetch(url, { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : [])).catch(() => []);
  const ENDPOINT = { language: '/api/languages', user: '/api/users', series: '/api/series', community: '/api/communities' };
  let seq = 0;

  // A typed field with suggestions (users, series, communities, languages): an <input> with a <datalist>,
  // suggestions fetched as one types. The chosen text is the value sent (codes for languages).
  function typed(el, kind) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'form-control';
    input.name = el.name;
    input.id = el.id || '';
    input.required = el.required;
    input.autocomplete = 'off';
    input.placeholder = el.getAttribute('placeholder') || '';
    const current = el.multiple ? '' : (el.value || (el.options[0] && el.options[0].value) || '');
    input.value = current;
    const list = document.createElement('datalist');
    list.id = 'z-pick-' + (++seq);
    input.setAttribute('list', list.id);
    const rows = new Map();
    input._rows = rows;
    let timer = null;
    const load = () => {
      const q = input.value.trim();
      json(`${ENDPOINT[kind]}?q=${encodeURIComponent(q)}`).then((items) => {
        list.innerHTML = '';
        for (const it of items.slice(0, 50)) {
          rows.set(String(it.value), it);
          const o = document.createElement('option');
          o.value = it.value;
          const extra = it.localName || it.local || (it.latest ? it.latest : '') || '';
          if (String(it.text) !== String(it.value) || extra) o.label = [it.text, extra].filter(Boolean).join(' · ');
          list.appendChild(o);
        }
      });
    };
    input.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(load, 200); input.dispatchEvent(new Event('change', { bubbles: true })); });
    input.addEventListener('focus', () => { if (!list.children.length && kind !== 'user') load(); });

    if (!el.multiple) {
      el.replaceWith(input);
      input.after(list);
      // Others read the chosen row (a series' editions) from here.
      input.tomselect = { wrapper: input, settings: {}, options: new Proxy({}, { get: (_, k) => rows.get(String(k)) }) };
      return;
    }
    // Several to pick (organizers, reviewers): each chosen name becomes a small tag with a hidden field.
    const box = document.createElement('div');
    box.className = 'z-chips';
    const name = el.name;
    const add = (v) => {
      v = String(v || '').trim();
      if (!v || [...box.querySelectorAll('input[type=hidden]')].some((h) => h.value === v)) return;
      const chip = document.createElement('span');
      chip.className = 'z-chip';
      chip.textContent = v;
      const h = document.createElement('input'); h.type = 'hidden'; h.name = name; h.value = v;
      const x = document.createElement('button'); x.type = 'button'; x.className = 'btn-close'; x.setAttribute('aria-label', 'Remove');
      x.addEventListener('click', () => chip.remove());
      chip.append(h, x);
      box.insertBefore(chip, input);
    };
    // The text box first: chosen names go in front of it (a saved name used to fail here, leaving the bare list).
    box.append(input, list);
    [...el.selectedOptions].forEach((o) => add(o.value));
    input.name = '';
    input.required = false;
    input.className = 'z-chip-input';
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(input.value); input.value = ''; } });
    input.addEventListener('change', () => { if (rows.has(input.value.trim())) { add(input.value); input.value = ''; } });
    input.addEventListener('blur', () => { if (input.value.trim()) { add(input.value); input.value = ''; } });
    el.replaceWith(box);
  }

  // Wiki: two plain dropdowns — the language (or Commons, Wikidata…), then that language's wikis.
  function wiki(el) {
    const row = document.createElement('div');
    // data-bare: in a settings row, whose own label names it; the two menus sit side by side.
    if ('bare' in el.dataset) {
      row.className = 'z-wiki-pair';
      row.innerHTML = '<div></div><div></div>';
    } else {
      row.className = 'row g-2';
      row.innerHTML = '<div class="col-sm-6"><label class="form-label"></label></div><div class="col-sm-6"><label class="form-label"></label></div>';
      row.querySelectorAll('label')[0].textContent = el.dataset.languageLabel || zt('Language');
      row.querySelectorAll('label')[1].textContent = el.dataset.siteLabel || zt('Wiki');
    }
    el.parentNode.insertBefore(row, el);
    const lang = document.createElement('select');
    lang.className = 'form-select';
    lang.setAttribute('aria-label', 'Language of the wiki');
    row.children[0].appendChild(lang);
    el.classList.add('form-select');
    row.children[1].appendChild(el);
    const MULTI = 'wiki:';
    const initial = el.value;
    const opt = (v, t) => new Option(t, v);
    let multi = [];
    const fill = (code, keep) => {
      el.innerHTML = '';
      if (!code) { el.disabled = true; return; }
      el.disabled = false;
      if (code.startsWith(MULTI)) {
        const w = multi.find((m) => m.value === code.slice(MULTI.length));
        if (w) { el.appendChild(opt(w.value, w.localName || w.text)); el.value = w.value; }
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return;
      }
      json(`/api/wiki-languages/${encodeURIComponent(code)}`).then((list) => {
        const fam = el.dataset.family;
        const SUFFIX = { wikipedia: 'wiki' };
        if (fam) list = list.filter((w) => w.value.endsWith(SUFFIX[fam] || fam) && !(fam === 'wikipedia' && /(wikibooks|wiktionary|wikisource|wikiquote|wikinews|wikiversity|wikivoyage)$/.test(w.value)));
        el.appendChild(opt('', zt('Then choose the wiki…')));
        for (const w of list) el.appendChild(opt(w.value, (w.localName || w.text) + ' (' + w.value + ')'));
        if (keep) el.value = keep; else if (fam && list.length === 1) el.value = list[0].value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      });
    };
    lang.addEventListener('change', () => {
      const code = lang.value;
      const hidden = document.getElementById('language');
      if (hidden) hidden.value = code && code !== 'special' && !code.startsWith(MULTI) ? code : '';
      fill(code);
    });
    el.disabled = true;
    Promise.all([json('/api/wiki-languages'), json('/api/wiki-languages/special')]).then(([list, special]) => {
      multi = special;
      lang.appendChild(opt('', zt('Choose a language or Commons, Wikidata…')));
      if (!el.dataset.family && special.length) {
        const g = document.createElement('optgroup'); g.label = zt('Multilingual wikis');
        special.forEach((w) => g.appendChild(opt(MULTI + w.value, w.localName || w.text)));
        lang.appendChild(g);
      }
      const g2 = document.createElement('optgroup'); g2.label = zt('Languages');
      list.filter((l) => l.value !== 'special').forEach((l) => g2.appendChild(opt(l.value, (l.localName || l.text) + (l.localName && l.text && l.localName !== l.text ? ' — ' + l.text : ''))));
      lang.appendChild(g2);
      if (!initial) return;
      json(`/api/wiki-of?db=${encodeURIComponent(initial)}`).then(({ language }) => {
        if (!language) return;
        const code = language === 'special' ? MULTI + initial : language;
        lang.value = code;
        fill(code, initial);
      });
    });
  }

  // Namespaces: the chosen ones as small tags with ×, and a plain "+ add" list of the rest.
  // The real <select multiple> stays (hidden) and is what the form sends.
  function namespaces(el) {
    el.hidden = true;
    const box = document.createElement('div');
    box.className = 'z-chips z-ns';
    const add = document.createElement('select');
    add.className = 'form-select form-select-sm z-ns-add';
    add.setAttribute('aria-label', zt('Add'));
    el.after(box);
    const draw = () => {
      box.innerHTML = '';
      [...el.options].filter((o) => o.selected).forEach((o) => {
        const chip = document.createElement('span'); chip.className = 'z-chip'; chip.textContent = o.textContent;
        const x = document.createElement('button'); x.type = 'button'; x.className = 'btn-close'; x.setAttribute('aria-label', zt('Remove'));
        x.addEventListener('click', () => { o.selected = false; el.dispatchEvent(new Event('change', { bubbles: true })); draw(); });
        chip.appendChild(x); box.appendChild(chip);
      });
      add.innerHTML = '';
      add.appendChild(new Option('+ ' + zt('Add'), ''));
      [...el.options].filter((o) => !o.selected).forEach((o) => add.appendChild(new Option(o.textContent, o.value)));
      add.hidden = add.options.length < 2;
      box.appendChild(add);
    };
    add.addEventListener('change', () => { const o = [...el.options].find((x) => x.value === add.value); if (o) { o.selected = true; el.dispatchEvent(new Event('change', { bubbles: true })); } draw(); });
    const source = document.getElementById(el.dataset.wikiSource);
    const reload = (w) => {
      if (!w) { draw(); return; }
      json(`/api/wikis/${encodeURIComponent(w)}/namespaces`).then((items) => {
        const keep = [...el.selectedOptions].map((o) => o.value);
        el.innerHTML = '';
        for (const it of items) { const o = new Option(it.text, it.value); o.selected = keep.includes(String(it.value)); el.appendChild(o); }
        draw();
      });
    };
    draw();
    reload(source && source.value);
    if (source) source.addEventListener('change', () => reload(source.value));
  }

  document.querySelectorAll('[data-picker]').forEach((el) => {
    const kind = el.dataset.picker;
    if (kind === 'namespace') namespaces(el);
    else if (kind === 'wiki') wiki(el);
    else if (ENDPOINT[kind]) typed(el, kind);
  });
})();
