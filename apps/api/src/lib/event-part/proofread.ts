import { prisma } from '@zury/db';
import { proofread, wikiApi, urls, audit } from '@zury/core';
import type { Loose } from '@zury/core';
import { userApi } from '../../oauth';

const TAG = /<pagequality\s+level="(\d)"(?:\s+user="([^"]*)")?\s*\/>/;
const ALLOWED = new Set(['tr', 'td', 'div', 'del', 'ins', 'span', 'br', 'colgroup', 'col']);

export function cleanDiff(html: string): string {
  return String(html || '')
    .replace(/<(script|style|iframe|object)[\s\S]*?<\/\1>/gi, '')
    .replace(/<(\/?)([a-zA-Z0-9]+)([^>]*)>/g, (_m, close: string, tag: string, attrs: string) => {
      const name = tag.toLowerCase();
      if (!ALLOWED.has(name)) return '';
      if (close) return `</${name}>`;
      const cls = /\bclass="([a-zA-Z0-9 _-]*)"/.exec(attrs);
      const span = /\bcolspan="(\d)"/.exec(attrs);
      return `<${name}${cls ? ` class="${cls[1]}"` : ''}${span ? ` colspan="${span[1]}"` : ''}>`;
    });
}

const bodyText = (content: string) => {
  const s = String(content || '');
  const first = s.indexOf('</noinclude>');
  const last = s.lastIndexOf('<noinclude>');
  const start = first >= 0 && first < (last >= 0 ? last : s.length) ? first + 12 : 0;
  const end = last > start ? last : s.length;
  return s.slice(start, end).trim();
};

export function eventWiki(c: Loose): string {
  const ws: string[] = [c.contextWiki && c.contextWiki.wiki, c.effectiveContest && c.effectiveContest.primaryWiki, ...(c.eventWikis || []).map((w: Loose) => w.wiki)].filter(Boolean);
  return ws.find((w) => w.endsWith('wikisource')) || ws[0] || '';
}

export function bookList(c: Loose): string[] {
  return ((c.typeConfig && c.typeConfig.indexPages) || []).map((b: string) => String(b).trim()).filter(Boolean);
}

export async function takenPages(contestId: number, wiki: string, userId: number | null) {
  const rows = await prisma.submission.findMany({ where: { contestId, wiki, status: { notIn: ['withdrawn', 'invalid'] } }, select: { pageKey: true, participantId: true, status: true, metadata: true } });
  const map = new Map<number, { pr?: string; va?: string; mine?: boolean; rv?: boolean }>();
  for (const r of rows) {
    const m = /^[^:]+:(\d+)(:v)?$/.exec(r.pageKey);
    if (!m) continue;
    const id = Number(m[1]);
    const cur = map.get(id) || {};
    if (m[2]) cur.va = r.status; else cur.pr = r.status;
    if (r.metadata.includes('"proofRevert"')) cur.rv = true;
    if (userId && r.participantId === userId) cur.mine = true;
    map.set(id, cur);
  }
  return map;
}

