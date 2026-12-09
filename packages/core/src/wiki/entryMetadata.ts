// Looks up one entry on its wiki: what kind of page it is, when it was made and by whom, its
// size and words; for files the picture's details; for Wikidata the entity.
import * as wikiApi from './api';
import { pageUrl } from './urls';
import * as words from './wordCount';

const WIKIDATA_NS: Record<number, string> = { 0: 'item', 120: 'property', 146: 'lexeme' };
const isWikipedia = (wiki: string) => /^[a-z_]+wiki$/.test(wiki) && !['commonswiki', 'wikidatawiki', 'metawiki', 'specieswiki', 'mediawikiwiki'].includes(wiki);

export function entryTypeFor(wiki: string, ns: number): string {
  if (wiki === 'wikidatawiki') return WIKIDATA_NS[ns] || 'page';
  if (ns === 6) return 'file';
  if (ns === 0) return 'article';
  return 'page';
}

export interface Camera {
  make: string | null;
  model: string | null;
  lens: string | null;
  exposure: string | null;
  fNumber: number | null;
  iso: number | null;
  focal: number | null;
}

export interface PhotoDetails {
  uploader: string | null;
  uploadedAt: string | null;
  taken: string | null;
  artist: string | null;
  description: string | null;
  credit: string | null;
  nonFree: boolean;
  lat: number | null;
  lon: number | null;
  camera: Camera | null;
}

export interface FileMeta extends PhotoDetails {
  width: number;
  height: number;
  megapixels: number | null;
  mime: string;
  thumbUrl: string | null;
  license: string | null;
  sha1: string | null;
  url: string | null;
  duration: number | null;
}

export interface EntityMeta {
  id: string;
  type: string;
  label: string | null;
  description: string | null;
  properties: string[];
  statementCount: number;
  lemma?: string | null;
  language?: string | null;
  lexicalCategory?: string | null;
  senses?: number;
  forms?: number;
}

/** What Zury keeps about an entry (Submission.metadata). Later steps add their own fields. */
export interface EntryMetadata {
  exists: boolean;
  wiki: string;
  title: string | null;
  pageId?: number;
  ns?: number;
  url?: string | null;
  entryType?: string;
  createdAt?: string | null;
  creator?: string | null;
  sizeBytes?: number | null;
  revId?: number | null;
  wordCount?: number | null;
  categories?: string[];
  file?: FileMeta;
  proofread?: { level: number; label: string | null; index: string | null; lastEditor: string | null; lastEditedAt: string | null };
  sections?: string[];
  headings?: string[];
  entity?: EntityMeta | null;
  // Set by improvement.annotate() and the services after it.
  kind?: 'new' | 'improved';
  [key: string]: unknown;
}

