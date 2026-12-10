// Reading wikitext: words by ztools' rule, and what an article has (references, pictures,
// infobox, tags…) with a rough quality score and hints.
// The Bengali strings are kept byte for byte (য় is stored as য + nukta).

/** What can be read from an article's wikitext alone. */
export interface TextFacts {
  words: number;
  bytes: number;
  refs: number;
  images: number;
  categories: number;
  links: number;
  sections: number;
  infobox: boolean;
  tags: string[];
  stub: boolean;
}

const BENGALI = /[ঀ-৿]/;
const LATIN = /[a-zA-Z]/;

// The wiki's language → its script (a Unicode script name). Not listed: Latin.
const SCRIPTS = {
  Bengali: 'bn as bpy mni', Devanagari: 'hi mr ne sa mai bh new dty anp awa gom', Arabic: 'ar fa ur ps sd ckb arz azb mzn glk ks ug', Tamil: 'ta', Telugu: 'te', Kannada: 'kn tcy', Malayalam: 'ml',
  Gujarati: 'gu', Gurmukhi: 'pa', Oriya: 'or', Sinhala: 'si', Thai: 'th', Lao: 'lo', Khmer: 'km', Myanmar: 'my shn mnw', Tibetan: 'bo dz', Georgian: 'ka xmf', Armenian: 'hy hyw',
  Greek: 'el', Hebrew: 'he yi', Ethiopic: 'am ti', Cyrillic: 'ru uk be be-tarask bg sr mk kk ky tg tt ba cv ce mn os sah udm kv mhr mrj myv mdf koi krc lez av ab rue', Thaana: 'dv',
};
const SCRIPT_OF: Record<string, string> = {};
for (const [script, langs] of Object.entries(SCRIPTS)) for (const l of langs.split(' ')) SCRIPT_OF[l] = script;
const SITES = /(wiki|wiktionary|wikibooks|wikisource|wikiquote|wikivoyage|wikinews|wikiversity)$/;
export function scriptFor(wiki?: string | null): string {
  const lang = String(wiki || '').replace(SITES, '').replace(/_/g, '-');
  return SCRIPT_OF[lang] || 'Latin';
}

