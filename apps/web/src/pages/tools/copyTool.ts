// The copy tool page's own part (runMany, the recent checks and
// setUp): the form checks one page (search the web and the wiki, or compare with one address), many at once, or
// pasted text; the address holds the check so it can be shared. The check itself is lib/copyCheck.ts.
import { run, verdictOf, installCopyCheck, type CopyQuery, type CopyVerdict } from '@/lib/copyCheck';
import { escapeHtml as esc } from '@/lib/html';
import { zt } from '@/lib/uiBase';

const spinner = '<span class="spinner-border spinner-border-sm"></span>';
const show = (u: unknown): string => { let x = String(u || '').replace(/^https?:\/\/(www\.)?/, ''); try { x = decodeURI(x); } catch { /* as is */ } return x; };
const bar = (p: number, t: string): string => `<span class="z-cv-bar is-${t}" title="${p}%"><i style="width:${Math.max(2, p)}%"></i></span>`;
const toolUrl = (q: CopyQuery): string => '/tools/copy?' + new URLSearchParams({ wiki: q.db, ...(q.oldid ? { title: q.oldid } : { title: q.title || '' }), ...(q.mode === 'compare' ? { mode: 'compare', url: q.url || '' } : {}) });

// Many articles at once: one row each, filled as its check comes back (two at a time).
const refOf = (raw: string): { title: string; oldid: string } => {
  const ref = String(raw || '').trim();
  const oldid = /^\d+$/.test(ref) ? ref : (ref.match(/[?&]oldid=(\d+)/) || [])[1] || '';
  let title = '';
  if (!oldid) { title = ref.replace(/^https?:\/\/[^/]+\/wiki\//, '').split(/[?#]/)[0]; try { title = decodeURIComponent(title); } catch { /* as typed */ } title = title.replace(/_/g, ' '); }
  return { title, oldid };
};
const current = new WeakMap<Element, object>();
async function runMany(box: HTMLElement, base: Omit<CopyQuery, 'mode'>, refs: string[]): Promise<void> {
  box.hidden = false;
  const token = {};
  current.set(box, token);
  const rows: { q: CopyQuery; v: (CopyVerdict & { err?: boolean }) | { err: true } | null }[] = refs.map((ref) => ({ q: { ...base, ...refOf(ref), mode: 'search' }, v: null }));
  const label = (q: CopyQuery) => (q.oldid ? `${zt('Revision')} ${q.oldid}` : q.title || '');
  const cell = (r: typeof rows[number]): string => {
    if (!r.v) return `<td colspan="2" class="text-secondary">${spinner}</td>`;
    if ('err' in r.v && r.v.err) return `<td colspan="2" class="text-secondary">${esc(zt('Could not check.'))}</td>`;
    const v = r.v as CopyVerdict;
    const w = v.web; const k = (v.wiki || []).length;
    const web = w ? `${bar(w.pct, w.tone)} <b>${w.pct}%</b> <a href="${esc(w.url)}" target="_blank" rel="noopener" class="text-secondary">${esc(w.host)}</a>` : (v.failed ? '<span class="text-secondary">—</span>' : '<span class="text-green"><i class="ti ti-circle-check"></i></span>');
    return `<td>${web}</td><td class="text-end">${k ? `<span class="badge bg-yellow-lt">${k}</span>` : '<span class="text-secondary">0</span>'}</td>`;
  };
  const count = (t: string) => rows.filter((r) => r.v && !('err' in r.v && r.v.err) && (r.v as CopyVerdict).web && (r.v as CopyVerdict).web!.tone === t).length;
  const draw = (): void => {
    if (current.get(box) !== token) return;
    const done = rows.filter((r) => r.v).length;
    const sumUp = `<div class="z-copy-many-head"><b>${done}/${rows.length}</b><span class="text-red"><i class="ti ti-alert-triangle"></i> ${count('red')}</span><span class="text-yellow"><i class="ti ti-alert-circle"></i> ${count('yellow')}</span>${done < rows.length ? spinner : ''}</div>`;
    box.innerHTML = `<div class="z-cv">${sumUp}<div class="table-responsive"><table class="table table-vcenter card-table z-copy-many-table"><thead><tr><th>${esc(zt('Article'))}</th><th>${esc(zt('Web'))}</th><th class="text-end">${esc(zt('Wiki'))}</th></tr></thead><tbody>${rows.map((r) => `<tr class="${r.v && !('err' in r.v && r.v.err) && (r.v as CopyVerdict).web ? 'is-' + (r.v as CopyVerdict).web!.tone : ''}"><td class="text-truncate"><a href="${esc(toolUrl(r.q))}">${esc(label(r.q))}</a></td>${cell(r)}</tr>`).join('')}</tbody></table></div></div>`;
  };
  draw();
  let next = 0;
  const worker = async () => {
    while (next < rows.length && current.get(box) === token) {
      const r = rows[next++];
      try { r.v = await verdictOf(r.q); } catch { r.v = { err: true }; }
      draw();
    }
  };
  await Promise.all([worker(), worker()]);
}

// What was checked lately, on this device: one tap checks it again (from the kept result).
const RECENT = 'zury.copy.recent';
interface Recent { k: string; db: string; ref: string; mode: string; url: string }
const recent = (): Recent[] => { try { return JSON.parse(localStorage.getItem(RECENT) || '[]'); } catch { return []; } };
function remember(q: CopyQuery): void {
  if (!q.title && !q.oldid) return;
  const k = `${q.db}|${q.oldid || q.title}|${q.mode}|${q.url || ''}`;
  const list = [{ k, db: q.db, ref: q.oldid || q.title || '', mode: q.mode, url: q.url || '' }, ...recent().filter((x) => x.k !== k)].slice(0, 8);
  try { localStorage.setItem(RECENT, JSON.stringify(list)); } catch { /* not kept */ }
}
function drawRecent(): Recent[] {
  const box = document.querySelector<HTMLElement>('[data-copy-recent]');
  const list = recent();
  if (!box) return list;
  box.hidden = !list.length;
  box.innerHTML = list.length ? `<i class="ti ti-history text-secondary" title="${esc(zt('Recent'))}"></i>` + list.map((x, i) => `<button type="button" class="z-cv-recent" data-copy-recent-i="${i}" title="${esc(x.db + ' · ' + x.ref + (x.url ? ' ↔ ' + show(x.url) : ''))}">${x.mode === 'compare' ? '<i class="ti ti-columns-2"></i>' : ''}<span>${esc(x.ref)}</span></button>`).join('') + `<button type="button" class="z-cv-recent is-clear" data-copy-recent-clear title="${esc(zt('Clear'))}" aria-label="${esc(zt('Clear'))}"><i class="ti ti-x"></i></button>` : '';
  return list;
}

/** Sets up the copy tool's form; its listeners go with the signal. Opened with a check in the address: it runs. */
export function setUpCopyTool(form: HTMLFormElement, signal: AbortSignal): void {
  const E = form.elements as unknown as Record<string, HTMLInputElement & RadioNodeList>;
  const out = document.querySelector<HTMLElement>('[data-copy-out]');
  if (!out) return;
  let shown = drawRecent();
  const read = (): CopyQuery & { mode: 'search' | 'compare' | 'many' } => {
    const ref = E.title.value.trim();
    const oldid = /^\d+$/.test(ref) ? ref : (ref.match(/[?&]oldid=(\d+)/) || [])[1] || '';
    let title = '';
    if (!oldid) { title = ref.replace(/^https?:\/\/[^/]+\/wiki\//, '').split(/[?#]/)[0]; try { title = decodeURIComponent(title); } catch { /* as typed */ } title = title.replace(/_/g, ' '); }
    // A link to another wiki says which wiki it is.
    const host = ref.match(/^https?:\/\/([a-z-]+)\.(wikipedia|wiktionary|wikibooks|wikinews|wikiquote|wikisource|wikiversity|wikivoyage)\.org/) || [];
    if (host[1]) E.wiki.value = host[1].replace(/-/g, '_') + (host[2] === 'wikipedia' ? 'wiki' : host[2]);
    return { db: E.wiki.value.trim() || 'bnwiki', title, oldid, mode: (E.mode as RadioNodeList).value as 'search', url: E.url.value.trim(), engine: E.engine.checked, links: E.links.checked, noskip: E.noskip.checked, fresh: E.fresh.checked, text: E.text.value.trim(), full: true };
  };
  const go = (fresh: boolean): void => {
    const q = read();
    if (fresh) q.fresh = true;
    const empty = document.querySelector<HTMLElement>('[data-copy-empty]');
    if ((q.mode as string) === 'many') {
      const refs = [...new Set(E.titles.value.split(/\n+/).map((x) => x.trim()).filter(Boolean))].slice(0, 50);
      if (!refs.length) { E.titles.focus(); return; }
      if (empty) empty.hidden = true;
      void runMany(out, { db: q.db, engine: q.engine, links: q.links, noskip: q.noskip, fresh: q.fresh }, refs);
      return;
    }
    if (!q.title && !q.oldid && !q.text) { E.title.focus(); return; }
    if (q.mode === 'compare' && (!q.url || (!q.title && !q.oldid))) { (q.url ? E.title : E.url).focus(); return; }
    // The address holds the check, so it can be shared or kept as a bookmark.
    if (q.title || q.oldid) history.replaceState(history.state, '', toolUrl(q));
    remember(q);
    shown = drawRecent();
    if (empty) empty.hidden = true;
    current.delete(out);
    void run(out, q);
  };
  form.addEventListener('submit', (e) => { e.preventDefault(); go(false); }, { signal });
  document.addEventListener('click', (e) => {
    const t = e.target as Element | null;
    if (!t || typeof t.closest !== 'function') return;
    // "Check again" on the tool's own result: the form as it is now, fresh.
    if (t.closest('[data-copy-again]') && t.closest('[data-copy-out]')) { e.stopImmediatePropagation(); go(true); return; }
    const r = t.closest<HTMLElement>('[data-copy-recent-i]');
    if (r) {
      const x = shown[Number(r.dataset.copyRecentI)];
      if (!x) return;
      E.wiki.value = x.db; E.title.value = x.ref; E.url.value = x.url;
      const radio = form.querySelector<HTMLInputElement>(`input[name="mode"][value="${x.mode === 'compare' ? 'compare' : 'search'}"]`);
      if (radio) radio.checked = true;
      go(false);
    } else if (t.closest('[data-copy-recent-clear]')) {
      try { localStorage.removeItem(RECENT); } catch { /* none */ }
      shown = drawRecent();
    }
  }, { signal, capture: true });
  // A source's side-by-side view (and "check again" elsewhere): the review window's handlers.
  installCopyCheck(document.body, signal, () => undefined);
  const p = new URLSearchParams(location.search);
  if (p.get('title')) {
    if (p.get('wiki')) E.wiki.value = p.get('wiki') || '';
    E.title.value = p.get('title') || '';
    if (p.get('mode') === 'compare') { const radio = form.querySelector<HTMLInputElement>('input[name="mode"][value="compare"]'); if (radio) radio.checked = true; E.url.value = p.get('url') || ''; }
    go(false);
  }
}
