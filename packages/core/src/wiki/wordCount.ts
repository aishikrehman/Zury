import * as wikiApi from './api';

export { countZtools } from './wikitext';

export type WordMethod = 'ztools' | 'html';
export interface HtmlOptions { strict: boolean; tables: boolean; noLatin: boolean }

export function countPlain(text: unknown): number {
  return String(text || '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

export function methodFor(_wiki?: string, method?: string | null): WordMethod {
  return String(method || '').split('+')[0] === 'html' ? 'html' : 'ztools';
}

export function htmlOptions(method?: string | null): HtmlOptions {
  const parts = String(method || '').split('+');
  return { strict: parts.includes('strict'), tables: parts.includes('tables'), noLatin: parts.includes('nolatin') };
}

export function methodName(base: string, o: Partial<HtmlOptions> = {}): string {
  if (base !== 'html') return 'auto';
  return ['html', ...(o.strict ? ['strict'] : []), ...(o.tables ? ['tables'] : []), ...(o.noLatin ? ['nolatin'] : [])].join('+');
}

export const METHODS: string[] = ['auto', 'ztools', 'plain', ...Array.from({ length: 8 }, (_, i) => methodName('html', { strict: !!(i & 1), tables: !!(i & 2), noLatin: !!(i & 4) }))];

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const SKIP_TAGS = new Set(['table', 'style', 'script', 'noscript', 'figure', 'math', 'audio', 'video', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'caption', 'figcaption', 'ref', 'map', 'svg']);
const SKIP_CLASS = /(?:^|\s)(?:reference|references|reflist|refbegin|mw-references-wrap|mw-cite-backlink|navbox|navbox-styles|vertical-navbox|navframe|infobox|sidebar|mw-editsection|hatnote|dablink|rellink|metadata|ambox|mbox-small|tmbox|ombox|cmbox|fmbox|sistersitebox|portal|portalbox|noprint|thumb|thumbinner|gallery|toc|toccolours|mw-empty-elt|catlinks|printfooter|mwe-math-element|mw-heading|shortdescription|coordinates|geo-default|authority-control|stub|asbox|mw-kartographer-container|wikitable)(?:\s|$)/;
const SKIP_ROLE = /^(?:navigation|note|presentation)$/;
const TABLE_TAGS = new Set(['table', 'caption', 'figure', 'figcaption']);
const TABLE_CLASS = new Set(['infobox', 'wikitable', 'thumb', 'thumbinner']);
const BOX_LABEL = /(?:^|\s)(?:infobox-label|infobox-header|infobox-above|infobox-title)(?:\s|$)/;
const BLOCK = new Set(['p', 'li', 'div', 'td', 'dd', 'dt']);
const TABLE_BLOCK = new Set(['th', 'tr', 'caption', 'figcaption', 'blockquote', 'ul', 'ol', 'dl', 'table']);

const attr = (attrs: string, name: string): string => {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
};

function skipped(tag: string, attrs: string, tables: boolean, inBox: boolean): boolean {
  const cls = attr(attrs, 'class');
  if (tables) {
    if (inBox && (tag === 'th' || BOX_LABEL.test(cls))) return true;
    if (SKIP_TAGS.has(tag) && !TABLE_TAGS.has(tag)) return true;
    if (cls.split(/\s+/).some((c) => c && !TABLE_CLASS.has(c) && SKIP_CLASS.test(c))) return true;
  } else {
    if (SKIP_TAGS.has(tag)) return true;
    if (SKIP_CLASS.test(cls)) return true;
  }
  if (SKIP_ROLE.test(attr(attrs, 'role'))) return true;
  const id = attr(attrs, 'id');
  if (id === 'toc' || /^cite_ref/.test(id)) return true;
  return /display\s*:\s*none/i.test(attr(attrs, 'style'));
}

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ndash: '–', mdash: '—', zwj: '‍', zwnj: '‌', shy: '' };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
  if (e[0] === '#') {
    const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    try { return String.fromCodePoint(code); } catch { return ' '; }
  }
  return ENTITIES[e.toLowerCase()] ?? m;
});

