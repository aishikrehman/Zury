import { prisma } from '@zury/db';
import { assignment, audit, lifecycle, eventContext, organizers, review } from '@zury/core';
import type { Loose } from '@zury/core';
import { defaultSettings, type Parsed, type Catalog } from './form';
import * as inherit from './inherit';

type Db = Loose;

export class EventError extends Error {
  status = 400;
  constructor(message: string, public field?: string) { super(message); }
}

const SPECIAL_CODES: Record<string, string> = { commonswiki: 'commons', wikidatawiki: 'wikidata', metawiki: 'meta', specieswiki: 'species', mediawikiwiki: 'mediawiki' };
export async function defaultCode(dbname: string, client: Db = prisma): Promise<string> {
  if (SPECIAL_CODES[dbname]) return SPECIAL_CODES[dbname];
  const site = await client.wikiSite.findUnique({ where: { dbname }, select: { family: true, lang: true } });
  if (site?.lang && site.family === 'wiki') return site.lang;
  if (site?.lang) return `${site.lang}-${site.family}`;
  const m = /^([a-z_]+?)wiki$/.exec(dbname);
  return m ? m[1].replace(/_/g, '-') : dbname;
}

export async function pathFor(slug: string, { seriesId = null, editionId = null }: { seriesId?: number | null; editionId?: number | null } = {}, client: Db = prisma): Promise<string | null> {
  if (editionId) {
    const e = await client.edition.findUnique({ where: { id: editionId }, select: { slug: true, series: { select: { slug: true } } } });
    return e ? `/${e.series.slug}/${e.slug}/${slug}` : null;
  }
  if (seriesId) {
    const s = await client.eventSeries.findUnique({ where: { id: seriesId }, select: { slug: true } });
    return s ? `/${s.slug}/${slug}` : null;
  }
  return `/${slug}`;
}

export async function slugFree(slug: string, parent: Loose, { excludeId = null }: { excludeId?: number | null } = {}, client: Db = prisma): Promise<boolean> {
  if (!parent.seriesId && !parent.editionId) {
    if (eventContext.RESERVED.has(slug) || eventContext.EVENTS_RESERVED.has(slug)) return false;
    if (await client.eventSeries.findUnique({ where: { slug }, select: { id: true } })) return false;
  }
  if (parent.seriesId && !parent.editionId && eventContext.SERIES_RESERVED.has(slug)) return false;
  const path = await pathFor(slug, parent, client);
  const taken = await client.contest.findFirst({ where: { path, ...(excludeId && { NOT: { id: excludeId } }) }, select: { id: true } });
  if (taken) return false;
  if (parent.seriesId) {
    const entry = await client.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId: parent.seriesId, slug } } });
    if (entry && entry.contestId !== excludeId) return false;
  }
  return true;
}

export async function syncPath(contestId: number, client: Db = prisma): Promise<string | null> {
  const c = await client.contest.findUnique({ where: { id: contestId }, select: { id: true, slug: true, type: true, seriesId: true, editionId: true, deletedAt: true } });
  if (!c) return null;
  await client.seriesSlug.deleteMany({ where: { contestId: c.id, ...(c.seriesId && !c.deletedAt && { NOT: { seriesId: c.seriesId, slug: c.slug } }) } });
  const path = c.deletedAt ? null : await pathFor(c.slug, c, client);
  await client.contest.update({ where: { id: c.id }, data: { path } });
  if (c.seriesId && !c.deletedAt) {
    await client.seriesSlug.upsert({ where: { seriesId_slug: { seriesId: c.seriesId, slug: c.slug } }, update: {}, create: { seriesId: c.seriesId, slug: c.slug, contestId: c.id } });
  }
  return path;
}

async function findOrCreateEdition(seriesId: number, slug: string, { title }: { title?: string } = {}, client: Db = prisma): Promise<Loose | null> {
  const found = await client.edition.findUnique({ where: { seriesId_slug: { seriesId, slug } } });
  if (found && !found.deletedAt) return found;
  if (found) await client.edition.update({ where: { id: found.id }, data: { originalSlug: found.originalSlug || found.slug, slug: `~${found.id}-${found.slug}`.slice(0, 190) } });
  const clash = await client.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId, slug } } });
  if (clash) return null;
  const edition = await client.edition.create({ data: { seriesId, slug, identifier: slug, title: title || slug, year: /^\d{4}$/.test(slug) ? Number(slug) : null } });
  await client.seriesSlug.create({ data: { seriesId, slug, editionId: edition.id } });
  return edition;
}