// A photo's details for reviewers: uploader, when taken, author, description and camera settings.
const plain = (v: unknown) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function photoDetails(info: any): PhotoDetails {
  const ext = info.extmetadata || {};
  const cm: Record<string, string | number> = Object.fromEntries(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (info.commonmetadata || []).filter((m: any) => m && typeof m.name === 'string' && (typeof m.value === 'string' || typeof m.value === 'number')).map((m: any) => [m.name, m.value]),
  );
  const num = (v: unknown): number | null => {
    if (v == null || v === '') return null;
    const [a, b] = String(v).split('/').map(Number);
    const n = b ? a / b : a;
    return Number.isFinite(n) ? n : null;
  };
  const exposure = num(cm.ExposureTime);
  const fNumber = num(cm.FNumber);
  const focal = num(cm.FocalLength);
  const camera: Camera = {
    make: plain(cm.Make).slice(0, 60) || null,
    model: plain(cm.Model).slice(0, 80) || null,
    lens: plain(cm.LensModel || cm.Lens).slice(0, 80) || null,
    exposure: exposure ? (exposure < 1 ? `1/${Math.round(1 / exposure)}` : String(Math.round(exposure * 10) / 10)) : null,
    fNumber: fNumber ? Math.round(fNumber * 10) / 10 : null,
    iso: num(cm.ISOSpeedRatings) || null,
    focal: focal ? Math.round(focal) : null,
  };
  return {
    uploader: info.user || null,
    uploadedAt: info.timestamp || null,
    taken: plain(ext.DateTimeOriginal?.value).slice(0, 40) || null,
    artist: plain(ext.Artist?.value).slice(0, 120) || null,
    description: plain(ext.ImageDescription?.value).slice(0, 600) || null,
    credit: plain(ext.Credit?.value).slice(0, 200) || null,
    nonFree: ext.NonFree ? String(ext.NonFree.value) === 'true' : false,
    // Where it was taken, when the file says (for the map).
    lat: Number.isFinite(Number(ext.GPSLatitude?.value)) && ext.GPSLatitude?.value !== '' && ext.GPSLatitude ? Math.round(Number(ext.GPSLatitude.value) * 1e5) / 1e5 : null,
    lon: Number.isFinite(Number(ext.GPSLongitude?.value)) && ext.GPSLongitude?.value !== '' && ext.GPSLongitude ? Math.round(Number(ext.GPSLongitude.value) * 1e5) / 1e5 : null,
    camera: Object.values(camera).some((v) => v != null) ? camera : null,
  };
}

