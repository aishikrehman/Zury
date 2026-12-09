// A wiki's project and language from its database name (bnwiktionary → wiktionary, bn).
const PROJECTS = ['wiktionary', 'wikibooks', 'wikinews', 'wikiquote', 'wikisource', 'wikiversity', 'wikivoyage'];
const SPECIAL: Record<string, string> = { commonswiki: 'commons', wikidatawiki: 'wikidata', metawiki: 'meta', specieswiki: 'species', mediawikiwiki: 'mediawiki' };

export function wikiProject(db: string): string {
  if (!db) return '';
  if (SPECIAL[db]) return SPECIAL[db];
  const p = PROJECTS.find((x) => db.endsWith(x));
  return p || (db.endsWith('wiki') ? 'wikipedia' : '');
}

export function wikiLang(db: string): string {
  const p = wikiProject(db);
  if (!p || SPECIAL[db]) return '';
  return db.slice(0, db.length - (p === 'wikipedia' ? 4 : p.length)).replace(/_/g, '-');
}