async function uniqueSlug(tx: Db, slug: string, { auto, excludeId, parent = {} }: { auto: boolean; excludeId?: number; parent?: Loose }): Promise<string> {
  if (await slugFree(slug, parent, { excludeId }, tx)) return slug;
  if (!auto) throw new EventError('This slug is already used here.', 'slug');
  for (let i = 2; i < 100; i++) {
    const candidate = `${slug.slice(0, 76)}-${i}`;
    if (await slugFree(candidate, parent, { excludeId }, tx)) return candidate;
  }
  throw new EventError('Could not find a free slug; please choose one.', 'slug');
}

async function seriesFields(tx: Db, series: Parsed['series'], title: string, actorId: number | null, selfId: number | null, type: string | null): Promise<{ seriesId: number | null; editionId: number | null }> {
  if (!series) return { seriesId: null, editionId: null };
  let row = await tx.eventSeries.findUnique({ where: { slug: series.slug } });
  if (!row) {
    row = await tx.eventSeries.create({ data: { slug: series.slug, title: series.title || title.replace(/\s*(19|20)\d\d\s*/g, ' ').trim() || title } });
    if (actorId) await tx.scopeRole.create({ data: { userId: actorId, role: 'organizer', seriesId: row.id, assignedById: actorId } });
  }
  if (!series.edition) return { seriesId: row.id, editionId: null };
  const existed = await tx.edition.findUnique({ where: { seriesId_slug: { seriesId: row.id, slug: series.edition } } });
  if (!existed) throw new EventError('Choose one of the series’ editions, or none. New editions are made on the series page.', 'edition');
  const edition = await findOrCreateEdition(row.id, series.edition, { title }, tx as never);
  if (!edition) throw new EventError(`/${series.slug}/${series.edition} is already the address of an event of this series.`, 'edition');
  return { seriesId: null, editionId: edition.id };
}

async function editionSlug(tx: Db, parent: Loose, wiki: string, excludeId: number | null = null): Promise<string> {
  const code = await defaultCode(wiki, tx);
  if (!(await slugFree(code, parent, { excludeId }, tx))) throw new EventError(`This edition already has an event for ${code}. Open that one, or choose another wiki.`, 'primaryWiki');
  return code;
}

export const IMPORTED = { juryReviewEnabled: true, allowJuryParticipation: true, allowOrganizerParticipation: true, wordCountEnabled: true };

export async function createEvent({ actorId, type, contest, settings = {}, series = null, autoSlug = true }: { actorId: number; type: string; contest: Loose; settings?: Loose; series?: Parsed['series']; autoSlug?: boolean }): Promise<Loose> {
  return prisma.$transaction(async (tx: Db) => {
    const parent = await seriesFields(tx, series, contest.title, actorId, null, type);
    const slug = parent.editionId ? await editionSlug(tx, parent, contest.primaryWiki) : await uniqueSlug(tx, contest.slug, { auto: autoSlug, parent });
    const created = await tx.contest.create({
      data: {
        ...contest,
        ...(eventContext.hiddenMode(settings) && { resultsPublishedAt: null }),
        ...parent,
        slug,
        type,
        status: 'draft',
        createdById: actorId,
        settings: { create: { ...defaultSettings(type), ...settings } },
        memberships: { create: { userId: actorId, role: 'organizer', assignedById: actorId } },
        wikis: { create: { wiki: contest.primaryWiki, code: await defaultCode(contest.primaryWiki, tx) } },
      },
    });
    await audit.record({ actorId, contestId: created.id, action: 'contest.created', entityType: 'Contest', entityId: created.id, details: { title: created.title, type } }, tx as never);
    await syncPath(created.id, tx);
    await inherit.applyToEvent(created.id, { actorId, fresh: true }, tx as never);
    return created;
  }, { timeout: 20000 });
}

