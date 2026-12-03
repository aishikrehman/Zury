// A colour, icon and logo (from Commons) per Wikimedia project, so events are easy to tell apart at a glance:
// event cards, the event header and the calendar use them.
const PROJECTS = {
  wikipedia: { label: 'Wikipedia', icon: 'brand-wikipedia', color: '#3366cc', logo: 'https://upload.wikimedia.org/wikipedia/commons/8/80/Wikipedia-logo-v2.svg' },
  commons: { label: 'Commons', icon: 'photo', color: '#339966', logo: 'https://upload.wikimedia.org/wikipedia/commons/4/4a/Commons-logo.svg' },
  wikidata: { label: 'Wikidata', icon: 'database', color: '#990000', logo: 'https://upload.wikimedia.org/wikipedia/commons/f/ff/Wikidata-logo.svg' },
  wikisource: { label: 'Wikisource', icon: 'books', color: '#2a4b8d', logo: 'https://upload.wikimedia.org/wikipedia/commons/4/4c/Wikisource-logo.svg' },
  wiktionary: { label: 'Wiktionary', icon: 'vocabulary', color: '#ac6600', logo: 'https://upload.wikimedia.org/wikipedia/commons/e/ec/Wiktionary-logo.svg' },
  wikibooks: { label: 'Wikibooks', icon: 'book', color: '#ac6600', logo: 'https://upload.wikimedia.org/wikipedia/commons/f/fa/Wikibooks-logo.svg' },
  wikiquote: { label: 'Wikiquote', icon: 'quote', color: '#006699', logo: 'https://upload.wikimedia.org/wikipedia/commons/f/fa/Wikiquote-logo.svg' },
  wikivoyage: { label: 'Wikivoyage', icon: 'map', color: '#339966', logo: 'https://upload.wikimedia.org/wikipedia/commons/d/dd/Wikivoyage-Logo-v3-icon.svg' },
  wikinews: { label: 'Wikinews', icon: 'news', color: '#990000', logo: 'https://upload.wikimedia.org/wikipedia/commons/2/24/Wikinews-logo.svg' },
  wikiversity: { label: 'Wikiversity', icon: 'school', color: '#006699', logo: 'https://upload.wikimedia.org/wikipedia/commons/0/0b/Wikiversity_logo_2017.svg' },
  wikimedia: { label: 'Wikimedia', icon: 'world', color: '#54595d', logo: 'https://upload.wikimedia.org/wikipedia/commons/8/81/Wikimedia-logo.svg' },
};

function projectKey(dbname = '') {
  if (dbname === 'commonswiki') return 'commons';
  if (dbname === 'wikidatawiki') return 'wikidata';
  for (const key of ['wikisource', 'wiktionary', 'wikibooks', 'wikiquote', 'wikivoyage', 'wikinews', 'wikiversity']) if (dbname.endsWith(key)) return key;
  if (/^(meta|species|mediawiki|incubator|outreach|foundation|wikifunctions|sources)wiki$/.test(dbname)) return 'wikimedia';
  return dbname.endsWith('wiki') ? 'wikipedia' : 'wikimedia';
}

// An event's project: the one all its wikis share, or Wikimedia when they differ.
function eventProject(c) {
  const dbs = c.wikis && c.wikis.length ? c.wikis.map((w) => w.wiki) : [c.primaryWiki];
  const keys = [...new Set(dbs.filter(Boolean).map(projectKey))];
  const key = keys.length === 1 ? keys[0] : 'wikimedia';
  return { key, ...PROJECTS[key] };
}

module.exports = { PROJECTS, projectKey, eventProject };
