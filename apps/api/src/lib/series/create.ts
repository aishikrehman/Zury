// A new event from the create form.
// Where it sits (series, edition) and its address follow lib/event-org/events.ts; the few helpers that file keeps
// to itself (seriesFields, uniqueSlug, editionSlug) are repeated here.
import type { FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { audit, eventTypes, membership, notification, permission, participation, time, userDirectory, eventContext } from '@zury/core';
import type { Loose } from '@zury/core';
import * as form from '../event-org/form';
import * as inherit from '../event-org/inherit';
import { EventError, defaultCode, slugFree, syncPath, catalog, mayPlace } from '../event-org/events';
import { canApproveWiki } from '../admin/service';

type Db = Loose;
const { EVENT_TYPES } = eventTypes;
const PROJECTS = ['wikipedia', 'wikibooks', 'wiktionary', 'wikisource'];
const RIGHTS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** The form for a new event: a type's defaults, or what was sent back with its problems. */
export function newForm(type: string): Loose {
  return form.toForm({ type, title: '', slug: '', description: '', organizingCommunity: '', primaryWiki: '', additionalWikis: '[]', language: '', timezone: '', visibility: 'public', contactInfo: '' }, form.defaultSettings(type));
}

/** The type of a series' events (its first live event's), so a new one in it has that type. */
export async function seriesTypeOf(slug: string): Promise<string | null> {
  const sr = await prisma.eventSeries.findFirst({ where: { slug, deletedAt: null }, select: { id: true } });
  if (!sr) return null;
  const c = await prisma.contest.findFirst({ where: { deletedAt: null, OR: [{ seriesId: sr.id }, { editionOf: { seriesId: sr.id } }] }, orderBy: { id: 'asc' }, select: { type: true } });
  return c ? c.type : null;
}

// What the type list and each type's own fields need (as event-org-config's typesView).
function typesView(): Loose {
  return Object.fromEntries(Object.entries(EVENT_TYPES).map(([key, td]) => {
    const d = form.defaultSettings(key);
    const keys = [...form.FEATURE_FIELDS.map(([k]) => k), 'registrationRequired'];
    return [key, {
      label: td.label, description: td.description, icon: (td as Loose).icon || null, entries: td.entries !== false,
      defaultNamespaces: td.defaultNamespaces, guide: td.guide || null,
      defaults: Object.fromEntries(keys.map((k) => [k, !!d[k]])),
      fields: td.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, default: f.default, min: f.min, max: f.max, choices: f.choices || null })),
    }];
  }));
}

async function wikiNames(dbs: string[]): Promise<Record<string, { name: string; localName: string }>> {
  const rows = dbs.length ? await prisma.wikiSite.findMany({ where: { dbname: { in: [...new Set(dbs)] } }, select: { dbname: true, name: true, localName: true } }) : [];
  const out: Record<string, { name: string; localName: string }> = {};
  for (const db of dbs) {
    const w = rows.find((r) => r.dbname === db);
    out[db] = { name: w?.name || db, localName: w?.localName && !(w.name || '').includes(w.localName) ? w.localName : '' };
  }
  return out;
}

/** The page model the settings form (components/event/orgConfigForm.ts, creating) draws from. */
export async function pageData(req: FastifyRequest, { type, form: shown, errors = {}, project = '', typeFixed = false }: { type: string; form: Loose; errors?: Loose; project?: string; typeFixed?: boolean }): Promise<Loose> {
  const wikiScopeList = permission.eventWikiScope(req.subject);
  const tzNow = String(shown.timezone || '');
  const dayOpts: Loose[] = time.dayStartOptions().map((o) => ({ ...o }));
  if (tzNow && time.isValidTimezone(tzNow)) {
    const off = time.offsetOf(tzNow);
    const m = dayOpts.find((o) => o.offset === off);
    if (m) m.zone = tzNow; else dayOpts.push({ offset: off, zone: tzNow });
    dayOpts.sort((x, y) => x.offset - y.offset);
  }
  return {
    form: shown, errors, type: EVENT_TYPES[type] ? type : '', types: typesView(), status: 'draft', draftType: false,
    wikiMode: false, overridden: [], inherited: [], places: [], moveTargets: [], canManageWikis: false,
    can: { editEvent: true, manageEvent: true, deleteAnything: req.permissions.has('deleteAnything') },
    contest: null, eventWikis: [], allWikis: [],
    wikiNames: await wikiNames([shown.primaryWiki, ...(wikiScopeList || [])].filter(Boolean)),
    wikiScopeList, dateFields: form.DATE_FIELDS, projectCategories: form.PROJECT_CATEGORIES, ask: participation.ASK, dayOptions: dayOpts,
    project: PROJECTS.includes(project) ? project : '', typeFixed,
  };
}

