import * as wikiApi from './api';
import type { Loose } from '../types';

export const LEVELS = ['without text', 'not proofread', 'problematic', 'proofread', 'validated'];

export interface BookSetting { pr: number | null; va: number | null; ex: string; from: string | null; to: string | null }
export interface ProofSettings { books: Record<string, BookSetting>; markOnAccept: boolean; autoTrack: boolean }
export interface Claim { user: string; rev: number; at: string; reopenedBy: string | null }

export interface PageCell { n: number; label: string; title: string; pageId: number; level: number }
export interface Book { key: string; title: string; file: string; pages: PageCell[]; missing?: boolean }

export interface Credit {
  startLevel: number;
  level: number;
  proofreader: string | null;
  proofreadRev: number | null;
  proofreadParent: number | null;
  proofreadAt: string | null;
  validator: string | null;
  validateRev: number | null;
  validateParent: number | null;
  validatedAt: string | null;
  textBy: string[];
  claims: Claim[];
  reopenedBy: string | null;
  reopenedAt: string | null;
  user: string | null;
  pr: boolean;
  va: boolean;
  why: string | null;
  from: string | null;
  to: string | null;
}

const json = (s: unknown): Loose => { try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };
const plain = (s: unknown) => String(s == null ? '' : s).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
const iso = (d: unknown): string | null => { if (!d) return null; const t = new Date(d as string); return Number.isNaN(t.getTime()) ? null : t.toISOString(); };
const num = (v: unknown): number | null => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Math.max(0, Math.min(1000, Number(v))));

export function readSettings(settings: Loose | null | undefined): ProofSettings {
  const p = json(settings && settings.extras).proof || {};
  const books: Record<string, BookSetting> = {};
  for (const [k, v] of Object.entries((p.books || {}) as Record<string, Loose>)) {
    books[k] = { pr: num(v.pr), va: num(v.va), ex: String(v.ex || '').slice(0, 500), from: iso(v.from), to: iso(v.to) };
  }
  return { books, markOnAccept: p.markOnAccept === true, autoTrack: p.autoTrack === true };
}

export function parseRanges(raw: string): { pages: Set<number>; error: string | null } {
  const pages = new Set<number>();
  const s = String(raw || '').trim();
  if (!s) return { pages, error: null };
  for (const part of s.split(/[,;\s]+/).filter(Boolean)) {
    const m = /^(\d{1,5})(?:[-–](\d{1,5}))?$/.exec(part);
    if (!m) return { pages, error: 'Write page numbers and ranges like 1-5, 12.' };
    const a = Number(m[1]);
    const b = m[2] ? Number(m[2]) : a;
    if (b < a || b - a > 5000) return { pages, error: 'Write page numbers and ranges like 1-5, 12.' };
    for (let i = a; i <= b; i += 1) pages.add(i);
  }
  return { pages, error: null };
}

const nsCache = new Map<string, { at: number; v: { page: number; index: number; pageNames: string[]; indexNames: string[] } }>();
export async function namespaces(wiki: string) {
  const hit = nsCache.get(wiki);
  if (hit && hit.at > Date.now() - 86400000) return hit.v;
  const d = await wikiApi.get(wiki, { action: 'query', meta: 'siteinfo', siprop: 'namespaces|namespacealiases' });
  const all: Loose[] = Object.values(d.query?.namespaces || {});
  const find = (canon: string, fallback: number) => all.find((n) => n.canonical === canon)?.id ?? fallback;
  const page = find('Page', 104);
  const index = find('Index', 106);
  const names = (id: number, canon: string) => [...new Set([canon, ...all.filter((n) => n.id === id).map((n) => String(n.name)), ...((d.query?.namespacealiases || []) as Loose[]).filter((a) => a.id === id).map((a) => String(a.alias))].filter(Boolean))];
  const v = { page, index, pageNames: names(page, 'Page'), indexNames: names(index, 'Index') };
  nsCache.set(wiki, { at: Date.now(), v });
  return v;
}

function stripPrefix(title: string, prefixes: string[]): string {
  const t = String(title || '').replace(/_/g, ' ').trim();
  const at = t.indexOf(':');
  if (at < 0) return t;
  const pre = t.slice(0, at).trim().toLowerCase();
  return prefixes.some((p) => p.toLowerCase() === pre) ? t.slice(at + 1).trim() : t;
}

export const bookKeyOf = (title: string, prefixes: string[] = ['Index', 'Page']) => stripPrefix(title, prefixes).replace(/\/\d+$/, '');

export async function bookOfPage(wiki: string, pageTitle: string): Promise<{ key: string; n: number | null }> {
  const ns = await namespaces(wiki);
  const bare = stripPrefix(pageTitle, ns.pageNames);
  const m = /^(.*)\/(\d+)$/.exec(bare);
  return m ? { key: m[1], n: Number(m[2]) } : { key: bare, n: null };
}

