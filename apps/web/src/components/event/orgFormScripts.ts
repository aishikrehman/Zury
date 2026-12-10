// The event form's own scripts, loaded on pages that have such a form:
// wizard.js (the side tabs, or steps when creating), eventForm.js (type fields, marks, address, the parts
// that follow a choice, locked settings, rule switches, image previews) and pickers.js (wiki, language,
// namespace, user, series and community pickers). Each runs once over a part of the page drawn by Vue.
import { zt } from '@/lib/uiBase';
import { wikiProject } from '@/lib/wikiKind';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
const json = (url: string): Promise<Any> => fetch(url, { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : [])).catch(() => []);

// ---- wizard.js
export function initWizard(root: ParentNode): void {
  root.querySelectorAll<HTMLElement>('[data-wizard]').forEach((form) => {
    if (form.dataset.wizardOn) return;
    form.dataset.wizardOn = '1';
    if (form.dataset.wizard === 'page') return;
    const sequential = form.dataset.wizard === 'steps';
    const panes = [...form.querySelectorAll<HTMLElement>('.wizard-pane')];
    const links = [...form.querySelectorAll<HTMLElement>('[data-step-link]')];
    const back = form.querySelector<HTMLButtonElement>('[data-wizard-back]');
    const next = form.querySelector<HTMLButtonElement>('[data-wizard-next]');
    const submit = form.querySelector<HTMLElement>('[data-wizard-submit]');
    const count = form.querySelector<HTMLElement>('[data-wizard-count]');
    let current = 0;
    let reached = 0;
    function checkStep(i: number): boolean {
      let ok = true;
      panes[i].querySelectorAll<HTMLInputElement>('[required]').forEach((el) => {
        const filled = el.value.trim() !== '' && (!el.minLength || el.minLength < 0 || el.value.trim().length >= el.minLength);
        el.classList.toggle('is-invalid', !filled);
        if (!filled) ok = false;
      });
      return ok;
    }
    function show(i: number, scroll = true): void {
      current = i;
      reached = Math.max(reached, i);
      panes.forEach((p, n) => p.classList.toggle('d-none', n !== i));
      const outside = panes[i].hasAttribute('data-outside');
      form.querySelectorAll('[data-form-body], [data-form-footer]').forEach((el) => el.classList.toggle('d-none', outside));
      links.forEach((a, n) => (a.closest('.step-item') || a).classList.toggle('active', n === i));
      if (sequential && back && next && submit && count) {
        const last = i === panes.length - 1;
        back.disabled = i === 0;
        next.classList.toggle('d-none', last);
        submit.classList.toggle('d-none', !last);
        count.textContent = zt('Step {n} of {total}', { n: i + 1, total: panes.length });
        (form.closest('.z-config') as HTMLElement || form).style.setProperty('--z-step-pct', `${Math.round(((i + 1) / panes.length) * 100)}%`);
        links.forEach((a, n) => (a.closest('.step-item') || a).classList.toggle('is-done', n < i));
      }
      if (!sequential && panes[i].id) history.replaceState(history.state, '', '#' + panes[i].id.replace(/^step-/, ''));
      if (scroll && form.getBoundingClientRect().top < 0) form.scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    links.forEach((a, n) => a.addEventListener('click', (e) => {
      e.preventDefault();
      if (sequential && n > reached && !(n === current + 1 && checkStep(current))) return;
      if (form.hasAttribute('data-guard') && n > current) {
        for (let k = current; k < n; k += 1) if (!checkStep(k)) { show(k); return; }
      }
      show(n);
    }));
    next?.addEventListener('click', () => { if (checkStep(current)) show(current + 1); });
    back?.addEventListener('click', () => show(current - 1));
    form.addEventListener('input', (e) => (e.target as Element).classList?.remove('is-invalid'));
    const firstError = panes.findIndex((p) => p.querySelector('.is-invalid, .invalid-feedback'));
    if (firstError >= 0) { reached = panes.length - 1; show(firstError, false); } else {
      const want = location.hash.slice(1);
      const fromHash = want ? panes.findIndex((p) => p.id.replace(/^step-/, '') === want) : -1;
      show(fromHash >= 0 && !sequential ? fromHash : 0, false);
    }
  });
}

// ---- eventForm.js
export function initEventForm(root: ParentNode): void {
  const form = root.querySelector<HTMLFormElement>('form[data-event-form]');
  if (!form || form.dataset.formOn) return;
  form.dataset.formOn = '1';
  const $ = (id: string) => document.getElementById(id) as Any;

  // Type: show that type's settings.
  const typeSelect = form.querySelector<HTMLSelectElement>('[data-type-select]');
  const applyType = () => {
    if (!typeSelect) return;
    const type = typeSelect.value;
    form.querySelectorAll<HTMLFieldSetElement>('[data-type-fields]').forEach((fs) => { const mine = fs.dataset.typeFields === type; fs.disabled = !mine; fs.classList.toggle('d-none', !mine); });
  };
  if (typeSelect) { typeSelect.addEventListener('change', applyType); applyType(); }

  // Address: the parent's part and a name, from the title until changed by hand; checked as one types.
  const title = $('title') as HTMLInputElement | null;
  const slug = form.querySelector<HTMLInputElement>('[data-slug]');
  const series = $('seriesSlug') as Any;
  const edition = $('edition') as HTMLSelectElement | null;
  const prefix = form.querySelector<HTMLElement>('[data-address-prefix]');
  const hint = form.querySelector<HTMLElement>('[data-address-hint]');
  if (slug && title && series && edition && prefix && hint) {
    const slugify = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
    let slugEdited = slug.value !== '' && slug.value !== slugify(title.value);
    title.addEventListener('input', () => { if (!slugEdited && !edition.value.trim()) slug.value = slugify(title.value); });
    slug.addEventListener('input', () => { slugEdited = slug.value !== ''; });
    const showAddress = () => {
      const s = slugify(String(series.value || '').trim()).slice(0, 40);
      const e = edition.value.trim().toLowerCase();
      prefix.textContent = s && e ? `${prefix.dataset.origin}/` : `${prefix.dataset.origin}/${s ? `${s}/` : ''}`;
      slug.disabled = !!(s && e);
      if (s && e) slug.value = `${s}/${e}/…`;
      else if (!slugEdited || slug.value === edition.dataset.current) slug.value = slugify(title.value);
      hint.textContent = '';
    };
    const status = form.querySelector<HTMLElement>('[data-address-status]');
    let timer: number | undefined;
    let asked = 0;
    const check = () => {
      if (!status) return;
      clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const q = new URLSearchParams({ slug: slug.value.trim(), series: String(series.value || '').trim(), edition: edition.value.trim(), wiki: ($('primaryWiki') || {}).value || '', exclude: form.dataset.eventId || '' });
        const mine = ++asked;
        try {
          // An event's own form asks its event (which knows to leave itself out); a new one, the shared check.
          const res = await fetch(`${form.dataset.eventId ? `/api/events/${form.dataset.eventId}/org/address` : '/api/address'}?${q}`, { headers: { Accept: 'application/json' } });
          if (!res.ok) { status.textContent = ''; return; }
          const r = await res.json();
          if (mine !== asked) return;
          status.className = 'small mt-1 ' + (r.free ? 'text-success' : 'text-danger');
          status.replaceChildren();
          const icon = Object.assign(document.createElement('i'), { className: 'ti me-1 ' + (r.free ? 'ti-circle-check' : 'ti-alert-circle') });
          const msg = r.free ? zt('Free: {path}', { path: r.path }) : r.reason === 'edition' ? zt('This edition already has an event for this wiki.') : r.reason === 'series' ? zt('That series name is taken.') : r.reason === 'form' ? zt('Use lowercase letters, numbers and hyphens.') : zt('Taken.');
          const fixed = slug.disabled;
          if (fixed && r.path) slug.value = r.path.slice(1);
          if (fixed && r.free) { status.replaceChildren(); return; }
          status.append(icon, msg);
          if (!r.free && r.suggestion) {
            const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn btn-link btn-sm p-0 ms-2', textContent: zt('Use {name}', { name: r.suggestion }) });
            b.addEventListener('click', () => { slug.value = r.suggestion; slugEdited = true; check(); });
            status.append(b);
          }
        } catch { status.textContent = ''; }
      }, 350);
    };
    [slug, title, series, edition].forEach((el) => el && el.addEventListener('input', check));
    [series, edition, $('primaryWiki')].forEach((el) => el && el.addEventListener('change', check));
    check();
    const prev = $('previousEditionUrl') as HTMLInputElement | null;
    let autoPrev: string | null = null;
    const inherited = form.querySelector<HTMLElement>('[data-inherited-groups]');
    let picked: Any = null;
    const showGroups = () => {
      if (!inherited) return;
      const ed = picked && (picked.editionList || []).find((e: Any) => e.slug === edition.value);
      const names = [...new Set([...((ed && ed.groups) || []), ...((picked && picked.groups) || [])])];
      inherited.hidden = !names.length;
      inherited.querySelector('span')!.textContent = names.join(' · ');
    };
    const fillEditions = (item: Any, keep: string | null, chosen?: boolean) => {
      picked = item || null;
      const list: Any[] = item?.editionList || [];
      const options = [Object.assign(document.createElement('option'), { value: '', textContent: series.value ? edition.dataset.noneLabel : '—' })];
      for (const e of list) options.push(Object.assign(document.createElement('option'), { value: e.slug, textContent: e.title && e.title !== e.slug ? `${e.slug} — ${e.title}` : e.slug }));
      edition.replaceChildren(...options);
      edition.value = keep && list.some((e) => e.slug === keep) ? keep : '';
      edition.disabled = !list.length;
      if (chosen && autoPrev !== null && prev && prev.value === autoPrev) prev.value = '';
      if (chosen) autoPrev = null;
      if (chosen && item?.latest && prev && !prev.value) prev.value = autoPrev = `${location.origin}/${item.value}/${item.latest}`;
      showAddress();
      showGroups();
    };
    series.addEventListener('change', () => fillEditions(series.value && series.tomselect?.options[series.value], null, true));
    edition.addEventListener('change', () => { showAddress(); showGroups(); });
    if (series.value) {
      // Opening the form with a series chosen: its editions (kept as they are when the list can't be had).
      fetch(`/api/org-lookup/series?q=${encodeURIComponent(series.value)}`, { headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null)).then((rows) => {
        if (Array.isArray(rows)) { const item = rows.find((r: Any) => r.value === series.value); if (item) fillEditions(item, edition.dataset.current || ''); }
      }).catch(() => {});
    } else edition.disabled = true;
    showAddress();
  }

  // Parts that belong to one choice: data-show-when="name:a,b;other:c".
  const picked = (name: string): string | undefined => {
    // @project: the kind of the event's wiki (wiktionary, wikipedia, commons, …), or '' before one is chosen.
    if (name === '@project') { const db = (form.querySelector<HTMLInputElement | HTMLSelectElement>('#primaryWiki') || ({} as Any)).value || ''; return wikiProject(db); }
    const sel = form.querySelector<HTMLSelectElement>(`select[name="${name}"]`);
    return sel ? sel.value : (form.querySelector<HTMLInputElement>(`input[name="${name}"]:checked`) || form.querySelector<HTMLInputElement>(`input[type=hidden][name="${name}"][data-switch-val]`) || ({} as Any)).value;
  };
  const showWhen = () => form.querySelectorAll<HTMLElement>('[data-show-when]').forEach((el) => {
    el.hidden = !(el.dataset.showWhen || '').split(';').every((cond) => { const [name, values] = cond.split(':'); return values.split(',').includes(picked(name) as string); });
  });
  form.addEventListener('change', showWhen);
  form.querySelector('#primaryWiki')?.addEventListener('change', showWhen);
  showWhen();

  // Settings locked by the series or edition: shown, but not editable here.
  const box = document.querySelector<HTMLElement>('[data-locked-settings]');
  if (box) {
    for (const name of JSON.parse(box.dataset.lockedSettings || '[]')) {
      form.querySelectorAll<HTMLInputElement>(`[name="${name}"]`).forEach((el) => {
        // Typed values (dates, lists) stay readable and are still sent, so saving does not clear them; choices are disabled.
        if (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'hidden'].includes(el.type))) el.readOnly = true;
        else if (el.type !== 'hidden') el.disabled = true;
        el.title = zt('Locked by the series or edition');
        const label = el.closest('.z-set-row, .form-check, .mb-3, .col, [class*="col-"]')?.querySelector('label, .form-check-label');
        if (label && !label.querySelector('.ti-lock')) label.insertAdjacentHTML('afterbegin', '<i class="ti ti-lock me-1"></i>');
      });
    }
  }

  // A submission rule's switch: off sends "off" and greys its fields; on sends "on" (or "warn").
  const syncRule3 = (el: HTMLInputElement) => {
    const ctl = el.closest('.z-set-control') || el.parentElement;
    if (!ctl) return;
    const off = !el.checked;
    const val = el.parentElement!.querySelector<HTMLInputElement>('[data-rule3-val]');
    if (val) val.value = off ? 'off' : el.dataset.on || 'on';
    ctl.querySelectorAll<HTMLInputElement>('input:not([type=hidden]):not([data-rule3]), textarea').forEach((i) => { i.readOnly = off; i.classList.toggle('z-rule-off', off); i.tabIndex = off ? -1 : 0; });
  };
  form.querySelectorAll<HTMLInputElement>('[data-rule3]').forEach(syncRule3);
  form.addEventListener('change', (e) => { const el = (e.target as Element).closest?.('[data-rule3]') as HTMLInputElement | null; if (el) syncRule3(el); });

  // Logo and banner: a small preview beside the address.
  form.querySelectorAll<HTMLInputElement>('[data-img-url]').forEach((input) => {
    const prev = input.parentElement!.querySelector('.z-img-prev');
    if (!prev) return;
    input.addEventListener('change', () => {
      const url = input.value.trim();
      prev.replaceChildren();
      if (/^https:\/\//.test(url)) {
        const img = new Image();
        img.alt = '';
        img.onerror = () => prev.replaceChildren(Object.assign(document.createElement('i'), { className: 'ti ti-photo-off' }));
        img.src = url;
        prev.append(img);
      } else prev.append(Object.assign(document.createElement('i'), { className: 'ti ti-photo' }));
    });
  });
}

