// The searchable pickers of the organizer forms (event settings, assignments): wikis by language,
// namespaces, languages, Wikimedia accounts, organizing communities and series, at the addresses (/api/users…) and under
// /api/org-lookup/…. (/api/address is series.ts's.) Read-only: namespaces are kept in memory, not written back.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { wikiApi, permission, organizers } from '@zury/core';
import type { Loose } from '@zury/core';
import { requireAuth } from '../../auth';
import * as events from '../../lib/event-org/events';
import { progressOf } from '../../lib/event-org/progress';

const FAMILY_NAMES: Record<string, string> = {
  wiki: 'Wikipedia', wiktionary: 'Wiktionary', wikibooks: 'Wikibooks', wikinews: 'Wikinews', wikiquote: 'Wikiquote',
  wikisource: 'Wikisource', wikiversity: 'Wikiversity', wikivoyage: 'Wikivoyage', wikimedia: 'Wikimedia',
};
const LANGUAGE_FAMILIES = Object.keys(FAMILY_NAMES).filter((f) => f !== 'wikimedia');
const FIRST = ['commonswiki', 'wikidatawiki', 'metawiki', 'specieswiki', 'mediawikiwiki', 'wikifunctionswiki', 'incubatorwiki', 'sourceswiki'];
const MULTI_KEEP = [...FIRST, 'outreachwiki'];
// Wikis an event can be held on: no chapter, test, fundraising or login wikis.
const eventWiki = (w: { value: string }) => !/wikimedia$|^test|^(donate|thankyou|nostalgia|login|vote|labs|foundation|wikimania|abstract)wiki$|^beta/.test(w.value);
const LANGUAGE_ALIASES: Record<string, string> = { bengali: 'bn', farsi: 'fa', persian: 'fa', burmese: 'my', myanmar: 'my', oriya: 'or', panjabi: 'pa', sinhalese: 'si', castilian: 'es', filipino: 'tl', chinese: 'zh', mandarin: 'zh', hebrew: 'he', bahasa: 'id', malay: 'ms', assamese: 'as', nepalese: 'ne' };
const q = (v: unknown) => (typeof v === 'string' ? v.slice(0, 100) : '');

const nsKept = new Map<string, { at: number; rows: { id: number; name: string; content: boolean }[] }>();
const NAMESPACE_MAX_AGE_MS = 30 * 24 * 3600 * 1000;
async function namespacesFor(dbname: string) {
  const site = await prisma.wikiSite.findUnique({ where: { dbname }, include: { namespaces: { orderBy: { id: 'asc' } } } });
  if (!site || site.private) return [];
  if (site.namespaces.length && Date.now() - new Date(site.namespaces[0].fetchedAt).getTime() < NAMESPACE_MAX_AGE_MS) return site.namespaces;
  const hit = nsKept.get(dbname);
  if (hit && Date.now() - hit.at < NAMESPACE_MAX_AGE_MS) return hit.rows;
  const data: Loose = await wikiApi.get(dbname, { action: 'query', meta: 'siteinfo', siprop: 'namespaces' });
  const rows = (Object.values(data.query?.namespaces || {}) as Loose[])
    .filter((n) => Number.isInteger(n.id) && n.id >= 0)
    .map((n) => ({ id: n.id as number, name: (n.name as string) || '(Main)', content: Boolean(n.content) }))
    .sort((a, b) => a.id - b.id);
  nsKept.set(dbname, { at: Date.now(), rows });
  return rows;
}

type Req = FastifyRequest<{ Params: Loose; Querystring: Loose }>;
type Handler = (req: Req, reply: FastifyReply) => Promise<unknown>;

