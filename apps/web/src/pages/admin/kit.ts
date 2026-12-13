import { ref } from 'vue';
/* eslint-disable @typescript-eslint/no-explicit-any */
import type { Router } from 'vue-router';
import { text, shell } from '@/lib/shell';
import { noteChange } from '@/lib/pageMemo';
import { sayReply } from '@/components/event/orgPost';

export const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
export const tn = (one: string, other: string, n: number, v?: Record<string, unknown>) => text.value.tn(one, other, n, v);
export const fmt = (n: unknown) => text.value.formatNumber(n);
export const fd = (d: unknown, tz?: string | null) => text.value.formatDate(d, tz || undefined);
export const fdt = (d: unknown, tz?: string | null) => text.value.formatDateTime(d, tz || undefined);
export const digits = (s: unknown) => text.value.digits(s);

export type Msg = string | { text: string; params?: Record<string, unknown> };
export interface Reply { ok?: boolean; success?: Msg; warning?: Msg; danger?: Msg; message?: Msg; [k: string]: any }
export { sayReply };

function formParams(form: HTMLFormElement, by?: HTMLElement | null): URLSearchParams {
  let fd: FormData;
  try { fd = by ? new (FormData as any)(form, by) : new FormData(form); } catch { fd = new FormData(form); if (by && (by as HTMLButtonElement).name) fd.append((by as HTMLButtonElement).name, (by as HTMLButtonElement).value); }
  const out = new URLSearchParams();
  for (const [k, v] of fd.entries()) if (typeof v === 'string') out.append(k, v);
  if (!out.has('_csrf')) out.set('_csrf', shell.csrfToken || '');
  return out;
}

export async function postTo(path: string, body: URLSearchParams | Record<string, string>): Promise<Reply> {
  const params = body instanceof URLSearchParams ? body : new URLSearchParams(body);
  if (!params.has('_csrf')) params.set('_csrf', shell.csrfToken || '');
  try {
    noteChange('/api' + path);
    const res = await fetch('/api' + path, { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: params.toString() });
    const data = await res.json().catch(() => ({}));
    if (!res.ok && !(data && typeof data === 'object' && 'ok' in data)) return { ok: false, danger: (data && data.error) || res.statusText };
    return data as Reply;
  } catch {
    return { ok: false, danger: 'Not saved.' };
  }
}

export function submitter(after?: (r: Reply, form: HTMLFormElement) => unknown) {
  return (e: Event) => {
    const form = e.target as HTMLFormElement;
    if (!(form instanceof HTMLFormElement) || form.hasAttribute('data-native') || (form.getAttribute('method') || '').toLowerCase() !== 'post') return;
    if (e.defaultPrevented) return;
    e.preventDefault();
    const by = (e as SubmitEvent).submitter as HTMLElement | null;
    const u = new URL(form.getAttribute('action') || location.pathname, location.href);
    const buttons = [...form.querySelectorAll<HTMLButtonElement>('button[type=submit], button:not([type])')];
    const params = formParams(form, by);
    buttons.forEach((b) => { b.disabled = true; });
    void postTo(u.pathname + u.search, params).then(async (r) => {
      buttons.forEach((b) => { b.disabled = false; });
      delete form.dataset.sent;
      const menu = form.closest('.dropdown-menu.show');
      if (menu) { menu.classList.remove('show'); menu.parentElement?.querySelector('[data-bs-toggle="dropdown"]')?.classList.remove('show'); }
      sayReply(r);
      if (after) await after(r, form);
    });
  };
}

export function inPlaceLinks(router: Router, prefixes: string[]) {
  return (e: MouseEvent) => {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (a.target && a.target !== '_self')) return;
    const u = new URL(a.href, location.href);
    if (u.origin !== location.origin || !prefixes.some((p) => u.pathname === p || u.pathname.startsWith(p + '/'))) return;
    if (u.pathname === location.pathname && u.search === location.search && u.hash) return;
    e.preventDefault();
    void router.push(u.pathname + u.search + u.hash);
  };
}

export function viewIsTable(): boolean {
  return /(?:^|;\s*)zury_view=table/.test(document.cookie);
}
export function setView(v: 'cards' | 'table'): void {
  document.cookie = `zury_view=${v}; path=/; max-age=31536000; samesite=lax`;
}

// The number of events waiting for approval, shown beside the Overview tab; set by the pages that load it.
export const adminPending = ref<number | null>(null);