function changedKeys(before: Loose, after: Loose): string[] {
  return Object.keys(after).filter((k) => {
    const a = before?.[k];
    const b = after[k];
    return a instanceof Date || b instanceof Date ? a?.getTime?.() !== b?.getTime?.() : a !== b;
  });
}

export async function update({ actorId, contest, settings, parsed, autoSlug }: { actorId: number; contest: Loose; settings: Loose; parsed: Parsed; autoSlug: boolean }): Promise<Loose> {
  const same = (a: unknown, b: unknown) => !!(a && b && new Date(a as string).getTime() === new Date(b as string).getTime());
  for (const k of parsed.unsent || []) { delete parsed.contest[k]; delete parsed.settings[k]; }
  const c = parsed.contest;
  if (c.startDate && same(contest.submissionOpensAt, contest.startDate) && same(c.submissionOpensAt, contest.startDate)) c.submissionOpensAt = c.startDate;
  if (c.endDate && same(contest.submissionDeadline, contest.endDate) && same(c.submissionDeadline, contest.endDate)) c.submissionDeadline = c.endDate;
  if (settings.wordCountEnabled && parsed.settings.wordCountEnabled === false && await prisma.contestWiki.count({ where: { contestId: contest.id, OR: [{ fountainCode: { not: '' } }, { featherCode: { not: '' } }] } })) parsed.settings.wordCountEnabled = true;
  parsed.lockedRefused = await inherit.guardUpdate(contest, settings, parsed.settings, parsed.contest);
  if (settings.reviewAssignment === 'fixed' && parsed.settings.reviewAssignment === 'equal') { parsed.settings.reviewAssignment = 'fixed'; parsed.settings.assignPerJuror = settings.assignPerJuror; }
  const auto = (m: unknown) => ['equal', 'fixed'].includes(String(m));
  const nowOpen = parsed.settings && parsed.settings.reviewAssignment === 'open' && settings.reviewAssignment !== 'open';
  const nowAuto = parsed.settings && auto(parsed.settings.reviewAssignment) && !auto(settings.reviewAssignment);
  const saved = await prisma.$transaction(async (tx: Db) => {
    const newType = parsed.type && parsed.type !== contest.type && contest.status === 'draft' ? parsed.type : contest.type;
    const parent = await seriesFields(tx, parsed.series, parsed.contest.title, actorId, contest.id, newType);
    const slug = parent.editionId ? await editionSlug(tx, parent, parsed.contest.primaryWiki || contest.primaryWiki, contest.id) : await uniqueSlug(tx, parsed.contest.slug, { auto: autoSlug, excludeId: contest.id, parent });
    const data: Loose = { ...parsed.contest, ...parent, slug, ...(newType !== contest.type && { type: newType }) };
    if (eventContext.hiddenMode({ ...settings, ...parsed.settings }) && !eventContext.hiddenMode(settings)) data.resultsPublishedAt = null;
    const changed = [...changedKeys(contest, data), ...changedKeys(settings, parsed.settings).filter((k) => k !== 'followed').map((k) => `settings.${k}`)];
    if (!changed.length) return contest;
    const next = { ...contest, ...data };
    if (!lifecycle.STICKY_STATUSES.includes(contest.status) && contest.statusMode === 'auto') data.status = lifecycle.computeAutoStatus(next, { ...settings, ...parsed.settings });
    const updated = await tx.contest.update({
      where: { id: contest.id },
      data: { ...data, settings: { upsert: { create: { ...defaultSettings(contest.type), ...parsed.settings }, update: parsed.settings } } },
    });
    if (data.primaryWiki !== contest.primaryWiki) {
      const exists = await tx.contestWiki.findUnique({ where: { contestId_wiki: { contestId: contest.id, wiki: data.primaryWiki } } });
      if (!exists) await tx.contestWiki.create({ data: { contestId: contest.id, wiki: data.primaryWiki, code: await defaultCode(data.primaryWiki, tx) } });
    }
    await audit.record({ actorId, contestId: contest.id, action: 'contest.updated', entityType: 'Contest', entityId: contest.id, details: { changed } }, tx as never);
    if (data.status && data.status !== contest.status) {
      await audit.record({ actorId, contestId: contest.id, action: 'contest.statusChanged', entityType: 'Contest', entityId: contest.id, details: { from: contest.status, to: data.status, by: 'date change' } }, tx as never);
    }
    await syncPath(updated.id, tx);
    const moved = data.seriesId !== (contest.seriesId ?? null) || data.editionId !== (contest.editionId ?? null);
    if (moved) await inherit.applyToEvent(updated.id, { actorId, adopt: true }, tx as never);
    return updated;
  }, { timeout: 20000 });
  if (nowAuto) await assignment.handOutWaiting({ contest, settings: { ...settings, ...parsed.settings } }).catch(() => null);
  if (nowOpen) {
    const open = await prisma.reviewAssignment.findMany({ where: { contestId: contest.id, submission: { status: { in: review.REVIEWABLE } } }, select: { id: true, jurorId: true, submission: { select: { reviews: { select: { jurorId: true } } } } } });
    const ids = open.filter((x) => !x.submission.reviews.some((r) => r.jurorId === x.jurorId)).map((x) => x.id);
    if (ids.length) await prisma.reviewAssignment.deleteMany({ where: { id: { in: ids } } });
  }
  return saved;
}

