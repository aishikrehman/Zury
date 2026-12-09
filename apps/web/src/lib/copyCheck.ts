// Copy check, in the browser (the part the review window
// uses): Earwig's Copyvio Detector (copyvios.toolforge.org) for the web, and the wiki's own search for
// its other articles (a few whole sentences, word for word). Run only when asked; each result is kept on
// this device for a week (localStorage "zury.copy.*").
// The copy tool page's own form (/tools/copy: recent checks, many articles at once) is not here.
import { text } from './shell';
import { escapeHtml as esc } from './html';

const WEEK = 7 * 86400000;
const KEY = 'zury.copy.';
const zt = (s: string, v?: Record<string, unknown>): string => text.value.t(s, v);

interface Source { url?: string; confidence?: number; violation?: string; skipped?: boolean; excluded?: boolean }
interface Earwig {
  status?: string;
  error?: string | { info?: string };
  best?: Source;
  sources?: Source[];
  meta?: { cached?: boolean; cache_time?: string; time?: number };
  page?: { title?: string };
  detail?: { article: string; source: string };
  at?: number;
}
interface WikiHits { checked: number; host: string; pages: { title: string; n: number }[]; at?: number; error?: string }
export interface CopyQuery { db: string; title?: string; oldid?: string; mode: 'search' | 'compare'; url?: string; engine?: boolean; links?: boolean; noskip?: boolean; fresh?: boolean; full?: boolean; text?: string }
interface State { W: (Omit<Earwig, 'error'> & { error?: string }) | null; K: WikiHits | null; Wdone: boolean; Kdone: boolean }
/** The short answer the review page's problem list shows on its copy button. */
export interface CopyVerdict { web: { tone: string; pct: number; url: string; host: string } | null; wiki: { title: string; n: number }[]; checked: number | undefined; failed: boolean }

const kept = <T>(k: string): (T & { at: number }) | null => {
  try { const v = JSON.parse(localStorage.getItem(KEY + k) || 'null'); return v && Date.now() - v.at < WEEK ? v : null; } catch { return null; }
};
const keep = (k: string, v: object): void => { try { localStorage.setItem(KEY + k, JSON.stringify({ ...v, at: Date.now() })); } catch { /* full: not kept */ } };
// A link as people read it: no scheme or www, letters instead of %-codes.
const show = (u: unknown): string => { let x = String(u || '').replace(/^https?:\/\/(www\.)?/, ''); try { x = decodeURI(x); } catch { /* as is */ } return x; };

// Earwig's marked text holds only line breaks and its highlight spans: everything else stays text.
function marked(s: unknown): string {
  const src = new DOMParser().parseFromString(`<div>${String(s || '')}</div>`, 'text/html').body.firstChild;
  const copy = (from: Node, to: Element): void => from.childNodes.forEach((n) => {
    if (n.nodeType === 3) to.append(n.textContent || '');
    else if (n.nodeName === 'BR') to.append(document.createElement('br'));
    else if (n.nodeName === 'SPAN' && /^cv-hl(-in|-out)?$/.test((n as Element).className)) { const sp = document.createElement('span'); sp.className = (n as Element).className; copy(n, sp); to.append(sp); }
    else if (n.nodeType === 1) copy(n, to);
  });
  const out = document.createElement('div');
  if (src) copy(src, out);
  return out.innerHTML;
}

