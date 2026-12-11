// What the review window shows beside an entry, made from its wiki: the article as reviewers see it
// (parsed by the wiki once, then kept), its wikitext, a photo's metadata from Commons, and the wiki's
// own findings about the page (red templates, work-in-progress templates, tracking categories, lint).
import { prisma } from '@zury/db';
import { config } from '../config';
import { dbnameToHost } from '../wiki/urls';
import * as wikiApi from '../wiki/api';
import * as participation from './participation';
import type { Loose } from '../types';

type T = (s: string, params?: Loose) => string;

// The article as reviewers see it: a pinned revision kept 6 hours, the latest version 5 minutes.
const previews = new Map<string, { at: number; html: Promise<string> }>();
const PREVIEW_MAX = 300;
export function previewKey(entry: Loose, settings: Loose): { pinned: boolean; key: string } {
  const pinned = !!(entry.revId && participation.read(settings).rules.revision !== 'latest');
  return { pinned, key: `${entry.wiki}|${pinned ? 'r' + entry.revId : 'p' + entry.title}` };
}

/** The article's page (content only, styled like the wiki's articles), or null for a wiki we don't know. */
export function previewHtml(entry: Loose, settings: Loose): Promise<string | null> {
  const host = dbnameToHost(entry.wiki);
  if (!host) return Promise.resolve(null);
  const { pinned, key } = previewKey(entry, settings);
  const hit = previews.get(key);
  if (hit && Date.now() - hit.at < (pinned ? 21600000 : 300000)) return hit.html;
  const html = (async () => {
    const q = new URLSearchParams({ action: 'parse', format: 'json', formatversion: '2', prop: 'text|displaytitle', disableeditsection: '1', disabletoc: '1', redirects: '1', ...(pinned ? { oldid: String(entry.revId) } : { page: entry.title }) });
    const r = await fetch(`https://${host}/w/api.php?${q}`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(20000) });
    const data: Loose = await r.json();
    // Pictures past the first few load as they come into view, so the article shows before all of them are in.
    let n = 0;
    const html = (data && data.parse ? data.parse.text : '<p>—</p>').replace(/(src|srcset|href)="\/\//g, '$1="https://').replace(/, \/\//g, ', https://').replace(/<img /g, () => (++n > 3 ? '<img loading="lazy" decoding="async" ' : '<img decoding="async" '));
    const styles = `https://${host}/w/load.php?lang=${encodeURIComponent(host.split('.')[0])}&modules=${encodeURIComponent('skins.vector.styles|ext.cite.styles|ext.tmh.player.styles|mediawiki.page.gallery.styles|wikibase.client.init')}&only=styles&skin=vector`;
    return `<!doctype html><html lang="${host.split('.')[0]}"><head><meta charset="utf-8"><base href="https://${host}/wiki/" target="_blank"><link rel="stylesheet" href="${styles}"><link rel="stylesheet" href="https://${host}/w/load.php?lang=${encodeURIComponent(host.split('.')[0])}&modules=site.styles&only=styles&skin=vector"><style>body{margin:0;padding:12px 16px;font-family:sans-serif;background:#fff}.mw-parser-output{max-width:none}html,body{overflow-x:hidden}img{max-width:100%;height:auto}.mw-parser-output{overflow-x:hidden}ul.gallery{width:auto!important;max-width:100%}.mw-parser-output>table:not(.infobox),.mw-parser-output>div>table.wikitable{display:block;max-width:100%;overflow-x:auto}pre{white-space:pre-wrap;word-break:break-word}@media (max-width:700px){body{padding:10px 10px}}@media (max-width:700px){.infobox,.thumb,figure{float:none!important;max-width:100%!important;margin-left:auto!important;margin-right:auto!important}.mw-parser-output>table:not(.infobox){float:none!important;margin-left:0!important;margin-right:0!important}}.wikitable{background:#f8f9fa;color:#202122;margin:1em 0;border:1px solid #aaaaaa;border-collapse:collapse}.wikitable>*>tr>th,.wikitable>*>tr>td,.wikitable>tr>th,.wikitable>tr>td{border:1px solid #aaaaaa;padding:.2em .4em}.wikitable>*>tr>th,.wikitable>tr>th{background:#eaecf0;text-align:center;font-weight:bold}.wikitable>caption{font-weight:bold;padding:.2em .4em}h1.z-t{font-size:1.5rem;margin:0 0 .6rem;font-family:Georgia,serif;font-weight:normal;border-bottom:1px solid #eaecf0}</style></head><body class="skin-vector mediawiki"><div class="mw-body-content">${html}</div></body></html>`;
  })();
  html.catch(() => previews.delete(key));
  if (previews.size >= PREVIEW_MAX) previews.delete(previews.keys().next().value as string);
  previews.set(key, { at: Date.now(), html });
  return html;
}

