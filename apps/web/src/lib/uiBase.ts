import { text } from './shell';

export const zt = (s: string, v?: Record<string, unknown>): string => text.value.t(s, v);
export const locale = (): string | undefined => document.documentElement.dataset.locale || document.documentElement.lang || undefined;

export function closestTo<T extends Element = HTMLElement>(e: Event, sel: string): T | null {
  const t = e.target as Element | null;
  return t && typeof t.closest === 'function' ? t.closest<T>(sel) : null;
}

export function load(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function store(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch {}
}

export const REFRESHED = 'zury:refreshed';
export function refreshed(el: Element = document.body): void {
  el.dispatchEvent(new CustomEvent(REFRESHED, { bubbles: true }));
}

type Fn = (el: HTMLElement) => void;
interface Watch { sel: string; fn: Fn; again: boolean; seen: WeakSet<Element> }
const watches: Watch[] = [];
let observer: MutationObserver | null = null;

function run(w: Watch, el: Element): void {
  if (!w.again && w.seen.has(el)) return;
  w.seen.add(el);
  try { w.fn(el as HTMLElement); } catch (err) { console.error(err); }
}

function start(): void {
  if (observer) return;
  observer = new MutationObserver((list) => {
    const added: Element[] = [];
    for (const m of list) m.addedNodes.forEach((n) => { if (n.nodeType === 1 && (n as Element).isConnected) added.push(n as Element); });
    if (!added.length) return;
    for (const w of watches) {
      const hit = new Set<Element>();
      for (const n of added) {
        if (n.matches(w.sel)) hit.add(n);
        n.querySelectorAll(w.sel).forEach((x) => hit.add(x));
        if (w.again) { const up = n.parentElement && n.parentElement.closest(w.sel); if (up) hit.add(up); }
      }
      hit.forEach((el) => { if (el.isConnected) run(w, el); });
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
}

export function appear(sel: string, fn: Fn, again = false): void {
  const w: Watch = { sel, fn, again, seen: new WeakSet() };
  watches.push(w);
  document.querySelectorAll(sel).forEach((el) => run(w, el));
  start();
}
