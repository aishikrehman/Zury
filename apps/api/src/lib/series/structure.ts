// Changing a series' or an edition's structure. Who may do it is checked by the caller.
import { prisma } from '@zury/db';
import { audit, eventContext } from '@zury/core';
import { defaultCode, slugFree, syncPath, pathFor } from '../event-org/events';
import { applyToEvent, shiftRuleValue } from '../event-org/inherit';
import { defaultSettings, DATE_FIELDS } from '../event-org/form';
import { featherCode, fountainCode, campaignId, categoryName } from '../tools/tracking';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Level = { seriesId?: number | null; editionId?: number | null };

export class StructureError extends Error {
  constructor(message: string, public params: Record<string, unknown> = {}) { super(message); }
}
const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const rec = (entry: Loose, tx?: Loose) => audit.record(entry as never, tx as never);

const below = (level: Level) => ({ deletedAt: null, ...(level.editionId ? { editionId: level.editionId } : { OR: [{ seriesId: level.seriesId! }, { editionOf: { seriesId: level.seriesId! } }] }) });

/** Archives the level and its finished events; events still to come or running stop it. */
export async function archive({ actorId, level }: { actorId: number; level: Level }) {
  const list = await prisma.contest.findMany({ where: below(level), select: { id: true, title: true, status: true } });
  const open = list.filter((c) => !['completed', 'cancelled', 'archived', 'draft'].includes(c.status));
  if (open.length) throw new StructureError(`These events have not finished yet: ${open.map((c) => c.title).join(', ')}. Finish or cancel them first.`);
  await prisma.$transaction(async (tx) => {
    for (const c of list.filter((x) => ['completed', 'cancelled'].includes(x.status))) {
      await tx.contest.update({ where: { id: c.id }, data: { status: 'archived', statusMode: 'manual' } });
      await rec({ actorId, contestId: c.id, action: 'contest.statusChanged', entityType: 'Contest', entityId: c.id, details: { from: c.status, to: 'archived', by: 'archived with its parent' } }, tx);
    }
    if (level.editionId) await tx.edition.update({ where: { id: level.editionId }, data: { status: 'archived' } });
    else {
      await tx.eventSeries.update({ where: { id: level.seriesId! }, data: { status: 'archived' } });
      await tx.edition.updateMany({ where: { seriesId: level.seriesId!, deletedAt: null }, data: { status: 'archived' } });
    }
    await rec({ actorId, action: 'level.archived', entityType: level.editionId ? 'Edition' : 'EventSeries', entityId: level.editionId || level.seriesId, details: { events: list.length } }, tx);
  });
}

/** Back from the archive; events stay archived until reopened one by one. */
export async function unarchive({ actorId, level }: { actorId: number; level: Level }) {
  if (level.editionId) await prisma.edition.update({ where: { id: level.editionId }, data: { status: 'completed' } });
  else {
    await prisma.eventSeries.update({ where: { id: level.seriesId! }, data: { status: 'active' } });
    await prisma.edition.updateMany({ where: { seriesId: level.seriesId!, status: 'archived', deletedAt: null }, data: { status: 'completed' } });
  }
  await rec({ actorId, action: 'level.unarchived', entityType: level.editionId ? 'Edition' : 'EventSeries', entityId: level.editionId || level.seriesId });
}

/** What is still inside a series or an edition (what stops it from being deleted). */
export async function impact(level: Level) {
  if (level.editionId) {
    const events = await prisma.contest.findMany({ where: { editionId: level.editionId, deletedAt: null }, select: { id: true, title: true, path: true, status: true } });
    return { editions: [], directEvents: [], editionEvents: events, blocked: events.length > 0 };
  }
  const [editionsIn, directEvents] = await Promise.all([
    prisma.edition.findMany({ where: { seriesId: level.seriesId!, deletedAt: null }, select: { id: true, slug: true, identifier: true, title: true, _count: { select: { events: { where: { deletedAt: null } } } } } }),
    prisma.contest.findMany({ where: { seriesId: level.seriesId!, deletedAt: null }, select: { id: true, title: true, path: true, status: true } }),
  ]);
  return { editions: editionsIn, directEvents, editionEvents: [], blocked: editionsIn.length > 0 || directEvents.length > 0 };
}

