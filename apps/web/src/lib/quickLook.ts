// The quick look: [data-qlook-item] elements (with data-id,
// data-title, data-url, data-preview) open in the [data-qlook] pop-up; accept / reject send that entry and go
// to the next; next skips; keys a, r, n, Esc. installQuickLook(dialog, options) on mount, destroy() on unmount.
// The API's review/bulk takes the entry as JSON.
import { api } from './api';
import { zDialog } from './dialog';

export interface QuickLookOptions {
  /** Where one entry's decision goes (the API's review/bulk with ?one=<id>). */
  sendUrl(id: string): string;
  /** After each entry decided here (the page may read its list again). */
  onDecided?(id: string, reply: Record<string, unknown>): void;
  /** When the pop-up closes, with how many entries were decided in it. */
  onClose?(decided: number): void;
  /** A reply's message in the page's words. */
  message?(m: unknown): string;
}

export interface QuickLook { destroy(): void }

export function installQuickLook(dlg: HTMLDialogElement, o: QuickLookOptions): QuickLook {
  const ac = new AbortController();
  const signal = ac.signal;
  const $ = <T extends Element = HTMLElement>(s: string): T | null => dlg.querySelector<T>(s);
  let items: HTMLElement[] = []; let at = -1; let decided = 0;
  const all = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[data-qlook-item]')];
  const show = (i: number): void => {
    items = all();
    if (i < 0 || i >= items.length) { dlg.close(); return; }
    at = i; const it = items[i].dataset;
    const title = $('[data-qlook-title]'); if (title) title.textContent = it.title || '';
    const open = $<HTMLAnchorElement>('[data-qlook-open]'); if (open) open.href = it.url || '#';
    const frame = $<HTMLIFrameElement>('[data-qlook-frame]'); if (frame) frame.src = it.preview || 'about:blank';
    const reason = $<HTMLInputElement>('[data-qlook-reason]'); if (reason) reason.value = '';
    if (!dlg.open) dlg.showModal();
  };
  const send = async (decision: string): Promise<void> => {
    const el = items[at]; if (!el) return;
    const id = el.dataset.id || '';
    dlg.classList.add('is-busy');
    let d: Record<string, unknown> | null = null;
    try { d = await api(o.sendUrl(id), { method: 'POST', body: { decision, comment: $<HTMLInputElement>('[data-qlook-reason]')?.value || '' } }); } catch (e) { d = { ok: false, message: e instanceof Error ? e.message : '' }; }
    dlg.classList.remove('is-busy');
    if (!d || !d.ok) { const m = d && (d.danger || d.warning || d.message); if (m) void zDialog.alert(o.message ? o.message(m) : String(m)); return; }
    const row = el.closest('[data-qlook-row]') || el;
    row.classList.add('is-done');
    el.removeAttribute('data-qlook-item');
    decided += 1;
    o.onDecided?.(id, d);
    show(at);
  };
  document.addEventListener('click', (e) => {
    const t = e.target as Element | null;
    if (!t || typeof t.closest !== 'function') return;
    const open = t.closest<HTMLElement>('[data-qlook-item]');
    if (open && !t.closest('a[href]:not([data-qlook-item]), input, [data-quick]')) { e.preventDefault(); show(all().indexOf(open)); return; }
    if (!dlg.contains(t)) return;
    if (t.closest('[data-qlook-close]')) dlg.close();
    const d = t.closest<HTMLElement>('[data-qlook-do]'); if (d) void send(d.dataset.qlookDo || '');
    if (t.closest('[data-qlook-next]')) show(at + 1);
  }, { signal });
  dlg.addEventListener('keydown', (e) => {
    if ((e.target as Element).matches('input')) { if (e.key === 'Enter') { e.preventDefault(); void send('reject'); } return; }
    if (e.key === 'a') void send('accept'); else if (e.key === 'r') void send('reject'); else if (e.key === 'n') show(at + 1);
  }, { signal });
  dlg.addEventListener('close', () => {
    const frame = $<HTMLIFrameElement>('[data-qlook-frame]'); if (frame) frame.src = 'about:blank';
    const n = decided; decided = 0;
    o.onClose?.(n);
  }, { signal });
  return { destroy() { ac.abort(); if (dlg.open) dlg.close(); } };
}
