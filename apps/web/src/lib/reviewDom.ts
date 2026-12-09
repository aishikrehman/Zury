// The review window's layout and DOM behaviours. The Vue page renders the markup and calls installReviewDom(root) on mount, refresh() after each new entry is rendered, and destroy() on unmount. Saving, keys A/R/S/U/H/1–9/F/arrows, entry swapping,
// polling, filters, list search and tabs, undo, hand-over, award, checklist, votes, bulk and fave/flag are
// the page's own (through the API); this file only moves, measures, shows and hides.
// Same thresholds, breakpoints, timings and localStorage keys.
import { text } from './shell';
import { escapeHtml as esc } from './html';
import { installCopyCheck, type CopyQuery, type CopyVerdict } from './copyCheck';
import { installPhotoViewer } from './photoViewer';

export interface ReviewDom { refresh(): void; destroy(): void }

interface Home { parent: Node; mark: Node | null; cls?: string }
interface Issue { id: string; icon: string; label: string; els: Element[]; tone: string; act?: 'copy'; quiet?: boolean; busy?: boolean; at?: number }
interface Checks {
  missingTemplates?: string[];
  wip?: string[];
  categories?: number;
  wikidata?: boolean;
  minWords?: number;
  words?: number | null;
  tracked?: { kind: string; name: string }[];
  lint?: { kind: string; label: string; n: number }[];
}
interface Head { el: Element | null; text: string; lv: number }

// Classes and CSS variables this file puts on <html>: taken off again when the window closes.
const HTML_CLASSES = ['z-review-full', 'z-side-open', 'z-note-open', 'z-qlist-on', 'z-dock-on', 'z-qgal', 'z-side-hidden', 'z-facts-off', 'z-bdg-shut', 'z-info-away', 'z-info-float', 'z-info-hide', 'z-top-fade', 'z-viewing'];
const HTML_VARS = ['--z-review-top', '--z-entry-top-h', '--z-mid-l', '--z-mid-w', '--z-decide-w', '--z-issues-w', '--z-dock-h', '--z-foot-l', '--z-foot-w', '--z-foot-h', '--z-sidetab-x', '--z-sidetab-y', '--z-info-top', '--z-qhead-h', '--z-mnav-h', '--z-decide-h', '--z-comment-h'];
const FIELD = 'input, textarea, select, [contenteditable], .ts-wrapper';