async function eventsInside(level: Level) {
  if (level.editionId) return prisma.contest.findMany({ where: { editionId: level.editionId, deletedAt: null }, select: { id: true, slug: true, title: true, path: true } });
  const eds = await prisma.edition.findMany({ where: { seriesId: level.seriesId! }, select: { id: true } });
  return prisma.contest.findMany({ where: { deletedAt: null, OR: [{ seriesId: level.seriesId! }, ...(eds.length ? [{ editionId: { in: eds.map((e) => e.id) } }] : [])] }, select: { id: true, slug: true, title: true, path: true } });
}

// Out of view, kept for a restore: the address is freed (the name kept in originalSlug); its people, settings
// and deleted events stay linked to it.
async function removeEdition(tx: Loose, e: { id: number; slug: string; originalSlug?: string | null }) {
  await tx.seriesSlug.deleteMany({ where: { editionId: e.id } });
  await tx.edition.update({ where: { id: e.id }, data: { deletedAt: new Date(), originalSlug: e.originalSlug || e.slug, slug: `~${e.id}-${e.slug}`.slice(0, 190) } });
}

/** Refused while anything is inside, unless withEvents (Zury administrators): the events (and a series' editions) inside are soft-deleted first. */
export async function deleteLevel({ actorId, level, withEvents = false }: { actorId: number; level: Level; withEvents?: boolean }) {
  if (withEvents && level.seriesId && !level.editionId) {
    for (const e of await prisma.edition.findMany({ where: { seriesId: level.seriesId, deletedAt: null }, select: { id: true } })) {
      await deleteLevel({ actorId, level: { editionId: e.id }, withEvents: true });
    }
  }
  if (withEvents) {
    const list = await eventsInside(level);
    for (let i = 0; i < list.length; i += 20) {
      await prisma.$transaction(async (tx) => {
        for (const c of list.slice(i, i + 20)) {
          await tx.contest.update({ where: { id: c.id }, data: { deletedAt: new Date(), deletedById: actorId, slug: `deleted-${c.id}-${c.slug}`.slice(0, 190) } });
          await rec({ actorId, contestId: c.id, action: 'contest.deleted', entityType: 'Contest', entityId: c.id, details: { title: c.title, slug: c.slug, path: c.path, with: level.editionId ? 'edition' : 'series' } }, tx);
          await syncPath(c.id, tx);
        }
      }, { timeout: 60000 });
    }
  }
  if ((await impact(level)).blocked) {
    throw new StructureError(level.editionId
      ? 'This edition still has an event. Move it, make it standalone, or delete it first.'
      : 'This series still has editions or events. Move, detach or delete them first.');
  }
  return prisma.$transaction(async (tx) => {
    if (level.editionId) {
      const e = await tx.edition.findUnique({ where: { id: level.editionId }, include: { series: true } });
      await removeEdition(tx, e!);
      await rec({ actorId, action: 'edition.deleted', entityType: 'Edition', entityId: e!.id, details: { series: e!.series.slug, edition: e!.slug, title: e!.title } }, tx);
      return { kind: 'edition' };
    }
    // Soft: the series gives up its address and keeps its editions (deleted), people and settings for a restore.
    const sr = await tx.eventSeries.findUnique({ where: { id: level.seriesId! } });
    await tx.eventSeries.update({ where: { id: sr!.id }, data: { deletedAt: new Date(), originalSlug: sr!.originalSlug || sr!.slug, slug: `~${sr!.id}-${sr!.slug}`.slice(0, 190) } });
    await rec({ actorId, action: 'series.deleted', entityType: 'EventSeries', entityId: sr!.id, details: { slug: sr!.slug, title: sr!.title } }, tx);
    return { kind: 'series' };
  });
}

