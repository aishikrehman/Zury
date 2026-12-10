// The wiki registry (WikiSite, Language) kept fresh from Wikimedia's site matrix (action=sitematrix on Meta-Wiki),
// so new wikis can be chosen and closed ones are marked. Rows are only added or changed, never deleted (events,
// entries and namespaces point at them): a wiki gone from the matrix is marked closed.
// Run daily by the jobs (series/jobs.ts) and on demand from Administration › Database.
import { prisma } from '@zury/db';
import { wikiApi } from '@zury/core';

// English names of the project families, for names like "Spanish Wikisource".
const FAMILY_NAMES: Record<string, string> = {
  wiki: 'Wikipedia', wiktionary: 'Wiktionary', wikibooks: 'Wikibooks', wikinews: 'Wikinews', wikiquote: 'Wikiquote',
  wikisource: 'Wikisource', wikiversity: 'Wikiversity', wikivoyage: 'Wikivoyage', wikimedia: 'Wikimedia',
};

// Special wikis whose site matrix name is only "Wikipedia" or the like.
const SPECIAL_NAMES: Record<string, string> = {
  wikidatawiki: 'Wikidata', testwikidatawiki: 'Test Wikidata', labswiki: 'Wikitech', testwiki: 'Test Wikipedia',
  test2wiki: 'Test2 Wikipedia', nostalgiawiki: 'Nostalgia Wikipedia', wikimaniawiki: 'Wikimania',
};

interface Site { dbname: string; url: string; family: string; sitename: string; name: string; localName: string; lang: string | null; closed: boolean; private: boolean }
interface Lang { code: string; name: string; localName: string | null }
type Raw = { dbname?: string; url?: string; code?: string; sitename?: string; lang?: string; closed?: unknown; private?: unknown };

// formatversion=2 gives true; the old format gives "" for a set flag.
const flag = (s: Raw, k: 'closed' | 'private') => k in s && s[k] !== false;

// A special wiki's English name: a known name, else its own name when in Latin script and not generic,
// else "Wikimedia <host>".
function specialName(s: Raw): string {
  const db = String(s.dbname);
  if (SPECIAL_NAMES[db]) return SPECIAL_NAMES[db];
  const site = String(s.sitename || '');
  if (site && /^[\p{Script=Latin}\p{N}\p{P}\s]+$/u.test(site) && !['Wikimedia', 'Wikipedia'].includes(site)) return site;
  let host = db;
  try { host = new URL(String(s.url)).hostname.split('.')[0]; } catch { /* the dbname then */ }
  return `Wikimedia ${host.length <= 3 ? host.toUpperCase() : host.charAt(0).toUpperCase() + host.slice(1)}`;
}

// The language's name + the site's own name, unless the site's name already says the language.
const joinName = (lang: string, site: string) => (!lang ? site : site.toLowerCase().includes(lang.toLowerCase()) ? site : `${lang} ${site}`);

export function parseSitematrix(matrix: Record<string, unknown>): { sites: Site[]; languages: Lang[] } {
  const sites: Site[] = [];
  const languages: Lang[] = [];
  for (const [key, entry] of Object.entries(matrix || {})) {
    if (key === 'count' || !entry) continue;
    if (key === 'specials') {
      for (const s of entry as Raw[]) {
        if (!s.dbname || !s.url) continue;
        sites.push({ dbname: s.dbname, url: s.url, family: String(s.code || ''), sitename: String(s.sitename || ''), name: specialName(s), localName: SPECIAL_NAMES[s.dbname] ? '' : String(s.sitename || ''), lang: s.lang || null, closed: flag(s, 'closed'), private: flag(s, 'private') });
      }
      continue;
    }
    // In the site matrix "localname" is the English name and "name" the language's own.
    const e = entry as { code?: string; name?: string; localname?: string; site?: Raw[] };
    if (!e.code) continue;
    const english = e.localname || e.name || e.code;
    languages.push({ code: e.code, name: english, localName: e.name || null });
    for (const s of e.site || []) {
      if (!s.dbname || !s.url) continue;
      const family = String(s.code || '');
      const sitename = String(s.sitename || '');
      sites.push({ dbname: s.dbname, url: s.url, family, sitename, name: `${english} ${FAMILY_NAMES[family] || sitename}`, localName: joinName(e.name || '', sitename), lang: e.code, closed: flag(s, 'closed'), private: flag(s, 'private') });
    }
  }
  return { sites, languages };
}