export function countZtools(wikitext: unknown, wiki = ''): number {
  let s = String(wikitext || '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');                                        // comments
  s = s.replace(/<math>[\s\S]*?<\/math>/gi, ' ');                               // formulas
  // A reused reference (<ref name="x" />) has no closing tag: taken out first, or the next rule would read it
  // as an opening tag and remove all the text up to the next </ref>.
  s = s.replace(/<ref\b[^>]*?\/\s*>/gi, ' ');
  s = s.replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, ' ');                          // references
  s = s.replace(/<ref.*?>/gi, ' ');                                             // (within one line, like Python's .)
  // Files, images and categories (the Bengali য় written as য + nukta, as MediaWiki stores it).
  s = s.replace(/\[\[(File|Image|Category|চিত্র|ছবি|বিষয়শ্রেণী):[\s\S]*?\]\]/gi, '');
  s = s.replace(/\{\{[^|}]+\|/g, ' ');                                          // template names
  s = s.split('}}').join(' ').split('{{').join(' ');
  // Parameters like 1= (Python's \d is any Unicode digit, Bengali ones too).
  s = s.replace(/\|\s*\p{Nd}+\s*=/gu, ' ');
  s = s.replace(/^\s*\p{Nd}+\s*=/gmu, ' ');
  s = s.replace(/<[^>]+>/g, ' ');                                               // HTML tags
  s = s.split("'''").join('').split("''").join('');                             // bold, italics
  s = s.replace(/^==+.*==+$/gm, '');                                            // headings
  s = s.replace(/^[;:*#]+/gm, '');                                              // list markers
  s = s.replace(/[।.,?!()[\]{}:;=\-_|]/g, ' ');                                 // punctuation
  const script = scriptFor(wiki);
  const own = script === 'Bengali' ? BENGALI : new RegExp(`\\p{Script=${script}}`, 'u');
  return s.split(/\s+/).filter((t) => t && own.test(t) && (script === 'Latin' || !LATIN.test(t))).length;
}


// Cleanup and maintenance templates (English and Bengali names; lower case, spaces not underscores).
const TAGS = new Set([
  'unreferenced', 'citation needed', 'cn', 'more citations needed', 'refimprove', 'cleanup', 'copy edit', 'orphan', 'notability', 'no footnotes',
  'rough translation', 'machine translation', 'translation', 'expand language', 'one source', 'primary sources', 'advert', 'pov', 'wikify', 'dead end',
  'উৎসহীন', 'তথ্যসূত্র প্রয়োজন', 'তথ্যসূত্র উন্নতি', 'আরও তথ্যসূত্র প্রয়োজন', 'পরিষ্কারকরণ', 'অনাথ', 'উল্লেখযোগ্যতা', 'অনুবাদ', 'যান্ত্রিক অনুবাদ',
  'অসম্পূর্ণ অনুবাদ', 'পরিচ্ছন্ন', 'প্রসঙ্গ', 'উইকিকরণ', 'বিজ্ঞাপন', 'নিরপেক্ষতা', 'একটি উৎস', 'প্রাথমিক উৎস', 'কপি সম্পাদনা', 'অনুবাদ সংশোধন',
]);
const FILE = '(?:File|Image|চিত্র|ছবি)';
const CAT = '(?:Category|বিষয়শ্রেণী|বিষয়শ্রেণী)';


const words = { countZtools };
// Everything that can be read from the wikitext alone.
export function fromText(text: unknown, wiki?: string): TextFacts {
  const s = String(text || '');
  const tpl = [...s.matchAll(/\{\{\s*([^|{}\n]+?)\s*(?:\||\}\})/g)].map((m) => m[1].replace(/_/g, ' ').trim().toLowerCase());
  const tags = [...new Set(tpl.filter((n) => TAGS.has(n) || /^(অসম্পূর্ণ|stub)$|-stub$|অসম্পূর্ণ$/.test(n)))];
  const stub = tags.some((n) => /stub|অসম্পূর্ণ$/.test(n) && n !== 'অসম্পূর্ণ অনুবাদ');
  const refs = (s.match(/<ref(?:\s[^>]*[^/])?>/gi) || []).length; // not the reuses (<ref name=x />)
  const images = (s.match(new RegExp(`\\[\\[\\s*${FILE}\\s*:`, 'gi')) || []).length
    + (s.match(/=\s*[^|=\n[\]]+\.(jpe?g|png|svg|gif|tiff?|webp)\s*(\||\n|\}\})/gi) || []).length;
  const categories = (s.match(new RegExp(`\\[\\[\\s*${CAT}\\s*:`, 'gi')) || []).length;
  const links = (s.match(/\[\[(?!\s*(File|Image|Category|চিত্র|ছবি|বিষয়শ্রেণী|বিষয়শ্রেণী)\s*:)[^\]]+\]\]/gi) || []).length;
  const sections = (s.match(/^==[^=].*==\s*$/gm) || []).length;
  const infobox = /\{\{\s*(infobox|তথ্যছক|তথ্যবক্স)/i.test(s);
  return { words: words.countZtools(s, wiki), bytes: new TextEncoder().encode(s).length, refs, images, categories, links, sections, infobox, tags: tags.filter((n) => !/stub|অসম্পূর্ণ$/.test(n) || n === 'অসম্পূর্ণ অনুবাদ'), stub };
}

// A rough 0–100 for sorting and for the reviewer's eye; never a decision.
export function score(a: TextFacts | null | undefined): number | null {
  if (!a) return null;
  let n = Math.min(30, Math.round((a.words / 1500) * 30));
  n += Math.min(25, Math.round((a.refs / 10) * 25));
  n += a.infobox ? 10 : 0;
  n += a.images ? 10 : 0;
  n += Math.min(10, a.categories * 5);
  n += Math.min(5, a.sections * 2);
  n += a.tags.length ? 0 : 10;
  return Math.max(0, Math.min(100, n - (a.stub ? 5 : 0)));
}

// Hints a reviewer can act on (keys are English sentences for t()).
export function hints(a: (TextFacts & { wikidata?: unknown }) | null | undefined): [string, string][] {
  if (!a) return [];
  const out: [string, string][] = [];
  if (!a.refs) out.push(['ti-quote-off', 'No references']);
  else if (a.refs < 3) out.push(['ti-quote', 'Few references']);
  if (!a.infobox) out.push(['ti-layout-sidebar-right', 'No infobox']);
  if (!a.images) out.push(['ti-photo-off', 'No picture']);
  if (!a.categories) out.push(['ti-tags-off', 'No category']);
  if (!a.wikidata && a.wikidata !== undefined) out.push(['ti-link-off', 'Not on Wikidata']);
  if (a.tags.length) out.push(['ti-alert-triangle', 'Cleanup tags']);
  if (a.links < 3) out.push(['ti-unlink', 'Few links']);
  return out;
}