export async function bookPages(wiki: string, index: string): Promise<Book> {
  const ns = await namespaces(wiki);
  const key = stripPrefix(index, ns.indexNames);
  const title = `${ns.indexNames[1] || ns.indexNames[0]}:${key}`;
  const d = await wikiApi.get(wiki, { action: 'query', list: 'proofreadpagesinindex', prppiititle: `Index:${key}`, prppiiprop: 'ids|title|formattedpagenumber' });
  const list: Loose[] = d.query?.proofreadpagesinindex || [];
  if (!list.length) {
    const info = await wikiApi.get(wiki, { action: 'query', titles: `Index:${key}` });
    const p = info.query?.pages?.[0];
    if (!p || p.missing) return { key, title, file: key, pages: [], missing: true };
  }
  const pages: PageCell[] = list.map((x, i) => ({
    n: Number(x.pageoffset) || i + 1,
    label: plain(x.formattedPageNumber ?? x.formattedpagenumber ?? '') || String(Number(x.pageoffset) || i + 1),
    title: String(x.title || ''),
    pageId: Number(x.pageid) || 0,
    level: -1,
  }));
  const ids = pages.filter((p) => p.pageId > 0).map((p) => p.pageId);
  const level = new Map<number, number>();
  for (let i = 0; i < ids.length; i += 50) {
    const q = await wikiApi.get(wiki, { action: 'query', prop: 'proofread', pageids: ids.slice(i, i + 50).join('|') });
    for (const p of (q.query?.pages || []) as Loose[]) if (p.proofread) level.set(Number(p.pageid), Number(p.proofread.quality));
  }
  for (const p of pages) if (p.pageId > 0) p.level = level.get(p.pageId) ?? 0;
  return { key, title, file: key, pages };
}

const TAG = /<pagequality\s+level="(\d)"(?:\s+user="([^"]*)")?\s*\/>/;
const levelOf = (content: string | undefined | null): number | null => { const m = TAG.exec(content || ''); return m ? Number(m[1]) : null; };
const tagUser = (content: string | undefined | null): string | null => { const m = TAG.exec(content || ''); return m && m[2] ? m[2].replace(/_/g, ' ') : null; };
const bodyOf = (content: string | undefined | null) => String(content || '').replace(TAG, '').replace(/\s+/g, ' ').trim();

export async function pageCredit(wiki: string, title: string, { start, end, user }: { start: Date | string | null; end: Date | string | null; user: string | null }): Promise<Credit> {
  const from = iso(start);
  const toRaw = iso(end);
  const to = toRaw && new Date(toRaw).getTime() < Date.now() ? toRaw : new Date().toISOString();
  const base = { titles: title, prop: 'revisions', rvprop: 'ids|timestamp|user|content', rvslots: 'main' };
  let before: Loose | null = null;
  if (from) {
    const b = await wikiApi.get(wiki, { action: 'query', ...base, rvstart: from, rvdir: 'older', rvlimit: '1' });
    before = b.query?.pages?.[0]?.revisions?.[0] || null;
  }
  const revs: Loose[] = [];
  let cont: Record<string, string> = {};
  for (let round = 0; round < 10; round += 1) {
    const d = await wikiApi.get(wiki, { action: 'query', ...base, rvdir: 'newer', rvlimit: '50', ...(from && { rvstart: from }), rvend: to, ...cont });
    revs.push(...((d.query?.pages?.[0]?.revisions || []) as Loose[]));
    if (!d.continue) break;
    cont = d.continue;
  }
  const content = (r: Loose | null) => (r && r.slots && r.slots.main ? r.slots.main.content : '') as string;
  let lvl = before ? (levelOf(content(before)) ?? 0) : -1;
  let body = before ? bodyOf(content(before)) : '';
  let setter = before ? tagUser(content(before)) : null;
  const startLevel = lvl;
  const textBy = new Set<string>();
  let textSince = new Set<string>();
  let proofText = false;
  let lastReopener: string | null = null;
  const c: Credit = { startLevel, level: lvl, proofreader: null, proofreadRev: null, proofreadParent: null, proofreadAt: null, validator: null, validateRev: null, validateParent: null, validatedAt: null, textBy: [], claims: [], reopenedBy: null, reopenedAt: null, user, pr: false, va: false, why: null, from, to: toRaw };
  let parent: number | null = before ? Number(before.revid) : null;
  let proofreaderOf3: string | null = lvl === 3 ? setter : null;
  for (const r of revs) {
    const who = String(r.user || '').replace(/_/g, ' ');
    const text = content(r);
    const l = levelOf(text) ?? lvl;
    const b = bodyOf(text);
    if (l < 3 && lvl >= 3) {
      c.validator = null; c.va = false; c.validateRev = null;
      textSince = new Set();
      lastReopener = who;
      c.reopenedBy = who; c.reopenedAt = r.timestamp;
    }
    if (b !== body) { textBy.add(who); textSince.add(who); }
    if (l >= 3 && lvl < 3) {
      c.proofreader = who; c.proofreadRev = Number(r.revid); c.proofreadParent = parent; c.proofreadAt = r.timestamp;
      proofreaderOf3 = who;
      proofText = textSince.has(who);
      c.claims.push({ user: who, rev: Number(r.revid), at: r.timestamp, reopenedBy: lastReopener });
    }
    if (l === 4 && lvl === 3 && !c.validator) {
      c.validator = who; c.validateRev = Number(r.revid); c.validateParent = parent; c.validatedAt = r.timestamp;
      c.va = startLevel < 4 && !!proofreaderOf3 && proofreaderOf3 !== who;
    }
    lvl = l; body = b; setter = tagUser(text) || setter; parent = Number(r.revid);
  }
  c.level = lvl;
  c.textBy = [...textBy];
  c.pr = startLevel < 3 && lvl >= 3 && !!c.proofreader && proofText;
  if (lvl < 4) c.va = false;
  const me = user ? user.replace(/_/g, ' ') : null;
  if (me) {
    const mine = { pr: c.pr && c.proofreader === me, va: c.va && c.validator === me };
    if (!mine.pr && !mine.va) {
      if (startLevel >= 3 && c.validator !== me) c.why = 'The page was already proofread when the event began.';
      else if (c.validator === me && !c.va) c.why = c.proofreader === me || proofreaderOf3 === me ? 'Validated by the same person who proofread it.' : 'This validation does not count.';
      else if (c.proofreader === me && lvl < 3) c.why = 'The page went back below proofread.';
      else if (c.proofreader === me && !textBy.has(me)) c.why = 'Only the status was changed; the text was not.';
      else if (c.proofreader === me && !proofText) c.why = 'The text was not changed after the page was last reopened.';
      else if (c.claims.some((x) => x.user === me) && c.proofreader !== me) c.why = 'Someone else proofread the page again after it was reopened.';
      else c.why = 'You did not proofread or validate this page during the event.';
    }
    c.pr = mine.pr;
    c.va = mine.va;
  }
  return c;
}

