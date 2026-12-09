// The tracking tool's reading of other sites. Nothing is saved.
import { config, urls } from '@zury/core';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const UA = { 'User-Agent': config.userAgent };

export class ReadError extends Error {}

// ---- Fountain
const FOUNTAIN = 'https://fountain.toolforge.org/api/editathons';
export function fountainCode(input: unknown): string {
  const s = String(input || '').trim();
  const m = s.match(/editathons\/([^/?#\s]+)/);
  let code = m ? m[1] : s;
  try { code = decodeURIComponent(code); } catch { /* as typed */ }
  return /^[\w.-]{1,100}$/.test(code) ? code : '';
}
export async function fetchEditathon(code: string): Promise<Loose> {
  let res: Response;
  try { res = await fetch(`${FOUNTAIN}/${encodeURIComponent(code)}`, { headers: UA, signal: AbortSignal.timeout(20000) }); } catch { throw new ReadError('Could not reach Fountain. Try again in a moment.'); }
  if (res.status === 404) throw new ReadError('No Fountain editathon has this code.');
  if (!res.ok) throw new ReadError(`Fountain returned HTTP ${res.status}.`);
  const data = await res.json() as Loose;
  if (!data || !data.code) throw new ReadError('No Fountain editathon has this code.');
  return data;
}
const FOUNTAIN_PROJECTS: Record<string, string> = { voy: 'wikivoyage', s: 'wikisource', q: 'wikiquote', b: 'wikibooks', n: 'wikinews', v: 'wikiversity', wikt: 'wiktionary' };
export function wikiOf(e: Loose): string {
  const raw = String(e.wiki || '');
  const [prefix, lang] = raw.includes(':') ? raw.split(':') : ['', raw];
  const project = FOUNTAIN_PROJECTS[prefix] || 'wikipedia';
  return urls.hostToDbname(`${lang}.${project}.org`) || `${lang.replace(/-/g, '_')}${project === 'wikipedia' ? 'wiki' : project}`;
}
export function decision(article: Loose, marksConfig: Loose = {}): { status: string; score: number | null } {
  const marks = (article.marks || []).filter((m: Loose) => m && m.marks && Object.keys(m.marks).length);
  if (!marks.length) return { status: 'pending', score: null };
  const rejected = marks.some((m: Loose) => [1, 2].includes(Number(m.marks['0'])));
  const valueOf = (criterion: string, pos: unknown) => { const opt = marksConfig[criterion]?.values?.[Number(pos)]; return opt ? Number(opt.value) || 0 : 0; };
  const points = marks.map((m: Loose) => Object.entries(m.marks).reduce((a: number, [c, pos]) => a + valueOf(c, pos), 0));
  return { status: rejected ? 'rejected' : 'approved', score: points.reduce((a: number, b: number) => a + b, 0) / points.length };
}

// ---- Feather
const FEATHER = 'https://feather.toolforge.org/api/contests';
export function featherCode(input: unknown): string {
  const s = String(input || '').trim();
  const m = s.match(/contests\/([^/?#\s]+)/);
  let code = m ? m[1] : s;
  try { code = decodeURIComponent(code); } catch { /* as typed */ }
  return /^[A-Za-z0-9_-]{2,40}$/.test(code) ? code : '';
}
const contestUrl = (code: string) => `https://feather.toolforge.org/contests/${encodeURIComponent(code)}`;
async function featherGet(path: string): Promise<Loose> {
  let res: Response;
  try { res = await fetch(`${FEATHER}/${path}`, { headers: { ...UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) }); } catch { throw new ReadError('Could not reach Feather. Try again in a moment.'); }
  if (res.status === 404) throw new ReadError('No Feather contest has this code.');
  if (!res.ok) throw new ReadError(`Feather returned HTTP ${res.status}.`);
  return res.json() as Promise<Loose>;
}
export async function fetchContest(code: string): Promise<Loose> {
  const data = await featherGet(encodeURIComponent(code));
  if (!data || !data.code) throw new ReadError('No Feather contest has this code.');
  return data;
}
export async function fetchArticles(code: string): Promise<Loose[]> {
  const all: Loose[] = [];
  let before: unknown = null;
  for (let guard = 0; guard < 5000; guard += 1) {
    const q = new URLSearchParams({ limit: '50', ...(before ? { before_id: String(before) } : {}) });
    const data = await featherGet(`${encodeURIComponent(code)}/articles?${q}`);
    const items: Loose[] = (data && data.items) || [];
    all.push(...items);
    if (!data.has_more || !items.length) break;
    const next = data.next_cursor || items[items.length - 1].id;
    if (next === before) break;
    before = next;
  }
  return all;
}

export const parseCode = (kind: string, input: unknown) => (kind === 'feather' ? featherCode(input) : fountainCode(input));

// ---- The numbers shown in a tracked editathon's header (kept ten minutes).
const tracked = new Map<string, { at: number; data: Loose }>();
export async function trackedStats(kind: string, code: string): Promise<Loose> {
  const key = kind + ':' + code;
  const hit = tracked.get(key);
  if (hit && Date.now() - hit.at < 600000) return hit.data;
  let data: Loose;
  if (kind === 'fountain') {
    const e = await fetchEditathon(code);
    const articles: Loose[] = e.articles || [];
    const people = new Set(articles.map((a) => a.user));
    let accepted = 0; let rejected = 0; let waiting = 0;
    for (const a of articles) { const d = decision(a, e.marks || {}).status; if (d === 'approved') accepted += 1; else if (d === 'rejected') rejected += 1; else waiting += 1; }
    data = { code: e.code, name: e.name, start: e.start, finish: e.finish, wiki: wikiOf(e), jury: (e.jury || []).length, articles: articles.length, participants: people.size, accepted, rejected, waiting, url: `https://fountain.toolforge.org/editathons/${encodeURIComponent(e.code)}` };
  } else {
    const c = await fetchContest(code);
    const total = Number(c.total_articles) || 0;
    const accepted = Number(c.accepted_articles) || 0;
    const waiting = Number(c.pending_articles) || 0;
    data = { code: c.code, name: c.name, start: c.start_date, finish: c.end_date, wiki: c.wiki_dbname, jury: Number(c.total_juries) || (c.juries || []).length, articles: total, accepted, waiting, rejected: Math.max(0, total - accepted - waiting), umbrella: !!c.is_umbrella, url: contestUrl(c.code) };
  }
  tracked.set(key, { at: Date.now(), data });
  return data;
}

// ---- CampWiz: a campaign's id and its Commons category; its name and dates from the public list (30 minutes).
export function campaignId(url: unknown): string {
  const s = String(url || '').trim();
  const m = s.match(/campaign\/([A-Za-z0-9_-]+)/) || s.match(/^([A-Za-z0-9_-]{2,40})$/);
  return m ? m[1] : '';
}
export const categoryName = (c: unknown) => String(c || '').trim().replace(/^https?:\/\/[^/]+\/wiki\//, '').replace(/^(Category|বিষয়শ্রেণী|বিষয়শ্রেণি):/i, '').replace(/_/g, ' ').trim();
let cwList: { at: number; data: Loose[] } | null = null;
export async function campaign(id: string): Promise<Loose | null> {
  if (!id) return null;
  if (!cwList || Date.now() - cwList.at > 1800000) {
    const r = await fetch('https://campwiz.toolforge.org/api/v2/campaign/?limit=1000', { headers: UA, signal: AbortSignal.timeout(15000) }).catch(() => null);
    const j = r && r.ok ? await r.json().catch(() => null) as Loose | null : null;
    cwList = { at: Date.now(), data: (j && j.data) || (cwList && cwList.data) || [] };
  }
  const c = cwList.data.find((x) => x.campaignId === id);
  return c ? { name: (c.name || '').trim(), start: c.startDate, end: c.endDate } : null;
}

/** Each tracker with its numbers; waits at most 4 seconds. */
export function withNumbers(trackers: Loose[]): Promise<Loose[]> {
  const read = (t: Loose): Promise<Loose> => (t.kind === 'fountain' || t.kind === 'feather' ? trackedStats(t.kind, t.code)
    : t.kind === 'dashboard' ? Promise.resolve({})
    : Promise.resolve({ id: campaignId(t.code), category: categoryName(t.category) }));
  return Promise.all(trackers.map((t) => Promise.race([
    read(t).then((data) => ({ ...t, data })).catch(() => ({ ...t, failed: true })),
    new Promise<Loose>((ok) => setTimeout(() => ok({ ...t, pending: true }), 4000)),
  ])));
}

// ---- Addresses: a link or code → its page.
export const TRACK_KIND: Record<string, string> = { fountain: 'fountain', ftn: 'fountain', feather: 'feather', ftr: 'feather' };
export const trackHref = (t: Loose): string => (t.kind === 'dashboard' ? '/tools/tracking/dashboard/' + String(t.code).split('/').map(encodeURIComponent).join('/')
  : ['fountain', 'feather'].includes(t.kind) ? `/tools/tracking/${t.kind}/${encodeURIComponent(t.code)}` : '/tools/tracking/' + t.id);
export function trackOf(text: unknown): { kind: string; code: string } | null {
  const s = String(text || '').trim();
  const d = s.match(/^https:\/\/outreachdashboard\.wmflabs\.org\/courses\/([^/?#]+)\/([^/?#]+)/);
  if (d) { try { return { kind: 'dashboard', code: decodeURIComponent(d[1]) + '/' + decodeURIComponent(d[2]) }; } catch { return null; } }
  if (/feather\.toolforge\.org/.test(s)) { const code = featherCode(s); return code ? { kind: 'feather', code } : null; }
  const code = fountainCode(s);
  return code ? { kind: 'fountain', code } : null;
}
/** A Dashboard course's name and dates, for the page's header (its articles are read in the browser). */
export async function dashboardInfo(code: string): Promise<Loose | null> {
  const url = 'https://outreachdashboard.wmflabs.org/courses/' + code.split('/').map(encodeURIComponent).join('/') + '/course.json';
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(10000) }).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) as Loose | null : null;
  const c = j ? j.course : null;
  if (!c) return null;
  const hw = c.home_wiki || {};
  const host = hw.language && hw.project ? `${hw.language}.${hw.project}.org` : null;
  return { name: c.title, start: c.start, finish: c.end, wiki: host ? urls.hostToDbname(host) : null, url: url.replace(/\/course\.json$/, '') };
}