/** Starts building the previews of these entries (no waiting). */
export async function warmPreviews(contestId: number, ids: number[], settings: Loose): Promise<void> {
  const list = await prisma.submission.findMany({ where: { contestId, id: { in: ids.filter(Boolean) }, entryType: 'article' }, select: { id: true, wiki: true, title: true, revId: true } }).catch(() => []);
  for (const e of list) previewHtml(e, settings).catch(() => null);
}

/** The headers the preview page is sent with (only the wiki's styles; framed by Zury only). */
export const previewHeaders = (host: string) => ({
  'Content-Security-Policy': `default-src 'none'; style-src https://${host} 'unsafe-inline'; img-src https: data:; media-src https:; font-src https:; frame-ancestors 'self'; base-uri https://${host}`,
  'X-Frame-Options': 'SAMEORIGIN',
  'Cache-Control': 'private, max-age=300',
});

/** The page's wikitext as a plain page for the preview frame; section headings marked, each with a pencil to the wiki's editor. */
export async function wikitextHtml(entry: Loose, settings: Loose, t: T): Promise<string> {
  const host = dbnameToHost(entry.wiki) as string;
  const { pinned } = previewKey(entry, settings);
  const q = new URLSearchParams({ action: 'raw', ...(pinned ? { oldid: String(entry.revId) } : { title: entry.title }) });
  const r = await fetch(`https://${host}/w/index.php?${q}`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(20000) });
  const text = r.ok ? await r.text() : '';
  const editAt = (n: number) => `https://${host}/w/index.php?${new URLSearchParams({ title: entry.title, action: 'edit', section: String(n) })}`.replace(/&/g, '&amp;');
  let sec = 0;
  const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .split('\n').map((l) => {
      if (/^(={2,6})[^=].*\1\s*$/.test(l)) { sec += 1; return `<b class="h"><a class="e" href="${editAt(sec)}" target="_blank" rel="noopener" title="${t('Edit')}">✎</a>${l}</b>`; }
      return l.trim() ? `<span class="l">${l}</span>` : l;
    }).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:12px 16px;background:#fff;color:#202122}pre{margin:0;white-space:pre-wrap;word-break:break-word;font:13px/1.55 ui-monospace,Menlo,Consolas,monospace}b.h{display:block;margin:0 -16px;padding:2px 16px;background:#f3f4f6;color:#202122;border-inline-start:3px solid transparent;transition:background .2s}b.h.on{background:#f3f3f3;border-inline-start-color:#36c;color:#3366cc}a.e{float:right;margin-inline-start:8px;color:#36c;text-decoration:none;font-weight:400}a.e:hover{color:#3366cc}span.l{transition:background .3s}span.l.on{background:#d0dcf3;box-shadow:0 0 0 3px #d0dcf3;border-radius:2px}</style></head><body><pre>${esc}</pre></body></html>`;
}
export const wikitextHeaders = {
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'",
  'X-Frame-Options': 'SAMEORIGIN',
  'Cache-Control': 'private, max-age=300',
};