export async function changeStatus({ actorId, contest, settings, action, status }: { actorId: number; contest: Loose; settings: Loose; action: string; status?: string }): Promise<Loose> {
  if (action === 'publish' && contest.approval && contest.approval !== 'approved') throw new EventError(contest.approval === 'rejected' ? 'This event was not approved.' : 'This event waits for approval before it can be published.');
  if (action === 'resume' && contest.status !== 'paused') {
    const { count } = await prisma.contestWiki.updateMany({ where: { contestId: contest.id, status: 'paused' }, data: { status: 'active' } });
    if (count) {
      await audit.record({ actorId, contestId: contest.id, action: 'contest.wikiResumed', entityType: 'Contest', entityId: contest.id, details: { wikis: count } });
      return contest;
    }
  }
  const next = lifecycle.applyAction(contest, settings, { action, status });
  return prisma.$transaction(async (tx: Db) => {
    const updated = await tx.contest.update({ where: { id: contest.id }, data: next });
    await audit.record({ actorId, contestId: contest.id, action: 'contest.statusChanged', entityType: 'Contest', entityId: contest.id, details: { from: contest.status, to: next.status, mode: (next as Loose).statusMode, action } }, tx as never);
    return updated;
  });
}

export async function softDelete({ actorId, contest, confirmation }: { actorId: number; contest: Loose; confirmation: string }): Promise<void> {
  if (confirmation !== contest.slug) throw new EventError('Type the event slug exactly to confirm.', 'confirmation');
  await prisma.$transaction(async (tx: Db) => {
    await tx.contest.update({ where: { id: contest.id }, data: { deletedAt: new Date(), deletedById: actorId, slug: `deleted-${contest.id}-${contest.slug}`.slice(0, 190) } });
    await audit.record({ actorId, contestId: contest.id, action: 'contest.deleted', entityType: 'Contest', entityId: contest.id, details: { title: contest.title, slug: contest.slug, path: contest.path } }, tx as never);
    await syncPath(contest.id, tx);
  });
}

export interface Who { user: Loose | null; permissions: Set<string> }
const platformRuns = (w: Who) => !!w.user && w.permissions.has('manageAnyEvent');

async function byGroup(userId: number, { seriesId, edition }: { seriesId?: number; edition?: Loose }): Promise<boolean> {
  const names = await organizers.adminNames(userId);
  if (!names.size || (!seriesId && !edition)) return false;
  const sr = await prisma.eventSeries.findUnique({ where: { id: seriesId || edition!.seriesId }, select: { organizingCommunity: true } });
  return organizers.organizedBy(names, sr && sr.organizingCommunity, edition && edition.organizingCommunity);
}