// ---- Restoring what was deleted (Zury administrators). Back at its old address, or refused when that is taken.
const stripped = (slug: string, prefix: string) => (slug.startsWith(prefix) ? slug.slice(prefix.length) : slug);

/** A deleted series back at /<its slug>; its editions and events stay deleted until restored one by one. */
export async function restoreSeries({ actorId, id }: { actorId: number; id: number }) {
  const sr = await prisma.eventSeries.findUnique({ where: { id } });
  if (!sr || !sr.deletedAt) throw new StructureError('This series is not deleted.');
  const slug = sr.originalSlug || stripped(sr.slug, `~${sr.id}-`);
  const other = await prisma.eventSeries.findUnique({ where: { slug }, select: { id: true } });
  const taken = eventContext.RESERVED.has(slug) || (other && other.id !== sr.id) || (await prisma.contest.findFirst({ where: { path: `/${slug}` }, select: { id: true } }));
  if (taken) throw new StructureError('{path} is taken now. Free that address first.', { path: `/${slug}` });
  await prisma.$transaction(async (tx) => {
    await tx.eventSeries.update({ where: { id: sr.id }, data: { slug, originalSlug: null, deletedAt: null } });
    await rec({ actorId, action: 'series.restored', entityType: 'EventSeries', entityId: sr.id, details: { slug, title: sr.title } }, tx);
  });
  return { path: `/${slug}` };
}

/** A deleted edition back at /<series>/<its slug>; refused while its series is deleted. */
export async function restoreEdition({ actorId, id }: { actorId: number; id: number }) {
  const e = await prisma.edition.findUnique({ where: { id }, include: { series: true } });
  if (!e || !e.deletedAt) throw new StructureError('This edition is not deleted.');
  if (e.series.deletedAt) throw new StructureError('Its series is deleted. Restore the series first.');
  const slug = e.originalSlug || stripped(e.slug, `~${e.id}-`);
  const entry = await prisma.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId: e.seriesId, slug } } });
  const other = await prisma.edition.findUnique({ where: { seriesId_slug: { seriesId: e.seriesId, slug } }, select: { id: true } });
  const path = `/${e.series.slug}/${slug}`;
  const taken = eventContext.SERIES_RESERVED.has(slug) || (entry && entry.editionId !== e.id) || (other && other.id !== e.id) || (await prisma.contest.findFirst({ where: { path }, select: { id: true } }));
  if (taken) throw new StructureError('{path} is taken now. Free that address first.', { path });
  await prisma.$transaction(async (tx) => {
    await tx.edition.update({ where: { id: e.id }, data: { slug, originalSlug: null, deletedAt: null } });
    if (!entry) await tx.seriesSlug.create({ data: { seriesId: e.seriesId, slug, editionId: e.id } });
    await rec({ actorId, action: 'edition.restored', entityType: 'Edition', entityId: e.id, details: { series: e.series.slug, edition: slug, title: e.title } }, tx);
  });
  return { path };
}