export default async function orgLookupRoutes(app: FastifyInstance) {
  // Each lookup answers at its own address (/api/users…) and under /api/org-lookup/… (the event forms').
  const both = (path: string, handler: Handler) => {
    app.get<{ Params: Loose; Querystring: Loose }>(`/org-lookup${path}`, handler);
    app.get<{ Params: Loose; Querystring: Loose }>(path, handler);
  };

  // Projects (Wikipedia, Wiktionary…) with their number of wikis; "special" for Commons, Wikidata and the like.
  both('/projects', async () => {
    const rows = await prisma.wikiSite.groupBy({ by: ['family'], where: { private: false, closed: false }, _count: { _all: true } });
    const special = rows.filter((r) => !LANGUAGE_FAMILIES.includes(r.family)).reduce((n, r) => n + r._count._all, 0);
    return [
      ...rows.filter((r) => LANGUAGE_FAMILIES.includes(r.family))
        .sort((a, b) => LANGUAGE_FAMILIES.indexOf(a.family) - LANGUAGE_FAMILIES.indexOf(b.family))
        .map((r) => ({ value: r.family, text: FAMILY_NAMES[r.family], count: r._count._all })),
      ...(special ? [{ value: 'special', text: 'Commons, Wikidata and other wikis', count: special }] : []),
    ];
  });

  // Wikis by name, or a project's wikis listed by language ("Bangla · বাংলা"); ?db=bnwiki answers its project.
  both('/wikis', async (req) => {
    if (typeof req.query.db === 'string') {
      const w = await prisma.wikiSite.findUnique({ where: { dbname: req.query.db.slice(0, 64) }, select: { family: true } });
      return { project: !w ? null : LANGUAGE_FAMILIES.includes(w.family) ? w.family : 'special' };
    }
    const family = typeof req.query.project === 'string' ? req.query.project.slice(0, 30) : '';
    const raw = q(req.query.q).trim();
    const term = raw.toLowerCase();
    const byFamily = !family ? {} : family === 'special' ? { family: { notIn: LANGUAGE_FAMILIES } } : { family };
    const wikis = await prisma.wikiSite.findMany({
      where: {
        private: false, closed: false, ...byFamily,
        ...(term && { OR: [{ dbname: { contains: term } }, { url: { contains: term } }, { sitename: { contains: raw } }, { name: { contains: raw } }, { localName: { contains: raw } }, { lang: term }] }),
      },
      orderBy: family && family !== 'special' ? [{ name: 'asc' }] : [{ dbname: 'asc' }],
      take: family ? 400 : 20,
      select: { dbname: true, url: true, sitename: true, name: true, localName: true, lang: true, family: true },
    });
    if (family === 'special') {
      const rank = (db: string) => (FIRST.includes(db) ? FIRST.indexOf(db) : FIRST.length);
      wikis.sort((a, b) => rank(a.dbname) - rank(b.dbname) || (a.name || '').localeCompare(b.name || ''));
    }
    const byLang = family && family !== 'special'
      ? new Map((await prisma.language.findMany({ where: { code: { in: [...new Set(wikis.map((w) => w.lang).filter(Boolean))] as string[] } } })).map((l) => [l.code, l]))
      : new Map<string, { name: string; localName: string | null }>();
    return wikis.map((w) => {
      const l = w.lang ? byLang.get(w.lang) : undefined;
      const lang = l ? { name: l.name || w.lang, localName: l.localName && l.localName !== l.name ? l.localName : '' } : null;
      return {
        value: w.dbname,
        // Within a project, the language is what tells wikis apart.
        text: lang ? lang.name : w.name || w.dbname,
        localName: lang ? lang.localName : w.localName && !(w.name || '').includes(w.localName) ? w.localName : '',
        name: w.name, url: w.url, lang: w.lang,
      };
    });
  });

  // How far a Fountain or Feather import is: { done, total }, or null when none is running.
  both('/feather-progress', async (req) => progressOf('feather', String(req.query.code || '').trim()));
  both('/fountain-progress', async (req) => progressOf('fountain', String(req.query.code || '').trim()));

  // Wiki picker, step 1: languages with wikis (and "special" for Commons, Wikidata…).
  both('/wiki-languages', async () => {
    const rows = await prisma.wikiSite.groupBy({ by: ['lang', 'family'], where: { private: false, closed: false }, _count: { _all: true } });
    const counts = new Map<string, number>();
    let special = 0;
    for (const r of rows) {
      if (LANGUAGE_FAMILIES.includes(r.family) && r.lang) counts.set(r.lang, (counts.get(r.lang) || 0) + r._count._all);
      else special += r._count._all;
    }
    const langs = await prisma.language.findMany({ where: { code: { in: [...counts.keys()] } } });
    return [
      ...(special ? [{ value: 'special', text: 'Commons, Wikidata and other wikis', localName: '', count: special }] : []),
      ...langs.map((l) => ({ value: l.code, text: l.name, localName: l.localName && l.localName !== l.name ? l.localName : '', count: counts.get(l.code) })).sort((a, b) => a.text.localeCompare(b.text)),
    ];
  });

  // Step 2: that language's wikis ("Wikisource · উইকিসংকলন").
  both('/wiki-languages/:code', async (req) => {
    const code = req.params.code.slice(0, 30);
    const where = code === 'special' ? { family: { notIn: LANGUAGE_FAMILIES } } : { lang: code, family: { in: LANGUAGE_FAMILIES } };
    const rows = await prisma.wikiSite.findMany({ where: { private: false, closed: false, ...where }, select: { dbname: true, family: true, sitename: true, name: true, localName: true, url: true } });
    let list: { value: string; text: string; localName: string; url: string }[];
    if (code === 'special') {
      const rank = (db: string) => (FIRST.includes(db) ? FIRST.indexOf(db) : FIRST.length);
      list = rows.sort((a, b) => rank(a.dbname) - rank(b.dbname) || (a.name || '').localeCompare(b.name || ''))
        .map((w) => ({ value: w.dbname, text: w.name || w.dbname, localName: w.localName && !(w.name || '').includes(w.localName) ? w.localName : '', url: w.url }));
    } else {
      list = rows.sort((a, b) => LANGUAGE_FAMILIES.indexOf(a.family) - LANGUAGE_FAMILIES.indexOf(b.family))
        .map((w) => { const project = FAMILY_NAMES[w.family]; return { value: w.dbname, text: project, localName: w.sitename && w.sitename !== project ? w.sitename : '', url: w.url }; });
    }
    list = list.filter(eventWiki);
    return code === 'special' ? list.filter((w) => MULTI_KEEP.includes(w.value)) : list;
  });

  // Which language group a wiki is in, for pre-filled forms.
  both('/wiki-of', async (req) => {
    const w = await prisma.wikiSite.findUnique({ where: { dbname: String(req.query.db || '').slice(0, 64) }, select: { family: true, lang: true } });
    return { language: !w ? null : LANGUAGE_FAMILIES.includes(w.family) && w.lang ? w.lang : 'special' };
  });

  both('/wikis/:dbname/namespaces', async (req, reply) => {
    try {
      const rows = await namespacesFor(req.params.dbname.slice(0, 64));
      return rows.filter((n) => n.id >= 0 && n.id % 2 === 0).map((n) => ({ value: n.id, text: `${n.id} · ${n.name}`, content: n.content }));
    } catch (err) {
      return reply.code(502).send({ error: (err as Error).message });
    }
  });

  both('/languages', async (req) => {
    const term = q(req.query.q).trim();
    const lower = term.toLowerCase();
    const aliased = lower.length >= 3 ? Object.entries(LANGUAGE_ALIASES).filter(([name]) => name.startsWith(lower)).map(([, code]) => code) : [];
    const rows = await prisma.language.findMany({
      where: term ? { OR: [{ code: { startsWith: lower } }, { name: { contains: term } }, { localName: { contains: term } }, ...(aliased.length ? [{ code: { in: aliased } }] : [])] } : {},
      orderBy: { code: 'asc' },
      take: 25,
    });
    rows.sort((a, b) => Number(b.code === lower) - Number(a.code === lower));
    return rows.map((l) => ({ value: l.code, text: l.localName && l.localName !== l.name ? `${l.name} · ${l.localName}` : l.name, local: l.localName || l.name, code: l.code }));
  });

  // Global Wikimedia accounts starting with the typed text.
  both('/users', async (req, reply) => {
    await requireAuth(req, reply);
    const term = q(req.query.q).replace(/_/g, ' ').trim();
    if (term.length < 2) return [];
    const prefix = term.charAt(0).toUpperCase() + term.slice(1);
    try {
      const data: Loose = await wikiApi.get('metawiki', { action: 'query', list: 'globalallusers', agufrom: prefix, aguprefix: prefix, agulimit: '10' });
      return ((data.query?.globalallusers || []) as Loose[]).map((u) => ({ value: u.name, text: u.name }));
    } catch {
      return [];
    }
  });

  // Organizing communities: ones used by earlier events, and Wikimedia affiliates with their own wiki.
  both('/communities', async (req) => {
    const term = q(req.query.q).trim();
    const [used, affiliates] = await Promise.all([
      prisma.contest.findMany({ where: { organizingCommunity: term ? { contains: term } : { not: '' }, deletedAt: null, visibility: 'public', status: { not: 'draft' } }, distinct: ['organizingCommunity'], select: { organizingCommunity: true }, take: 30 }),
      prisma.wikiSite.findMany({ where: { dbname: { endsWith: 'wikimedia' }, private: false, closed: false, ...(term && { OR: [{ name: { contains: term } }, { localName: { contains: term } }] }) }, select: { name: true, localName: true }, take: 30 }),
    ]);
    const names = new Map<string, Loose>();
    for (const u of used) if (u.organizingCommunity) names.set(u.organizingCommunity, { value: u.organizingCommunity, text: u.organizingCommunity });
    for (const a of affiliates) if (a.name && !names.has(a.name)) names.set(a.name, { value: a.name, text: a.name, localName: a.localName && a.localName !== a.name ? a.localName : '' });
    return [...names.values()].sort((x, y) => x.text.localeCompare(y.text));
  });

  // "Part of": series with their editions, so the form can suggest the next one and link the previous one.
  both('/series', async (req) => {
    const term = q(req.query.q).trim();
    const rows = await prisma.eventSeries.findMany({
      orderBy: { title: 'asc' },
      take: 30,
      where: { deletedAt: null, ...(term ? { OR: [{ slug: { contains: term.toLowerCase() } }, { title: { contains: term } }] } : {}) },
      include: { editionRecords: { where: { deletedAt: null }, orderBy: [{ year: 'desc' }, { slug: 'desc' }], take: 30, select: { slug: true, title: true, organizingCommunity: true, events: { where: { deletedAt: null }, select: { id: true }, take: 1 } } } },
    });
    // Private and draft series only for those who run them.
    const who: events.Who = { user: req.user as Loose | null, permissions: permission.globalPermissions(req.subject) };
    const open = (r: Loose) => r.visibility === 'public' && r.status !== 'draft';
    const ok = await Promise.all(rows.map((r) => (open(r) ? true : events.canRunSeries(who, r.id))));
    const groups = (text: string | null) => organizers.entriesOf(text || '').filter((e) => e.role === 'organizer').map((e) => e.name);
    return rows.filter((_r, i) => ok[i]).map((r) => ({
      value: r.slug, text: r.title, latest: r.editionRecords[0]?.slug || null, groups: groups(r.organizingCommunity), editions: r.editionRecords.map((e) => e.slug),
      editionList: r.editionRecords.map((e) => ({ slug: e.slug, title: e.title, taken: e.events.length > 0, groups: groups(e.organizingCommunity) })),
    }));
  });
}
