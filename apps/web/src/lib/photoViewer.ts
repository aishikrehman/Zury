// Photo viewer: a picture fills the screen; wheel or +/− zooms where
// the pointer is, drag moves it, double-click zooms in or out; ←/→ go through the other pictures of the page;
// C pins the one shown on the left to compare it, side by side, with the next ones (zoom and move together).
// Opened by [data-view-open] inside an element carrying data-view="<large picture>" (and data-view-title);
// the pictures of its [data-view-set] (else of the page) are the ones gone through.
import { text } from './shell';

export interface PhotoViewer { open(item: HTMLElement): void; destroy(): void }

export function installPhotoViewer(): PhotoViewer {
  const ac = new AbortController();
  const signal = ac.signal;
  let root: HTMLElement | null = null;
  let list: HTMLElement[] = []; let at = 0; let pin = -1;
  let z = 1; let tx = 0; let ty = 0;
  const T = (s: string): string => text.value.t(s);
  const btn = (v: string, icon: string, label: string): string => `<button type="button" data-v="${v}" title="${T(label)}" aria-label="${T(label)}"><i class="ti ti-${icon}"></i></button>`;
  const apply = (): void => { root?.querySelectorAll<HTMLImageElement>('.z-viewer-pane img').forEach((img) => { img.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`; }); };
  const reset = (): void => { z = 1; tx = 0; ty = 0; apply(); };
  const zoomBy = (k: number, pane?: Element | null, cx?: number, cy?: number): void => {
    const main = pane || root?.querySelector('[data-pane="main"]');
    if (!main) return;
    const p = main.getBoundingClientRect();
    const x = cx == null ? p.width / 2 : cx - p.left;
    const y = cy == null ? p.height / 2 : cy - p.top;
    const z2 = Math.min(12, Math.max(1, z * k));
    tx = x - (x - tx) * (z2 / z); ty = y - (y - ty) * (z2 / z); z = z2;
    if (z === 1) { tx = 0; ty = 0; }
    apply();
  };
  const fill = (pane: HTMLElement, item: HTMLElement): void => {
    const img = pane.querySelector('img');
    const cap = pane.querySelector('figcaption');
    if (!img) return;
    pane.classList.add('is-busy');
    img.onload = () => pane.classList.remove('is-busy');
    img.onerror = () => pane.classList.remove('is-busy');
    img.referrerPolicy = 'no-referrer';
    img.src = item.dataset.view || '';
    if (cap) cap.textContent = item.dataset.viewTitle || '';
  };
  const show = (): void => {
    if (!root) return;
    const main = root.querySelector<HTMLElement>('[data-pane="main"]');
    const pp = root.querySelector<HTMLElement>('[data-pane="pin"]');
    if (main) fill(main, list[at]);
    if (pp) { pp.hidden = pin < 0; if (pin >= 0) fill(pp, list[pin]); }
    root.classList.toggle('is-compare', pin >= 0);
    root.querySelector('[data-v="pin"]')?.classList.toggle('is-on', pin >= 0);
    const n = root.querySelector('.z-viewer-n');
    if (n) n.textContent = list.length > 1 ? `${at + 1} / ${list.length}` : '';
    root.querySelectorAll<HTMLButtonElement>('[data-v="prev"], [data-v="next"], [data-v="pin"]').forEach((b) => { b.disabled = list.length < 2; });
    reset();
  };
  const go = (d: number): void => {
    if (list.length < 2) return;
    at = (at + d + list.length) % list.length;
    if (at === pin) at = (at + d + list.length) % list.length;
    show();
  };
  const togglePin = (): void => { if (pin >= 0) { pin = -1; show(); return; } if (list.length < 2) return; pin = at; go(1); };
  const close = (): void => { if (root) root.hidden = true; document.documentElement.classList.remove('z-viewing'); pin = -1; };
  const build = (): HTMLElement => {
    const r = document.createElement('div');
    r.className = 'z-viewer';
    r.setAttribute('role', 'dialog');
    r.setAttribute('aria-modal', 'true');
    r.innerHTML = '<div class="z-viewer-stage"><figure class="z-viewer-pane" data-pane="pin" hidden><img alt=""><figcaption></figcaption></figure><figure class="z-viewer-pane" data-pane="main"><img alt=""><figcaption></figcaption></figure></div>'
      + '<div class="z-viewer-bar">' + btn('prev', 'chevron-left', 'Previous') + '<span class="z-viewer-n"></span>' + btn('next', 'chevron-right', 'Next')
      + '<span class="z-viewer-sep"></span>' + btn('out', 'zoom-out', 'Zoom out') + btn('in', 'zoom-in', 'Zoom in') + btn('fit', 'arrows-minimize', 'Fit')
      + btn('pin', 'layout-columns', 'Compare side by side') + '<span class="z-viewer-sep"></span>' + btn('close', 'x', 'Close') + '</div>';
    document.body.appendChild(r);
    const acts: Record<string, () => void> = { prev: () => go(-1), next: () => go(1), in: () => zoomBy(1.5), out: () => zoomBy(1 / 1.5), fit: reset, pin: togglePin, close };
    r.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('[data-v]');
      if (b && acts[b.dataset.v || '']) acts[b.dataset.v || '']();
    });
    r.querySelectorAll<HTMLElement>('.z-viewer-pane').forEach((pane) => {
      pane.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2, pane, e.clientX, e.clientY); }, { passive: false });
      pane.addEventListener('dblclick', (e) => { if (z > 1.05) reset(); else zoomBy(3, pane, e.clientX, e.clientY); });
      let drag: { x: number; y: number; tx: number; ty: number } | null = null;
      pane.addEventListener('pointerdown', (e) => { if (z <= 1) return; drag = { x: e.clientX, y: e.clientY, tx, ty }; pane.setPointerCapture(e.pointerId); pane.classList.add('is-drag'); });
      pane.addEventListener('pointermove', (e) => { if (!drag) return; tx = drag.tx + e.clientX - drag.x; ty = drag.ty + e.clientY - drag.y; apply(); });
      const end = (): void => { drag = null; pane.classList.remove('is-drag'); };
      pane.addEventListener('pointerup', end);
      pane.addEventListener('pointercancel', end);
    });
    return r;
  };
  const open = (item: HTMLElement): void => {
    if (!root) root = build();
    const scope: ParentNode = item.closest('[data-view-set]') || document;
    list = Array.from(scope.querySelectorAll<HTMLElement>('[data-view]')).filter((x) => x.dataset.view);
    if (!list.length) list = [item];
    at = Math.max(0, list.indexOf(item)); pin = -1;
    root.hidden = false;
    document.documentElement.classList.add('z-viewing');
    show();
  };
  document.addEventListener('click', (e) => {
    const t = e.target as Element | null;
    const b = t && typeof t.closest === 'function' ? t.closest('[data-view-open]') : null;
    if (!b) return;
    const item = b.closest<HTMLElement>('[data-view]');
    if (!item) return;
    e.preventDefault(); e.stopPropagation();
    open(item);
  }, { capture: true, signal });
  document.addEventListener('keydown', (e) => {
    if (!root || root.hidden) return;
    const acts: Record<string, () => void> = { Escape: close, ArrowLeft: () => go(-1), ArrowRight: () => go(1), '+': () => zoomBy(1.5), '=': () => zoomBy(1.5), '-': () => zoomBy(1 / 1.5), 0: reset, c: togglePin, C: togglePin };
    const act = acts[e.key];
    if (!act) return;
    e.preventDefault(); e.stopImmediatePropagation();
    act();
  }, { capture: true, signal });
  return {
    open,
    destroy() { ac.abort(); close(); root?.remove(); root = null; },
  };
}