export interface RefreshResult { wikis: number; added: number; changed: number; closed: number; languages: number; at: string }
interface State { running: boolean; last: RefreshResult | null; error: string | null; finishedAt: string | null }
const state: State = { running: false, last: null, error: null, finishedAt: null };

const FIELDS = ['url', 'family', 'sitename', 'name', 'localName', 'lang', 'closed', 'private'] as const;
const chunks = <T>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function run(): Promise<RefreshResult> {
  const data = await wikiApi.get('metawiki', { action: 'sitematrix', smsiteprop: 'dbname|url|sitename|code|lang', smlangprop: 'code|name|localname|site' });
  const { sites, languages } = parseSitematrix((data && data.sitematrix) || {});
  // A short or broken answer must not mark every wiki closed.
  if (sites.length < 100) throw new Error(`The site matrix listed only ${sites.length} wikis.`);
  const now = new Date();
  const existing = new Map((await prisma.wikiSite.findMany()).map((w) => [w.dbname, w]));
  let added = 0; let changed = 0;
  for (const s of sites) {
    const old = existing.get(s.dbname);
    if (!old) {
      await prisma.wikiSite.create({ data: { ...s, fetchedAt: now } });
      added += 1;
      continue;
    }
    const diff = Object.fromEntries(FIELDS.filter((k) => old[k] !== s[k]).map((k) => [k, s[k]]));
    if (Object.keys(diff).length) { await prisma.wikiSite.update({ where: { dbname: s.dbname }, data: diff }); changed += 1; }
  }
  for (const part of chunks(sites.map((s) => s.dbname), 500)) await prisma.wikiSite.updateMany({ where: { dbname: { in: part } }, data: { fetchedAt: now } });
  // Gone from the matrix (deleted or moved): kept, since other rows may point at it, but no longer open.
  const listed = new Set(sites.map((s) => s.dbname));
  const gone = [...existing.values()].filter((w) => !listed.has(w.dbname) && !w.closed).map((w) => w.dbname);
  for (const part of chunks(gone, 500)) await prisma.wikiSite.updateMany({ where: { dbname: { in: part } }, data: { closed: true } });
  const known = new Map((await prisma.language.findMany()).map((l) => [l.code, l]));
  for (const l of languages) {
    const old = known.get(l.code);
    if (!old) await prisma.language.create({ data: { ...l, fetchedAt: now } });
    else if (old.name !== l.name || old.localName !== l.localName) await prisma.language.update({ where: { code: l.code }, data: { name: l.name, localName: l.localName, fetchedAt: now } });
  }
  return { wikis: sites.length, added, changed, closed: gone.length, languages: languages.length, at: now.toISOString() };
}

/** Reads the site matrix and brings the registry up to date; one run at a time (a second call waits for it). */
let current: Promise<RefreshResult> | null = null;
export function refresh(): Promise<RefreshResult> {
  if (current) return current;
  state.running = true;
  current = run()
    .then((r) => { state.last = r; state.error = null; return r; })
    .catch((err) => { state.error = (err as Error).message; throw err; })
    .finally(() => { state.running = false; state.finishedAt = new Date().toISOString(); current = null; });
  return current;
}

/** Starts a refresh in the background: false when one is already running. */
export function refreshInBackground(): boolean {
  if (current) return false;
  refresh().catch((err) => console.error('Wiki list refresh failed:', (err as Error).message));
  return true;
}

/** For the admin page: how many wikis are known, when the list was last read, and whether it is being read now. */
export async function catalogStatus() {
  const [count, newest] = await Promise.all([
    prisma.wikiSite.count(),
    prisma.wikiSite.findFirst({ orderBy: { fetchedAt: 'desc' }, select: { fetchedAt: true } }),
  ]);
  return { count, fetchedAt: newest ? newest.fetchedAt.toISOString() : null, running: state.running, last: state.last, error: state.error };
}