export function htmlText(html: unknown, { tables = false }: { tables?: boolean } = {}): string {
  const s = String(html || '').replace(/<!--[\s\S]*?-->/g, ' ');
  const out: string[] = [];
  const stack: { tag: string; skip: boolean; box: boolean }[] = [];
  let hidden = 0;
  let boxes = 0;
  const TAG = /<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = TAG.exec(s))) {
    if (!hidden) out.push(s.slice(last, m.index));
    last = TAG.lastIndex;
    const tag = m[2].toLowerCase();
    if (m[1]) {
      const at = stack.map((x) => x.tag).lastIndexOf(tag);
      if (at < 0) continue;
      for (const x of stack.splice(at)) {
        if (x.skip) hidden -= 1;
        if (x.box) boxes -= 1;
      }
      out.push(' ');
      continue;
    }
    if (VOID.has(tag) || m[4]) { out.push(' '); continue; }
    const skip = skipped(tag, m[3], tables, boxes > 0);
    const box = tables && !skip && /(?:^|\s)infobox(?:\s|$)/.test(attr(m[3], 'class'));
    if (skip) hidden += 1;
    if (box) boxes += 1;
    stack.push({ tag, skip, box });
    if (BLOCK.has(tag) || (tables && TABLE_BLOCK.has(tag))) out.push(' ');
  }
  if (!hidden) out.push(s.slice(last));
  return decode(out.join(''));
}

const SCRIPTS = ['Latin', 'Bengali', 'Devanagari', 'Arabic', 'Cyrillic', 'Greek', 'Hebrew', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Armenian', 'Georgian', 'Ethiopic', 'Hangul', 'Han', 'Thai', 'Lao', 'Khmer', 'Myanmar', 'Tibetan'];
const SCRIPT_RE = SCRIPTS.map((name) => [name, new RegExp(`\\p{Script=${name}}`, 'u')] as const);
const NO_SPACE = new Set(['Han', 'Thai', 'Lao', 'Khmer', 'Myanmar', 'Tibetan']);
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u;
const LETTER = /\p{L}/u;
const MARK = /\p{M}/u;
const scriptCache = new Map<string, string | null>();

function scriptOf(ch: string): string | null {
  const known = scriptCache.get(ch);
  if (known !== undefined) return known;
  let out: string | null = null;
  const mark = MARK.test(ch);
  if (LETTER.test(ch) || mark) out = KANA.test(ch) ? 'Han' : SCRIPT_RE.find(([, re]) => re.test(ch))?.[0] ?? (mark ? null : 'Other');
  if (scriptCache.size < 20000) scriptCache.set(ch, out);
  return out;
}

function mainScript(tokens: string[]): string {
  const letters = new Map<string, number>();
  for (const tok of tokens) for (const ch of tok) { const sc = scriptOf(ch); if (sc) letters.set(sc, (letters.get(sc) || 0) + 1); }
  let main = 'Other';
  let best = letters.get('Other') || 0;
  for (const name of SCRIPTS) if ((letters.get(name) || 0) > best) { main = name; best = letters.get(name)!; }
  return main;
}

const latinOnly = (tok: string) => {
  let seen = false;
  for (const ch of tok) { const sc = scriptOf(ch); if (!sc) continue; if (sc !== 'Latin') return false; seen = true; }
  return seen;
};

const SEPARATOR = /(?:(?![-.'’‌‍])[\s\p{P}\p{S}])+/u;

function strictWords(tok: string): number {
  let spaced = 0;
  let joined = 0;
  for (const ch of tok) {
    const sc = scriptOf(ch);
    if (!sc) continue;
    if (NO_SPACE.has(sc)) { if (LETTER.test(ch)) joined += 1; } else spaced = 1;
  }
  return spaced + joined;
}

export function countHtml(html: unknown, method?: string | null): number {
  const o = htmlOptions(method);
  const text = htmlText(html, { tables: o.tables }).replace(/\[(?:\p{N}+|[a-z]|edit|সম্পাদনা)\]/giu, ' ');
  let tokens = o.strict ? text.split(SEPARATOR).filter(Boolean) : text.split(/[\s–—/|·•]+/u).filter((w) => /[\p{L}\p{N}]/u.test(w));
  if (o.noLatin && mainScript(tokens) !== 'Latin') tokens = tokens.filter((w) => !latinOnly(w));
  return o.strict ? tokens.reduce((n, w) => n + strictWords(w), 0) : tokens.length;
}

export async function renderedWords(wiki: string, ref: { pageId?: number | string; title?: string; revId?: number | string }, method?: string | null): Promise<number | null> {
  const data = await wikiApi.get(wiki, {
    action: 'parse',
    prop: 'text',
    disableeditsection: '1',
    disabletoc: '1',
    disablelimitreport: '1',
    ...(ref.revId ? { oldid: String(ref.revId) } : ref.pageId ? { pageid: String(ref.pageId) } : { page: ref.title }),
  });
  const html = data?.parse?.text;
  return typeof html === 'string' ? countHtml(html, method) : null;
}
