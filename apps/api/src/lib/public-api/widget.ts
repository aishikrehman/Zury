// What other sites can show of a public event: a small SVG badge (for
// READMEs and pages that allow outside images) and a tiny HTML card for an iframe. Both are read-only, need no
// login, hold no script, and use Wikimedia's three colours.
import type { Totals } from './data';

const WM = { blue: '#3366cc', green: '#339966', red: '#990000', dark: '#202122' };

const esc = (v: unknown) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string);
// A rough width for 11px sans text: wide enough for Latin, Bengali and the like.
const textW = (s: unknown) => [...String(s)].reduce((w, ch) => w + (/[ঀ-෿ऀ-ॿ]/.test(ch) ? 8 : /[A-Z0-9MW]/.test(ch) ? 7.2 : /[　-鿿]/.test(ch) ? 11 : 6.2), 0);

type T = (s: string) => string;
type Fmt = (n: unknown) => string;

export const SHOWS: Record<string, [keyof Totals, string, string]> = {
  entries: ['entries', 'Entries', WM.blue],
  accepted: ['accepted', 'Accepted', WM.green],
  participants: ['participants', 'Participants', WM.blue],
  words: ['wordsAccepted', 'Accepted words', WM.green],
  pending: ['pending', 'Waiting', WM.red],
};

export function badge({ totals, show = 'entries', t = (s) => s, fmt = (n) => String(n) }: { totals: Totals; show?: string; t?: T; fmt?: Fmt }): string {
  const [key, label, color] = (Object.prototype.hasOwnProperty.call(SHOWS, show) && SHOWS[show]) || SHOWS.entries;
  const left = 'Zury';
  const right = `${fmt(totals[key] || 0)} ${t(label).toLowerCase()}`;
  const lw = Math.round(textW(left) + 14 + 16); // + the logo
  const rw = Math.round(textW(right) + 14);
  const w = lw + rw;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="20" role="img" aria-label="${esc(left)}: ${esc(right)}"><title>${esc(left)}: ${esc(right)}</title>`
    + `<clipPath id="r"><rect width="${w}" height="20" rx="4"/></clipPath><g clip-path="url(#r)"><rect width="${lw}" height="20" fill="${WM.dark}"/><rect x="${lw}" width="${rw}" height="20" fill="${color}"/></g>`
    + `<path transform="translate(6 3.5) scale(.55)" fill="#fff" d="M0 0V23.56H20.62C20.32 22.92 20.03 22.4 19.74 22.01 18.73 20.66 17.54 19.48 16.16 18.48 14.83 17.44 13.34 16.63 11.69 16.04 10.08 15.4 8.41 15 6.67 14.82l-5.71-5.84c1.83-1.31 3.58-2.51 5.23-3.6 1.7-1.13 3.28-2.11 4.75-2.92-1.19-.91-2.43-1.54-3.71-1.9-.68-.22-1.37-.4-2.06-.55zm14.84 0c1.3 1.42 2.57 3.1 3.8 5.03l-8.25 4.69c1.19.59 2.29 1.2 3.3 1.83 1.01.63 1.95 1.34 2.82 2.11.87.72 1.7 1.54 2.48 2.45.78.86 1.58 1.81 2.41 2.85V0z"/>`
    + `<g fill="#fff" font-family="Verdana,DejaVu Sans,Noto Sans,sans-serif" font-size="11" text-anchor="middle"><text x="${(lw + 16) / 2}" y="14">${esc(left)}</text><text x="${lw + rw / 2}" y="14">${esc(right)}</text></g></svg>`;
}

export function card({ ev, totals, url, t = (s) => s, fmt = (n) => String(n), dates = '', status = '', lang = 'en', dir = 'ltr' }: { ev: { title: string }; totals: Totals; url: string; t?: T; fmt?: Fmt; dates?: string; status?: string; lang?: string; dir?: string }): string {
  const tiles: [keyof Totals, string, string][] = [['participants', 'Participants', WM.blue], ['entries', 'Entries', WM.blue], ['accepted', 'Accepted', WM.green], ['wordsAccepted', 'Accepted words', WM.green]];
  return `<!doctype html><html lang="${esc(lang)}" dir="${esc(dir)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${esc(ev.title)}</title><style>
*{box-sizing:border-box}html,body{margin:0;background:transparent}body{font:14px/1.4 system-ui,-apple-system,"Segoe UI","Noto Sans","Noto Sans Bengali",sans-serif;color:#202122}
a.c{display:block;padding:14px 16px;border:1px solid #cdcdcd;border-radius:12px;background:#fff;color:inherit;text-decoration:none;transition:border-color .2s}
a.c:hover{border-color:${WM.blue}}.h{display:flex;align-items:center;gap:8px}.l{flex:none;display:grid;place-items:center;width:28px;height:28px;border-radius:8px;background:${WM.blue};color:#fff;font-weight:700}
.t{font-weight:700;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.m{color:#595959;font-size:12px;margin-top:2px}.s{display:inline-block;padding:0 7px;border-radius:5px;background:#202122;color:#fff;font-weight:600}
.g{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-top:12px}.g div{padding:8px;border-radius:8px;background:#f8f9fa}.g b{display:block;font-size:18px}.g span{color:#595959;font-size:11px}
.f{margin-top:10px;font-size:11px;color:#595959}.f b{color:${WM.blue}}
@media(max-width:360px){.g{grid-template-columns:repeat(2,1fr)}}
@media(prefers-color-scheme:dark){body{color:#eaecf0}a.c{background:#141414;border-color:#3f3f3f}.m,.g span,.f{color:#aaaaaa}.g div{background:#202020}.s{background:#13264c}}
</style></head><body><a class="c" href="${esc(url)}" target="_blank" rel="noopener">`
    + `<div class="h"><span class="l"><svg viewBox="-1.09 0 23.56 23.56" width="16" height="16" aria-hidden="true"><path fill="#fff" d="M0 0V23.56H20.62C20.32 22.92 20.03 22.4 19.74 22.01 18.73 20.66 17.54 19.48 16.16 18.48 14.83 17.44 13.34 16.63 11.69 16.04 10.08 15.4 8.41 15 6.67 14.82l-5.71-5.84c1.83-1.31 3.58-2.51 5.23-3.6 1.7-1.13 3.28-2.11 4.75-2.92-1.19-.91-2.43-1.54-3.71-1.9-.68-.22-1.37-.4-2.06-.55zm14.84 0c1.3 1.42 2.57 3.1 3.8 5.03l-8.25 4.69c1.19.59 2.29 1.2 3.3 1.83 1.01.63 1.95 1.34 2.82 2.11.87.72 1.7 1.54 2.48 2.45.78.86 1.58 1.81 2.41 2.85V0z"/></svg></span><div style="min-width:0"><div class="t">${esc(ev.title)}</div><div class="m">${status ? `<span class="s">${esc(status)}</span> ` : ''}${esc(dates)}</div></div></div>`
    + `<div class="g">${tiles.map(([k, label, c]) => `<div><b style="color:${c}">${esc(fmt(totals[k] || 0))}</b><span>${esc(t(label))}</span></div>`).join('')}</div>`
    + `<div class="f">${esc(t('Open on Zury'))} <b>→</b></div></a></body></html>`;
}