/** A deleted event back at its old address under its parent; refused while the parent is deleted or the address taken. */
export async function restoreEvent({ actorId, id }: { actorId: number; id: number }) {
  const c = await prisma.contest.findUnique({ where: { id }, include: { series: { select: { deletedAt: true } }, editionOf: { select: { deletedAt: true, series: { select: { deletedAt: true } } } } } });
  if (!c || !c.deletedAt) throw new StructureError('This event is not deleted.');
  if (c.mergedIntoId) throw new StructureError('This event was merged into another one and can’t be restored.');
  if (c.editionOf && (c.editionOf.deletedAt || c.editionOf.series.deletedAt)) throw new StructureError('Its edition is deleted. Restore the edition first.');
  if (c.series && c.series.deletedAt) throw new StructureError('Its series is deleted. Restore the series first.');
  const slug = stripped(c.slug, `deleted-${c.id}-`);
  const parent = { seriesId: c.seriesId, editionId: c.editionId };
  if (!(await slugFree(slug, parent, { excludeId: c.id }))) {
    const path = await pathFor(slug, parent);
    throw new StructureError('{path} is taken now. Free that address first.', { path: path || slug });
  }
  return prisma.$transaction(async (tx) => {
    await tx.contest.update({ where: { id: c.id }, data: { slug, deletedAt: null, deletedById: null } });
    const path = await syncPath(c.id, tx);
    await rec({ actorId, contestId: c.id, action: 'contest.restored', entityType: 'Contest', entityId: c.id, details: { title: c.title, slug, path } }, tx);
    return { path };
  });
}

/** A free name under a parent: the wanted one, or it with -2, -3… */
async function freeName(tx: Loose, wanted: string, parent: Level, excludeId: number) {
  if (!SLUG.test(wanted)) throw new StructureError('Use lowercase letters, numbers and hyphens for the name.');
  if (await slugFree(wanted, parent, { excludeId }, tx)) return wanted;
  for (let i = 2; i < 100; i += 1) {
    const c = `${wanted.slice(0, 76)}-${i}`;
    if (await slugFree(c, parent, { excludeId }, tx)) return c;
  }
  throw new StructureError('Could not find a free name there; choose one.');
}

// An event under an edition is named by its wiki's code; one event per wiki there.
async function editionName(tx: Loose, ev: Loose, parent: Level, excludeId: number | null) {
  const code = await defaultCode(ev.primaryWiki, tx);
  if (!(await slugFree(code, parent, { excludeId }, tx))) throw new StructureError(`That edition already has an event for ${code}.`);
  return code;
}

