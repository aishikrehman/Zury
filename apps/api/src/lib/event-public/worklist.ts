// An event's list: the monuments, places or articles it asks people to cover. Organizers give a Wikidata query, or Wikidata items or article titles
// one per line; items from Wikidata bring their name, place, article on the event's wiki, Commons category and
// picture. The list page shows which are covered by the event's entries, on a map and in a table.
import { prisma } from '@zury/db';
import { wikiApi, audit, config } from '@zury/core';
import type { EventContext } from '../../event';
import type { Loose } from './common';
import { json } from './common';
import { hostOf } from './front';

const MAX = 3000;

export class WorklistError extends Error {
  status = 400;
  constructor(message: string) { super(message); this.name = 'WorklistError'; }
}

export function read(settings: Loose | null | undefined) {
  const w = json(settings && settings.worklist);
  return { text: String(w.text || ''), items: (Array.isArray(w.items) ? w.items : []) as Loose[], at: (w.at || null) as string | null, error: String(w.error || '') };
}

const isQuery = (text: string) => /\bSELECT\b/i.test(text);

async function sparql(query: string): Promise<string[]> {
  const r = await fetch('https://query.wikidata.org/sparql', { method: 'POST', headers: { 'User-Agent': config.userAgent, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ query }), signal: AbortSignal.timeout(60000) }).catch(() => null);
  if (!r || !r.ok) throw new WorklistError(r ? `Wikidata did not run the query (${r.status}).` : 'Wikidata could not be reached.');
  const j = (await r.json().catch(() => null)) as Loose | null;
  const rows: Loose[] = (j && j.results && j.results.bindings) || [];
  const ids: string[] = [];
  for (const row of rows) {
    const v = Object.values(row).find((x: Loose) => x && x.type === 'uri' && /\/entity\/Q\d+$/.test(x.value)) as Loose | undefined;
    const q = v && (v.value.match(/Q\d+$/) as RegExpMatchArray)[0];
    if (q && !ids.includes(q)) ids.push(q);
  }
  if (!ids.length) throw new WorklistError('The query found no Wikidata items.');
  return ids.slice(0, MAX);
}

const claim = (e: Loose, p: string) => { const c = e.claims && e.claims[p] && e.claims[p][0]; return c && c.mainsnak && c.mainsnak.datavalue ? c.mainsnak.datavalue.value : null; };

// Wikidata items → list items, in the event's language (English when it has no label there).
async function fromItems(ids: string[], { lang, wiki }: { lang: string; wiki: string }) {
  const out: Loose[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const d = (await wikiApi.get('wikidatawiki', { action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props: 'labels|sitelinks|claims', languages: [lang, 'en'].filter(Boolean).join('|') })) as Loose;
    for (const id of ids.slice(i, i + 50)) {
      const e = d && d.entities && d.entities[id];
      if (!e || e.missing !== undefined) continue;
      const label = (e.labels && (e.labels[lang] || e.labels.en)) || null;
      const coord = claim(e, 'P625');
      const link = e.sitelinks && e.sitelinks[wiki];
      out.push({
        id,
        name: label ? label.value : id,
        lat: coord ? Math.round(coord.latitude * 1e5) / 1e5 : null,
        lon: coord ? Math.round(coord.longitude * 1e5) / 1e5 : null,
        article: link ? link.title : '',
        cat: claim(e, 'P373') || '',
        image: claim(e, 'P18') || '',
      });
    }
  }
  return out;
}

// The text an organizer gave → the list.
async function resolve(contest: Loose, text: string) {
  const lang = contest.language || 'en';
  const wiki = contest.primaryWiki;
  if (isQuery(text)) return fromItems(await sparql(text), { lang, wiki });
  const lines = [...new Set(text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean))].slice(0, MAX);
  const ids = lines.map((l) => (l.match(/^(?:.*\/)?(Q\d+)$/) || [])[1]).filter(Boolean);
  const byId = new Map((ids.length ? await fromItems(ids, { lang, wiki }) : []).map((x) => [x.id, x]));
  return lines.map((l) => {
    const q = (l.match(/^(?:.*\/)?(Q\d+)$/) || [])[1];
    if (q) return byId.get(q) || null;
    const title = l.replace(/^\[\[|\]\]$/g, '').replace(/_/g, ' ').trim();
    return { id: '', name: title, lat: null, lon: null, article: wiki === 'commonswiki' ? '' : title, cat: wiki === 'commonswiki' ? title.replace(/^Category:/i, '') : '', image: '' };
  }).filter(Boolean) as Loose[];
}

export async function save({ actor, contest, text }: { actor: Loose; contest: Loose; text: unknown }) {
  const clean = String(text || '').trim().slice(0, 100000);
  let items: Loose[] = [];
  let error = '';
  if (clean) {
    try { items = await resolve(contest, clean); } catch (err) { if (!(err instanceof WorklistError)) throw err; error = err.message; items = read(await prisma.contestSettings.findUnique({ where: { contestId: contest.id } })).items; }
  }
  const data = JSON.stringify({ n: items.length, text: clean, items, at: new Date().toISOString(), error });
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { worklist: data } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'list.saved', entityType: 'Contest', entityId: contest.id, details: { items: items.length, error } }).catch(() => null);
  return { items: items.length, error };
}

const norm = (s: unknown) => String(s || '').replace(/^(Category|File):/i, '').replace(/_/g, ' ').trim().toLowerCase();

// Each item with the event's entries that cover it: an article by its title, a photo by the item's Commons category.
async function progress(contest: Loose, items: Loose[]) {
  const subs = await prisma.submission.findMany({ where: { contestId: contest.id, status: { notIn: ['withdrawn', 'rejected', 'disqualified'] } }, select: { id: true, title: true, status: true, metadata: true } });
  const byTitle = new Map<string, Loose>();
  const byCat = new Map<string, Loose[]>();
  for (const s of subs) {
    byTitle.set(norm(s.title), s);
    const cats: unknown[] = json(s.metadata).categories || [];
    for (const c of Array.isArray(cats) ? cats : []) { const k = norm(c); if (!byCat.has(k)) byCat.set(k, []); byCat.get(k)!.push(s); }
  }
  return items.map((it) => {
    const entries: Loose[] = [];
    if (it.article && byTitle.has(norm(it.article))) entries.push(byTitle.get(norm(it.article))!);
    if (it.cat) for (const s of byCat.get(norm(it.cat)) || []) if (!entries.includes(s)) entries.push(s);
    return { ...it, entries: entries.map((s) => ({ id: s.id, title: s.title, status: s.status })) };
  });
}

export const canEditList = (c: EventContext) => c.permissions.has('manageEvent') && !c.wikiScope;

/** The list page's data. null: nothing to show. */
export async function listModel(c: EventContext, user: Loose | null): Promise<Loose | null> {
  const w = read(c.baseSettings || c.eventSettings);
  const canEdit = canEditList(c);
  if (!w.items.length && !canEdit) return null;
  const items = await progress(c.contest, w.items);
  const tc = json(c.settings.typeConfig);
  return {
    items,
    canEdit,
    edit: canEdit ? { text: w.text, at: w.at, error: w.error } : null,
    photos: ['photo', 'photowalk'].includes(c.contest.type),
    host: hostOf(c.contest.primaryWiki),
    eventCat: String(tc.requiredCategory || '').trim(),
    uploadCampaign: String(tc.uploadCampaign || ''),
    canSubmit: !!user && c.contest.status === 'active',
  };
}
