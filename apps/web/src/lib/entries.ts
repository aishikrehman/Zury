
const FAMILIES: [string, string][] = [
  ['wikipedia', 'wiki'], ['wiktionary', 'wiktionary'], ['wikibooks', 'wikibooks'], ['wikinews', 'wikinews'],
  ['wikiquote', 'wikiquote'], ['wikisource', 'wikisource'], ['wikiversity', 'wikiversity'], ['wikivoyage', 'wikivoyage'],
];
const SPECIAL: Record<string, string> = {
  commonswiki: 'commons.wikimedia.org', metawiki: 'meta.wikimedia.org', specieswiki: 'species.wikimedia.org',
  wikidatawiki: 'www.wikidata.org', mediawikiwiki: 'www.mediawiki.org',
};

export function dbnameToHost(db: unknown): string | null {
  if (typeof db === 'string' && Object.prototype.hasOwnProperty.call(SPECIAL, db)) return SPECIAL[db];
  if (typeof db !== 'string' || !/^[a-z0-9_]+$/.test(db)) return null;
  for (const [family, suffix] of [...FAMILIES].sort((a, b) => b[1].length - a[1].length)) {
    if (db.endsWith(suffix) && db.length > suffix.length) return `${db.slice(0, -suffix.length).replace(/_/g, '-')}.${family}.org`;
  }
  return null;
}

export function entryUrl(x: { entryUrl?: string | null; url?: string | null; wiki?: string | null; title?: string | null }): string {
  if (x.entryUrl) return x.entryUrl;
  if (x.url) return x.url;
  const h = x.wiki ? dbnameToHost(x.wiki) : null;
  return h ? `https://${h}/wiki/${encodeURIComponent(String(x.title).replace(/ /g, '_')).replace(/%3A/g, ':').replace(/%2F/g, '/')}` : '#';
}

export function nameInPath(name: unknown): string {
  return String(name || '').trim().replace(/ /g, '_').replace(/[%?#/&+\\]/g, (c) => encodeURIComponent(c));
}

export const SUBMISSION_STATUSES: Record<string, { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'yellow' },
  validated: { label: 'Pending', color: 'yellow' },
  invalid: { label: 'Pending', color: 'yellow' },
  under_review: { label: 'Pending', color: 'yellow' },
  appealed: { label: 'Pending', color: 'yellow' },
  approved: { label: 'Accepted', color: 'green' },
  rejected: { label: 'Not accepted', color: 'red' },
  disqualified: { label: 'Not accepted', color: 'red' },
  withdrawn: { label: 'Withdrawn', color: 'secondary' },
  needs_fix: { label: 'Needs fix', color: 'orange' },
};
export const statusOf = (s: string): { label: string; color: string } => SUBMISSION_STATUSES[s] || { label: s, color: 'secondary' };

export const EVENT_ROLE_LABELS: Record<string, string> = { organizer: 'Organizer', jury: 'Reviewers', participant: 'Participant', viewer: 'Viewer' };