export function windowFor(contest: Loose, book: BookSetting | undefined): { start: Date | null; end: Date | null } {
  return { start: book && book.from ? new Date(book.from) : contest.startDate ? new Date(contest.startDate) : null, end: book && book.to ? new Date(book.to) : contest.endDate ? new Date(contest.endDate) : null };
}

export async function annotate(meta: Loose, { contest, settings, username }: { contest: Loose; settings: Loose | null | undefined; username: string | null | undefined }): Promise<void> {
  if (!meta || !meta.exists || !meta.proofread || !String(meta.wiki || '').endsWith('wikisource')) return;
  const ps = readSettings(settings);
  const { key, n } = await bookOfPage(meta.wiki, meta.title);
  meta.proofread.book = key;
  meta.proofread.n = n;
  const bs = ps.books[key];
  if (bs && n != null && bs.ex && parseRanges(bs.ex).pages.has(n)) meta.proofread.excluded = true;
  const w = windowFor(contest, bs);
  const credit = await pageCredit(meta.wiki, meta.title, { start: w.start, end: w.end, user: username || null });
  meta.proofread.credit = {
    pr: credit.pr, va: credit.va, why: credit.why, startLevel: credit.startLevel, level: credit.level,
    proofreader: credit.proofreader, proofreadRev: credit.proofreadRev, proofreadParent: credit.proofreadParent, proofreadAt: credit.proofreadAt,
    validator: credit.validator, validateRev: credit.validateRev, validateParent: credit.validateParent, validatedAt: credit.validatedAt,
    reopenedBy: credit.reopenedBy, reopenedAt: credit.reopenedAt, claims: credit.claims.slice(-5),
  };
}

export function pointsFor(meta: Loose, typeConfig: Loose, settings: Loose | null | undefined, ps: ProofSettings = readSettings(settings)): number {
  const pr = meta && meta.proofread;
  if (!pr || meta.proofRevert) return 0;
  const bs = pr.book ? ps.books[pr.book] : undefined;
  const pPr = bs && bs.pr != null ? bs.pr : Number(typeConfig.pointsProofread || 0);
  const pVa = bs && bs.va != null ? bs.va : Number(typeConfig.pointsValidated || 0);
  if (pr.credit) return (pr.credit.pr ? pPr : 0) + (pr.credit.va ? pVa : 0);
  return (pr.level ?? 0) >= 4 ? pVa : pr.level === 3 ? pPr : 0;
}
