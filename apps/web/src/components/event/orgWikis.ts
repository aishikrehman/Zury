// The settings page's Wikis card (Database tab): several wikis added at once, and removing a wiki only after
// seeing what it touches.
// Adding: each wiki chosen in the picker becomes a chip; Add first asks the API for the codes they would get
// (POST …/wikis/bulk?dry=1, nothing kept), then sends them all in one request.
// Removing: GET …/wikis/:id/impact (entries by status, participants, the wiki's organizers and reviewers), then asks.
import { text } from '@/lib/shell';
import { zDialog } from '@/lib/dialog';
import { say } from '@/lib/toast';
import { post, sayReply, msgText, type EventRef, type Reply } from './orgPost';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Any = any;
type Names = (db: string) => string;

const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
const tn = (one: string, other: string, n: number) => text.value.tn(one, other, n, { n: nf(n) });
const nf = (n: unknown) => text.value.formatNumber(n);

/** The chips under the picker: a wiki chosen there is added to them (once), the picker is ready for the next. */
export function initWikiAdd(root: ParentNode, already: string[]): void {
  const form = root.querySelector<HTMLFormElement>('form[data-wikis-add]');
  if (!form || form.dataset.waddOn) return;
  form.dataset.waddOn = '1';
  const pick = form.querySelector<HTMLSelectElement>('select[data-picker="wiki"]');
  const chips = form.querySelector<HTMLElement>('.z-wadd-chips');
  const go = form.querySelector<HTMLButtonElement>('[data-wadd-go]');
  if (!pick || !chips || !go) return;
  const label = go.querySelector('span');
  const count = () => {
    const n = chips.querySelectorAll('input[name="wikis"]').length;
    go.disabled = !n;
    chips.hidden = !n;
    if (label) label.textContent = n > 1 ? t('Add {n}', { n: nf(n) }) : t('Add wiki');
  };
  pick.addEventListener('change', () => {
    const db = pick.value;
    if (!db) return;
    const opt = pick.selectedOptions[0];
    const name = ((opt && opt.textContent) || db).replace(/\s*\([a-z0-9_]+\)\s*$/, '');
    pick.value = '';
    if (already.includes(db)) { say('warn', t('{wiki} is already part of this event.', { wiki: db })); return; }
    if (chips.querySelector(`input[value="${CSS.escape(db)}"]`)) return;
    const chip = document.createElement('span');
    chip.className = 'z-chip';
    chip.title = db;
    const span = document.createElement('span'); span.textContent = name;
    const input = document.createElement('input'); input.type = 'hidden'; input.name = 'wikis'; input.value = db;
    const x = document.createElement('button'); x.type = 'button'; x.className = 'btn-close'; x.setAttribute('aria-label', t('Remove'));
    x.addEventListener('click', () => { chip.remove(); count(); });
    chip.append(span, input, x);
    chips.appendChild(chip);
    count();
  });
  count();
}

/** Add: the codes first, then all of them in one request. True when something was added. */
export async function addWikis(ev: EventRef, form: HTMLFormElement, names: Names): Promise<boolean> {
  const list = [...form.querySelectorAll<HTMLInputElement>('input[name="wikis"]')].map((i) => i.value);
  if (!list.length) return false;
  const body = new URLSearchParams(list.map((w) => ['wikis', w]));
  const go = form.querySelector<HTMLButtonElement>('[data-wadd-go]');
  if (go) go.disabled = true;
  try {
    const dry = await post(ev, '/wikis/bulk?dry=1', body, true) as Reply & { results?: Any[] };
    if (!dry.results) { sayReply(dry); return false; }
    const ok = dry.results.filter((r) => r.ok);
    const lines = dry.results.map((r) => (r.ok ? `✓ ${names(r.wiki)} → /${r.code}` : `✕ ${names(r.wiki)}: ${t(r.error || 'Not added')}`));
    if (!ok.length) { await zDialog.alert(lines.join('\n')); return false; }
    const yes = await zDialog.confirm(`${tn('Add {n} wiki?', 'Add {n} wikis?', ok.length)}\n\n${lines.join('\n')}`);
    if (!yes) return false;
    const r = await post(ev, '/wikis/bulk', new URLSearchParams(ok.map((w) => ['wikis', w.wiki])), true);
    sayReply(r);
    return !!(r.results && (r.results as Any[]).some((x) => x.ok));
  } finally {
    if (go) go.disabled = false;
  }
}

const ROLE: Record<string, string> = { organizer: 'Organizers', jury: 'Reviewers' };

/** Remove: what it touches, then the question. True when the wiki was removed. */
export async function removeWiki(ev: EventRef, form: HTMLFormElement, wikiId: string, names: Names): Promise<boolean> {
  let d: Any;
  try {
    const res = await fetch(`/api/events/${ev.contest.id}/wikis/${encodeURIComponent(wikiId)}/impact`, { credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store' });
    d = await res.json();
  } catch { d = null; }
  if (!d || d.ok === false) { say('error', d && d.danger ? msgText(d.danger) : t('Could not load.')); return false; }
  if (d.blocked) { await zDialog.alert(t(d.blocked)); return false; }
  const e = d.entries || {};
  const lines: string[] = [];
  if (e.total) {
    const parts = [['Accepted', e.accepted], ['Pending', e.pending], ['Not accepted', e.notAccepted]].filter(([, n]) => n).map(([k, n]) => `${t(k)} ${nf(n)}`);
    lines.push(`${tn('{n} entry withdrawn', '{n} entries withdrawn', e.total)}${parts.length ? ` (${parts.join(' · ')})` : ''}`);
  } else lines.push(t('No entries'));
  if (d.participants) lines.push(tn('{n} participant', '{n} participants', d.participants));
  const roles = Object.entries(d.roles || {}).filter(([, n]) => n).map(([k, n]) => `${t(ROLE[k] || k)} ${nf(n)}`);
  if (roles.length) lines.push(`${t('Roles ended')}: ${roles.join(' · ')}`);
  const yes = await zDialog.confirm(`${t('Remove {wiki}?', { wiki: names(d.wiki) })}\n\n${lines.join('\n')}`, { danger: true });
  if (!yes) return false;
  const r = await post(ev, `/wikis/${wikiId}/remove`, new URLSearchParams(), true);
  sayReply(r);
  return r.ok !== false;
}