/** Moves an event into an edition, directly under a series, or out of everything (target {}); keeps its name when free there. */
export async function moveEvent({ actorId, contest, target }: { actorId: number; contest: Loose; target: { seriesId?: number; editionId?: number } }) {
  const parent: Level = target.editionId ? { seriesId: null, editionId: target.editionId } : { seriesId: target.seriesId || null, editionId: null };
  if (parent.seriesId === (contest.seriesId ?? null) && parent.editionId === (contest.editionId ?? null)) throw new StructureError('The event is already there.');
  return prisma.$transaction(async (tx) => {
    // Out of an edition its name was its wiki's code; elsewhere it is named from its title.
    const fromTitle = () => String(contest.title || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || contest.slug;
    const name = parent.editionId ? await editionName(tx, contest, parent, contest.id) : await freeName(tx, contest.editionId ? fromTitle() : contest.slug, parent, contest.id);
    await tx.contest.update({ where: { id: contest.id }, data: { ...parent, slug: name } });
    await syncPath(contest.id, tx);
    await applyToEvent(contest.id, { actorId, adopt: true }, tx);
    const moved = await tx.contest.findUnique({ where: { id: contest.id } });
    await rec({ actorId, contestId: contest.id, action: parent.seriesId || parent.editionId ? 'contest.moved' : 'contest.detached', entityType: 'Contest', entityId: contest.id, details: { from: contest.path, to: moved!.path } }, tx);
    return moved!;
  });
}

// ---- Copying an edition
export const COPY_PARTS: Record<string, string> = {
  settings: 'The edition’s settings for its events',
  events: 'Its events, as drafts (title, description, rules)',
  wikis: 'The wikis taking part',
  participation: 'How people take part (registration, eligibility, eligible articles)',
  tracking: 'Tracking (hashtags, categories, participants’ edits)',
  review: 'Review (reviewers, method, rules, marks)',
  notifications: 'Notifications to participants',
  people: 'Organizers and reviewers (the edition’s and the event’s)',
};
export const ALL_PARTS = Object.keys(COPY_PARTS);
// Event settings that belong to each part; a part not copied starts from the type's defaults.
const SETTING_PARTS: Record<string, string[]> = {
  participation: ['registrationRequired', 'registrationEnabled', 'participationMode', 'minAccountAgeDays', 'minEditCount', 'participantLimit', 'allowJuryParticipation', 'allowOrganizerParticipation', 'anonymousParticipants', 'participation', 'eligibleNamespaces'],
  tracking: ['trackHashtags', 'editSummary', 'trackCategories', 'contributionDiscoveryEnabled'],
  review: ['juryReviewEnabled', 'appealsEnabled', 'marks', 'requiredReviews', 'decisionRule', 'passScore', 'certificateMin', 'tieBreak', 'secretBallot', 'reviewAssignment', 'assignPerJuror', 'rankBy', 'reviewMethod', 'scoreMin', 'scoreMax', 'reviewers', 'selfReview', 'bulkReviewEnabled', 'juryStatsEnabled'],
  notifications: ['participantNotificationsEnabled'],
};
export const DATE_KEYS = ['registrationOpensAt', 'registrationClosesAt', 'startDate', 'endDate', 'submissionOpensAt', 'submissionDeadline', 'reviewOpensAt', 'reviewDeadline', 'appealDeadline', 'resultsAnnouncedAt'];
// Dates chosen on the copy's summary (UTC ISO text, '' for none), by event id; a date not given is moved by `years`.
export type CopyDates = { startDate?: string | null; endDate?: string | null; events?: Record<string, Record<string, string | null>> };
const chosen = (v: unknown): Date | null => {
  if (v === null || v === undefined || v === '') return null;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw new StructureError('A date is not valid.');
  return d;
};
const pick = (given: Record<string, unknown> | undefined, key: string, fallback: Date | null) => (given && key in given ? chosen(given[key]) : fallback);
const shift = (d: Date | null | undefined, years: number) => {
  if (!d || !years) return d || null;
  const n = new Date(d);
  n.setUTCFullYear(n.getUTCFullYear() + years);
  return n;
};

/** One event copied as a draft into an edition: settings, wikis, organizers and reviewers; dates as chosen, else moved by `years`. */
async function copyEventTx(tx: Loose, ev: Loose, { actorId, parent, years, rename, parts, dates }: { actorId: number; parent: Level; years: number; rename: (s: string) => string; parts: string[]; dates?: Record<string, string | null> }) {
  /* eslint-disable @typescript-eslint/no-unused-vars */
  const { id, path, createdAt, updatedAt, status, statusMode, resultsPublishedAt, mergedIntoId, mergedWikiCode, settings, wikis, memberships, editionId, seriesId, deletedAt, deletedById, slug: oldSlug, ...rest } = ev;
  const { contestId: _cid, trackedAt: _t, updatedAt: _u, eligibleTitles: _e, ...copySettings } = (settings || {}) as Loose;
  /* eslint-enable @typescript-eslint/no-unused-vars */
  const defaults = defaultSettings(ev.type);
  for (const [part, keys] of Object.entries(SETTING_PARTS)) {
    if (parts.includes(part)) continue;
    for (const k of keys) if (k in defaults) copySettings[k] = defaults[k]; else delete copySettings[k];
  }
  const name = await editionName(tx, ev, parent, null);
  const people = new Map<string, Loose>([[`${actorId}:organizer:`, { userId: actorId, role: 'organizer', wiki: '' }]]);
  for (const m of parts.includes('people') ? memberships || [] : []) if (['organizer', 'jury'].includes(m.role) && m.status === 'active') people.set(`${m.userId}:${m.role}:${m.wiki}`, { userId: m.userId, role: m.role, wiki: m.wiki });
  const contest = await tx.contest.create({
    data: {
      ...rest,
      ...parent,
      ...Object.fromEntries(DATE_KEYS.map((k) => [k, pick(dates, k, shift(ev[k], years))])),
      slug: name,
      title: rename(ev.title),
      mainCategory: rename(ev.mainCategory || ''),
      previousEditionUrl: years ? '' : ev.previousEditionUrl,
      status: 'draft',
      statusMode: 'auto',
      createdById: actorId,
      settings: { create: copySettings },
      wikis: { create: (parts.includes('wikis') ? wikis || [] : []).map((w: Loose) => ({ wiki: w.wiki, code: w.code, status: w.status === 'pending' ? 'pending' : 'active', overrides: w.overrides })) },
      memberships: { create: [...people.values()].map((m) => ({ ...m, assignedById: actorId })) },
    },
  });
  await syncPath(contest.id, tx);
  // The copy keeps the dates chosen for it on the summary; other settings follow the rules.
  await applyToEvent(contest.id, { actorId, noDates: true }, tx as never);
  await rec({ actorId, contestId: contest.id, action: 'contest.created', entityType: 'Contest', entityId: contest.id, details: { title: contest.title, from: ev.path } }, tx);
  return contest;
}

type CopyArgs = { edition: Loose; slug: unknown; title: unknown; years?: number; parts?: string[]; eventIds?: number[] | null };
// The new edition's address checked, and the edition to copy with its events.
async function copySource({ edition, slug: raw }: CopyArgs) {
  const slug = String(raw || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,19}$/.test(slug)) throw new StructureError('Give the edition a short name, such as 2026.');
  if (eventContext.SERIES_RESERVED.has(slug)) throw new StructureError('That address is reserved.');
  const series = await prisma.eventSeries.findUnique({ where: { id: edition.seriesId } });
  if (await prisma.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId: series!.id, slug } } })) throw new StructureError('{path} already exists.', { path: `/${series!.slug}/${slug}` });
  const source = await prisma.edition.findUnique({ where: { id: edition.id }, include: { events: { where: { deletedAt: null }, orderBy: [{ startDate: 'asc' }, { id: 'asc' }], include: { settings: true, wikis: true, memberships: true } } } });
  const rename = (s: string) => (s || '').split(source!.slug).join(slug);
  return { slug, series: series!, source: source!, rename };
}