// ---- pickers.js
// The lookups, served for these forms under /api/org-lookup.
const ENDPOINT: Record<string, string> = { language: '/api/org-lookup/languages', user: '/api/org-lookup/users', series: '/api/org-lookup/series', community: '/api/org-lookup/communities' };
let seq = 0;

function typed(el: HTMLSelectElement, kind: string): void {
  const input = document.createElement('input') as Any;
  input.type = 'text';
  input.className = 'form-control';
  input.name = el.name;
  input.id = el.id || '';
  input.required = el.required;
  input.autocomplete = 'off';
  input.placeholder = el.getAttribute('placeholder') || '';
  input.value = el.multiple ? '' : (el.value || (el.options[0] && el.options[0].value) || '');
  const list = document.createElement('datalist');
  list.id = 'z-pick-' + (++seq);
  input.setAttribute('list', list.id);
  const rows = new Map<string, Any>();
  let timer: number | undefined;
  const load = () => {
    json(`${ENDPOINT[kind]}?q=${encodeURIComponent(input.value.trim())}`).then((items: Any) => {
      list.innerHTML = '';
      for (const it of (Array.isArray(items) ? items : []).slice(0, 50)) {
        rows.set(String(it.value), it);
        const o = document.createElement('option');
        o.value = it.value;
        const extra = it.localName || it.local || (it.latest ? it.latest : '') || '';
        if (String(it.text) !== String(it.value) || extra) o.label = [it.text, extra].filter(Boolean).join(' · ');
        list.appendChild(o);
      }
    });
  };
  input.addEventListener('input', () => { clearTimeout(timer); timer = window.setTimeout(load, 200); input.dispatchEvent(new Event('change', { bubbles: true })); });
  input.addEventListener('focus', () => { if (!list.children.length && kind !== 'user') load(); });
  if (!el.multiple) {
    el.replaceWith(input);
    input.after(list);
    input.tomselect = { wrapper: input, settings: {}, options: new Proxy({}, { get: (_, k) => rows.get(String(k)) }) };
    return;
  }
  const box = document.createElement('div');
  box.className = 'z-chips';
  const name = el.name;
  const add = (v: string) => {
    v = String(v || '').trim();
    if (!v || [...box.querySelectorAll<HTMLInputElement>('input[type=hidden]')].some((h) => h.value === v)) return;
    const chip = document.createElement('span');
    chip.className = 'z-chip';
    chip.textContent = v;
    const h = document.createElement('input'); h.type = 'hidden'; h.name = name; h.value = v;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'btn-close'; x.setAttribute('aria-label', 'Remove');
    x.addEventListener('click', () => chip.remove());
    chip.append(h, x);
    box.insertBefore(chip, input);
  };
  box.append(input, list);
  [...el.selectedOptions].forEach((o) => add(o.value));
  input.name = '';
  input.required = false;
  input.className = 'z-chip-input';
  input.addEventListener('keydown', (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(input.value); input.value = ''; } });
  input.addEventListener('change', () => { if (rows.has(input.value.trim())) { add(input.value); input.value = ''; } });
  input.addEventListener('blur', () => { if (input.value.trim()) { add(input.value); input.value = ''; } });
  el.replaceWith(box);
}