// ---- Where it sits and its address (lib/event-org/events.ts keeps these to itself)
async function seriesFields(tx: Db, series: form.Parsed['series'], title: string, actorId: number, type: string): Promise<{ seriesId: number | null; editionId: number | null }> {
  if (!series) return { seriesId: null, editionId: null };
  let row = await tx.eventSeries.findUnique({ where: { slug: series.slug } });
  if (row) {
    const c = await tx.contest.findFirst({ where: { deletedAt: null, OR: [{ seriesId: row.id }, { editionOf: { seriesId: row.id } }] }, orderBy: { id: 'asc' }, select: { type: true } });
    if (c && c.type !== type) throw new EventError('The events of this series are of another type. Choose that type, or another series.', 'seriesSlug');
  }
  if (!row) {
    row = await tx.eventSeries.create({ data: { slug: series.slug, title: series.title || title.replace(/\s*(19|20)\d\d\s*/g, ' ').trim() || title } });
    await tx.scopeRole.create({ data: { userId: actorId, role: 'organizer', seriesId: row.id, assignedById: actorId } });
  }
  if (!series.edition) return { seriesId: row.id, editionId: null };
  const edition = await tx.edition.findUnique({ where: { seriesId_slug: { seriesId: row.id, slug: series.edition } } });
  if (!edition || edition.deletedAt) throw new EventError('Choose one of the series’ editions, or none. New editions are made on the series page.', 'edition');
  return { seriesId: null, editionId: edition.id };
}

async function uniqueSlug(tx: Db, slug: string, { auto, parent }: { auto: boolean; parent: Loose }): Promise<string> {
  if (await slugFree(slug, parent, {}, tx)) return slug;
  if (!auto) throw new EventError('This slug is already used here.', 'slug');
  for (let i = 2; i < 100; i += 1) {
    const candidate = `${slug.slice(0, 76)}-${i}`;
    if (await slugFree(candidate, parent, {}, tx)) return candidate;
  }
  throw new EventError('Could not find a free slug; please choose one.', 'slug');
}

async function editionSlug(tx: Db, parent: Loose, wiki: string): Promise<string> {
  const code = await defaultCode(wiki, tx);
  if (!(await slugFree(code, parent, {}, tx))) throw new EventError(`This edition already has an event for ${code}. Open that one, or choose another wiki.`, 'primaryWiki');
  return code;
}

/** The event, as a draft, with its creator as organizer and its wiki. */
async function createDraft({ actorId, type, parsed }: { actorId: number; type: string; parsed: form.Parsed }): Promise<Loose> {
  return prisma.$transaction(async (tx: Db) => {
    const parent = await seriesFields(tx, parsed.series, parsed.contest.title, actorId, type);
    const slug = parent.editionId ? await editionSlug(tx, parent, parsed.contest.primaryWiki) : await uniqueSlug(tx, parsed.contest.slug, { auto: parsed.autoSlug, parent: { ...parent, type } });
    const contest = await tx.contest.create({
      data: {
        ...parsed.contest,
        ...(eventContext.hiddenMode(parsed.settings) && { resultsPublishedAt: null }),
        ...parent,
        slug,
        type,
        status: 'draft',
        createdById: actorId,
        settings: { create: { ...form.defaultSettings(type), ...parsed.settings } },
        memberships: { create: { userId: actorId, role: 'organizer', assignedById: actorId } },
        wikis: { create: { wiki: parsed.contest.primaryWiki, code: await defaultCode(parsed.contest.primaryWiki, tx) } },
      },
    });
    await audit.record({ actorId, contestId: contest.id, action: 'contest.created', entityType: 'Contest', entityId: contest.id, details: { title: contest.title, type } }, tx as never);
    await syncPath(contest.id, tx);
    // A new event takes its series' and edition's settings (locked ones and defaults).
    await inherit.applyToEvent(contest.id, { actorId, fresh: true }, tx as never);
    return contest;
  }, { timeout: 20000 });
}

