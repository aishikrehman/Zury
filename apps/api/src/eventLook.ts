// How an event looks in lists and its header: its project's colour, icon and logo, the labels of its
// type and status, add-to-calendar links, and wiki names in the page's language.
import { prisma } from '@zury/db';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const PROJECTS: Record<string, { label: string; icon: string; color: string; logo: string }> = {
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

export function projectKey(dbname = ''): string {
  if (dbname === 'commonswiki') return 'commons';
  if (dbname === 'wikidatawiki') return 'wikidata';
  for (const key of ['wikisource', 'wiktionary', 'wikibooks', 'wikiquote', 'wikivoyage', 'wikinews', 'wikiversity']) if (dbname.endsWith(key)) return key;
  if (/^(meta|species|mediawiki|incubator|outreach|foundation|wikifunctions|sources)wiki$/.test(dbname)) return 'wikimedia';
  return dbname.endsWith('wiki') ? 'wikipedia' : 'wikimedia';
}

/** An event's project: the one all its wikis share, or Wikimedia when they differ. */
export function eventProject(c: { wikis?: Loose[] | null; primaryWiki?: string | null }) {
  const dbs = c.wikis && c.wikis.length ? c.wikis.map((w) => w.wiki) : [c.primaryWiki];
  const keys = [...new Set(dbs.filter(Boolean).map((d) => projectKey(d as string)))];
  const key = keys.length === 1 ? keys[0] : 'wikimedia';
  return { key, ...PROJECTS[key] };
}

export const CONTEST_TYPES: Record<string, string> = {
  photo: 'Photo contest',
  writing: 'Writing contest',
  data: 'Data/Lexeme event',
  audio: 'Audio edit-a-thon',
  editathon: 'Edit-a-thon',
  workshop: 'Workshop',
  training: 'Training',
  photowalk: 'Photowalk',
  proofread: 'Proofread-a-thon',
  glam: 'GLAM partnership',
  digitization: 'Scanning and digitization',
};

export const CONTEST_STATUSES: Record<string, { label: string; badge: string }> = {
  draft: { label: 'Draft', badge: 'secondary' },
  published: { label: 'Published', badge: 'info' },
  upcoming: { label: 'Upcoming', badge: 'info' },
  active: { label: 'Active', badge: 'success' },
  submission_closed: { label: 'Submission closed', badge: 'warning' },
  under_review: { label: 'Under review', badge: 'warning' },
  completed: { label: 'Completed', badge: 'dark' },
  archived: { label: 'Archived', badge: 'light' },
  paused: { label: 'Paused', badge: 'secondary' },
  cancelled: { label: 'Cancelled', badge: 'danger' },
};

const stamp = (d: unknown) => new Date(d as string).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
/** Add-to-calendar links (Google, Outlook) for an event with dates; site: this server's own address. */
export function calLinks(c: Loose, site: string): { google: string; outlook: string } | null {
  if (!c.startDate || !c.endDate) return null;
  const url = `${site}${c.path || ''}`;
  const q = (o: Record<string, string>) => Object.entries(o).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
  return {
    google: `https://calendar.google.com/calendar/render?${q({ action: 'TEMPLATE', text: c.title, dates: `${stamp(c.startDate)}/${stamp(c.endDate)}`, details: url })}`,
    outlook: `https://outlook.live.com/calendar/0/deeplink/compose?${q({ path: '/calendar/action/compose', rru: 'addevent', subject: c.title, startdt: new Date(c.startDate).toISOString(), enddt: new Date(c.endDate).toISOString(), body: url })}`,
  };
}

// The wikis' names from the stored site matrix, kept ten minutes.
let memo: { at: number; wikis: Map<string, { name: string; localName: string }> } | null = null;
async function wikiMap() {
  if (memo && Date.now() - memo.at < 10 * 60 * 1000) return memo.wikis;
  const rows = await prisma.wikiSite.findMany({ where: { private: false }, select: { dbname: true, name: true, localName: true } });
  memo = { at: Date.now(), wikis: new Map(rows.map((w) => [w.dbname, { name: w.name, localName: w.localName }])) };
  return memo.wikis;
}

/** wikiLocal(db): in the interface language, the English name in English, else the wiki's own name. */
export async function wikiLocalFor(lang: string): Promise<(db: string | null | undefined) => string> {
  const m = await wikiMap();
  return (db) => {
    if (!db) return '';
    const w = m.get(db);
    const name = w?.name || db;
    const localName = w?.localName && !(w.name || '').includes(w.localName) ? w.localName : '';
    return lang === 'en' ? name : localName || name;
  };
}