export async function canRunSeries(w: Who, seriesId: number): Promise<boolean> {
  if (!w.user) return false;
  if (platformRuns(w)) return true;
  if (await prisma.scopeRole.findFirst({ where: { userId: w.user.id, role: 'organizer', seriesId } })) return true;
  return byGroup(w.user.id, { seriesId });
}

export async function canRunEdition(w: Who, edition: Loose): Promise<boolean> {
  if (!w.user) return false;
  if (platformRuns(w)) return true;
  if (await prisma.scopeRole.findFirst({ where: { userId: w.user.id, role: 'organizer', OR: [{ editionId: edition.id }, { seriesId: edition.seriesId, appliesToChildren: true }] } })) return true;
  const ed = edition.organizingCommunity !== undefined && edition.seriesId ? edition : await prisma.edition.findUnique({ where: { id: edition.id }, select: { id: true, seriesId: true, organizingCommunity: true } });
  return byGroup(w.user.id, { edition: ed as Loose });
}

export async function mayPlace(w: Who, target: Parsed['series'], current: Loose = {}): Promise<boolean> {
  if (!target) return true;
  const sr = await prisma.eventSeries.findUnique({ where: { slug: target.slug } });
  if (!sr) return true;
  if (!target.edition) return current.seriesId === sr.id || canRunSeries(w, sr.id);
  const edition = await prisma.edition.findUnique({ where: { seriesId_slug: { seriesId: sr.id, slug: target.edition } } });
  if (!edition) return canRunSeries(w, sr.id);
  return current.editionId === edition.id || canRunEdition(w, edition);
}

export async function placesFor(w: Who): Promise<Loose[]> {
  if (!w.user) return [];
  const all = platformRuns(w);
  const roles = all ? [] : await prisma.scopeRole.findMany({ where: { userId: w.user.id, role: 'organizer' } });
  const series = await prisma.eventSeries.findMany({
    where: { deletedAt: null, status: { not: 'archived' } },
    include: { editionRecords: { where: { deletedAt: null, status: { not: 'archived' } }, orderBy: { slug: 'desc' } } },
    orderBy: { title: 'asc' },
  });
  const out: Loose[] = [];
  for (const s of series as Loose[]) {
    const sr = roles.find((r) => r.seriesId === s.id);
    if (all || sr) out.push({ value: `s:${s.id}`, label: `${s.title} (/${s.slug})`, seriesId: s.id });
    for (const e of s.editionRecords) {
      if (all || sr?.appliesToChildren || roles.some((r) => r.editionId === e.id)) out.push({ value: `e:${e.id}`, label: `${e.title} (/${s.slug}/${e.slug})`, editionId: e.id });
    }
  }
  return out;
}

const FAMILY_NAMES: Record<string, string> = { wiki: 'Wikipedia', wiktionary: 'Wiktionary', wikibooks: 'Wikibooks', wikinews: 'Wikinews', wikiquote: 'Wikiquote', wikisource: 'Wikisource', wikiversity: 'Wikiversity', wikivoyage: 'Wikivoyage', wikimedia: 'Wikimedia' };
let memo: { at: number; wikis: Map<string, Loose>; languages: Set<string> } | null = null;
export async function catalog(): Promise<Catalog> {
  if (!memo || Date.now() - memo.at > 5 * 60 * 1000) {
    const [wikis, languages] = await Promise.all([
      prisma.wikiSite.findMany({ where: { private: false }, select: { dbname: true, closed: true, lang: true, family: true } }),
      prisma.language.findMany({ select: { code: true } }),
    ]);
    memo = { at: Date.now(), wikis: new Map(wikis.map((w) => [w.dbname, w])), languages: new Set(languages.map((l) => l.code)) };
  }
  const m = memo;
  const empty = m.wikis.size === 0;
  return {
    empty,
    known: (db) => empty || m.wikis.has(db),
    open: (db) => empty || (m.wikis.has(db) && !m.wikis.get(db)!.closed),
    language: (code) => m.languages.size === 0 || m.languages.has(code) || m.languages.has(code.split('-')[0]),
    wikiLanguage: (db) => { const w = m.wikis.get(db); return w && FAMILY_NAMES[w.family] && w.family !== 'wikimedia' && m.languages.has(w.lang) ? w.lang : null; },
  };
}