/** What a copy would make, before it is made: the edition, its events with their wikis, and every date (moved by `years`). */
export async function copyPlan(args: CopyArgs) {
  const { years = 0, parts = ALL_PARTS, eventIds = null, title } = args;
  const { slug, series, source, rename } = await copySource(args);
  const events = parts.includes('events') ? source.events.filter((e) => !eventIds || eventIds.includes(e.id)) : [];
  return {
    slug, path: `/${series.slug}/${slug}`, title: String(title || '').trim() || rename(source.title), from: source.identifier || source.slug,
    startDate: shift(source.startDate, years), endDate: shift(source.endDate, years),
    parts: ALL_PARTS.filter((k) => parts.includes(k)), dateLabels: Object.fromEntries(DATE_FIELDS),
    events: events.map((ev) => ({
      id: ev.id, title: rename(ev.title),
      wikis: [...new Set([ev.primaryWiki, ...(parts.includes('wikis') ? ev.wikis.map((w) => w.wiki) : [])])],
      dates: Object.fromEntries(DATE_KEYS.map((k) => [k, shift((ev as Loose)[k], years)])),
    })),
  };
}

/** An edition copied with its events (drafts), its people and its settings for the events below; dates as chosen on the summary. */
export async function copyEdition(args: CopyArgs & { actorId: number; dates?: CopyDates | null }) {
  const { actorId, title, years = 0, parts = ALL_PARTS, eventIds = null } = args;
  const own: CopyDates = args.dates || {};
  const { slug, series: sr, source: src, rename } = await copySource(args);
  const series: Loose = sr; const source: Loose = src;
  return prisma.$transaction(async (tx) => {
    // A deleted edition still holding the name gives it up (it keeps it for a restore).
    const old = await tx.edition.findUnique({ where: { seriesId_slug: { seriesId: series!.id, slug } } });
    if (old) await tx.edition.update({ where: { id: old.id }, data: { originalSlug: old.originalSlug || old.slug, slug: `~${old.id}-${old.slug}`.slice(0, 190) } });
    const created = await tx.edition.create({
      data: {
        seriesId: series!.id, slug, title: String(title || '').trim() || rename(source!.title), year: /^\d{4}$/.test(slug) ? Number(slug) : null,
        startDate: pick(own, 'startDate', shift(source!.startDate, years)), endDate: pick(own, 'endDate', shift(source!.endDate, years)),
        description: source!.description || '', cycleType: source!.cycleType, visibility: source!.visibility, createdById: actorId || null,
        identifier: (source!.identifier || '').includes(source!.slug) ? rename(source!.identifier || '') : slug,
      },
    });
    await tx.seriesSlug.create({ data: { seriesId: series!.id, slug, editionId: created.id } });
    // People and settings first, so the copied events follow the settings.
    const roles = parts.includes('people') ? await tx.scopeRole.findMany({ where: { editionId: source!.id } }) : [];
    const keep = new Map<string, Loose>([[`${actorId}:organizer`, { userId: actorId, role: 'organizer', appliesToChildren: false }], ...roles.map((r) => [`${r.userId}:${r.role}`, r] as [string, Loose])]);
    for (const r of keep.values()) await tx.scopeRole.create({ data: { userId: r.userId, role: r.role, editionId: created.id, appliesToChildren: r.appliesToChildren, assignedById: actorId } });
    for (const r of parts.includes('settings') ? await tx.levelSetting.findMany({ where: { editionId: source!.id } }) : []) {
      // Date rules move with the copy by the same years as its events.
      await tx.levelSetting.create({ data: { editionId: created.id, key: r.key, value: shiftRuleValue(r.key, r.value, years), mode: r.mode, updatedById: actorId } });
    }
    for (const ev of parts.includes('events') ? source!.events.filter((e: Loose) => !eventIds || eventIds.includes(e.id)) : []) {
      await copyEventTx(tx, ev, { actorId, parent: { seriesId: null, editionId: created.id }, years, rename, parts, dates: own.events && own.events[String(ev.id)] });
    }
    await rec({ actorId, action: 'edition.created', entityType: 'Edition', entityId: created.id, details: { series: series!.slug, edition: slug, from: source!.slug, parts } }, tx);
    return created;
  }, { timeout: 60000 });
}

const KINDS = ['fountain', 'feather', 'dashboard', 'campwiz'];
/** Something followed on Fountain, Feather, the Dashboard or CampWiz, on a series or an edition. */
export async function addTracker({ level, levelId, kind, code: raw, category, actorId }: { level: string; levelId: number; kind: string; code: string; category: string; actorId: number }) {
  if (!['series', 'edition'].includes(level) || !KINDS.includes(kind)) throw new StructureError('Choose what to track.');
  let code = String(raw || '').trim().slice(0, 300);
  let cat = '';
  if (kind === 'feather') { code = featherCode(code); if (!code) throw new StructureError('Give the Feather contest code or link.'); }
  else if (kind === 'dashboard') { if (!/^[^/]+\/[^/]+$/.test(code)) throw new StructureError('Give the Dashboard course link.'); }
  else if (kind === 'fountain') { code = fountainCode(code); if (!code) throw new StructureError('Give the Fountain editathon code or link.'); }
  else {
    cat = categoryName(category).slice(0, 255);
    if (!campaignId(code) && !cat) throw new StructureError('Give the CampWiz campaign link or its Commons category.');
  }
  return prisma.tracker.create({ data: { level, levelId, kind, code, category: cat, createdById: actorId || null } });
}
