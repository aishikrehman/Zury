// Every link and form inside Zury loads in place: the page is fetched, its body swapped in and
// its scripts run again, so nothing flashes and the place on the page stays after an action.
// Anything that cannot load this way (downloads, sign-in, other sites) goes the normal way.
(function () {
  if (window.self !== window.top || !window.fetch || !window.DOMParser || !history.pushState) return;
  // Once only (it is in the body, so a page change would otherwise run it again).
  if (window.__zNav) return;
  window.__zNav = true;
  const ours = (s) => s && s.src && /\/js\//.test(s.src) && !/\/vendor\//.test(s.src);

  // What the page's own scripts set up on document and window (listeners, timers, live streams)
  // is noted, so it can be taken down before the next page's scripts set theirs up.
  const kept = { on: [], timers: [], streams: [] };
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if ((this === document || this === window) && ours(document.currentScript)) kept.on.push([this, type, fn, opts]);
    return add.call(this, type, fn, opts);
  };
  const setI = window.setInterval;
  window.setInterval = function () { const id = setI.apply(window, arguments); if (ours(document.currentScript)) kept.timers.push(id); return id; };
  if (window.EventSource) {
    const ES = window.EventSource;
    window.EventSource = function (url, o) { const es = new ES(url, o); kept.streams.push(es); return es; };
    window.EventSource.prototype = ES.prototype;
  }
  function takeDown() {
    kept.on.forEach(([t, type, fn, opts]) => t.removeEventListener(type, fn, opts));
    kept.timers.forEach((id) => clearInterval(id));
    kept.streams.forEach((es) => { try { es.close(); } catch (e) { /* gone */ } });
    kept.on = []; kept.timers = []; kept.streams = [];
  }

  // No bar at the top while a page is on its way: the link pressed fades a little (ui.js), and that is all.
  const busy = (on) => { if (!on) document.querySelectorAll('.is-going').forEach((a) => a.classList.remove('is-going')); };

  const SKIP = /^\/(auth|login|logout|oauth|api|preferences\/language)(\/|$)|\.(csv|tsv|json|xml|txt|pdf|png|jpe?g|svg|zip|ics)$|\/export(\/|$|\?)|\/download/i;
  const sameSite = (u) => u.origin === location.origin && !SKIP.test(u.pathname);
  const here = () => location.pathname + location.search;
  let seq = 0;
  let shown = here(); // the page on screen (the address can move ahead of it on Back)

  function runScripts(fresh) {
    // The page's scripts again, in order (the framework library once only), then its "load".
    const list = [...fresh.querySelectorAll('script')].filter((s) => !/tabler|\/js\/nav\.js/.test(s.src || ''));
    return list.reduce((p, old) => p.then(() => new Promise((done) => {
      const s = document.createElement('script');
      [...old.attributes].forEach((a) => { if (a.name !== 'defer') s.setAttribute(a.name, a.value); });
      if (old.src) {
        s.async = false;
        const before = document.scripts.length;
        s.onload = s.onerror = () => {
          // load.js adds the page's own scripts: wait for those too.
          const extra = [...document.scripts].slice(before).filter((x) => x !== s && x.src && !x.dataset.zRan);
          extra.forEach((x) => (x.dataset.zRan = '1'));
          Promise.all(extra.map((x) => new Promise((ok) => { x.addEventListener('load', ok); x.addEventListener('error', ok); }))).then(done);
        };
        s.dataset.zRan = '1';
        document.body.appendChild(s);
      } else { s.textContent = old.textContent; document.body.appendChild(s); done(); }
    })), Promise.resolve()).then(() => window.dispatchEvent(new Event('load')));
  }

  async function show(res, url, how) {
    const type = res.headers.get('content-type') || '';
    if (!/text\/html/.test(type) || /attachment/.test(res.headers.get('content-disposition') || '')) return false;
    const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
    const css = (d) => (d.querySelector('link[href*="/css/style.css"]') || {}).getAttribute?.('href');
    if (!doc.body || css(doc) !== css(document)) return false; // a new version of the site: load it whole
    const final = new URL(res.url || url, location.href);
    // A fetched answer has no "#part": keep the one of the link, so the page opens at that place.
    if (!final.hash) final.hash = new URL(url, location.href).hash;
    const keepPlace = how.keepPlace === 'always' || (how.keepPlace === true && final.pathname + final.search === shown);
    if (history.state && history.state.zNav) history.replaceState({ ...history.state, y: scrollY }, '');
    if (how.push === 'push' && !keepPlace) history.pushState({ zNav: 1 }, '', final.href);
    else if (how.push) history.replaceState({ zNav: 1 }, '', final.href);
    shown = final.pathname + final.search;
    takeDown();
    document.title = doc.title;
    ['class', 'lang', 'dir', 'data-locale'].forEach((a) => { const v = doc.documentElement.getAttribute(a); if (v == null) document.documentElement.removeAttribute(a); else document.documentElement.setAttribute(a, v); });
    try {
      document.documentElement.classList.toggle('z-facts-off', localStorage.getItem('zury.factsOff') === '1');
      document.documentElement.classList.toggle('z-bdg-open', localStorage.getItem('zury.bdgOpen') === '1');
    } catch (e) { /* no storage */ }
    [...document.body.attributes].forEach((a) => document.body.removeAttribute(a.name));
    [...doc.body.attributes].forEach((a) => document.body.setAttribute(a.name, a.value));
    // Filter pills keep the width they had (ui.js sets it), so nothing jumps while the scripts start.
    document.querySelectorAll(':is(.z-pill, .z-ttf).is-locked > select[name]').forEach((sel) => {
      const twin = doc.querySelector(`:is(.z-pill, .z-ttf) > select[name="${CSS.escape(sel.name)}"]`);
      if (!twin) return;
      const pill = sel.parentElement; const next = twin.parentElement;
      next.dataset.w0 = pill.dataset.w0; next.style.width = pill.style.width; next.classList.add('is-locked');
    });
    const scripts = doc.body.querySelectorAll('script');
    const keepScripts = [...scripts];
    scripts.forEach((s) => s.remove());
    document.body.replaceChildren(...doc.body.childNodes);
    const tmp = document.createElement('div'); keepScripts.forEach((s) => tmp.appendChild(s));
    if (!keepPlace) {
      const y = how.y;
      if (typeof y === 'number') scrollTo(0, y);
      else if (final.hash && document.getElementById(final.hash.slice(1))) document.getElementById(final.hash.slice(1)).scrollIntoView();
      else scrollTo(0, 0);
    }
    await runScripts(tmp);
    if (typeof how.y === 'number' && !keepPlace) scrollTo(0, how.y);
    const focus = document.querySelector('[autofocus]'); if (focus && !keepPlace) focus.focus();
    return true;
  }

  async function go(url, init, how, fallback) {
    const my = ++seq;
    if (how.push) shown = here();
    busy(true);
    // A form that was sent is never sent again: after its answer came, the page it led to is opened plainly.
    let res = null;
    try {
      res = await fetch(url, { credentials: 'same-origin', ...init, headers: { Accept: 'text/html,application/xhtml+xml', ...(init && init.headers) } });
      if (my !== seq) return;
      // (A file in answer, such as a backup, is fetched the normal way.)
      const file = /attachment/i.test(res.headers.get('content-disposition') || '');
      if (!(await show(res, url, how))) { if (init && init.method === 'POST' && !file) location.href = res.url || location.href; else fallback(); }
    } catch (e) {
      if (my === seq) { if (res && init && init.method === 'POST') location.href = res.url || location.href; else fallback(); }
    } finally { if (my === seq) busy(false); }
  }

  // Links.
  add.call(window, 'click', (e) => {
    if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.hasAttribute('data-no-swap') || a.hasAttribute('hreflang')) return;
    const raw = a.getAttribute('href');
    if (!raw || raw.startsWith('#') || /^(mailto|tel|javascript):/i.test(raw)) return;
    const u = new URL(a.href, location.href);
    if (!sameSite(u) || /[?&](uselang|setlang|lang)=/.test(u.search)) return;
    if (u.pathname + u.search === here() && u.hash) return; // a place on this page
    e.preventDefault();
    a.classList.add('is-going');
    go(u.href, {}, { push: 'push' }, () => { location.href = u.href; });
  });

  // Forms: their answer replaces the page; after an action that comes back to the same page,
  // the page stays where it was.
  const nativeSubmit = HTMLFormElement.prototype.submit;
  function send(form, submitter) {
    const method = ((submitter && submitter.getAttribute('formmethod')) || form.getAttribute('method') || 'get').toLowerCase();
    const action = new URL((submitter && submitter.getAttribute('formaction')) || form.getAttribute('action') || location.href, location.href);
    const target = (submitter && submitter.getAttribute('formtarget')) || form.getAttribute('target');
    if ((target && target !== '_self') || !sameSite(action) || form.hasAttribute('data-no-swap') || method === 'dialog') return false;
    let data;
    try { data = new FormData(form, submitter || undefined); } catch (e) { data = new FormData(form); if (submitter && submitter.name) data.append(submitter.name, submitter.value); }
    const multipart = /multipart/i.test(form.enctype);
    const fallback = () => { if (submitter && submitter.name) { const h = document.createElement('input'); h.type = 'hidden'; h.name = submitter.name; h.value = submitter.value; form.appendChild(h); } nativeSubmit.call(form); };
    if (method === 'get') {
      const q = new URLSearchParams([...data].filter(([, v]) => typeof v === 'string'));
      action.search = q.toString();
      // Filters, sorting and pages of this same page: it stays where it is (no jump to the top).
      go(action.href, {}, { push: 'push', keepPlace: action.pathname === location.pathname ? 'always' : false }, () => { location.href = action.href; });
    } else {
      const body = multipart ? data : new URLSearchParams([...data].filter(([, v]) => typeof v === 'string'));
      go(action.href, { method: 'POST', body }, { push: 'replace', keepPlace: true }, fallback);
    }
    return true;
  }
  add.call(window, 'submit', (e) => {
    if (e.defaultPrevented) return;
    if (send(e.target, e.submitter)) e.preventDefault();
  });
  // form.submit() from scripts (selects that submit on change, and the like) goes the same way.
  HTMLFormElement.prototype.submit = function () { if (!document.contains(this) || !send(this, null)) nativeSubmit.call(this); };

  // A list swapped in place by ui.js: its address is now the page on screen.
  window.zuryNavShown = () => { shown = here(); };

  // The same page again (after work done in the background).
  window.zuryReload = () => go(location.href, {}, { push: false, keepPlace: 'always' }, () => location.reload());

  // Back and forward.
  history.scrollRestoration = 'manual';
  history.replaceState({ ...(history.state || {}), zNav: 1 }, '');
  let lastY = 0;
  add.call(window, 'scroll', () => { lastY = scrollY; }, { passive: true });
  add.call(window, 'popstate', (e) => {
    // A part of the page that keeps its own history (calendar arrows, a list's pages, tabs) handles it.
    if ((e.state && e.state.swap) || here() === shown) return;
    const samePage = location.pathname === shown.split('?')[0];
    go(location.href, {}, { push: false, y: e.state && e.state.zNav && !samePage ? e.state.y || 0 : undefined, keepPlace: samePage ? 'always' : false }, () => location.reload());
  });
  add.call(window, 'pagehide', () => { try { history.replaceState({ ...(history.state || {}), y: lastY }, ''); } catch (err) { /* fine */ } });
})();