export async function pageImage(wiki: string, title: string): Promise<{ thumb: string | null; full: string | null; file: string | null }> {
  const d = await wikiApi.get(wiki, { action: 'query', prop: 'imageforpage', titles: title, prppifpprop: 'filename|size|fullsize' }).catch(() => null);
  const x = d && d.query && d.query.pages && d.query.pages[0] && d.query.pages[0].imagesforpage;
  const safe = (u: unknown) => { const s = String(u || ''); const abs = s.startsWith('//') ? 'https:' + s : s; try { const url = new URL(abs); return ['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(url.hostname) ? url.origin + url.pathname : null; } catch { return null; } };
  return { thumb: x ? safe(x.thumbnail) : null, full: x ? safe(x.fullsize) : null, file: x && x.filename ? String(x.filename).replace(/_/g, ' ') : null };
}

async function revText(wiki: string, revid: number | null): Promise<string | null> {
  if (!revid) return null;
  const d = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', revids: String(revid), rvprop: 'content', rvslots: 'main' });
  const c = d.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content;
  return typeof c === 'string' ? c : null;
}

export async function reviewModel({ c, entry }: { c: Loose; entry: Loose }) {
  const wiki = entry.wiki;
  let meta: Loose = {}; try { meta = JSON.parse(entry.metadata || '{}') || {}; } catch { meta = {}; }
  let credit = meta.proofread && meta.proofread.credit;
  if (!credit) {
    const ps = proofread.readSettings(c.settings);
    const { key } = await proofread.bookOfPage(wiki, entry.title);
    const w = proofread.windowFor(c.effectiveContest, ps.books[key]);
    credit = await proofread.pageCredit(wiki, entry.title, { start: w.start, end: w.end, user: entry.participant ? entry.participant.username : null });
  }
  const kind: 'pr' | 'va' | null = credit.pr ? 'pr' : credit.va ? 'va' : null;
  const rev = kind === 'va' ? credit.validateRev : credit.proofreadRev;
  const parent = kind === 'va' ? credit.validateParent : credit.proofreadParent;
  const [img, text, diff, now] = await Promise.all([
    pageImage(wiki, entry.title),
    revText(wiki, rev || null).then((t) => (t == null ? null : bodyText(t))),
    rev && parent ? wikiApi.get(wiki, { action: 'compare', fromrev: String(parent), torev: String(rev), prop: 'diff' }).then((d: Loose) => cleanDiff(d.compare && d.compare.body)).catch(() => '') : Promise.resolve(''),
    wikiApi.get(wiki, { action: 'query', prop: 'proofread', titles: entry.title }).then((d: Loose) => d.query?.pages?.[0]?.proofread || null).catch(() => null),
  ]);
  const ps = proofread.readSettings(c.settings);
  const host = urls.dbnameToHost(wiki);
  return {
    wiki, host, title: entry.title, url: urls.pageUrl(wiki, entry.title),
    scan: img, text, diff, rev, parent, kind,
    level: now ? Number(now.quality) : null,
    startLevel: credit.startLevel ?? null,
    proofreader: credit.proofreader || null,
    validator: credit.validator || null,
    markOnAccept: ps.markOnAccept,
  };
}

export async function validateOnAccept({ c, entry, user, token }: { c: Loose; entry: Loose; user: Loose; token: unknown }): Promise<{ ok: boolean; message: string; params?: Loose }> {
  const ps = proofread.readSettings(c.settings);
  if (!ps.markOnAccept) return { ok: false, message: 'Marking pages validated is turned off for this event.' };
  if (!token) return { ok: false, message: 'Log in with your Wikimedia account to edit the page.' };
  const wiki = entry.wiki;
  const d = await wikiApi.get(wiki, { action: 'query', prop: 'revisions|proofread', titles: entry.title, rvprop: 'ids|content', rvslots: 'main', rvlimit: '1' });
  const page = d.query?.pages?.[0];
  const rev = page && page.revisions && page.revisions[0];
  const content: string = (rev && rev.slots && rev.slots.main && rev.slots.main.content) || '';
  const m = TAG.exec(content);
  if (!page || !rev || !m) return { ok: false, message: 'The page could not be read.' };
  if (Number(m[1]) !== 3) return { ok: false, message: 'The page is not at proofread level now.' };
  const me = String(user.username || '').replace(/_/g, ' ');
  if ((m[2] || '').replace(/_/g, ' ') === me) return { ok: false, message: 'You proofread this page, so you cannot validate it.' };
  const tok = token as Parameters<typeof userApi>[1];
  const t: Loose = await userApi(wiki, tok, { action: 'query', meta: 'tokens', type: 'csrf' });
  const csrf = t && t.query && t.query.tokens && t.query.tokens.csrftoken;
  if (!csrf) return { ok: false, message: 'The wiki did not give an edit token.' };
  const text = content.replace(TAG, `<pagequality level="4" user="${me.replace(/"/g, '')}" />`);
  const res: Loose = await userApi(wiki, tok, { action: 'edit', title: entry.title, text, baserevid: Number(rev.revid), nocreate: true, summary: `/* Validated */ ${c.contest.title}`, token: csrf }, { post: true });
  if (res && res.error) return { ok: false, message: 'The wiki refused the edit: {why}', params: { why: String(res.error.info || res.error.code) } };
  await audit.record({ actorId: user.id, contestId: c.contest.id, action: 'proofread.validated', entityType: 'Submission', entityId: entry.id, details: { title: entry.title, wiki } }).catch(() => null);
  return { ok: true, message: 'The page is now validated on the wiki.' };
}