// Co-organizers and reviewers named on the form; people who can't be added are reported, not fatal.
async function addStartingTeam(actorId: number, body: Loose, contest: Loose, settings: Loose): Promise<string[]> {
  const problems: string[] = [];
  for (const [field, role] of [['organizers', 'organizer'], ['jury', 'jury']]) {
    for (const name of ([] as unknown[]).concat(body[field] || []).map((n) => String(n).trim()).filter(Boolean).slice(0, 20)) {
      try {
        const user = await userDirectory.findOrImport(name);
        if (!user) throw new Error(`No Wikimedia user named “${name}”.`);
        if (user.id === actorId && role === 'organizer') continue;
        await membership.addMember({ actorId, contest, settings, user, role });
      } catch (err) { problems.push((err as Error).message); }
    }
  }
  return problems;
}

// Local admins of the wiki and Zury's administrators hear of an event that waits for them.
async function notifyApprovers(contest: Loose) {
  const [locals, admins] = await Promise.all([
    prisma.userWikiRole.findMany({ where: { wiki: contest.primaryWiki, rightName: 'sysop', verifiedAt: { gte: new Date(Date.now() - RIGHTS_MAX_AGE_MS) }, user: { status: 'active' } }, select: { userId: true } }),
    prisma.userGlobalRole.findMany({ where: { role: { in: ['platform-admin', 'superuser'] } }, select: { userId: true } }),
  ]);
  const ids = [...new Set([...locals, ...admins].map((r) => r.userId))].filter((id) => id !== contest.createdById);
  for (const userId of ids.slice(0, 50)) {
    await notification.notify(userId, { kind: 'event.awaiting', message: 'A new event waits for approval: {event}.', params: { event: contest.title }, link: '/admin', contestId: contest.id }).catch(() => null);
  }
}

const say = (text: string, params?: Loose) => ({ text, ...(params && { params }) });

/** Creates the event from the form; problems come back with the form as sent. */
export async function create(req: FastifyRequest, body: Loose): Promise<Loose> {
  const type = String(body.type || '');
  const project = String(body.project || '');
  if (!EVENT_TYPES[type]) return { ok: false, page: await pageData(req, { type: '', form: { ...newForm('writing'), ...body, type: '' }, errors: { type: 'Choose the type of event.' }, project }) };
  const actorId = req.user!.id;
  const parsed = form.parse(body, { type, wikiAllowed: (w) => permission.canUseWikiForEvents(req.subject, w), catalog: await catalog() });
  const again = (errors: Loose) => pageData(req, { type, form: parsed.form, errors, project });
  if (Object.keys(parsed.errors).length) return { ok: false, page: await again(parsed.errors) };
  if (!(await mayPlace({ user: req.user as Loose, permissions: req.permissions }, parsed.series))) {
    return { ok: false, page: await again({ seriesSlug: 'Only the organizers of that series or edition can add events to it.' }) };
  }
  let contest: Loose;
  try { contest = await createDraft({ actorId, type, parsed }); } catch (err) {
    if (err instanceof EventError) return { ok: false, page: await again({ [err.field || 'title']: err.message }) };
    throw err;
  }
  const notes: Loose[] = [];
  const problems = await addStartingTeam(actorId, body, contest, { ...form.defaultSettings(type), ...parsed.settings });
  if (!canApproveWiki(req, contest.primaryWiki)) {
    await prisma.contest.update({ where: { id: contest.id }, data: { approval: 'pending' } });
    notifyApprovers(contest).catch(() => null);
    notes.push({ kind: 'warning', ...say('The event waits for approval before it can be published. Its wiki’s local admins and Zury’s administrators have been told.') });
  }
  if (problems.length) notes.push({ kind: 'warning', text: `Not added: ${problems.join(' ')}` });
  const pr: Loose = await participation.afterSave({ actorId, contest }).catch(() => ({}));
  if (pr.eligibleError) notes.push({ kind: 'warning', ...say('The eligible articles could not be fetched: {error}', { error: pr.eligibleError }) });
  const full = await prisma.contest.findUnique({ where: { id: contest.id }, select: { path: true } });
  return { ok: true, success: say('Event created as a draft. Review the settings, then publish it when ready.'), notes, to: `${full?.path || `/contest/${contest.id}`}/config` };
}