const safeThumb = (u: unknown): string | null => {
  try {
    // Commons serves thumbnails from thumb.wikimedia.org now (upload.wikimedia.org before); no tracking query.
    const url = new URL(String(u));
    return ['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(url.hostname) ? url.origin + url.pathname : null;
  } catch {
    return null;
  }
};

export const countWords = words.countPlain;

// Wikitext of the page's current revision, for the ztools rule.
async function currentWikitext(wiki: string, pageId: number): Promise<string | null> {
  const data = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', pageids: String(pageId), rvprop: 'content', rvslots: 'main' });
  return data.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content ?? null;
}

async function fetchEntity(id: string, language: string): Promise<EntityMeta | null> {
  const data = await wikiApi.get('wikidatawiki', {
    action: 'wbgetentities',
    ids: id,
    ...(/^L\d+$/.test(id) ? {} : { props: 'info|labels|descriptions|claims' }),
    languages: [...new Set([language, 'en'].filter(Boolean))].join('|'),
    languagefallback: '1',
  });
  const e = data.entities?.[id];
  if (!e || 'missing' in e) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pick = (map: any): string | null => (map && (map[language] || map.en || Object.values(map)[0]))?.value || null;
  const claims: Record<string, unknown[]> = e.claims || {};
  return {
    id: e.id,
    type: e.type,
    label: pick(e.labels) || pick(e.lemmas),
    description: pick(e.descriptions),
    properties: Object.keys(claims),
    statementCount: Object.values(claims).reduce((n, list) => n + list.length, 0),
    ...(e.type === 'lexeme' && { lemma: pick(e.lemmas), language: e.language || null, lexicalCategory: e.lexicalCategory || null, senses: (e.senses || []).length, forms: (e.forms || []).length }),
  };
}

/**
 * Looks up one entry. `ref` is { wiki, title } or { wiki, pageId }.
 * Returns normalized metadata with exists=false for missing pages.
 */
export async function fetchEntryMetadata(ref: { wiki: string; title?: string; pageId?: number }, { language = 'en', wordCountMethod = 'auto' }: { language?: string; wordCountMethod?: string | null } = {}): Promise<EntryMetadata> {
  const { wiki } = ref;
  const props = ['info', 'revisions', 'categories', 'imageinfo'];
  if (isWikipedia(wiki)) props.push('extracts');
  const wikisource = wiki.endsWith('wikisource');
  if (wikisource) props.push('proofread');
  const data = await wikiApi.get(wiki, {
    action: 'query',
    prop: props.join('|'),
    redirects: '1',
    ...(ref.pageId ? { pageids: String(ref.pageId) } : { titles: ref.title }),
    rvdir: 'newer',
    rvlimit: '1',
    rvprop: 'timestamp|user',
    cllimit: 'max',
    iiprop: 'size|mime|url|timestamp|user|sha1|extmetadata|commonmetadata',
    // Commons only serves standard thumbnail widths.
    iiurlwidth: '500',
    iiextmetadatafilter: 'LicenseShortName|DateTimeOriginal|Artist|ImageDescription|Credit|NonFree|GPSLatitude|GPSLongitude',
    ...(isWikipedia(wiki) && { explaintext: '1', exlimit: '1' }),
  });
  const page = data.query?.pages?.[0];
  if (!page || page.missing || page.invalid) {
    return { exists: false, wiki, title: page?.title || ref.title || null };
  }

  const firstRev = page.revisions?.[0];
  const info = page.imageinfo?.[0];
  const meta: EntryMetadata = {
    exists: true,
    wiki,
    pageId: page.pageid,
    ns: page.ns,
    title: page.title,
    url: pageUrl(wiki, page.title),
    entryType: entryTypeFor(wiki, page.ns),
    createdAt: firstRev?.timestamp || null,
    creator: firstRev?.user || null,
    sizeBytes: page.length ?? null,
    revId: page.lastrevid ?? null,
    wordCount: page.extract != null ? countWords(page.extract) : null,
    categories: (page.categories || []).map((c: { title: string }) => c.title.replace(/^[^:]+:/, '')),
  };
  if (page.ns === 0 && words.methodFor(wiki, wordCountMethod || undefined) === 'ztools') {
    const text = await currentWikitext(wiki, page.pageid);
    if (text != null) meta.wordCount = words.countZtools(text, wiki);
  }
  if (info) {
    meta.file = {
      width: info.width,
      height: info.height,
      megapixels: info.width && info.height ? Math.round((info.width * info.height) / 1e5) / 10 : null,
      mime: info.mime,
      thumbUrl: safeThumb(info.thumburl),
      license: info.extmetadata?.LicenseShortName?.value || null,
      sha1: /^[0-9a-f]{40}$/.test(info.sha1 || '') ? info.sha1 : null,
      url: /^https:\/\/upload\.wikimedia\.org\//.test(info.url || '') ? info.url.split('?')[0] : null,
      duration: info.duration != null ? Math.round(Number(info.duration) * 10) / 10 : null,
      ...photoDetails(info),
    };
  }
  if (wikisource && page.proofread) {
    // Who last changed the page, and when: that change set its current level.
    const latest = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', pageids: String(page.pageid), rvlimit: '1', rvprop: 'timestamp|user' });
    const rev = latest.query?.pages?.[0]?.revisions?.[0];
    meta.proofread = {
      level: Number(page.proofread.quality),
      label: page.proofread.quality_text || null,
      index: page.title.includes('/') ? `Index:${page.title.replace(/^[^:]+:/, '').replace(/\/[^/]*$/, '')}` : null,
      lastEditor: rev?.user || null,
      lastEditedAt: rev?.timestamp || null,
    };
  }
  // Wiktionary: the entry's language sections (level-2 headings).
  if (wiki.endsWith('wiktionary') && page.ns === 0) {
    const text = await currentWikitext(wiki, page.pageid).catch(() => null);
    if (text != null) meta.sections = [...text.matchAll(/^==\s*([^=\n]+?)\s*==\s*$/gm)].map((m) => m[1].trim());
    // Every heading at any level, for the "required sections" rule (ব্যুৎপত্তি, উচ্চারণ …).
    if (text != null) meta.headings = [...text.matchAll(/^={2,6}\s*([^=\n]+?)\s*={2,6}\s*$/gm)].map((m) => m[1].trim());
  }
  if (wiki === 'wikidatawiki' && WIKIDATA_NS[page.ns]) {
    meta.entity = await fetchEntity(page.title.replace(/^(Property|Lexeme):/, ''), language);
  }
  return meta;
}
