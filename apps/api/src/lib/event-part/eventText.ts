// On submit: the event's texts go on the wiki with the participant's own login.
// Talk page: at the very top. Article: above the first category (or at the end).
import { prisma } from '@zury/db';
import { userApi } from '../../oauth';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Token = Parameters<typeof userApi>[1];

const jsonList = (v: unknown): string[] => {
  try { const a = JSON.parse(String(v || '[]')); return Array.isArray(a) ? a : []; } catch { return String(v || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean); }
};

async function csrf(wiki: string, token: Token): Promise<string> {
  const d: Loose = await userApi(wiki, token, { action: 'query', meta: 'tokens', type: 'csrf' });
  const t = d?.query?.tokens?.csrftoken;
  if (!t || t === '+\\') throw new Error('No edit token');
  return t;
}

async function categoryNames(wiki: string, token: Token): Promise<string[]> {
  const d: Loose = await userApi(wiki, token, { action: 'query', meta: 'siteinfo', siprop: 'namespaces|namespacealiases' });
  const names = new Set(['Category']);
  const ns = d?.query?.namespaces?.['14'];
  if (ns) { names.add(ns.name); if (ns.canonical) names.add(ns.canonical); }
  for (const a of d?.query?.namespacealiases || []) if (a.id === 14) names.add(a.alias);
  return [...names];
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// What Zury itself put on the wiki for an entry, kept with it (metadata "placed"): only that text, exactly,
// may be taken off again later.
async function recordPlaced(id: number | undefined, key: 'talk' | 'article', text: string, rev: unknown): Promise<void> {
  if (!id) return;
  const row = await prisma.submission.findUnique({ where: { id }, select: { metadata: true } });
  if (!row) return;
  let m: Loose = {};
  try { m = JSON.parse(row.metadata || '{}') || {}; } catch { m = {}; }
  m.placed = { ...(m.placed || {}), [key]: text, ...(rev ? { [`${key}Rev`]: rev } : {}) };
  await prisma.submission.update({ where: { id }, data: { metadata: JSON.stringify(m) } });
}

export async function addTexts({ token, submission, talkText, articleText, summary }: { token: unknown; submission: Loose; talkText: string; articleText: string; summary: string }): Promise<void> {
  if (!token || submission.entryType !== 'article') return;
  const tk = token as Token;
  const { wiki, title } = submission;
  const edit = await csrf(wiki, tk);
  if (talkText) {
    const talk = `Talk:${title}`;
    const cur: Loose = await userApi(wiki, tk, { action: 'query', prop: 'revisions', titles: talk, rvprop: 'content', rvslots: 'main' });
    const text = cur?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content || '';
    if (!text.includes(talkText.trim())) {
      const done: Loose = await userApi(wiki, tk, { action: 'edit', title: talk, prependtext: `${talkText.trim()}\n`, summary, token: edit }, { post: true });
      await recordPlaced(submission.id, 'talk', talkText.trim(), done?.edit?.newrevid);
    }
  }
  if (articleText) {
    const cur: Loose = await userApi(wiki, tk, { action: 'query', prop: 'revisions', titles: title, rvprop: 'content|timestamp', rvslots: 'main' });
    const rev = cur?.query?.pages?.[0]?.revisions?.[0];
    const text = rev?.slots?.main?.content;
    if (text != null && !text.includes(articleText.trim())) {
      const cats = await categoryNames(wiki, tk);
      const m = new RegExp(`\\[\\[\\s*(${cats.map(esc).join('|')})\\s*:`, 'i').exec(text);
      const add = articleText.trim();
      const next = m ? `${text.slice(0, m.index).replace(/\s*$/, '\n')}${add}\n${text.slice(m.index)}` : `${text.replace(/\s*$/, '')}\n${add}\n`;
      const done: Loose = await userApi(wiki, tk, { action: 'edit', title, text: next, summary, basetimestamp: rev.timestamp, nocreate: '1', token: edit }, { post: true });
      await recordPlaced(submission.id, 'article', add, done?.edit?.newrevid);
    }
  }
}

// The text cut out where it stands on line(s) of its own (the top of the page included), never from
// inside other content; null when it stands nowhere like that.
export function cutOwnLines(text: string, needle: string): string | null {
  if (!needle) return null;
  for (let at = text.indexOf(needle); at >= 0; at = text.indexOf(needle, at + 1)) {
    const before = text.slice(0, at);
    const after = text.slice(at + needle.length);
    const starts = /(^|\n)[ \t]*$/.test(before);
    const ends = /^[ \t]*(\r?\n|$)/.test(after);
    if (starts && ends) return before.replace(/[ \t]*$/, '') + after.replace(/^[ \t]*(\r?\n)?/, '');
  }
  return null;
}

// When the entry leaves the event: what Zury recorded putting there comes off again (only that exact text,
// only where it stands on its own lines), with the login of whoever took the entry out. Which of the two
// to take is the caller's (a text another entry still needs stays). Text changed since, or a subst:, stays.
export async function removeTexts({ token, submission, talk, article, summary }: { token: unknown; submission: Loose; talk?: string; article?: string; summary: string }): Promise<void> {
  if (!token || submission.entryType !== 'article') return;
  const tk = token as Token;
  const { wiki, title } = submission;
  const pages = ([[talk, `Talk:${title}`], [article, title]] as [string | undefined, string][]).filter(([x]) => x && x.trim());
  let edit = '';
  for (const [raw, page] of pages) {
    const cur: Loose = await userApi(wiki, tk, { action: 'query', prop: 'revisions', titles: page, rvprop: 'content|timestamp', rvslots: 'main' });
    const rev = cur?.query?.pages?.[0]?.revisions?.[0];
    const text: string | undefined = rev?.slots?.main?.content;
    if (text == null) continue;
    const next = cutOwnLines(text, String(raw).trim());
    if (next == null || next === text) continue;
    if (!edit) edit = await csrf(wiki, tk);
    await userApi(wiki, tk, { action: 'edit', title: page, text: next, summary, basetimestamp: rev.timestamp, nocreate: '1', token: edit }, { post: true });
  }
}

// The summary: what organizers wrote in "Edit summary", else the event's name and link.
export function summaryFor({ settings, contest, url }: { settings: Loose; contest: Loose; url: string }): string {
  const own = String(settings.editSummary || '').trim() || jsonList(settings.trackHashtags).map((h) => `#${h}`).join(' ').trim();
  return own || `${contest.title} — ${url}`;
}