export function installReviewDom(root: HTMLElement): ReviewDom {
  const ac = new AbortController();
  const signal = ac.signal;
  const html = document.documentElement;
  const timers = new Set<number>();
  const rafs = new Set<number>();
  const observers: ResizeObserver[] = [];

  // --- helpers ---------------------------------------------------------------------------------
  const zt = (s: string, v?: Record<string, unknown>): string => text.value.t(s, v);
  const locale = (): string | undefined => html.dataset.locale || html.lang || undefined;
  const fmt = (n: number): string => { try { return Number(n).toLocaleString(locale()); } catch { return String(n); } };
  const on = (t: EventTarget, type: string, fn: (e: Event) => void, opts: AddEventListenerOptions = {}): void => t.addEventListener(type, fn, { ...opts, signal });
  const later = (fn: () => void, ms = 0): number => { const id = window.setTimeout(() => { timers.delete(id); if (!signal.aborted) fn(); }, ms); timers.add(id); return id; };
  const clearLater = (id: number): void => { clearTimeout(id); timers.delete(id); };
  const frame = (fn: () => void): number => { const id = requestAnimationFrame(() => { rafs.delete(id); if (!signal.aborted) fn(); }); rafs.add(id); return id; };
  const unframe = (id: number): void => { cancelAnimationFrame(id); rafs.delete(id); };
  const observe = (fn: () => void): ResizeObserver => { const ro = new ResizeObserver(() => { if (!signal.aborted) fn(); }); observers.push(ro); return ro; };
  const one = <T extends Element = HTMLElement>(sel: string): T | null => root.querySelector<T>(sel);
  const all = <T extends Element = HTMLElement>(sel: string): T[] => Array.from(root.querySelectorAll<T>(sel));
  // Works for events from the article's frame too (its elements are of another window: no instanceof).
  const closest = <T extends Element = HTMLElement>(e: Event, sel: string): T | null => {
    const t = e.target as Element | null;
    return t && typeof t.closest === 'function' ? t.closest<T>(sel) : null;
  };
  const inField = (e: Event): boolean => !!closest(e, FIELD);
  const load = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
  const store = (k: string, v: string): void => { try { localStorage.setItem(k, v); } catch { /* not remembered */ } };
  const homes = new WeakMap<Element, Home>();
  const homeOf = (el: Element, cls = false): Home => {
    let h = homes.get(el);
    if (!h && el.parentNode) { h = { parent: el.parentNode, mark: el.nextSibling, cls: cls ? el.className : undefined }; homes.set(el, h); }
    return h || { parent: root, mark: null };
  };
  const goHome = (el: Element, h: Home): void => {
    if (el.parentNode === h.parent) return;
    h.parent.insertBefore(el, h.mark && h.mark.parentNode === h.parent ? h.mark : null);
  };
  const setIcon = (b: Element, cls: string): void => { const i = b.querySelector('i'); if (i) i.className = cls; };
  const label = (b: Element, s: string): void => { b.setAttribute('title', s); b.setAttribute('aria-label', s); };
  const PHONE_Q = window.matchMedia('(max-width: 767.98px)');
  const mainFrame = (): HTMLIFrameElement | null => one<HTMLIFrameElement>('.z-review-frame iframe:not([data-wikitext-side])');
  const docOf = (f: HTMLIFrameElement | null): Document | null => { try { return f ? f.contentDocument : null; } catch { return null; } };

  // The article frame: which address each frame last loaded (a frame whose address the page changed is
  // still showing the old article until its new one loads; nothing is read from it until then).
  const loaded = new WeakMap<HTMLIFrameElement, string>();
  const frameReady = (f: HTMLIFrameElement | null): Document | null => {
    if (!f) return null;
    const d = docOf(f);
    if (!d || !d.body || !d.body.childElementCount || d.URL === 'about:blank') return null;
    if (loaded.has(f)) return loaded.get(f) === (f.getAttribute('src') || '') ? d : null;
    return d.readyState === 'complete' ? d : null;
  };

  // --- full screen, by the review mode (display choices, packages/shared/src/display.ts): "full" (the default)
  // always, and Esc with nothing else open goes back to the entries; "both" a toggle (remembered; Esc leaves it;
  // Settings → Accessibility "always full screen"); "normal" never.
  const MODE = html.classList.contains('z-rv-normal') ? 'normal' : html.classList.contains('z-rv-both') ? 'both' : 'full';
  const FULL_KEY = 'zury.reviewFull';
  const paintFull = (isOn: boolean): void => {
    const b = one('[data-review-full]');
    if (!b) return;
    b.setAttribute('aria-pressed', String(isOn));
    label(b, zt(isOn ? 'Leave full screen' : 'Full screen'));
    setIcon(b, 'ti ' + (isOn ? 'ti-arrow-left' : 'ti-arrows-maximize'));
    const lb = b.querySelector('[data-full-label]');
    if (lb) lb.textContent = isOn ? (b.dataset.event || zt('Back')) : zt('Full screen');
    if (isOn && b.dataset.event) b.title = zt('Leave full screen') + ' · ' + b.dataset.event;
  };
  const setFull = (isOn: boolean): void => {
    html.classList.toggle('z-review-full', isOn);
    paintFull(isOn);
    store(FULL_KEY, isOn ? '1' : '');
  };
  const afterFull = (): void => {
    regrowPreview();
    later(placeBar, 50);
    later(measureDock, 60);
    later(setDesk, 60);
    later(fitFoot, 80);
  };
  const goBack = (): void => { (one<HTMLAnchorElement>('.z-full-lead') || one<HTMLAnchorElement>('.z-evrail a[data-tab="submissions"]'))?.click(); };

  // --- phones: side sheet, note pop-up ---------------------------------------------------------------
  const closeSheet = (): void => { html.classList.remove('z-side-open'); };

  // --- the article frame: its content's full height (one scrollbar: the page's) -----------------------
  const fitReviewArea = (): void => {
    const wrap = one('.z-review-wrap');
    if (!wrap) return;
    html.style.setProperty('--z-review-top', Math.round(wrap.getBoundingClientRect().top + window.scrollY + 12) + 'px');
  };
  const growPreview = (f: HTMLIFrameElement): void => {
    try {
      const d = f.contentDocument;
      if (!d || !d.body || !d.defaultView) return;
      const win = d.defaultView;
      // Up to the end of the article itself (the wiki's styles give the page a minimum height).
      const c = d.querySelector('.mw-body-content') || d.body;
      // Up to the last part that actually shows (hidden or empty trailing blocks left a gap on phones).
      const out = c.querySelector('.mw-parser-output') || c;
      let bottom = 0;
      for (const el of Array.from(out.children).reverse()) {
        const r = el.getBoundingClientRect();
        if (r.height > 0 && win.getComputedStyle(el).visibility !== 'hidden') { bottom = r.bottom; break; }
      }
      if (!bottom) bottom = c.getBoundingClientRect().bottom;
      const h = Math.ceil(bottom + (win.scrollY || 0) + 24);
      if (h > 50) { f.style.height = h + 'px'; f.classList.add('is-sized'); }
    } catch { /* other origin: keep the default height */ }
  };
  const regrowPreview = (): void => {
    const f = mainFrame();
    if (f) [50, 400, 1200].forEach((ms) => later(() => growPreview(f), ms));
  };
  // A frame shows a spinner until it has loaded (ui.js); one that never reports loading loses it after 8 s.
  const frameSpin = (f: HTMLIFrameElement): void => {
    const box = f.parentElement;
    if (!box) return;
    const done = (): void => box.classList.remove('z-frame-loading');
    let ready = false;
    try { const d = f.contentDocument; ready = !!(d && d.readyState === 'complete' && d.URL !== 'about:blank' && d.body && d.body.childElementCount && (!loaded.has(f) || loaded.get(f) === f.getAttribute('src'))); } catch { ready = true; }
    if (ready) { done(); return; }
    box.classList.add('z-frame-loading');
    f.addEventListener('load', done, { once: true, signal });
    later(done, 8000);
  };
  const wired = new WeakSet<HTMLIFrameElement>();
  const innerWatched = new WeakSet<Document>();
  // Re-measure whenever the article's size changes (pictures loading, full screen, window width).
  const watchInner = (f: HTMLIFrameElement): void => {
    try {
      const d = f.contentDocument;
      const w = d && (d.defaultView as (Window & typeof globalThis) | null);
      if (!d || !w || innerWatched.has(d)) return;
      innerWatched.add(d);
      const c = d.querySelector('.mw-body-content') || d.body;
      const ro = new w.ResizeObserver(() => { if (!signal.aborted) growPreview(f); });
      observers.push(ro);
      ro.observe(c);
    } catch { later(() => growPreview(f), 1500); }
  };
  const wirePreview = (): void => {
    const f = mainFrame();
    if (!f) return;
    f.setAttribute('scrolling', 'no');
    frameSpin(f);
    if (!wired.has(f)) {
      wired.add(f);
      let lastW = f.clientWidth;
      observe(() => { if (f.clientWidth !== lastW) { lastW = f.clientWidth; frame(() => growPreview(f)); } }).observe(f);
    }
    if (frameReady(f) && f.contentDocument?.querySelector('.mw-body-content')) watchInner(f);
    growPreview(f);
  };
  // Never leave the article hidden: show it after a moment even if it couldn't be measured.
  const showFrameSoon = (ms: number): void => { const f = mainFrame(); if (f) later(() => f.classList.add('is-sized'), ms); };

  // --- where things sit -------------------------------------------------------------------------------
  const placeBar = (): void => {
    // Phones: the one queue list moves into the Queue tab; wider screens keep it in the side column.
    const qside = one('.z-qside');
    const qslot = one('.z-mf-nav');
    if (qside) {
      const h = homeOf(qside);
      if (qslot && PHONE_Q.matches) { if (qside.parentNode !== qslot) qslot.appendChild(qside); } else goHome(qside, h);
    }
    const slot = one('[data-bar-slot]');
    const bar = one('.z-review-bar');
    if (slot && bar && !slot.contains(bar)) slot.append(bar);
    // The filters: beside the queue list (under its search) when that is on screen, or on phones; else under the title bar.
    const head = one('.z-entry-head');
    const filters = root.querySelector<HTMLElement>('#review-filters');
    const qtools = one('.z-qside-tools');
    const anchor = qtools && (qtools.offsetParent || PHONE_Q.matches) ? qtools : one('.z-entry-badges') || head;
    if (anchor && filters && filters.previousElementSibling !== anchor) anchor.after(filters);
  };

  // --- keys help ("?") ----------------------------------------------------------------------------
  const toggleKeys = (): void => {
    const was = document.getElementById('z-keys');
    if (was) { was.remove(); return; }
    const src = one('[data-keys-help]') || document.querySelector<HTMLElement>('[data-keys-help]');
    const box = document.createElement('div');
    box.id = 'z-keys'; box.className = 'z-keys card';
    box.innerHTML = src ? src.innerHTML : '';
    box.addEventListener('click', (ev) => { if ((ev.target as Element).closest('[data-keys-close]')) box.remove(); });
    document.body.appendChild(box);
  };

  // --- wide screens: details hidden (remembered) ------------------------------------------------------
  if (load('zury.factsOff')) html.classList.add('z-facts-off');

  // --- the article and its wikitext side by side (remembered) ----------------------------------------
  const SPLIT_KEY = 'zury.wikiSplit';
  let split = !!load(SPLIT_KEY);
  const applySplit = (): void => {
    const box = one('.z-review-frame');
    const btn = one('[data-wikitext-split]');
    const src = btn ? btn.dataset.src || '' : '';
    if (btn) { btn.classList.toggle('active', split); btn.setAttribute('aria-pressed', split ? 'true' : 'false'); }
    if (!box || !box.querySelector('iframe')) return;
    let side = box.querySelector<HTMLIFrameElement>('iframe[data-wikitext-side]');
    if (split && src) {
      if (!side) { side = document.createElement('iframe'); side.dataset.wikitextSide = ''; side.title = 'Wikitext'; side.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox'); side.className = 'is-sized'; box.appendChild(side); }
      if (side.getAttribute('src') !== src) side.setAttribute('src', src);
    } else if (side) { side.remove(); side = null; }
    box.classList.toggle('is-split', split && !!side);
  };
  // How tall the sticky top is, so the wikitext column sits right under it.
  let topRO: ResizeObserver | null = null;
  let topSeen: Element | null = null;
  const watchTop = (): void => {
    const top = one('.z-entry-top');
    if (top === topSeen) return;
    topSeen = top;
    if (topRO) topRO.disconnect();
    if (!top) return;
    topRO = topRO || observe(() => { if (topSeen) html.style.setProperty('--z-entry-top-h', (topSeen as HTMLElement).offsetHeight + 'px'); });
    topRO.observe(top);
  };
  // Section by section, on a click: with the wikitext open, a click in the article brings the wikitext to
  // that place (found by its words) and lights it up. The wikitext is cleaned of templates, references and
  // link markup to compare.
  const key = (s: unknown): string => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '');
  const cleanWiki = (s: unknown): string => {
    let t = String(s || '').replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/<ref[^>]*\/>/gi, '').replace(/<ref[^>]*>[\s\S]*?(<\/ref>|$)/gi, '');
    for (let i = 0; i < 6; i++) { const n = t.replace(/\{\{[^{}]*\}\}/g, ''); if (n === t) break; t = n; }
    return t.replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[https?:\/\/\S+\s*([^\]]*)\]/g, '$1').replace(/<[^>]+>/g, '').replace(/'{2,}/g, '').replace(/^=+|=+\s*$/g, '');
  };
  const textOf = (el: Element): string => { const c = el.cloneNode(true) as Element; c.querySelectorAll('.mw-editsection, .mw-headline-number, .e, sup.reference, .reference').forEach((x) => x.remove()); return c.textContent || ''; };
  const sideDoc = (): Document | null => {
    const f = one<HTMLIFrameElement>('.z-review-frame.is-split iframe[data-wikitext-side]');
    const d = docOf(f);
    return d && d.body ? d : null;
  };
  const wordsAt = (doc: Document, x: number, y: number): string => {
    try {
      const d = doc as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null };
      const r = d.caretRangeFromPoint ? d.caretRangeFromPoint(x, y) : null;
      if (!r || r.startContainer.nodeType !== 3) return '';
      const s = r.startContainer.textContent || ''; const i = r.startOffset;
      return key(s.slice(Math.max(0, i - 25), i + 25));
    } catch { return ''; }
  };
  const goTo = (sd: Document, el: Element): void => {
    const se = sd.scrollingElement || sd.documentElement;
    se.scrollTop = Math.max(0, el.getBoundingClientRect().top + se.scrollTop - 40);
    sd.querySelectorAll('.on').forEach((x) => x.classList.remove('on'));
    el.classList.add('on');
  };
  const onArticleClick = (e: MouseEvent, ad: Document): void => {
    const sd = sideDoc();
    if (!sd || e.button !== 0 || closest(e, 'a, button, input, select, textarea, summary, audio, video')) return;
    const base = ad.querySelector('.mw-parser-output') || ad.querySelector('.mw-body-content') || ad.body;
    const block = closest<Element>(e, 'h1, h2, h3, h4, h5, h6, p, li, dd, dt, td, th, caption, figcaption, blockquote, pre, div');
    if (!block || !base.contains(block)) return;
    const lines = Array.from(sd.querySelectorAll('.h, .l')).map((el) => ({ el, head: el.classList.contains('h'), k: key(cleanWiki(textOf(el))) }));
    if (!lines.length) return;
    // The section clicked in: its heading in the article, then the same heading in the wikitext.
    const heads = Array.from(base.querySelectorAll('h2, h3, h4, h5, h6')).filter((h) => !h.closest('table, .toc, #toc, .navbox'));
    let mine: Element | null = null;
    for (const h of heads) { if (h === block || h.contains(block) || (h.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING)) mine = h; else break; }
    let from = 0; let to = lines.length;
    if (mine) {
      const hk = key(textOf(mine));
      const at = lines.findIndex((l) => l.head && l.k === hk);
      if (at >= 0) {
        if (/^H\d$/.test(block.tagName) || block.querySelector('h2, h3, h4, h5, h6') === mine) { goTo(sd, lines[at].el); return; }
        from = at; const next = lines.findIndex((l, i) => i > at && l.head); to = next > 0 ? next : lines.length;
      }
    }
    const find = (probe: string, a: number, b: number) => { if (!probe || probe.length < 6) return null; for (let i = a; i < b; i++) if (!lines[i].head && lines[i].k.includes(probe)) return lines[i]; return null; };
    const near = wordsAt(ad, e.clientX, e.clientY);
    const whole = key(textOf(block));
    // The words clicked on, then the start of the paragraph; within the section first, then anywhere.
    const probes = [near.slice(10, 40), near.slice(0, 24), whole.slice(0, 30), whole.slice(0, 16)];
    for (const [a, b] of [[from, to], [0, lines.length]]) for (const p of probes) { const hit = find(p, a, b); if (hit) { goTo(sd, hit.el); return; } }
    if (from > 0) goTo(sd, lines[from].el);
  };
  const hooked = new WeakSet<Document>();
  const hookArticle = (f: HTMLIFrameElement | null): void => {
    const ad = frameReady(f);
    if (!ad || hooked.has(ad)) return;
    hooked.add(ad);
    ad.addEventListener('click', (e) => onArticleClick(e as MouseEvent, ad), { signal });
  };
  // The contents list brings the wikitext to the same heading.
  const wikiHead = (h: Element | null): void => {
    const sd = sideDoc(); if (!sd) return;
    const hk = key(h ? textOf(h) : '');
    if (!hk) { const se = sd.scrollingElement || sd.documentElement; se.scrollTop = 0; return; }
    const hit = Array.from(sd.querySelectorAll('.h')).find((el) => key(cleanWiki(textOf(el))) === hk);
    if (hit) goTo(sd, hit);
  };

  // --- discussion with the participant (a chat panel at the right) -----------------------------------
  // The panel shows the conversation's own page (data-dm-open) in a frame; a new conversation starts with
  // the entry named (data-dm-about).
  let dmPanel: HTMLElement | null = null;
  const closeDm = (): void => {
    all('[data-dm-open]').forEach((b) => { b.setAttribute('aria-pressed', 'false'); b.classList.remove('is-on'); });
    if (!dmPanel) return;
    dmPanel.classList.remove('is-open');
    dmPanel.querySelector('iframe')?.remove();
  };
  const openDm = (btn: HTMLElement): void => {
    if (dmPanel && dmPanel.isConnected && dmPanel.classList.contains('is-open')) { closeDm(); return; }
    btn.setAttribute('aria-pressed', 'true'); btn.classList.add('is-on');
    if (!dmPanel || !dmPanel.isConnected) { dmPanel = document.createElement('aside'); dmPanel.className = 'z-dm-panel'; document.body.appendChild(dmPanel); }
    const panel = dmPanel;
    panel.innerHTML = `<div class="z-chatpanel"><div class="d-flex justify-content-end p-1"><button type="button" class="btn-close" data-dm-close aria-label="${esc(zt('Close'))}"></button></div><div class="z-dm-wait"><span class="spinner-border spinner-border-sm"></span></div></div>`;
    const wait = panel.querySelector<HTMLElement>('.z-dm-wait');
    const f = document.createElement('iframe');
    f.title = btn.getAttribute('title') || zt('Discussion');
    f.style.cssText = 'flex:1 1 auto;width:100%;border:0;min-height:0';
    f.hidden = true;
    f.addEventListener('load', () => {
      if (wait) wait.remove();
      f.hidden = false;
      try {
        const d = f.contentDocument;
        const ta = d && d.querySelector('textarea');
        // A new conversation (or one about another entry): the entry is named at the start.
        if (d && ta && !ta.value && !d.querySelector('.z-chat-msg')) { let about = btn.dataset.dmAbout || ''; try { about = decodeURI(about); } catch { /* as it is */ } ta.value = about; }
        if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
      } catch { /* another origin */ }
    }, { once: true, signal });
    f.addEventListener('error', () => { if (wait) wait.innerHTML = `<span class="text-secondary">${esc(zt('Could not open the conversation.'))}</span>`; }, { once: true, signal });
    f.src = btn.dataset.dmOpen || '';
    panel.querySelector('.z-chatpanel')?.appendChild(f);
    panel.classList.add('is-open');
  };

  // --- problems in the article (the 🩺 button with its list) -----------------------------------------
  let found: Issue[] = [];
  let issuesDoc: Document | null = null;
  let issuesSeq = 0;
  const latin = (s: string): number => { const l = (s.match(/[A-Za-z]/g) || []).length; const n = (s.match(/\p{L}/gu) || []).length; return n ? l / n : 0; };
  const check = (doc: Document, wikitext: string, wkIn: Checks): Issue[] => {
    const wk = wkIn || {};
    const base = doc.querySelector('.mw-parser-output') || doc.querySelector('.mw-body-content') || doc.body;
    const out: Issue[] = [];
    const add = (id: string, icon: string, lab: string, els: Element[] | true, tone = 'warn'): void => {
      if (els === true || els.length) out.push({ id, icon, label: zt(lab, { n: Array.isArray(els) ? els.length : '' }), els: Array.isArray(els) ? els : [], tone });
    };
    const q = (sel: string, from: ParentNode = base): Element[] => Array.from(from.querySelectorAll(sel));
    // Where each block sits: the lead (before the first section) and the closing sections (sources, links out).
    const heads = q('h2').filter((h) => !h.closest('table, .toc, #toc'));
    const firstH = heads[0] || null;
    const refList = base.querySelector('.reflist, ol.references, .mw-references-wrap');
    const tailH = refList ? heads.filter((h) => h.compareDocumentPosition(refList) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || null : null;
    const before = (el: Element, h: Element | null): boolean => !!h && !!(el.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING);
    const after = (el: Element, h: Element | null): boolean => !!h && !!(h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const body = (el: Element): boolean => !el.closest('table, .infobox, .navbox, .reflist, .references, .thumb, figure, .toc, .ambox, .mbox-small, .hatnote');
    const txt = (el: Element): string => el.textContent || '';
    const paras = q('p').filter((p) => body(p) && txt(p).trim().length > 0);
    const refs = base.querySelectorAll('sup.reference, .reference');
    if (!refs.length) add('norefs', 'book-off', 'No sources', true, 'bad');
    else add('uncited', 'quote-off', '{n} paragraphs without a source', paras.filter((p) => txt(p).trim().length > 160 && !p.querySelector('sup.reference, .reference') && !before(p, firstH) && !after(p, tailH)));
    add('cn', 'help-circle', '{n} “citation needed” tags', q('.Template-Fact, sup.noprint.Inline-Template'));
    add('notice', 'alert-triangle', '{n} maintenance notices', q('.ambox, .mbox-small, table.metadata.plainlinks').filter((e) => !e.closest('.navbox')), 'bad');
    // Paragraphs still in English (on a wiki whose text is mostly in another script).
    const total = paras.map(txt).join(' ');
    if (latin(total) < 0.5) add('english', 'language', '{n} paragraphs not translated', paras.filter((p) => txt(p).trim().length > 60 && latin(txt(p)) > 0.6));
    // Red templates: a template the wiki doesn't have shows as a red link to its template page.
    const missing = wk.missingTemplates || [];
    if (missing.length) {
      const redLinks = q('a.new');
      const at = missing.map((name) => redLinks.find((x) => (x.getAttribute('title') || '').split(' (')[0].replace(/^[^:]+:/, '') === name)).filter((x): x is Element => !!x);
      out.push({ id: 'redtpl', icon: 'template-off', label: zt('{n} red templates', { n: missing.length }) + ': ' + missing.slice(0, 3).join(', '), els: at, tone: 'bad' });
    }
    add('referr', 'book-2', '{n} errors in sources', q('.mw-ext-cite-error, .cs1-visible-error, .citation-error, span.error, strong.error, .reference-error').filter((e) => !e.closest('.navbox')), 'bad');
    add('ext', 'external-link', '{n} links out in the text', q('a.external').filter((a) => body(a) && !a.closest('.reference, cite, .citation') && !after(a, tailH)), 'info');
    // A heading followed straight away by another of the same level or higher: an empty section.
    const hs = q('h2, h3, h4').filter((h) => !h.closest('table, .toc, #toc'));
    add('empty', 'section', '{n} empty sections', hs.filter((h) => {
      const box = h.closest('.mw-heading') || h;
      let n = box.nextElementSibling;
      while (n && !txt(n).trim() && !n.querySelector('img')) n = n.nextElementSibling;
      const nh = n && (n.matches('h2, h3, h4') ? n : n.matches('.mw-heading') ? n.querySelector('h2, h3, h4') : null);
      return !n || (!!nh && Number(nh.tagName[1]) <= Number(h.tagName[1]));
    }));
    const links = q('a[href*="/wiki/"]:not(.new):not(.external)').filter((a) => {
      if (!body(a)) return false;
      let t = (a.getAttribute('href') || '').split('/wiki/')[1] || '';
      try { t = decodeURIComponent(t); } catch { /* as is */ }
      return !t.includes(':');
    });
    if (paras.length && links.length < 3) add('fewlinks', 'unlink', 'Few links to other articles', true, 'info');
    if (wikitext) {
      const bare = (wikitext.match(/<ref[^>/]*>\s*\[?\s*https?:\/\/[^\s<\]]+\s*\]?\s*<\/ref>/gi) || []).length;
      if (bare) out.push({ id: 'bare', icon: 'link', label: zt('{n} bare links as sources', { n: bare }), els: q('.references a.external').slice(0, 1), tone: 'warn' });
    }
    // From the wiki itself (works in every language).
    if (wk.wip && wk.wip.length) out.unshift({ id: 'wip', icon: 'barrier-block', label: zt('Marked as work in progress ({name})', { name: wk.wip.join(', ') }), els: q('.ambox, .mbox-small').slice(0, 1), tone: 'bad' });
    if (wk.categories === 0) add('nocat', 'category', 'No categories', true, 'info');
    // What a good article usually has: an infobox, a picture, a Wikidata item; and the event's word minimum.
    if (!base.querySelector('.infobox, table.infobox, .infobox_v2, .infobox-full-data')) add('noinfobox', 'layout-sidebar-right', 'No infobox', true, 'info');
    if (!Array.from(base.querySelectorAll<HTMLImageElement>('img')).some((i) => (i.width || Number(i.getAttribute('width')) || 0) >= 60 && !i.closest('.navbox, .ambox, .mbox-small, .noprint'))) add('nopic', 'photo-off', 'No picture', true, 'info');
    if (wk.wikidata === false) add('nowd', 'database-off', 'No Wikidata item', true, 'info');
    if ((wk.minWords || 0) > 0 && wk.words != null && wk.words < (wk.minWords || 0)) out.unshift({ id: 'words', icon: 'abc', label: zt('Fewer words than the minimum: {n}/{min}', { n: wk.words, min: wk.minWords }), els: [], tone: 'bad' });
    (wk.tracked || []).forEach((t) => {
      if (t.kind === 'cite-tracking-category-cite-error' && out.some((o) => o.id === 'referr')) return;
      out.push({ id: 'trk-' + t.kind, icon: t.kind.startsWith('broken-file') ? 'photo-off' : 'flag', label: t.name, els: t.kind.startsWith('broken-file') ? q('a.new[href*="File"], a.new[href*="%3A"], .mw-file-element.mw-broken-media, .mw-broken-media').slice(0, 5) : [], tone: 'bad' });
    });
    (wk.lint || []).forEach((l) => out.push({ id: 'lint-' + l.kind, icon: 'code-dots', label: `${l.label} (${l.n})`, els: [], tone: ['obsolete-tag', 'night-mode-unaware-background-color', 'large-tables', 'missing-image-alt-text', 'duplicate-ids'].includes(l.kind) ? 'info' : 'warn' }));
    return out;
  };
  const flash = (doc: Document, el: Element): void => {
    if (!doc.getElementById('z-flash-css')) { const st = doc.createElement('style'); st.id = 'z-flash-css'; st.textContent = '.z-flash{outline:3px solid #f59f00!important;outline-offset:2px;background:#fff3bf!important;transition:background .4s}'; doc.head.appendChild(st); }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('z-flash');
    later(() => el.classList.remove('z-flash'), 2200);
  };
  const issuesIcon = (box: Element): void => { const i = box.querySelector('[data-issues-ico]'); if (i) { i.classList.remove('ti-alert-triangle'); i.classList.add('ti-stethoscope'); } };
  // One icon on the tools bar (every screen), with the number of problems; the list opens under it.
  const placeIssues = (box: HTMLElement): void => {
    const form = one('[data-review-form]');
    const bar = one('.z-entry-top > .z-mf-bar');
    if (bar) { if (bar.firstElementChild !== box) bar.prepend(box); box.classList.remove('is-bar'); box.classList.add('is-chip'); issuesIcon(box); return; }
    if (form) { if (box.nextElementSibling !== form) form.before(box); box.classList.remove('is-bar'); }
    box.classList.remove('is-chip'); issuesIcon(box);
  };
  const issuesChanged = (): void => { later(measureDock, 0); laterFitTools(); };
  const renderIssues = (box: HTMLElement, doc: Document): void => {
    placeIssues(box);
    box.hidden = false;
    issuesDoc = doc;
    const real = found.filter((f) => !f.quiet).length;
    if (!found.length) {
      later(issuesChanged, 0);
      box.innerHTML = `<div class="z-issues-head is-ok" title="${esc(zt('No common problems found'))}" aria-label="${esc(zt('No common problems found'))}"><i class="ti ti-stethoscope" data-issues-ico></i><b><i class="ti ti-check"></i></b></div>`;
      issuesIcon(box);
      return;
    }
    const addT = esc(zt('Add to the comment'));
    // The copy check's answer stays in sight beside the 🩺 button; a tap opens the whole check.
    const copies = found.filter((f) => f.act === 'copy');
    let copyPill = '';
    if (copies.length) {
      const hits = copies.filter((f) => !f.quiet);
      const web = hits.find((f) => f.id === 'copy-web');
      const pct = web && /(\d+)%/.exec(web.label);
      const tone = copies[0].busy ? 'busy' : hits.some((f) => f.tone === 'bad') ? 'bad' : hits.length ? 'warn' : copies[0].tone === 'ok' ? 'ok' : 'info';
      const short = copies[0].busy ? zt('Checking for copying…') : pct ? zt('{n}% copied', { n: fmt(Number(pct[1])) }) : hits.length ? zt('{n} copy matches', { n: fmt(hits.length) }) : tone === 'ok' ? zt('No copying found') : zt('Copy check');
      copyPill = `<button type="button" class="z-issues-copy is-${tone}" data-copycheck data-wiki="${esc(box.dataset.copyWiki || '')}" data-title="${esc(box.dataset.copyTitle || '')}" title="${esc(hits.map((f) => f.label).join('\n') || short)}" aria-label="${esc(short)}"><i class="ti ti-${tone === 'busy' ? 'loader-2' : 'copy-check'}"></i>${hits.length ? `<b>${fmt(hits.length)}</b>` : ''}</button>`;
    }
    box.innerHTML = `<div class="z-issues-head" title="${esc(zt('Problems in the article'))}"><i class="ti ti-stethoscope" data-issues-ico></i><span>${esc(zt('Problems in the article'))}</span><b>${real}</b><button type="button" class="z-issues-fold" data-issues-fold aria-label="${esc(zt('Close'))}"><i class="ti ti-chevron-down"></i></button></div>${copyPill}<div class="z-issues-list" data-title="${esc(zt('Problems in the article'))}">`
      + found.map((f, i) => `<div class="z-issue is-${f.tone}${f.quiet ? ' is-quiet' : ''}"><button type="button" class="z-issue-go" ${f.act === 'copy' ? `data-copycheck data-wiki="${esc(box.dataset.copyWiki || '')}" data-title="${esc(box.dataset.copyTitle || '')}"` : `data-issue="${i}"${f.els.length ? '' : ' disabled'}`}><i class="ti ti-${f.icon}"></i><span>${esc(f.label)}</span></button>${f.quiet ? '' : `<button type="button" class="z-issue-add" data-issue-add="${i}" title="${addT}" aria-label="${addT}"><i class="ti ti-plus"></i></button>`}</div>`).join('') + '</div>';
    issuesIcon(box);
    if (load('zury.issuesFolded')) box.classList.add('is-folded');
    issuesChanged();
  };
  const runIssues = async (): Promise<void> => {
    const box = one('[data-issues]');
    const f = mainFrame();
    if (!box || !f) return;
    const doc = frameReady(f);
    if (!doc) return;
    const my = ++issuesSeq;
    const btn = one('[data-wikitext-split]');
    const src = btn ? btn.dataset.src || '' : '';
    let wikitext = '';
    let wk: Checks = {};
    // The server's checks for the entry (red templates, categories, Wikidata, lint…) beside the wikitext.
    const checksUrl = src ? src.replace(/\/wikitext(\?.*)?$/, '/checks') : '';
    const wkP: Promise<Checks> = checksUrl ? fetch(checksUrl, { credentials: 'same-origin', signal }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})) : Promise.resolve({});
    if (src) {
      try {
        const page = await fetch(src, { credentials: 'same-origin', signal }).then((r) => (r.ok ? r.text() : ''));
        wikitext = new DOMParser().parseFromString(page, 'text/html').body.textContent || '';
      } catch { wikitext = ''; }
    }
    wk = await wkP;
    if (signal.aborted || my !== issuesSeq || box !== one('[data-issues]') || docOf(f) !== doc) return;
    if (box.dataset.words !== '' && box.dataset.words != null) wk = { ...wk, words: Number(box.dataset.words), minWords: Number(box.dataset.minWords) || 0 };
    // A check that failed shows nothing (never a false "no problems").
    try { found = check(doc, wikitext, wk); } catch { box.hidden = true; return; }
    // The copy check runs only when asked for (a tap on its button); until then the button just offers it.
    if (box.dataset.copyTitle) found.unshift({ id: 'copy', icon: 'copy-check', label: zt('Copy check'), els: [], tone: 'idle', act: 'copy', quiet: true });
    renderIssues(box, doc);
  };
  const copyBusy = (): void => {
    later(() => {
      const box = one('[data-issues]');
      const res = one('[data-copy-res]');
      const row = found.find((x) => x.id === 'copy');
      if (!box || !issuesDoc || !row || !res || res.hidden || row.tone !== 'idle') return;
      row.busy = true; row.label = zt('Checking for copying…');
      renderIssues(box, issuesDoc);
    }, 0);
  };
  const copyAnswer = (q: CopyQuery, v: CopyVerdict | null): void => {
    const box = one('[data-issues]');
    if (!box || !issuesDoc || q.title !== box.dataset.copyTitle) return;
    const row = found.find((x) => x.id === 'copy');
    if (!v) { if (row) { row.label = zt('Copy check'); row.busy = false; renderIssues(box, issuesDoc); } return; }
    const items: Issue[] = [];
    if (v.web) items.push({ id: 'copy-web', icon: 'copy', label: zt('{n}% match on the web', { n: v.web.pct }) + ': ' + v.web.host, els: [], tone: v.web.tone === 'red' ? 'bad' : 'warn', act: 'copy' });
    (v.wiki || []).slice(0, 2).forEach((p) => items.push({ id: 'copy-wiki', icon: 'files', label: zt('Same sentences as «{title}» ({n}/{all})', { title: p.title, n: p.n, all: v.checked }), els: [], tone: p.n > 1 ? 'bad' : 'info', act: 'copy' }));
    const okRow: Issue = { id: 'copy', icon: 'copy-check', label: v.failed ? zt('Copy check') : zt('Copy check') + ': ' + zt('Probably fine'), els: [], tone: v.failed ? 'info' : 'ok', act: 'copy', quiet: true };
    found = found.filter((x) => x.act !== 'copy');
    found.unshift(...(items.length ? items : [okRow]));
    renderIssues(box, issuesDoc);
  };
  const resetIssues = (): void => {
    issuesSeq++;
    found = [];
    issuesDoc = null;
    const box = one('[data-issues]');
    if (box) { box.hidden = true; box.innerHTML = ''; box.classList.remove('is-open', 'is-folded'); }
    const res = one('[data-copy-res]');
    if (res) { res.hidden = true; res.innerHTML = ''; delete res.dataset.for; }
  };

  // --- medium-wide screens (992–1199px): the comment and decision buttons in one bar under the article ---
  const MID = window.matchMedia('(min-width: 992px) and (max-width: 1199.98px)');
  const measureDock = (): void => {
    const entry = one('.z-review-entry');
    const dec = one('.z-review-side .z-decide');
    const isOn = MID.matches && !!entry && !!dec;
    html.classList.toggle('z-dock-on', isOn);
    if (!isOn || !entry || !dec) return;
    const r = entry.getBoundingClientRect();
    html.style.setProperty('--z-mid-l', Math.round(r.left) + 'px');
    html.style.setProperty('--z-mid-w', Math.round(r.width) + 'px');
    const com = one('.z-review-side .z-review-comment');
    html.style.setProperty('--z-decide-w', Math.ceil(dec.getBoundingClientRect().width) + 'px');
    const iss = one('.z-issues.is-bar');
    html.style.setProperty('--z-issues-w', iss && !iss.hidden ? Math.ceil(iss.getBoundingClientRect().width + 8) + 'px' : '0px');
    const h = Math.max(dec.offsetHeight, com ? com.offsetHeight : 0);
    html.style.setProperty('--z-dock-h', Math.ceil(h + 18) + 'px');
  };
  let dockRaf = 0;
  const dockLater = (): void => { if (!dockRaf) dockRaf = frame(() => { dockRaf = 0; measureDock(); }); };
  const dockRO = observe(dockLater);
  const watchDock = (): void => {
    dockRO.disconnect();
    ['.z-review-entry', '.z-review-side .z-decide', '.z-review-side .z-review-comment'].forEach((s) => { const el = one(s); if (el) dockRO.observe(el); });
  };

  // --- phones: tools that do not fit on the tools row move into the ⋯ menu (last first) -------------
  const fitTools = (): void => {
    const bar = one('.z-entry-top > .z-mf-bar');
    const menu = bar && bar.querySelector<HTMLElement>('.z-review-more .dropdown-menu');
    if (!bar || !menu) return;
    // Put everything back first, then measure.
    menu.querySelectorAll('.z-tool-moved').forEach((el) => { const h = homes.get(el); el.classList.remove('z-tool-moved'); if (h) goHome(el, h); });
    menu.querySelectorAll('.z-tool-sep').forEach((el) => el.remove());
    if (window.matchMedia('(min-width: 992px)').matches) return;
    const links = bar.querySelector<HTMLElement>('.z-entry-links');
    if (!links) return;
    const right = (): number => Math.max(...Array.from(bar.querySelectorAll('.z-entry-links > *, .z-review-more, .z-issues')).map((e) => e.getBoundingClientRect().right));
    const limit = (): number => bar.getBoundingClientRect().right + 1;
    const moved: Element[] = [];
    while (right() > limit()) {
      const items = Array.from(links.children).filter((e) => (e as HTMLElement).offsetParent);
      if (items.length <= 3) break;
      const el = items[items.length - 1];
      homes.set(el, { parent: links, mark: el.nextSibling });
      el.classList.add('z-tool-moved');
      moved.unshift(el);
      el.remove();
    }
    if (!moved.length) return;
    const sep = document.createElement('div'); sep.className = 'dropdown-divider z-tool-sep';
    menu.prepend(sep);
    moved.reverse().forEach((el) => menu.prepend(el));
  };
  let toolsT = 0;
  const laterFitTools = (): void => { clearLater(toolsT); toolsT = later(fitTools, 80); };

  // --- photo: zoom where clicked (or Z); low bandwidth; details beside it; gallery; swipe -------------
  const fits = new WeakMap<Element, string>();
  const togglePhoto = (x?: number, y?: number): void => {
    const box = one('[data-photo]');
    const img = box && box.querySelector<HTMLImageElement>('[data-photo-img]');
    if (!box || !img) return;
    if (!fits.has(box)) fits.set(box, img.src);
    const fit = fits.get(box) || img.src;
    const zoom = !box.classList.contains('is-zoomed');
    const r = img.getBoundingClientRect();
    const fx = x == null ? 0.5 : Math.min(Math.max((x - r.left) / r.width, 0), 1);
    const fy = y == null ? 0.5 : Math.min(Math.max((y - r.top) / r.height, 0), 1);
    box.classList.toggle('is-zoomed', zoom);
    if (!zoom) { img.src = fit; box.scrollTo(0, 0); return; }
    const go = (): void => box.scrollTo(img.offsetWidth * fx - box.clientWidth / 2, img.offsetHeight * fy - box.clientHeight / 2);
    const full = box.dataset.full || '';
    if (img.src !== full) { box.classList.add('is-busy'); img.addEventListener('load', () => { box.classList.remove('is-busy'); go(); }, { once: true, signal }); img.src = full; } else go();
  };
  const resetPhoto = (): void => {
    const box = one('[data-photo]');
    if (!box) return;
    fits.delete(box);
    box.classList.remove('is-zoomed', 'is-busy', 'is-swipe-yes', 'is-swipe-no');
  };
  const LOW_KEY = 'zury.lowbw';
  const lowOn = (): boolean => load(LOW_KEY) === '1';
  const small = (u: string, px: number): string => (u && /\/\d+px-/.test(u) ? u.replace(/\/\d+px-/, '/' + px + 'px-') : u);
  // Each picture's full address is remembered, so turning it off needs no reload; an address the page
  // itself changed (a new entry) counts as the new full one.
  const lowMem = new WeakMap<Element, Record<string, { full: string; set: string }>>();
  const lowSet = (el: Element, attr: string, px: number, low: boolean): void => {
    const cur = el.getAttribute(attr) || '';
    const m = lowMem.get(el) || {};
    let rec = m[attr];
    if (!rec || rec.set !== cur) rec = { full: cur, set: cur };
    const want = low ? small(rec.full, px) : rec.full;
    if (cur !== want) el.setAttribute(attr, want);
    rec.set = want;
    m[attr] = rec; lowMem.set(el, m);
  };
  const applyLow = (): void => {
    const low = lowOn();
    const img = one('[data-photo-img]');
    if (img) lowSet(img, 'src', 640, low);
    all('[data-view]').forEach((el) => lowSet(el, 'data-view', 1024, low));
  };
  const syncLow = (): void => { all<HTMLInputElement>('[data-lowbw]').forEach((c) => { c.checked = lowOn(); }); applyLow(); };
  const META_KEY = 'zury.photoMeta';
  let metaOn = !!load(META_KEY);
  const applyMeta = async (): Promise<void> => {
    const btn = one('[data-photo-meta]');
    const box = one('.z-review-frame');
    if (btn) { btn.classList.toggle('active', metaOn); btn.setAttribute('aria-pressed', metaOn ? 'true' : 'false'); }
    if (!box) return;
    let side = box.querySelector<HTMLElement>('.z-photo-meta');
    if (!metaOn || !btn) { if (side) side.remove(); box.classList.remove('has-meta'); return; }
    if (!side) { side = document.createElement('aside'); side.className = 'z-photo-meta'; box.appendChild(side); }
    box.classList.add('has-meta');
    const src = btn.dataset.photoMeta || '';
    if (side.dataset.src === src) return;
    side.dataset.src = src;
    side.innerHTML = '<div class="z-pm-wait"><span class="spinner-border spinner-border-sm"></span></div>';
    const s = side;
    try { const h = await fetch(src, { credentials: 'same-origin', signal }).then((r) => (r.ok ? r.text() : '')); if (s.dataset.src === src) s.innerHTML = h; } catch { if (s.dataset.src === src) s.innerHTML = ''; }
  };
  const GAL_KEY = 'zury.qGallery';
  let gallery = load(GAL_KEY) !== '0';
  const applyGallery = (): void => {
    const btn = one('[data-qside-gallery]');
    html.classList.toggle('z-qgal', !!btn && gallery);
    if (btn) { btn.classList.toggle('is-on', gallery); btn.setAttribute('aria-pressed', gallery ? 'true' : 'false'); }
    // Bring the current row into view inside the list only (never scrolling the page).
    const cur = one('[data-qside-list] .is-current');
    const box = cur && cur.closest<HTMLElement>('[data-qside-list]');
    if (cur && box && box.scrollHeight > box.clientHeight) { const r = cur.getBoundingClientRect(); const br = box.getBoundingClientRect(); if (r.top < br.top || r.bottom > br.bottom) box.scrollTop += r.top - br.top - (box.clientHeight - r.height) / 2; }
  };
  // Photo grids: small, medium or large pictures (ui.js; kept per browser).
  const THUMB_KEY = 'zury.thumb';
  const setThumb = (v: string): void => {
    html.classList.remove('z-th-s', 'z-th-l');
    if (v === 's' || v === 'l') html.classList.add('z-th-' + v);
    all('[data-thumb-size]').forEach((b) => b.classList.toggle('active', b.dataset.thumbSize === (v || 'm')));
  };
  let swipe: { b: HTMLElement; x: number; y: number; dx: number; img: HTMLImageElement | null } | null = null;
  const swipeReset = (): void => { if (!swipe) return; if (swipe.img) swipe.img.style.transform = ''; swipe.b.classList.remove('is-swipe-yes', 'is-swipe-no'); };

  // --- wide screens (1200px and up): the decision desk reaches the bottom of the window ---------------
  const WIDE12 = window.matchMedia('(min-width: 1200px)');
  let deskRaf = 0;
  const setDesk = (): void => {
    deskRaf = 0;
    const side = one('.z-review-layout > .z-review-side');
    if (!side) return;
    if (!WIDE12.matches) { side.style.removeProperty('--z-desk-h'); return; }
    const top = Math.max(0, side.getBoundingClientRect().top);
    side.style.setProperty('--z-desk-h', Math.max(360, Math.floor(window.innerHeight - top - 12)) + 'px');
  };
  const deskLater = (): void => { if (!deskRaf) deskRaf = frame(setDesk); };

  // --- contents (Vector-style): headings under a button; the part being read is marked ---------------
  let heads: Head[] = [];
  const tocOffset = (): number => { const t = one('.z-entry-top'); return (t ? Math.max(0, t.getBoundingClientRect().bottom) : 0) + 16; };
  const innerScroll = (doc: Document | null): boolean => { const se = doc && doc.scrollingElement; return !!se && se.scrollHeight - se.clientHeight > 200; };
  const scroller = (f: Element): HTMLElement | null => {
    for (let el = f.parentElement; el && el !== document.body; el = el.parentElement) {
      const o = getComputedStyle(el).overflowY;
      if ((o === 'auto' || o === 'scroll') && el.scrollHeight - el.clientHeight > 4) return el;
    }
    return null;
  };
  const scrollBy = (f: Element, dy: number): void => {
    const box = scroller(f);
    if (box) box.scrollTo({ top: Math.max(0, box.scrollTop + dy), behavior: 'smooth' });
    else window.scrollTo({ top: Math.max(0, window.scrollY + dy), behavior: 'smooth' });
  };
  const tocGo = (i: number): void => {
    const f = mainFrame(); const h = i < 0 ? null : heads[i];
    if (!f || (i >= 0 && !h)) return;
    const doc = docOf(f);
    wikiHead(i < 0 || !h ? null : h.el);
    if (i < 0 || !h || !h.el) { if (innerScroll(doc) && doc?.scrollingElement) doc.scrollingElement.scrollTo({ top: 0, behavior: 'smooth' }); scrollBy(f, f.getBoundingClientRect().top - tocOffset() - 60); return; }
    if (innerScroll(doc) && doc?.scrollingElement) { doc.scrollingElement.scrollTo({ top: h.el.getBoundingClientRect().top + doc.scrollingElement.scrollTop - 8, behavior: 'smooth' }); return; }
    scrollBy(f, f.getBoundingClientRect().top + h.el.getBoundingClientRect().top - tocOffset());
  };
  const tocMark = (): void => {
    const nav = one('[data-qside-toc]'); const f = mainFrame();
    if (!nav || nav.hidden || !f || !heads.length) return;
    const doc = docOf(f);
    const line = innerScroll(doc) ? 12 : tocOffset() + 8 - f.getBoundingClientRect().top;
    let at = 0;
    heads.forEach((h, i) => { if (h.el && h.el.getBoundingClientRect().top <= line) at = i; });
    nav.querySelectorAll<HTMLElement>('[data-toc]').forEach((b) => b.classList.toggle('is-on', Number(b.dataset.toc) === at));
  };
  const tocScrollHooked = new WeakSet<Document>();
  const tocBuild = (): void => {
    const nav = one('[data-qside-toc]');
    if (!nav) return;
    const doc = frameReady(mainFrame());
    if (!doc) return;
    const list = Array.from(doc.querySelectorAll('h2, h3, h4')).filter((el) => !el.closest('#toc, .toc, .navbox, .catlinks, .mw-references-wrap'));
    heads = [{ el: null, text: zt('(Top)'), lv: 1 } as Head].concat(list.map((el) => { const c = el.cloneNode(true) as Element; c.querySelectorAll('.mw-editsection, sup').forEach((x) => x.remove()); return { el, text: (c.textContent || '').replace(/\s+/g, ' ').trim(), lv: Number(el.tagName[1]) - 1 }; }).filter((h) => h.text));
    nav.innerHTML = heads.map((h, i) => `<button type="button" class="z-toc-i is-l${h.lv}" data-toc="${i}" title="${esc(h.text)}">${esc(h.text)}</button>`).join('');
    if (!tocScrollHooked.has(doc) && doc.defaultView) { tocScrollHooked.add(doc); doc.defaultView.addEventListener('scroll', tocMark, { passive: true, signal }); }
    tocMark();
  };
  const tocShow = (isOn: boolean): void => {
    const nav = one('[data-qside-toc]');
    if (!nav) return;
    nav.hidden = !isOn;
    const ob = one('[data-toc-open]');
    if (ob) ob.setAttribute('aria-expanded', String(isOn));
    if (isOn) tocMark();
  };

  // --- full screen: one icon hides the side column (remembered); it follows the column's edge ---------
  const SIDE_KEY = 'zury.sideHidden';
  let pinRaf = 0;
  const pinSideTab = (): void => {
    unframe(pinRaf);
    pinRaf = frame(() => {
      const b = one('[data-side-hide]');
      if (!b || getComputedStyle(b).display === 'none') return;
      const side = one('.z-review-side');
      const entry = one('.z-review-entry');
      const s = side && side.getClientRects().length ? side.getBoundingClientRect() : null;
      const e = entry ? entry.getBoundingClientRect() : null;
      const head = one('.z-review-entry > .z-entry-top');
      // Hidden: just inside the scrolling box, never over its scroll bar.
      const box = one('.z-review-card');
      const br = box ? box.getBoundingClientRect() : null;
      const inner = box && br ? br.left + box.clientLeft + box.clientWidth : html.clientWidth;
      const x = s ? s.left : Math.min(html.clientWidth, inner) - 2;
      const lead = one('.z-full-lead');
      const lr = lead && lead.getClientRects().length ? lead.getBoundingClientRect() : null;
      const top = lr ? lr.top + lr.height / 2 - 40 : (s ? s.top : (head ? head.getBoundingClientRect().bottom - 26 : (e ? e.top : 0)));
      html.style.setProperty('--z-sidetab-x', Math.round(x) + 'px');
      html.style.setProperty('--z-sidetab-y', Math.round(Math.max(top + 40, 20)) + 'px');
    });
  };
  const markSide = (): void => {
    const hidden = html.classList.contains('z-side-hidden');
    all('[data-side-hide]').forEach((b) => { b.setAttribute('aria-pressed', String(hidden)); label(b, zt(hidden ? 'Show the side panel' : 'Hide the side panel')); setIcon(b, 'ti ti-chevron-' + (hidden ? 'left' : 'right')); });
    pinSideTab();
  };

  // --- tablets and up: the decision is a bar at the foot of the article -------------------------------
  const WIDE7 = window.matchMedia('(min-width: 768px)');
  const placeForm = (): void => {
    const form = one('[data-review-form], [data-review-foot]');
    const entry = one('.z-review-entry');
    if (!form || !entry) return;
    const h = homeOf(form);
    if (WIDE7.matches) { if (form.parentNode !== entry) entry.appendChild(form); form.classList.add('is-foot'); } else { goHome(form, h); form.classList.remove('is-foot'); }
  };
  // Wide screens: the back button at the right end of the tools; phones keep it by the title.
  const WIDE9 = window.matchMedia('(min-width: 992px)');
  const placeFullBtn = (): void => {
    const btn = one('.z-full-lead');
    const bar = one('.z-entry-top > .z-mf-bar');
    if (!btn || !bar) return;
    const h = homeOf(btn);
    if (WIDE9.matches) { const side = bar.querySelector(':scope > [data-side-hide]'); if (btn.parentNode !== bar || (side && btn.nextElementSibling !== side)) bar.insertBefore(btn, side); btn.classList.add('is-end'); } else if (btn.parentNode !== h.parent) { goHome(btn, h); btn.classList.remove('is-end'); }
  };
  // The marking bar fixed at the foot of the window, lined up with the article column; from 1200px what is
  // in ⋯ (hold, hand over, report, remove) comes out as labelled buttons.
  const fitFoot = (): void => {
    const form = one('[data-review-form].is-foot, [data-review-foot].is-foot');
    const entry = one('.z-review-entry');
    if (!form || !entry || !WIDE7.matches) { html.style.removeProperty('--z-foot-w'); return; }
    const r = entry.getBoundingClientRect();
    const side = one('.z-review-shell > .z-review-side, .z-review-side');
    const s = side && side.getClientRects().length ? side.getBoundingClientRect() : null;
    const right = !WIDE12.matches && s && s.left >= r.right - 2 ? s.right : r.right;
    html.style.setProperty('--z-foot-l', Math.round(r.left) + 'px');
    html.style.setProperty('--z-foot-w', Math.round(right - r.left) + 'px');
    html.style.setProperty('--z-foot-h', Math.ceil(form.getBoundingClientRect().height) + 'px');
  };
  const decideTools = (): void => {
    const decide = one('[data-review-form] .z-decide');
    const more = decide && decide.querySelector<HTMLElement>('.z-decide-more');
    const menu = more && more.querySelector('.dropdown-menu');
    if (!decide || !more || !menu) return;
    const items = [...Array.from(menu.querySelectorAll<HTMLElement>('.dropdown-item')), ...Array.from(decide.querySelectorAll<HTMLElement>(':scope > .z-decide-tool'))];
    items.forEach((el) => {
      const h = homeOf(el, true);
      if (WIDE12.matches) {
        if (el.parentNode !== decide) { decide.insertBefore(el, more); el.className = 'btn z-decide-tool' + (/text-danger/.test(h.cls || '') ? ' is-danger' : ''); el.title = (el.textContent || '').trim(); }
      } else if (el.parentNode !== h.parent) { goHome(el, h); el.className = h.cls || el.className; }
    });
    more.hidden = WIDE12.matches && !menu.querySelector('.dropdown-item');
  };
  const footAll = (): void => { decideTools(); fitFoot(); };
  const footRO = observe(fitFoot);
  const watchFoot = (): void => { footRO.disconnect(); const en = one('.z-review-entry'); const fm = one('[data-review-form], [data-review-foot]'); if (en) footRO.observe(en); if (fm) footRO.observe(fm); };

  // --- phones: the figures box folds (remembered); the info icon shows them, or floats them under the bar ---
  const BDG_KEY = 'zury.bdgShut';
  const markBdg = (): void => {
    const shut = html.classList.contains('z-bdg-shut');
    all('[data-bdg-fold]').forEach((b) => { b.setAttribute('aria-expanded', String(!shut)); label(b, zt(shut ? 'Expand' : 'Collapse')); setIcon(b, 'ti ti-chevron-' + (shut ? 'down' : 'up')); });
  };
  const infoBox = (): HTMLElement | null => one('.z-review-entry > .z-entry-badges');
  const infoEdge = (): number => { const t = one('.z-review-entry > .z-entry-top'); return t ? t.getBoundingClientRect().bottom : 0; };
  const pageScroller = (): HTMLElement | null => { const c = one('.z-review-card'); return c && c.scrollHeight > c.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(c).overflowY) ? c : null; };
  const down = (): number => { const c = pageScroller(); return c ? c.scrollTop : (window.scrollY || 0); };
  let infoLimit = 0; let infoFrom = 0; let infoRaf = 0;
  const markInfo = (): void => {
    const isOn = html.classList.contains('z-info-float') || (!html.classList.contains('z-info-away') && !html.classList.contains('z-info-hide'));
    all('[data-info-open]').forEach((b) => { b.setAttribute('aria-pressed', String(isOn)); b.classList.toggle('is-on', isOn); });
  };
  const shutInfo = (): void => { if (!html.classList.contains('z-info-float')) return; html.classList.remove('z-info-float'); markInfo(); };
  const checkInfo = (): void => {
    unframe(infoRaf);
    infoRaf = frame(() => {
      const b = infoBox();
      if (!b || !PHONE_Q.matches) { html.classList.remove('z-info-away', 'z-info-float'); return; }
      html.style.setProperty('--z-info-top', Math.round(infoEdge()) + 'px');
      if (!html.classList.contains('z-info-float')) infoLimit = b.getBoundingClientRect().bottom - infoEdge() + down();
      const away = down() > Math.max(infoLimit, 0) + 4;
      const was = html.classList.contains('z-info-away');
      html.classList.toggle('z-info-away', away);
      if (!away) shutInfo();
      if (was !== away) markInfo();
      else if (html.classList.contains('z-info-float') && Math.abs(down() - infoFrom) > 60) shutInfo();
    });
  };

  // --- small measures for CSS --------------------------------------------------------------------------
  const setQHead = (): void => { const h = one('.z-qside > .z-qside-head'); if (h) html.style.setProperty('--z-qhead-h', h.offsetHeight + 'px'); };
  const qheadRO = observe(setQHead);
  const watchQHead = (): void => { qheadRO.disconnect(); const h = one('.z-qside > .z-qside-head'); if (h) qheadRO.observe(h); };
  let fadeRaf = 0;
  const checkFade = (): void => {
    unframe(fadeRaf);
    fadeRaf = frame(() => {
      const top = one('.z-review-entry > .z-entry-top');
      if (!top) return;
      const b = one('.z-review-entry > .z-entry-badges');
      const r = b && b.getClientRects().length ? b.getBoundingClientRect() : null;
      html.classList.toggle('z-top-fade', !r || r.bottom <= top.getBoundingClientRect().bottom + 1);
    });
  };
  // Phones: how tall the bottom bar, the decision bar and the comment box really are (ui.js).
  const setMnav = (): void => {
    const nav = one('.z-mnav');
    if (!nav) return;
    const h = getComputedStyle(nav).display === 'none' ? 0 : nav.getBoundingClientRect().height;
    html.style.setProperty('--z-mnav-h', h ? h + 'px' : '');
  };
  const mnavRO = observe(setMnav);
  const watchMnav = (): void => { mnavRO.disconnect(); const nav = one('.z-mnav'); if (nav) mnavRO.observe(nav); };
  const setDecideH = (): void => {
    const dec = one('.z-decide');
    if (!dec) return;
    const fixed = getComputedStyle(dec).position === 'fixed';
    html.style.setProperty('--z-decide-h', fixed ? dec.getBoundingClientRect().height + 'px' : '');
    const com = one('.z-review-side .z-review-comment');
    const cfixed = !!com && getComputedStyle(com).position === 'fixed';
    html.style.setProperty('--z-comment-h', cfixed && com ? com.getBoundingClientRect().height + 'px' : '0px');
  };
  const decideRO = observe(setDecideH);
  const watchDecideH = (): void => { decideRO.disconnect(); const dec = one('.z-decide'); const com = one('.z-review-side .z-review-comment'); if (dec) decideRO.observe(dec); if (com) decideRO.observe(com); };

  // Tablets and up: the open entry's appeal and the other reviewers' decisions sit right under its row in the queue.
  const placeDetail = (): void => {
    const items = all('.z-appeal-here, .z-others-card');
    if (!items.length) { root.querySelector('.z-qs-detail')?.remove(); return; }
    items.forEach((el) => homeOf(el));
    let wrap = one('.z-qs-detail');
    const list = one('.z-qside .z-qside-list:not([hidden])');
    const cur = WIDE7.matches && list ? list.querySelector('.z-qsrow.is-current') : null;
    if (!cur) {
      items.forEach((el) => { const h = homes.get(el); if (h) goHome(el, h); });
      if (wrap) wrap.remove();
      return;
    }
    if (!wrap) { wrap = document.createElement('div'); wrap.className = 'z-qs-detail'; }
    if (wrap.previousElementSibling !== cur) cur.after(wrap);
    const w = wrap;
    items.forEach((el) => { if (el.parentNode !== w) w.appendChild(el); });
  };

  // Screen readers: the entry that opens is announced.
  const announce = (): void => {
    const live = one('[data-sr-announce]') || document.querySelector<HTMLElement>('[data-sr-announce]');
    const title = one('.z-entry-title');
    if (!live || !title) return;
    live.textContent = '';
    later(() => { live.textContent = zt('Open: {title}', { title: (title.textContent || '').trim() }); }, 50);
  };

  // The side-scrolling figures row: a mouse can move it too, with the wheel or by dragging (ui.js).
  const SIDE_ROW = '.z-review-entry > .z-entry-badges';
  const canSide = (el: HTMLElement): boolean => el.scrollWidth > el.clientWidth + 2;
  let drag: { el: HTMLElement; x: number; left: number; moved: boolean } | null = null;

  // --- the copy check and the photo viewer ---------------------------------------------------------
  installCopyCheck(root, signal, (q, v) => copyAnswer(q, v));
  const viewer = installPhotoViewer();

  // ======================================================================================================
  // Listeners (one AbortController takes them all away).
  // ======================================================================================================
  on(document, 'click', (e) => {
    const ev = e as MouseEvent;
    const t = ev.target as Element | null;
    if (!t || typeof t.closest !== 'function') return;
    const html2 = html;

    // Full screen.
    if (closest(ev, '[data-review-full]')) { setFull(!html2.classList.contains('z-review-full')); afterFull(); }
    // Phones: the side sheet.
    if (closest(ev, '[data-side-toggle]')) html2.classList.toggle('z-side-open');
    if (closest(ev, '[data-side-close]')) closeSheet();
    // Phones: the note pop-up; closes only with its × (or Escape).
    if (closest(ev, '[data-open-comment]')) {
      html2.classList.toggle('z-note-open');
      if (html2.classList.contains('z-note-open')) later(() => root.querySelector<HTMLElement>('#comment')?.focus(), 50);
    } else if (closest(ev, '[data-close-note]')) html2.classList.remove('z-note-open');
    if (closest(ev, '[data-close-filters]')) root.querySelector('#review-filters')?.classList.remove('show');
    // Keys.
    if (closest(ev, '[data-keys-open]')) toggleKeys();
    // Wide screens: details hidden.
    if (closest(ev, '[data-facts-toggle]')) { const isOn = html2.classList.toggle('z-facts-off'); store('zury.factsOff', isOn ? '1' : ''); }
    // Wikitext beside the article.
    if (closest(ev, '[data-wikitext-split]')) { split = !split; store(SPLIT_KEY, split ? '1' : ''); applySplit(); }
    // Discussion.
    const dm = closest(ev, '[data-dm-open]');
    if (dm) { ev.preventDefault(); openDm(dm); } else if (dmPanel && closest(ev, '.z-dm-panel [data-dm-close]')) { ev.preventDefault(); closeDm(); }

    // Problems in the article.
    if (closest(ev, '.z-issues [data-copycheck]')) copyBusy();
    const go = closest(ev, '[data-issue]');
    const plus = closest(ev, '[data-issue-add]');
    const fold = closest(ev, '[data-issues-fold], .z-issues-head');
    const box = one('[data-issues]');
    if (go && box && issuesDoc) {
      const f = found[Number(go.dataset.issue)];
      if (f && f.els.length) { f.at = ((f.at == null ? -1 : f.at) + 1) % f.els.length; flash(issuesDoc, f.els[f.at]); }
    } else if (plus) {
      const f = found[Number(plus.dataset.issueAdd)];
      const c = root.querySelector<HTMLTextAreaElement>('#comment');
      if (f && c) {
        const now = c.value.trim();
        if (!now.split(/;\s*/).includes(f.label)) c.value = now ? `${now}; ${f.label}` : f.label;
        c.dispatchEvent(new Event('input', { bubbles: true }));
        plus.classList.add('is-added');
      }
    } else if (fold && box && (box.classList.contains('is-chip') || (box.classList.contains('is-bar') && html2.classList.contains('z-dock-on')))) {
      box.classList.toggle('is-open');
    } else if (fold && box) {
      const folded = box.classList.toggle('is-folded');
      store('zury.issuesFolded', folded ? '1' : '');
    }
    // The open list closes on a click elsewhere.
    { const b = one('.z-issues.is-open'); if (b && !closest(ev, '.z-issues')) b.classList.remove('is-open'); }
    if (closest(ev, '[data-review-full], [data-issues-fold], .z-issues-head')) later(measureDock, 60);

    // Contents.
    {
      const b = closest(ev, '[data-toc]');
      const nav = one('[data-qside-toc]');
      if (b) { tocGo(Number(b.dataset.toc) === 0 ? -1 : Number(b.dataset.toc)); tocShow(false); }
      else if (closest(ev, '[data-toc-open]')) tocShow(!!nav && nav.hidden);
      else if (nav && !nav.hidden && !closest(ev, '[data-qside-toc]')) tocShow(false);
    }

    // Photo: zoom where clicked (not from the large-view button).
    if (closest(ev, '[data-photo]') && !closest(ev, '[data-view-open]')) togglePhoto(ev.clientX, ev.clientY);
    // Photo details beside it.
    if (closest(ev, '[data-photo-meta]')) { metaOn = !metaOn; store(META_KEY, metaOn ? '1' : ''); void applyMeta(); }
    // The queue as a gallery.
    if (closest(ev, '[data-qside-gallery]')) { gallery = !gallery; store(GAL_KEY, gallery ? '1' : '0'); applyGallery(); }
    // Thumb sizes.
    const ts = closest(ev, '[data-thumb-size]');
    if (ts) { store(THUMB_KEY, ts.dataset.thumbSize || 'm'); setThumb(ts.dataset.thumbSize || 'm'); }
    // The side panel hidden (full screen).
    if (closest(ev, '[data-side-hide]')) {
      const hidden = html2.classList.toggle('z-side-hidden');
      store(SIDE_KEY, hidden ? '1' : '');
      markSide();
      window.dispatchEvent(new Event('resize'));
    }
    if (closest(ev, '[data-review-full], [data-side-hide]')) later(fitFoot, 80);
    // The figures box folded (phones).
    if (closest(ev, '[data-bdg-fold]')) { const shut = html2.classList.toggle('z-bdg-shut'); store(BDG_KEY, shut ? '1' : ''); markBdg(); }
    // Phones: the info icon.
    {
      const it = closest(ev, '[data-info-open]');
      const b = infoBox();
      if (!it) {
        if (b && !b.contains(t)) shutInfo();
        // One tool open at a time: opening another menu folds the info away.
        if (b && PHONE_Q.matches && closest(ev, '.z-mf-bar :is([data-toc-open], .z-issues-head, [data-issues-fold], [data-bs-toggle="dropdown"], [data-dm-open])') && !html2.classList.contains('z-info-away') && !html2.classList.contains('z-info-hide')) { html2.classList.add('z-info-hide'); markInfo(); }
      } else if (b && PHONE_Q.matches) {
        if (html2.classList.contains('z-info-float')) shutInfo();
        else if (!html2.classList.contains('z-info-away')) { html2.classList.toggle('z-info-hide'); markInfo(); } else {
          html2.style.setProperty('--z-info-top', Math.round(infoEdge()) + 'px');
          html2.classList.add('z-info-float');
          infoFrom = down();
          markInfo();
        }
      }
    }
    // The list's tabs are the page's: the open entry's details follow its row once they have switched.
    if (closest(ev, '[data-qside-tab]')) later(placeDetail, 0);
    // Copy buttons (ui.js): the link copied, the icon a tick for a moment.
    const cp = closest(ev, '[data-copy]');
    if (cp && navigator.clipboard) {
      const v = cp.dataset.copy || '';
      void navigator.clipboard.writeText(v.startsWith('/') ? location.origin + v : v).then(() => {
        const i = cp.querySelector<HTMLElement>('i');
        cp.classList.add('is-copied');
        if (i && !i.dataset.was) { i.dataset.was = i.className; i.className = 'ti ti-check' + (/\bme-1\b/.test(i.className) ? ' me-1' : ''); }
        later(() => { cp.classList.remove('is-copied'); if (i && i.dataset.was) { i.className = i.dataset.was; delete i.dataset.was; } }, 1500);
      });
    }
  });

  on(document, 'keydown', (e) => {
    const ev = e as KeyboardEvent;
    if (ev.key === 'Escape') {
      // Something open closes first; with nothing open, Esc leaves the review for the entries list.
      const toc0 = one('[data-qside-toc]');
      const keys = document.getElementById('z-keys');
      const open = MODE !== 'full' || !!keys || ['z-note-open', 'z-viewing', 'z-info-float', 'z-side-open'].some((c) => html.classList.contains(c)) || !!root.querySelector('.z-review-filters.show') || !!(dmPanel && dmPanel.classList.contains('is-open')) || !!one('.z-issues.is-open') || !!(toc0 && !toc0.hidden) || document.body.classList.contains('modal-open') || !!document.querySelector('dialog[open], .modal.show, .dropdown-menu.show');
      keys?.remove();
      closeSheet();
      if (MODE === 'full' && !open && !ev.defaultPrevented && !inField(ev)) goBack();
      if (MODE === 'both' && html.classList.contains('z-review-full') && !inField(ev)) setFull(false);
      html.classList.remove('z-note-open');
      root.querySelector('.z-review-filters.show')?.classList.remove('show');
      if (dmPanel && dmPanel.classList.contains('is-open')) closeDm();
      one('.z-issues.is-open')?.classList.remove('is-open');
      const nav = one('[data-qside-toc]');
      if (nav && !nav.hidden) { nav.hidden = true; one('[data-toc-open]')?.setAttribute('aria-expanded', 'false'); }
      shutInfo();
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    // "?" toggles the keys help (text fields only; a held key acts once).
    if (ev.key === '?') { if (!ev.repeat && one('[data-review-form]') && !closest(ev, 'input[type="text"], textarea, select, [contenteditable]')) toggleKeys(); return; }
    if (inField(ev)) return;
    const k = ev.key.toLowerCase();
    if (k === 'v') {
      const p = one('[data-photo][data-view]');
      if (p) { ev.preventDefault(); viewer.open(p); }
      return;
    }
    if (k === 'z') { ev.preventDefault(); togglePhoto(); }
  });

  on(document, 'input', (e) => {
    const t = e.target as HTMLTextAreaElement | null;
    if (!t || t.id !== 'comment') return;
    one('[data-open-comment]')?.classList.toggle('has-note', !!t.value.trim());
  });
  on(document, 'change', (e) => {
    const t = e.target as HTMLInputElement | null;
    if (!t || typeof t.closest !== 'function') return;
    // Low bandwidth.
    if (t.closest('[data-lowbw]')) { store(LOW_KEY, t.checked ? '1' : '0'); applyLow(); }
  });

  // The article frame: each load (a new entry, a new address).
  on(document, 'load', (e) => {
    const f = e.target as HTMLIFrameElement | null;
    if (!f || f.tagName !== 'IFRAME' || !root.contains(f) || f.matches('[data-wikitext-side]') || !f.closest('.z-review-frame')) return;
    loaded.set(f, f.getAttribute('src') || '');
    f.parentElement?.classList.remove('z-frame-loading');
    growPreview(f);
    watchInner(f);
    later(() => f.classList.add('is-sized'), 1500);
    hookArticle(f);
    void runIssues();
    tocBuild();
  }, { capture: true });

  // Phones: opening the filters from the queue list brings its search row (and the filters under it) into view.
  on(document, 'shown.bs.collapse', (e) => {
    const t = e.target as Element | null;
    if (!t || t.id !== 'review-filters' || !PHONE_Q.matches) return;
    one('.z-mf-nav > .z-qside')?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  });

  // Phones: a photo swiped right is accepted, left rejected (only with Yes/No buttons, not zoomed).
  on(document, 'touchstart', (e) => {
    const ev = e as TouchEvent;
    const b = closest(ev, '[data-photo]');
    if (!b || ev.touches.length !== 1 || b.classList.contains('is-zoomed') || window.innerWidth >= 992 || !one('[data-decide="accept"]')) { swipe = null; return; }
    swipe = { b, x: ev.touches[0].clientX, y: ev.touches[0].clientY, dx: 0, img: b.querySelector('img') };
  }, { passive: true });
  on(document, 'touchmove', (e) => {
    const ev = e as TouchEvent;
    if (!swipe) return;
    const dx = ev.touches[0].clientX - swipe.x; const dy = ev.touches[0].clientY - swipe.y;
    if (Math.abs(dy) > Math.abs(dx) * 1.2) { swipeReset(); swipe = null; return; }
    swipe.dx = dx;
    if (swipe.img) swipe.img.style.transform = 'translateX(' + dx * 0.6 + 'px) rotate(' + dx / 40 + 'deg)';
    swipe.b.classList.toggle('is-swipe-yes', dx > 70);
    swipe.b.classList.toggle('is-swipe-no', dx < -70);
  }, { passive: true });
  on(document, 'touchend', () => {
    if (!swipe) return;
    const dx = swipe.dx; swipeReset(); swipe = null;
    if (Math.abs(dx) < 90) return;
    const btn = one<HTMLButtonElement>('[data-decide="' + (dx > 0 ? 'accept' : 'reject') + '"]');
    if (btn && !btn.disabled) btn.click();
  });
  on(document, 'touchcancel', () => { swipeReset(); swipe = null; });

  // Scrolling: contents marker, info panel, title-bar edge, side tab, desk height.
  on(document, 'scroll', () => { tocMark(); checkInfo(); checkFade(); }, { passive: true, capture: true });
  on(window, 'scroll', () => { deskLater(); pinSideTab(); }, { passive: true });

  // The figures row: wheel and drag.
  on(document, 'wheel', (e) => {
    const ev = e as WheelEvent;
    const el = closest(ev, SIDE_ROW);
    if (!el || !canSide(el) || ev.ctrlKey || Math.abs(ev.deltaX) > Math.abs(ev.deltaY)) return;
    const max = el.scrollWidth - el.clientWidth;
    const x = Math.abs(el.scrollLeft);
    if ((ev.deltaY < 0 && x <= 0) || (ev.deltaY > 0 && x >= max - 1)) return;
    ev.preventDefault();
    el.scrollLeft += (getComputedStyle(el).direction === 'rtl' ? -1 : 1) * ev.deltaY;
  }, { passive: false });
  on(document, 'pointerdown', (e) => {
    const ev = e as PointerEvent;
    if (ev.pointerType !== 'mouse' || ev.button !== 0) return;
    const el = closest(ev, SIDE_ROW);
    if (el && canSide(el)) drag = { el, x: ev.clientX, left: el.scrollLeft, moved: false };
  });
  on(document, 'pointermove', (e) => {
    const ev = e as PointerEvent;
    if (!drag) return;
    const dx = ev.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 5) return;
    drag.moved = true;
    drag.el.classList.add('is-dragging');
    drag.el.scrollLeft = drag.left - dx;
  });
  on(document, 'pointerup', () => {
    if (!drag) return;
    const d = drag; drag = null;
    d.el.classList.remove('is-dragging');
    if (!d.moved) return;
    // A drag is not a click on what is under the mouse.
    const stop = (ev: Event): void => { ev.preventDefault(); ev.stopPropagation(); };
    document.addEventListener('click', stop, { capture: true, once: true, signal });
    later(() => document.removeEventListener('click', stop, { capture: true }), 0);
  });

  // Window size.
  on(window, 'resize', () => {
    fitReviewArea();
    regrowPreview();
    placeBar();
    { const b = one('[data-issues]'); if (b && !b.hidden) placeIssues(b); }
    dockLater();
    laterFitTools();
    deskLater();
    pinSideTab();
    fitFoot();
    checkInfo();
    setQHead();
    checkFade();
    setMnav();
    setDecideH();
  });
  on(MID, 'change', dockLater);
  on(WIDE7, 'change', () => { placeForm(); footAll(); placeDetail(); });
  on(WIDE9, 'change', placeFullBtn);
  on(WIDE12, 'change', footAll);
  on(PHONE_Q, 'change', checkInfo);
  if (document.fonts && document.fonts.ready) void document.fonts.ready.then(() => { if (!signal.aborted) laterFitTools(); });

  // ======================================================================================================
  // Start, and again for each new entry.
  // ======================================================================================================
  // The parts that follow the entry's markup (every new entry, and once at the start).
  const layout = (): void => {
    wirePreview();
    fitReviewArea();
    regrowPreview();
    placeBar();
    applySplit();
    watchTop();
    paintFull(html.classList.contains('z-review-full'));
    markSide();
    markBdg();
    markInfo();
    checkInfo();
    void applyMeta();
    applyGallery();
    syncLow();
    setThumb(load(THUMB_KEY) || 'm');
    placeForm();
    placeFullBtn();
    footAll();
    watchFoot();
    watchDock();
    watchQHead();
    setQHead();
    watchMnav();
    setMnav();
    watchDecideH();
    setDecideH();
    checkFade();
    placeDetail();
    laterFitTools();
    const f = mainFrame();
    hookArticle(f);
  };

  // Full screen: always, remembered (or Settings → Accessibility "always full screen") with both, never with normal.
  if (MODE === 'full') html.classList.add('z-review-full');
  else if (MODE === 'both' && (load(FULL_KEY) === '1' || html.classList.contains('zury-review-full'))) setFull(true);
  else html.classList.remove('z-review-full');
  if (load(SIDE_KEY)) html.classList.add('z-side-hidden');
  // The figures box: reads the remembered fold, marks its button, then opens it again on load.
  if (load(BDG_KEY)) html.classList.add('z-bdg-shut');
  markBdg();
  html.classList.remove('z-bdg-shut');
  layout();
  measureDock();
  setDesk();
  showFrameSoon(4000);
  later(() => { void runIssues(); tocBuild(); }, 0);
  { const list = one('[data-qside-list]'); const cur = list && list.querySelector<HTMLElement>('.is-current'); if (list && cur) list.scrollTop = cur.offsetTop - list.offsetTop - list.clientHeight / 3; }

  let lastEntry: string | null = null;
  return {
    refresh() {
      if (signal.aborted) return;
      // The same entry drawn again (filters applied, a quiet reload): only the places and measures.
      const entryNow = one('.z-review-card')?.dataset.entry || '';
      const same = entryNow === lastEntry;
      lastEntry = entryNow;
      if (same) { layout(); later(measureDock, 30); later(setDesk, 30); later(placeDetail, 0); return; }
      // What belonged to the entry before.
      closeSheet();
      html.classList.remove('z-note-open', 'z-info-float');
      closeDm();
      document.getElementById('z-keys')?.remove();
      resetIssues();
      resetPhoto();
      heads = [];
      { const nav = one('[data-qside-toc]'); if (nav) { nav.innerHTML = ''; nav.hidden = true; } one('[data-toc-open]')?.setAttribute('aria-expanded', 'false'); }
      one('[data-open-comment]')?.classList.toggle('has-note', !!root.querySelector<HTMLTextAreaElement>('#comment')?.value.trim());
      layout();
      later(measureDock, 30);
      later(setDesk, 30);
      later(() => { watchDock(); }, 30);
      later(placeDetail, 0);
      showFrameSoon(3000);
      later(() => { void runIssues(); tocBuild(); }, 50);
      announce();
    },
    destroy() {
      ac.abort();
      timers.forEach((id) => clearTimeout(id)); timers.clear();
      rafs.forEach((id) => cancelAnimationFrame(id)); rafs.clear();
      observers.forEach((ro) => ro.disconnect()); observers.length = 0;
      viewer.destroy();
      dmPanel?.remove(); dmPanel = null;
      document.getElementById('z-keys')?.remove();
      HTML_CLASSES.forEach((c) => html.classList.remove(c));
      HTML_VARS.forEach((v) => html.style.removeProperty(v));
    },
  };
}