// bnwiki → { host: bn.wikipedia.org, lang: bn, project: wikipedia }
const PROJ = ['wiktionary', 'wikibooks', 'wikinews', 'wikiquote', 'wikisource', 'wikiversity', 'wikivoyage'];
export function site(dbIn: string) {
  const db = String(dbIn || 'bnwiki');
  const p = PROJ.find((x) => db.endsWith(x));
  const lang = (p ? db.slice(0, -p.length) : db.replace(/wiki$/, '')).replace(/_/g, '-');
  const project = p || 'wikipedia';
  return { lang, project, host: `${lang}.${project}.org` };
}
async function api(host: string, params: Record<string, string>): Promise<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const u = new URL(`https://${host}/w/api.php`);
  u.search = new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params }).toString();
  const r = await fetch(u, { credentials: 'omit' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}

// --- Earwig ---------------------------------------------------------------------------------
const pageOf = (q: CopyQuery): Record<string, string> => (q.oldid ? { oldid: q.oldid } : { title: q.title || '' });
async function earwig(params: Record<string, string>, k: string, fresh?: boolean): Promise<Earwig> {
  const hit = !fresh && kept<Earwig>(k);
  if (hit) return hit;
  const u = new URL('https://copyvios.toolforge.org/api.json');
  u.search = new URLSearchParams({ version: '1', ...params, ...(fresh ? { nocache: '1' } : {}) }).toString();
  const j: Earwig = await fetch(u, { credentials: 'omit' }).then((r) => r.json());
  if (!j || j.status !== 'ok') throw new Error((j && typeof j.error === 'object' && j.error.info) || zt('Could not check.'));
  keep(k, j);
  return { ...j, at: Date.now() };
}
export function search(q: CopyQuery): Promise<Earwig> {
  const s = site(q.db);
  const p = { action: 'search', project: s.project, lang: s.lang, ...pageOf(q), use_engine: q.engine === false ? '0' : '1', use_links: q.links === false ? '0' : '1', noskip: q.noskip ? '1' : '0' };
  return earwig(p, `s:${q.db}:${q.oldid || q.title}:${p.use_engine}${p.use_links}${p.noskip}`, q.fresh);
}
export function compare(q: CopyQuery, url: string): Promise<Earwig> {
  const s = site(q.db);
  return earwig({ action: 'compare', project: s.project, lang: s.lang, ...pageOf(q), url, detail: 'true' }, `c:${q.db}:${q.oldid || q.title}:${url}`, q.fresh);
}
const reportUrl = (q: CopyQuery, url: string): string => {
  const s = site(q.db);
  const p = new URLSearchParams({ lang: s.lang, project: s.project, ...pageOf(q), ...(url ? { action: 'compare', url } : { action: 'search', use_engine: q.engine === false ? '0' : '1', use_links: q.links === false ? '0' : '1' }) });
  return 'https://copyvios.toolforge.org/?' + p;
};

// --- the same wiki's other articles ---------------------------------------------------------
function sentences(t: string): string[] {
  const all = String(t || '').replace(/\[\d+\]/g, '').split(/(?<=[।.!?])\s+/).map((x) => x.trim()).filter((x) => x.length >= 40 && x.length <= 400);
  if (all.length <= 5) return all;
  return [0, 1, 2, 3, 4].map((i) => all[Math.floor((i * (all.length - 1)) / 4)]);
}
export async function wiki(db: string, body: string, own: string, fresh?: boolean): Promise<WikiHits> {
  const s = site(db);
  const picks = sentences(body);
  const k = `k:${db}:${own || ''}:${picks.map((p) => p.slice(0, 20)).join('|')}`;
  const hit = !fresh && kept<WikiHits>(k);
  if (hit) return hit;
  const found = new Map<string, number>();
  await Promise.all(picks.map(async (p) => {
    const words = p.replace(/["“”।.!?,;:()]/g, ' ').split(/\s+/).filter(Boolean);
    const parts = words.length <= 9 ? [words] : [words.slice(0, 7), words.slice(-7)];
    const hits = new Set<string>();
    await Promise.all(parts.map(async (w) => {
      const d = await api(s.host, { action: 'query', list: 'search', srsearch: `"${w.join(' ')}"`, srnamespace: '0', srlimit: '5', srprop: '' }).catch(() => null);
      for (const r of ((d && d.query && d.query.search) || []) as { title: string }[]) if (!(own && r.title.replace(/_/g, ' ') === own.replace(/_/g, ' '))) hits.add(r.title);
    }));
    hits.forEach((t) => found.set(t, (found.get(t) || 0) + 1));
  }));
  const out: WikiHits = { checked: picks.length, host: s.host, pages: [...found].sort((a, b) => b[1] - a[1]).map(([title, n]) => ({ title, n })) };
  keep(k, out);
  return out;
}
async function textOf(q: CopyQuery): Promise<{ title: string; text: string }> {
  const host = site(q.db).host;
  if (q.oldid) {
    const d = await api(host, { action: 'parse', oldid: q.oldid, prop: 'text|displaytitle', disablelimitreport: '1' });
    const div = document.createElement('div'); div.innerHTML = (d.parse && d.parse.text) || '';
    div.querySelectorAll('table, .reflist, .references, style, .navbox').forEach((x) => x.remove());
    return { title: (d.parse && d.parse.title) || '', text: Array.from(div.querySelectorAll('p')).map((p) => p.textContent).join('\n') };
  }
  const d = await api(host, { action: 'query', prop: 'extracts', explaintext: '1', titles: q.title || '', redirects: '1' });
  const p = d.query && d.query.pages && d.query.pages[0];
  if (!p || p.missing) throw new Error(zt('Could not check.'));
  return { title: p.title, text: p.extract || '' };
}

// --- drawing ----------------------------------------------------------------------------------
const tone = (lvl?: string): string => (lvl === 'suspected' ? 'red' : lvl === 'possible' ? 'yellow' : 'green');
const verdict = (lvl: string): string => zt(lvl === 'suspected' ? 'Likely copied' : lvl === 'possible' ? 'Possibly copied' : 'Probably fine');
const pct = (c?: number): number => Math.round((c || 0) * 100);
const hostOf = (u: unknown): string => show(u).split('/')[0];
const toolUrl = (q: CopyQuery): string => '/tools/copy?' + new URLSearchParams({ wiki: q.db, ...(q.oldid ? { title: q.oldid } : { title: q.title || '' }), ...(q.mode === 'compare' ? { mode: 'compare', url: q.url || '' } : {}) });
const spinner = '<span class="spinner-border spinner-border-sm"></span>';
const ring = (p: number, t: string): string => `<span class="z-cv-ring is-${t}" style="--p:${p}"><b>${p}<small>%</small></b></span>`;
const bar = (p: number, t: string): string => `<span class="z-cv-bar is-${t}" title="${p}%"><i style="width:${Math.max(2, p)}%"></i></span>`;
const bestOf = (W: State['W']): Source | null => (W && !W.error && W.best && W.best.url ? W.best : null);
function overall(W: State['W'], K: WikiHits | null): string {
  const w = bestOf(W);
  const kTone = K && !K.error && K.pages.length && K.pages[0].n > 1 ? 'red' : 'green';
  const wTone = w ? tone(w.violation) : 'green';
  const rank: Record<string, number> = { green: 0, yellow: 1, red: 2 };
  return rank[kTone] > rank[wTone] ? kTone : wTone;
}
function headHtml(q: CopyQuery, W: State['W'], K: WikiHits | null, busy: boolean, inline: boolean): string {
  const w = bestOf(W);
  const t = overall(W, K);
  const lvl = t === 'red' ? 'suspected' : t === 'yellow' ? 'possible' : 'none';
  const m = (W && W.meta) || {};
  const n = W && W.sources ? W.sources.filter((x) => x.url).length : 0;
  const chips = [
    n ? `<span><i class="ti ti-world"></i>${esc(zt('{n} sources', { n }))}</span>` : '',
    m.cached ? `<span title="${esc(m.cache_time || '')}"><i class="ti ti-history"></i>${esc(zt('From Earwig’s store'))}</span>` : '',
    m.time ? `<span><i class="ti ti-clock"></i>${m.time.toFixed(1)}s</span>` : '',
    W && W.at ? `<span title="${esc(new Date(W.at).toLocaleString())}"><i class="ti ti-device-laptop"></i>${esc(zt('Kept on this device'))}</span>` : '',
  ].join('');
  const title = q.oldid ? `${zt('Revision')} ${q.oldid}` : (W && W.page && W.page.title) || q.title || zt('Pasted text');
  return `<div class="z-cv-head is-${busy ? 'muted' : t}">
      ${busy ? `<span class="z-cv-ring is-muted">${spinner}</span>` : ring(w ? pct(w.confidence) : 0, t)}
      <div class="z-cv-sum">
        <div class="z-cv-verdict">${busy ? esc(zt('Checking for copying…')) : esc(verdict(lvl))}</div>
        <div class="z-cv-what text-truncate">${w ? `<a href="${esc(w.url)}" target="_blank" rel="noopener">${esc(show(w.url))}</a>` : esc(title)}</div>
        ${chips ? `<div class="z-cv-chips">${chips}</div>` : ''}
      </div>
      <div class="z-cv-acts">
        ${inline ? `<a class="btn btn-sm btn-ghost-secondary btn-icon" href="${esc(toolUrl(q))}" title="${esc(zt('Open in the copy tool'))}" aria-label="${esc(zt('Open in the copy tool'))}"><i class="ti ti-arrows-maximize"></i></a>` : ''}
        ${!inline && (q.title || q.oldid) ? `<button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" data-copy="${esc(location.origin + toolUrl(q))}" title="${esc(zt('Copy the link'))}" aria-label="${esc(zt('Copy the link'))}"><i class="ti ti-link"></i></button>` : ''}
        ${q.title || q.oldid ? `<a class="btn btn-sm btn-ghost-secondary btn-icon" href="${esc(reportUrl(q, q.mode === 'compare' ? q.url || '' : ''))}" target="_blank" rel="noopener" title="Earwig" aria-label="Earwig"><i class="ti ti-report-search"></i></a>` : ''}
        ${busy ? '' : `<button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" data-copy-again title="${esc(zt('Check again instead of using a kept result'))}" aria-label="${esc(zt('Check again instead of using a kept result'))}"><i class="ti ti-refresh"></i></button>`}
      </div>
    </div>`;
}
function sideHtml(W: Omit<Earwig, 'error'>): string {
  if (!W.detail) return '';
  return `<div class="z-copy-side"><div><div class="z-copy-side-h"><i class="ti ti-file-text me-1"></i><span class="text-truncate">${esc((W.page && W.page.title) || zt('Article'))}</span></div><div class="z-copy-text">${marked(W.detail.article)}</div></div>
      <div><div class="z-copy-side-h"><i class="ti ti-world me-1"></i><span class="text-truncate">${esc(show(W.best && W.best.url))}</span>${W.best ? `<span class="z-cv-pct is-${tone(W.best.violation)} ms-auto">${pct(W.best.confidence)}%</span>` : ''}</div><div class="z-copy-text">${marked(W.detail.source)}</div></div></div>`;
}
function webHtml(q: CopyQuery, W: State['W'], full: boolean): string {
  const head = `<div class="z-cv-sec-h"><i class="ti ti-world-search"></i>${esc(zt(q.mode === 'compare' ? 'Compared' : 'On the web'))}`;
  if (!W) return `<div class="z-cv-sec">${head}${spinner}</div></div>`;
  if (W.error) return `<div class="z-cv-sec">${head}</div><div class="z-cv-empty text-danger"><i class="ti ti-alert-circle me-1"></i>${esc(W.error)}</div></div>`;
  const list = (W.sources || []).filter((x) => x.url);
  let h = `<div class="z-cv-sec">${head}${list.length ? `<b class="ms-1">${list.length}</b>` : ''}</div>`;
  if (!list.length && q.mode !== 'compare') h += `<div class="z-cv-empty"><i class="ti ti-circle-check me-1"></i>${esc(zt('Nothing found'))}</div>`;
  if (list.length && (full || q.mode !== 'compare')) {
    h += `<ul class="z-cv-list">${list.slice(0, full ? 50 : 6).map((x) => {
      const off = x.skipped || x.excluded;
      const p = pct(x.confidence);
      return `<li class="${off ? 'is-off' : ''}">${off ? `<span class="z-cv-off">${esc(zt(x.skipped ? 'Skipped' : 'Excluded'))}</span>` : `${bar(p, tone(x.violation))}<span class="z-cv-pct is-${tone(x.violation)}">${p}%</span>`}<a href="${esc(x.url)}" target="_blank" rel="noopener" class="z-cv-url" title="${esc(show(x.url))}"><b>${esc(hostOf(x.url))}</b><span>${esc(show(x.url).slice(hostOf(x.url).length))}</span></a>${off ? '' : `<button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" data-copy-cmp="${esc(x.url)}" title="${esc(zt('Side by side'))}" aria-label="${esc(zt('Side by side'))}"><i class="ti ti-columns-2"></i></button>`}</li>`;
    }).join('')}</ul>`;
  }
  if (W.detail) h += sideHtml(W);
  return h + '</div>';
}
function wikiHtml(K: WikiHits | null): string {
  const head = `<div class="z-cv-sec-h"><i class="ti ti-files"></i>${esc(zt('In other articles'))}`;
  if (!K) return `<div class="z-cv-sec">${head}${spinner}</div></div>`;
  if (K.error) return `<div class="z-cv-sec">${head}</div><div class="z-cv-empty text-danger">${esc(K.error)}</div></div>`;
  if (!K.pages.length) return `<div class="z-cv-sec">${head}</div><div class="z-cv-empty"><i class="ti ti-circle-check me-1"></i>${esc(zt('Nothing found'))} · ${esc(zt('{n} sentences searched', { n: K.checked }))}</div></div>`;
  return `<div class="z-cv-sec">${head}<b class="ms-1">${K.pages.length}</b></div><ul class="z-cv-list">${K.pages.slice(0, 10).map((p) => {
    const t = p.n > 1 ? 'red' : 'yellow';
    return `<li>${bar(Math.round((p.n / K.checked) * 100), t)}<span class="z-cv-pct is-${t}">${p.n}/${K.checked}</span><a href="https://${esc(K.host)}/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}" target="_blank" rel="noopener" class="z-cv-url"><b>${esc(p.title)}</b></a></li>`;
  }).join('')}</ul></div>`;
}

const errText = (e: unknown): string => (e instanceof Error && e.message) || zt('Could not check.');
async function results(q: CopyQuery, draw?: (st: State) => void): Promise<State> {
  const page = Boolean(q.title || q.oldid);
  const st: State = { W: null, K: null, Wdone: !page, Kdone: q.mode === 'compare' };
  const body = q.text != null && !page ? Promise.resolve({ title: '', text: q.text }) : textOf(q);
  const wikiP = q.mode === 'compare' ? Promise.resolve() : body.then((b) => wiki(q.db, b.text, b.title || q.title || '', q.fresh)).then((r) => { st.K = r; }).catch((e) => { st.K = { checked: 0, host: '', pages: [], error: errText(e) }; }).then(() => { st.Kdone = true; if (draw) draw(st); });
  const webP = !page ? Promise.resolve() : (q.mode === 'compare' ? compare(q, q.url || '') : search(q)).then((r) => { st.W = { ...r, error: undefined }; }).catch((e) => { st.W = { error: errText(e) }; }).then(() => { st.Wdone = true; if (draw) draw(st); });
  await Promise.all([wikiP, webP]);
  return st;
}
function summary(st: State): CopyVerdict {
  const b = bestOf(st.W);
  return {
    web: b && b.violation !== 'none' ? { tone: tone(b.violation), pct: pct(b.confidence), url: b.url || '', host: hostOf(b.url) } : null,
    wiki: st.K && !st.K.error ? st.K.pages : [],
    checked: st.K ? st.K.checked : undefined,
    failed: Boolean(st.W && st.W.error),
  };
}
export async function verdictOf(q: CopyQuery): Promise<CopyVerdict> {
  return summary(await results({ ...q, mode: 'search' }));
}

const queries = new WeakMap<Element, CopyQuery>();
/** Runs a check into a result box; `done` gets the short answer when a page (not pasted text) was checked. */
export async function run(box: HTMLElement, q: CopyQuery, done?: (q: CopyQuery, v: CopyVerdict) => void): Promise<State> {
  box.hidden = false;
  queries.set(box, q);
  const inline = !box.matches('[data-copy-out]');
  const page = Boolean(q.title || q.oldid);
  const draw = (st: State): void => {
    if (queries.get(box) !== q) return;
    const busy = !(st.Wdone && st.Kdone);
    box.innerHTML = `<div class="z-cv">${headHtml(q, st.Wdone ? st.W : null, st.Kdone ? st.K : null, busy, inline)}${page ? webHtml(q, st.Wdone ? st.W : null, Boolean(q.full)) : ''}${q.mode !== 'compare' ? wikiHtml(st.Kdone ? st.K : null) : ''}</div>`;
  };
  draw({ W: null, K: null, Wdone: false, Kdone: false });
  const st = await results(q, draw);
  draw(st);
  if (page && done) done(q, summary(st));
  return st;
}
// A source's side-by-side view, under its line.
async function side(btn: HTMLElement): Promise<void> {
  const box = btn.closest('[data-copy-res], [data-copy-out]');
  const q = box && queries.get(box);
  const li = btn.closest('li');
  if (!q || !li) return;
  const next = li.nextElementSibling;
  const open = !!next && next.matches('.z-copy-side-li');
  btn.classList.toggle('active', !open);
  if (open && next) { next.remove(); return; }
  const row = document.createElement('li'); row.className = 'z-copy-side-li'; row.innerHTML = `<div class="z-cv-empty">${spinner} ${esc(zt('Checking for copying…'))}</div>`;
  li.after(row);
  try { const W = await compare({ ...q, fresh: false }, btn.dataset.copyCmp || ''); row.innerHTML = W.detail ? sideHtml(W) : esc(zt('Could not check.')); } catch (e) { row.textContent = errText(e); }
}

/**
 * The review page's copy check: [data-copycheck] (data-wiki, data-title) runs a check of the entry's
 * article into [data-copy-res]; the same button again closes it. `onDone` hears each answer (the
 * problem list shows it on its copy button). Listeners go with the signal.
 */
export function installCopyCheck(root: HTMLElement, signal: AbortSignal, onDone: (q: CopyQuery, v: CopyVerdict) => void): void {
  document.addEventListener('click', (e) => {
    const t = e.target as Element | null;
    if (!t || typeof t.closest !== 'function') return;
    const cmp = t.closest<HTMLElement>('[data-copy-cmp]');
    if (cmp) { void side(cmp); return; }
    const again = t.closest<HTMLElement>('[data-copy-again]');
    if (again) {
      const box = again.closest<HTMLElement>('[data-copy-res], [data-copy-out]');
      const q = box && queries.get(box);
      if (box && q) void run(box, { ...q, fresh: true }, onDone);
      return;
    }
    const b = t.closest<HTMLElement>('[data-copycheck]');
    if (!b) return;
    const box = root.querySelector<HTMLElement>('[data-copy-res]');
    if (!box) return;
    if (!box.hidden && box.dataset.for === b.dataset.title) { box.hidden = true; b.classList.remove('active'); return; }
    box.dataset.for = b.dataset.title || '';
    b.classList.add('active');
    void run(box, { db: b.dataset.wiki || '', title: b.dataset.title || '', mode: 'search' }, onDone);
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, { signal });
}
