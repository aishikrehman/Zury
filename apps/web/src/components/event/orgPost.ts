// The organizer pages' forms, sent to the API in place. A form keeps its action (`${base}/rounds/close`); it goes to
// `/api/events/:id/rounds/close?scope=<wiki>` as a urlencoded body (its _csrf field comes along), and the
// reply { ok, success|warning|danger|message, reload?, redirect? } becomes the corner note.
//
// Also, for every event page (this module is loaded with the header's Manage window): the Manage window's
// and the header's own forms (status, results, delete, Feather/Fountain, assignment mode) and the event's
// downloads (calendar.ics, export/…, rounds/*.csv).
import { api, ApiError } from '@/lib/api';
import { text, shell } from '@/lib/shell';
import { say } from '@/lib/toast';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
export type Msg = string | { text: string; params?: Record<string, unknown> };
export interface Reply { ok?: boolean; success?: Msg; warning?: Msg; danger?: Msg; message?: Msg; info?: Msg; reload?: boolean; redirect?: string; [k: string]: unknown }
export interface EventRef { contest: { id: number }; base: string; eventBase?: string; wikiScope?: { code: string } | null }

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
export const msgText = (m: Msg) => (typeof m === 'string' ? t(m) : t(m.text, m.params || {}));

/** The reply's note in the corner. */
export function sayReply(r: Reply | null | undefined): void {
  if (!r) return;
  if (r.success) say('success', msgText(r.success));
  if (r.info) say('success', msgText(r.info));
  if (r.warning) say('warn', msgText(r.warning));
  if (r.danger) say('error', msgText(r.danger));
  if (r.message && !r.success && !r.warning && !r.danger) say(r.ok === false ? 'error' : 'success', msgText(r.message));
}

const FLASH = 'zury:flash';
/** A note to show after the page is loaded again. */
export function flashNext(r: Reply): void {
  try { sessionStorage.setItem(FLASH, JSON.stringify({ success: r.success, warning: r.warning, danger: r.danger, message: r.message, ok: r.ok })); } catch { /* not kept */ }
}
function flashNow(): void {
  let r: Reply | null = null;
  try { r = JSON.parse(sessionStorage.getItem(FLASH) || 'null'); sessionStorage.removeItem(FLASH); } catch { r = null; }
  if (r) setTimeout(() => sayReply(r), 0);
}

/** The API address for an event's action: `${base}/x/y` → `/api/events/:id/x/y?scope=<wiki>`. */
export function apiFor(ev: EventRef, rest: string, wide = false): string {
  const [p, q] = rest.split('?');
  const qs = new URLSearchParams(q || '');
  if (!wide && ev.wikiScope && ev.wikiScope.code && !qs.has('scope')) qs.set('scope', ev.wikiScope.code);
  const s = qs.toString();
  return `/api/events/${ev.contest.id}${p.startsWith('/') ? p : '/' + p}${s ? '?' + s : ''}`;
}

/** What follows the event's address in a form's action ('/rounds/close'), or null for another address.
 *  At the event's own address (not its wiki part's) the action is for the whole event (wide). */
export function targetOf(ev: EventRef, action: string): { rest: string; wide: boolean } | null {
  const u = new URL(action, location.href);
  if (u.origin !== location.origin) return null;
  const path = decodeURI(u.pathname).replace(/\/+$/, '');
  for (const b of [ev.base, ev.eventBase].filter(Boolean) as string[]) {
    const wide = b !== ev.base;
    if (path === b) return { rest: '/' + u.search, wide };
    if (path.startsWith(b + '/')) return { rest: path.slice(b.length) + u.search, wide };
  }
  return null;
}

/** The form's fields (and the button that sent it) as a urlencoded body. */
export function formParams(form: HTMLFormElement, by?: HTMLElement | null): URLSearchParams {
  let fd: FormData;
  try { fd = by ? new (FormData as Any)(form, by) : new FormData(form); } catch { fd = new FormData(form); if (by && (by as HTMLButtonElement).name) fd.append((by as HTMLButtonElement).name, (by as HTMLButtonElement).value); }
  const out = new URLSearchParams();
  for (const [k, v] of fd.entries()) if (typeof v === 'string') out.append(k, v);
  return out;
}

/** Posts to the event's API; errors come back as a danger note. */
export async function post(ev: EventRef, rest: string, body: URLSearchParams | Record<string, unknown> = {}, wide = false): Promise<Reply> {
  const url = apiFor(ev, rest, wide);
  try {
    if (body instanceof URLSearchParams) {
      const res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'x-csrf-token': shell.csrfToken || '' }, body: body.toString() });
      const data = await res.json().catch(() => ({}));
      if (!res.ok && !(data && typeof data === 'object' && 'ok' in data)) return { ok: false, danger: (data && data.error) || res.statusText };
      return data as Reply;
    }
    return await api<Reply>(url, { method: 'POST', body });
  } catch (e) {
    return { ok: false, danger: e instanceof ApiError ? e.message : 'Not saved.' };
  }
}

