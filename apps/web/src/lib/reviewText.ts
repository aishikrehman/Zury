// Small view helpers of the review window (srcMark, wikiLocal, the entry statuses' labels).
import { text } from './shell';
import { escapeHtml } from './html';

/** Where an entry came from, when not from Zury itself: Feather, Fountain or made by itself (HTML: a small mark before its title). */
export function srcMark(x: unknown): string {
  const o = (x || {}) as Record<string, unknown>;
  let m: unknown = o.metadata;
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch { m = null; } }
  const s = (o.source as string | undefined) || (m && typeof m === 'object' ? (m as Record<string, unknown>).source : null);
  if (s === 'feather') return '<span class="z-esrc z-esrc-feather" title="Feather"><i class="ti ti-feather"></i></span>';
  if (s === 'fountain') return '<span class="z-esrc z-esrc-fountain" title="Fountain"><svg class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z"/><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z"/><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6"/><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4"/></svg></span>';
  // Made by itself from the event's hashtag or category (article events).
  const auto = m && typeof m === 'object' ? (m as Record<string, Record<string, string>>).auto : null;
  if (s === 'auto' || auto) {
    const how = auto && auto.from === 'category' ? 'Category:' + auto.via : auto && auto.via ? auto.via : '';
    const tip = text.value.t('Added by itself') + (how ? ' · ' + how : '');
    return '<span class="z-esrc" title="' + escapeHtml(tip) + '"><i class="ti ti-' + (auto && auto.from === 'category' ? 'category' : 'hash') + '"></i></span>';
  }
  return '';
}

// The entry statuses' labels, as the filters show them (untranslated).
export const SUBMISSION_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending', validated: 'Pending', invalid: 'Pending', under_review: 'Pending', appealed: 'Pending',
  approved: 'Accepted', rejected: 'Not accepted', disqualified: 'Not accepted', withdrawn: 'Withdrawn',
};

// Wikis' names. The browser has no catalogue, so the name is made from the language's name and the project's.
const SPECIAL: Record<string, string> = {
  commonswiki: 'Wikimedia Commons', wikidatawiki: 'Wikidata', testwikidatawiki: 'Test Wikidata', metawiki: 'Meta-Wiki',
  specieswiki: 'Wikispecies', mediawikiwiki: 'MediaWiki', incubatorwiki: 'Incubator', sourceswiki: 'Multilingual Wikisource',
  wikifunctionswiki: 'Wikifunctions', labswiki: 'Wikitech', testwiki: 'Test Wikipedia', test2wiki: 'Test2 Wikipedia',
  outreachwiki: 'Outreach Wiki', foundationwiki: 'Wikimedia Foundation', wikimaniawiki: 'Wikimania',
};
const FAMILIES: [string, string][] = [
  ['wiktionary', 'Wiktionary'], ['wikibooks', 'Wikibooks'], ['wikinews', 'Wikinews'], ['wikiquote', 'Wikiquote'],
  ['wikisource', 'Wikisource'], ['wikiversity', 'Wikiversity'], ['wikivoyage', 'Wikivoyage'], ['wiki', 'Wikipedia'],
];
const named = new Map<string, string>();

/** The wiki's name in the interface language ("Bangla Wikipedia"); its database name when it cannot be told. */
export function wikiLocal(db: string | null | undefined, locale = 'en', t: (s: string) => string = (s) => s): string {
  if (!db) return '';
  const key = `${locale}|${db}`;
  const hit = named.get(key);
  if (hit) return hit;
  let name = SPECIAL[db] ? t(SPECIAL[db]) : db;
  if (!SPECIAL[db]) {
    const fam = FAMILIES.find(([suffix]) => db.endsWith(suffix));
    if (fam) {
      const code = db.slice(0, -fam[0].length).replace(/_/g, '-');
      let lang = code;
      try { lang = new Intl.DisplayNames([locale], { type: 'language' }).of(code) || code; } catch { lang = code; }
      name = `${lang} ${t(fam[1])}`;
    }
  }
  named.set(key, name);
  return name;
}