function wikiPicker(el: HTMLSelectElement): void {
  const row = document.createElement('div');
  if ('bare' in el.dataset) { row.className = 'z-wiki-pair'; row.innerHTML = '<div></div><div></div>'; } else {
    row.className = 'row g-2';
    row.innerHTML = '<div class="col-sm-6"><label class="form-label"></label></div><div class="col-sm-6"><label class="form-label"></label></div>';
    row.querySelectorAll('label')[0].textContent = el.dataset.languageLabel || zt('Language');
    row.querySelectorAll('label')[1].textContent = el.dataset.siteLabel || zt('Wiki');
  }
  el.parentNode!.insertBefore(row, el);
  const lang = document.createElement('select');
  lang.className = 'form-select';
  lang.setAttribute('aria-label', 'Language of the wiki');
  row.children[0].appendChild(lang);
  el.classList.add('form-select');
  row.children[1].appendChild(el);
  const MULTI = 'wiki:';
  const initial = el.value;
  const opt = (v: string, t: string) => new Option(t, v);
  let multi: Any[] = [];
  const fill = (code: string, keep?: string) => {
    el.innerHTML = '';
    if (!code) { el.disabled = true; return; }
    el.disabled = false;
    if (code.startsWith(MULTI)) {
      const w = multi.find((m) => m.value === code.slice(MULTI.length));
      if (w) { el.appendChild(opt(w.value, w.localName || w.text)); el.value = w.value; }
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return;
    }
    json(`/api/org-lookup/wiki-languages/${encodeURIComponent(code)}`).then((all: Any) => {
      let list: Any[] = Array.isArray(all) ? all : [];
      const fam = el.dataset.family;
      const SUFFIX: Record<string, string> = { wikipedia: 'wiki' };
      if (fam) list = list.filter((w) => w.value.endsWith(SUFFIX[fam] || fam) && !(fam === 'wikipedia' && /(wikibooks|wiktionary|wikisource|wikiquote|wikinews|wikiversity|wikivoyage)$/.test(w.value)));
      el.appendChild(opt('', zt('Then choose the wiki…')));
      for (const w of list) el.appendChild(opt(w.value, (w.localName || w.text) + ' (' + w.value + ')'));
      if (keep) { if (![...el.options].some((o) => o.value === keep)) el.appendChild(opt(keep, keep)); el.value = keep; } else if (fam && list.length === 1) el.value = list[0].value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
  };
  lang.addEventListener('change', () => {
    const code = lang.value;
    const hidden = document.getElementById('language') as HTMLInputElement | null;
    if (hidden) hidden.value = code && code !== 'special' && !code.startsWith(MULTI) ? code : '';
    fill(code);
  });
  // Until the lists come (or when they can't be had), the wiki already chosen stays chosen and is sent.
  Promise.all([json('/api/org-lookup/wiki-languages'), json('/api/org-lookup/wiki-languages/special')]).then(([list, special]: Any[]) => {
    list = Array.isArray(list) ? list : []; special = Array.isArray(special) ? special : [];
    if (!list.length && !special.length) { lang.hidden = true; return; }
    multi = special;
    lang.appendChild(opt('', zt('Choose a language or Commons, Wikidata…')));
    if (!el.dataset.family && special.length) {
      const g = document.createElement('optgroup'); g.label = zt('Multilingual wikis');
      special.forEach((w: Any) => g.appendChild(opt(MULTI + w.value, w.localName || w.text)));
      lang.appendChild(g);
    }
    const g2 = document.createElement('optgroup'); g2.label = zt('Languages');
    list.filter((l: Any) => l.value !== 'special').forEach((l: Any) => g2.appendChild(opt(l.value, (l.localName || l.text) + (l.localName && l.text && l.localName !== l.text ? ' — ' + l.text : ''))));
    lang.appendChild(g2);
    if (!initial) { el.disabled = true; return; }
    json(`/api/org-lookup/wiki-of?db=${encodeURIComponent(initial)}`).then((r: Any) => {
      const language = r && r.language;
      if (!language) return;
      const code = language === 'special' ? MULTI + initial : language;
      lang.value = code;
      fill(code, initial);
    });
  });
}

function namespaces(el: HTMLSelectElement): void {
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
    [...el.options].filter((o) => !o.selected).forEach((o) => add.appendChild(new Option(o.textContent || '', o.value)));
    add.hidden = add.options.length < 2;
    box.appendChild(add);
  };
  add.addEventListener('change', () => { const o = [...el.options].find((x) => x.value === add.value); if (o) { o.selected = true; el.dispatchEvent(new Event('change', { bubbles: true })); } draw(); });
  const source = document.getElementById(el.dataset.wikiSource || '') as HTMLInputElement | null;
  const reload = (w: string) => {
    if (!w) { draw(); return; }
    json(`/api/org-lookup/wikis/${encodeURIComponent(w)}/namespaces`).then((items: Any) => {
      if (!Array.isArray(items) || !items.length) { draw(); return; }
      const keep = [...el.selectedOptions].map((o) => o.value);
      el.innerHTML = '';
      for (const it of items) { const o = new Option(it.text, it.value); o.selected = keep.includes(String(it.value)); el.appendChild(o); }
      draw();
    });
  };
  draw();
  reload(source ? source.value : '');
  if (source) source.addEventListener('change', () => reload(source.value));
}

export function initPickers(root: ParentNode): void {
  root.querySelectorAll<HTMLSelectElement>('select[data-picker]').forEach((el) => {
    if (el.dataset.pickerOn) return;
    el.dataset.pickerOn = '1';
    const kind = el.dataset.picker || '';
    if (kind === 'namespace') namespaces(el);
    else if (kind === 'wiki') wikiPicker(el);
    else if (ENDPOINT[kind]) typed(el, kind);
  });
}

/** Everything the event form needs, in order (pickers, wizard, form). */
export function initEventFormPage(root: ParentNode): void {
  initPickers(root);
  initWizard(root);
  initEventForm(root);
}