/** A photo's details and metadata (EXIF and the file page's information), live from Commons, as a panel; kept only when found. */
export async function photoMetadataHtml(entry: Loose, { t, formatNumber, formatDateTime, timezone, blind }: { t: T; formatNumber?: (n: number) => string; formatDateTime?: (d: unknown, tz?: string) => string; timezone?: string; blind: boolean }): Promise<{ html: string; found: boolean }> {
  const data = await wikiApi.get('commonswiki', { action: 'query', prop: 'imageinfo|categories', titles: entry.title, iiprop: 'size|mime|user|timestamp|extmetadata|commonmetadata', iimetadataversion: 'latest', cllimit: 'max', clshow: '!hidden' });
  const page = data.query?.pages?.[0] || {};
  const info = page.imageinfo?.[0];
  const esc = (v: unknown) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const plain = (v: unknown) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
  if (!info) return { html: `<p class="text-secondary">${esc(t('Nothing found on Commons.'))}</p>`, found: false };
  const ext = info.extmetadata || {};
  const flat = (list: Loose[]) => Object.fromEntries((list || []).filter((m) => m && typeof m.name === 'string' && ['string', 'number'].includes(typeof m.value)).map((m) => [m.name, m.value]));
  const cm: Loose = flat(info.commonmetadata);
  const num = (v: unknown) => { if (v == null || v === '') return null; const [x, y] = String(v).split('/').map(Number); const n = y ? x / y : x; return Number.isFinite(n) ? n : null; };
  const exp = num(cm.ExposureTime);
  const fmt = (n: number) => (formatNumber ? formatNumber(n) : String(n));
  const gps = cm.GPSLatitude != null && cm.GPSLongitude != null ? `${Number(cm.GPSLatitude).toFixed(5)}, ${Number(cm.GPSLongitude).toFixed(5)}` : '';
  const groups: [string, string, [string, unknown][]][] = [
    ['File', 'file-info', [
      ['Resolution', info.width && info.height ? `${info.width} × ${info.height} (${fmt(Math.round((info.width * info.height) / 1e5) / 10)} MP)` : ''],
      ['Size', info.size ? `${fmt(Math.round(info.size / 1024 / 102.4) / 10)} MB` : ''],
      ['Type', info.mime],
      ['Uploaded by', blind ? '' : info.user],
      ['Uploaded', info.timestamp ? formatDateTime ? formatDateTime(info.timestamp, timezone) : info.timestamp : ''],
    ]],
    ['Author and licence', 'license', [
      ['Author', blind ? '' : plain(ext.Artist?.value)],
      ['Credit', blind ? '' : plain(ext.Credit?.value)],
      ['Licence', plain(ext.LicenseShortName?.value)],
      ['Attribution required', ext.AttributionRequired?.value === 'true' ? t('Yes') : ext.AttributionRequired ? t('No') : ''],
    ]],
    ['Description', 'align-left', [['', plain(ext.ImageDescription?.value)]]],
    ['Camera', 'camera', [
      ['Taken', plain(ext.DateTimeOriginal?.value) || cm.DateTimeOriginal],
      ['Camera', [cm.Make, cm.Model].filter(Boolean).join(' ')],
      ['Lens', cm.LensModel || cm.Lens],
      ['Exposure', exp ? (exp < 1 ? `1/${Math.round(1 / exp)} s` : `${Math.round(exp * 10) / 10} s`) : ''],
      ['Aperture', num(cm.FNumber) ? `f/${Math.round((num(cm.FNumber) as number) * 10) / 10}` : ''],
      ['ISO', cm.ISOSpeedRatings],
      ['Focal length', num(cm.FocalLength) ? `${Math.round(num(cm.FocalLength) as number)} mm` : ''],
      ['Flash', cm.Flash != null ? (Number(cm.Flash) & 1 ? t('Fired') : t('Did not fire')) : ''],
      ['Software', cm.Software],
      ['Location', gps],
    ]],
    ['Categories', 'category', [['', (page.categories || []).map((c: Loose) => c.title.replace(/^[^:]+:/, '')).join(' · ')]]],
  ];
  const shown = new Set(['ExposureTime', 'FNumber', 'ISOSpeedRatings', 'FocalLength', 'Make', 'Model', 'LensModel', 'Lens', 'Flash', 'Software', 'GPSLatitude', 'GPSLongitude', 'DateTimeOriginal']);
  const rest = Object.entries(cm).filter(([k, v]) => !shown.has(k) && String(v).length < 300);
  let html = '';
  for (const [title, icon, rows] of groups) {
    const items = rows.filter(([, v]) => v != null && String(v).trim() !== '');
    if (!items.length) continue;
    html += `<section><h4><i class="ti ti-${icon}"></i>${esc(t(title))}</h4><dl>${items.map(([k, v]) => (k ? `<dt>${esc(t(k))}</dt>` : '') + `<dd${k ? '' : ' class="is-wide"'}>${esc(v)}</dd>`).join('')}</dl></section>`;
  }
  if (rest.length) html += `<details><summary>${esc(t('All metadata'))} <small>(${rest.length})</small></summary><dl>${rest.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>`;
  html += `<a class="z-pm-more" href="${esc(entry.url)}#metadata" target="_blank" rel="noopener">${esc(t('Metadata on Commons'))}</a>`;
  return { html, found: true };
}

// The wiki's own findings about an entry's page, for the review window's problem list (any language).
// Kept 10 minutes per page and language.
const checksCache = new Map<string, { at: number; data: Loose }>();
let wipItems: Set<string> | null = null; // Wikidata items of the "in use" / "under construction" templates
async function wikiGet(host: string, params: Record<string, string>): Promise<Loose> {
  const q = new URLSearchParams({ format: 'json', formatversion: '2', ...params });
  const r = await fetch(`https://${host}/w/api.php?${q}`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(8000) });
  return r.ok ? r.json() : {};
}
async function wipTemplateItems(): Promise<Set<string>> {
  if (wipItems) return wipItems;
  const titles = ['Template:In use', 'Template:Under construction', 'Template:In creation', 'Template:New unreviewed article', 'Template:In use section', 'Template:Under construction section'];
  const d = await wikiGet('www.wikidata.org', { action: 'wbgetentities', sites: 'enwiki', titles: titles.join('|'), props: 'info' }).catch((): Loose => ({}));
  const ids = Object.keys((d && d.entities) || {}).filter((id) => /^Q\d+$/.test(id));
  if (ids.length) wipItems = new Set(ids);
  return new Set(ids);
}
const TRACKING = ['cite-tracking-category-cite-error', 'broken-file-category', 'duplicate-args-category', 'template-loop-category', 'post-expand-template-inclusion-category', 'expansion-depth-exceeded-category', 'node-count-exceeded-category'];