/** Sends a form of an organizer page: the note shown, then `after` (read the page again), a new address, or a reload. */
export async function sendForm(ev: EventRef, form: HTMLFormElement, by?: HTMLElement | null, after?: (r: Reply) => unknown): Promise<Reply | null> {
  const to = targetOf(ev, (by && by.getAttribute('formaction')) || form.getAttribute('action') || location.pathname);
  if (to === null) { form.submit(); return null; }
  const params = formParams(form, by);
  const buttons = [...form.querySelectorAll<HTMLButtonElement>('button[type=submit], button:not([type])')];
  buttons.forEach((b) => { b.disabled = true; });
  const r = await post(ev, to.rest, params, to.wide);
  buttons.forEach((b) => { b.disabled = false; });
  delete form.dataset.sent;
  if (r.redirect) { flashNext(r); location.assign(r.redirect); return r; }
  if (r.reload) { flashNext(r); location.reload(); return r; }
  sayReply(r);
  if (after) await after(r);
  return r;
}

/**
 * For a page's template: `@submit="onSubmit"` on a wrapper sends every post form inside it in place.
 * A form marked data-native (a file download, a page elsewhere) goes the old way.
 */
export function submitter(ev: () => EventRef, after?: (r: Reply, form: HTMLFormElement) => unknown) {
  installOrgForms(); // the page's downloads too
  return (e: Event) => {
    const form = e.target as HTMLFormElement;
    if (!(form instanceof HTMLFormElement) || form.hasAttribute('data-native') || (form.getAttribute('method') || '').toLowerCase() !== 'post') return;
    if (e.defaultPrevented) return;
    e.preventDefault();
    void sendForm(ev(), form, (e as SubmitEvent).submitter as HTMLElement | null, after ? (r) => after(r, form) : undefined);
  };
}

// ---- Every event page: the Manage window, the header's forms and the event's downloads.
const HEADER_FORMS = /\/(status|delete|results\/publish|assignments\/mode|(fountain|feather)\/\d+\/(sync|auto|unlink|import))$/;
const DOWNLOADS = /\/(calendar\.ics|export\/[a-z]+\.[a-z]+|rounds\/(votes|photos)\.csv)$/;

async function eventAt(path: string): Promise<(EventRef & { page: string }) | null> {
  try { return await api(`/api/resolve?path=${encodeURIComponent(path || '/')}`); } catch { return null; }
}

let installed = false;
export function installOrgForms(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  flashNow();
  // Sent from the Manage window or the header. ui.ts's question (data-confirm) runs first and holds the
  // submit until it is answered; the submit it sends again comes here.
  document.addEventListener('submit', (e) => {
    const form = e.target as HTMLFormElement;
    if (e.defaultPrevented || !(form instanceof HTMLFormElement) || !form.closest('#event-controls, .z-evhead')) return;
    const by = (e as SubmitEvent).submitter as HTMLElement | null;
    const u = new URL((by && by.getAttribute('formaction')) || form.getAttribute('action') || '', location.href);
    if (u.origin !== location.origin || !HEADER_FORMS.test(u.pathname)) return;
    e.preventDefault();
    const params = formParams(form, by);
    const buttons = [...form.querySelectorAll<HTMLButtonElement>('button')];
    buttons.forEach((b) => { b.disabled = true; });
    void (async () => {
      const ev = await eventAt(u.pathname.replace(HEADER_FORMS, ''));
      const to = ev && targetOf(ev, u.pathname + u.search);
      const r: Reply = ev && to ? await post(ev, to.rest, params, to.wide) : { ok: false, danger: 'Not Found' };
      buttons.forEach((b) => { b.disabled = false; });
      delete form.dataset.sent;
      if (r.ok === false && !r.redirect) { sayReply(r); return; }
      flashNext(r);
      if (r.redirect) location.assign(r.redirect); else location.reload();
    })();
  }, true);
  // Downloads at the event's address go to the API's.
  document.addEventListener('click', (e) => {
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const u = new URL(a.href, location.href);
    if (u.origin !== location.origin || u.pathname.startsWith('/api/') || !DOWNLOADS.test(u.pathname)) return;
    e.preventDefault();
    const m = DOWNLOADS.exec(u.pathname)!;
    void eventAt(u.pathname.slice(0, u.pathname.length - m[0].length)).then((ev) => {
      if (!ev) { say('error', t('Not Found')); return; }
      const to = targetOf(ev, u.pathname);
      location.assign(apiFor(ev, m[0] + u.search, !!(to && to.wide)));
    });
  }, true);
}