/** { data: { categories, wikidata, tracked, missingTemplates, wip, lint }, fresh } for the entry's page; fresh when just asked of the wiki. */
export async function entryChecks(entry: Loose, lang = ''): Promise<{ data: Loose; fresh: boolean }> {
  const host = dbnameToHost(entry.wiki);
  if (!host) return { data: {}, fresh: false };
  const ck = `${entry.wiki}|${entry.title}|${lang || ''}`;
  const hit = checksCache.get(ck);
  if (hit && Date.now() - hit.at < 600000) return { data: hit.data, fresh: false };
  const [cats, tpls, msgs, wip] = await Promise.all([
    wikiGet(host, { action: 'query', titles: entry.title, prop: 'categories|info|pageprops', ppprop: 'wikibase_item', clprop: 'hidden', cllimit: 'max', redirects: '1' }),
    wikiGet(host, { action: 'query', generator: 'templates', titles: entry.title, gtlnamespace: '10', gtllimit: 'max', prop: 'pageprops', ppprop: 'wikibase_item', redirects: '1' }),
    wikiGet(host, { action: 'query', meta: 'allmessages', ammessages: TRACKING.join('|'), amenableparser: '1' }),
    wipTemplateItems(),
  ].map((p) => (p as Promise<Loose>).catch(() => ({})))) as [Loose, Loose, Loose, Set<string>];
  const page = ((cats.query || {}).pages || [])[0] || {};
  const all: Loose[] = page.categories || [];
  const plain = (t: unknown) => String(t || '').replace(/^[^:]+:/, '');
  const tracking = new Map<string, string>(((msgs.query || {}).allmessages || []).filter((m: Loose) => m.content && !m.missing).map((m: Loose) => [m.content.replace(/_/g, ' ').trim(), m.name]));
  const tpages: Loose[] = (tpls.query || {}).pages || [];
  // The cached Set of "work in progress" items, or an empty answer when it could not be asked.
  const wipSet: Set<string> = wip instanceof Set ? wip : new Set();
  const data: Loose = {
    categories: all.filter((c) => !c.hidden).length,
    wikidata: page.pageid ? Boolean(page.pageprops && page.pageprops.wikibase_item) : null,
    tracked: all.filter((c) => tracking.has(plain(c.title))).map((c) => ({ kind: tracking.get(plain(c.title)), name: plain(c.title) })),
    missingTemplates: tpages.filter((p) => p.missing).map((p) => plain(p.title)),
    wip: tpages.filter((p) => p.pageprops && wipSet.has(p.pageprops.wikibase_item)).map((p) => plain(p.title)),
    lint: [],
  };
  // The wiki's lint errors on this page, grouped, with the wiki's own name for each kind.
  if (page.pageid) {
    const li = await wikiGet(host, { action: 'query', list: 'linterrors', lnpageid: String(page.pageid), lnlimit: 'max' }).catch((): Loose => ({}));
    const counts: Record<string, number> = {};
    // Only what the writer did: not errors inside templates, nor kinds that are about the wiki's own styling.
    const SKIP = ['obsolete-tag', 'night-mode-unaware-background-color', 'large-tables', 'missing-image-alt-text', 'duplicate-ids'];
    for (const e of ((li.query || {}).linterrors || [])) if (!SKIP.includes(e.category) && !(e.templateInfo && (e.templateInfo.name || e.templateInfo.multiPartTemplateBlock))) counts[e.category] = (counts[e.category] || 0) + 1;
    const kinds = Object.keys(counts);
    if (kinds.length) {
      const names = await wikiGet(host, { action: 'query', meta: 'allmessages', ammessages: kinds.map((k) => `linter-category-${k}`).join('|'), amlang: lang || 'en' }).catch((): Loose => ({}));
      const label = Object.fromEntries((((names.query || {}).allmessages) || []).filter((m: Loose) => !m.missing).map((m: Loose) => [m.name.replace('linter-category-', ''), String(m.content || '').replace(/<[^>]+>|\[\[|\]\]|'''?/g, '')]));
      data.lint = kinds.map((k) => ({ kind: k, label: label[k] || k, n: counts[k] }));
    }
  }
  if (checksCache.size > 3000) checksCache.clear();
  checksCache.set(ck, { at: Date.now(), data });
  return { data, fresh: true };
}
