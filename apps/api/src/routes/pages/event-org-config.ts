// An event's settings page (/wam/2026/bn/config): what the form shows, saving it, and taking a series'
// value again. The page (pages/event/config.vue) draws
// the form, and a save answers in JSON instead of a flash and a redirect.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { eventTypes, permission, effective, participation, time, audit, eventContext } from '@zury/core';
import type { Loose } from '@zury/core';
import { byId, type EventContext } from '../../event';
import { HttpError, forbidden, requireAuth } from '../../auth';
import { languageFor } from '../shell';
import * as form from '../../lib/event-org/form';
import * as inherit from '../../lib/event-org/inherit';
import * as events from '../../lib/event-org/events';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });

/** The event for an organizer page: signed in, the event found, its permissions in force (any of `perms`). */
export async function orgEvent(req: Req, reply: FastifyReply, ...perms: string[]): Promise<EventContext> {
  const c = await byId(req.subject, Number(req.params.id), typeof req.query.scope === 'string' && req.query.scope ? req.query.scope : null);
  if (!c) throw new HttpError(404, 'Event Not Found');
  req.permissions = c.permissions;
  await requireAuth(req, reply);
  if (perms.length && !perms.some((p) => c.permissions.has(p))) throw forbidden();
  return c;
}

/** For actions on the whole event: in a multi-wiki event only event-wide roles count. */
export function eventWide(c: EventContext, ...perms: string[]): void {
  const set = c.wikiScope || c.eventWikis.length > 1 ? c.scope.global : c.permissions;
  if (!perms.some((p) => set.has(p))) throw forbidden();
}

const whoOf = (req: Req): events.Who => ({ user: req.user as Loose | null, permissions: permission.globalPermissions(req.subject) });

// Events this one could move into: same type, run by this person as a global controller.
export async function moveTargets(req: Req, c: EventContext): Promise<Loose[]> {
  if (c.wikiScope || c.contest.editionId || c.eventWikis.length !== 1 || !c.scope.global.has('deleteAnything')) return [];
  const candidates = await prisma.contest.findMany({
    where: { type: c.contest.type, deletedAt: null, editionId: null, id: { not: c.contest.id } },
    include: { series: true, wikis: true },
    orderBy: { startDate: 'desc' },
    take: 100,
  });
  const allowed: Loose[] = [];
  for (const x of candidates) {
    const scope = await permission.contestScope(req.subject, x, { wikis: x.wikis.filter((w) => w.status !== 'pending').map((w) => w.wiki) });
    if (scope.global.has('manageEvent')) allowed.push({ id: x.id, title: x.title, path: x.path || `/contest/${x.id}`, wikis: x.wikis.length });
  }
  return allowed;
}

// Wiki names: English and the wiki's own.
async function wikiNames(dbs: string[]): Promise<Record<string, { name: string; localName: string }>> {
  const rows = dbs.length ? await prisma.wikiSite.findMany({ where: { dbname: { in: [...new Set(dbs)] } }, select: { dbname: true, name: true, localName: true } }) : [];
  const out: Record<string, { name: string; localName: string }> = {};
  for (const db of dbs) {
    const w = rows.find((r) => r.dbname === db);
    out[db] = { name: w?.name || db, localName: w?.localName && !(w.name || '').includes(w.localName) ? w.localName : '' };
  }
  return out;
}

// What the type list and each type's own fields need.
function typesView(): Loose {
  return Object.fromEntries(Object.entries(eventTypes.EVENT_TYPES).map(([key, td]) => {
    const d = form.defaultSettings(key);
    const keys = [...form.FEATURE_FIELDS.map(([k]) => k), 'registrationRequired'];
    return [key, {
      label: td.label,
      description: td.description,
      icon: (td as Loose).icon || null,
      entries: td.entries !== false,
      defaultNamespaces: td.defaultNamespaces,
      guide: td.guide || null,
      defaults: Object.fromEntries(keys.map((k) => [k, !!d[k]])),
      fields: td.fields.map((f) => ({ key: f.key, label: f.label, type: f.type, default: f.default, min: f.min, max: f.max, choices: f.choices || null })),
    }];
  }));
}

async function pageData(req: Req, c: EventContext, shown: { form: Loose; errors?: Loose }): Promise<Loose> {
  const contest = c.contest;
  const wikiMode = !!c.wikiScope;
  const can = (p: string) => c.permissions.has(p);
  const baseSettings = c.baseSettings || c.eventSettings;
  const [targets, inherited, editionAdmin, places] = await Promise.all([
    moveTargets(req, c),
    inherit.viewFor(contest, baseSettings).catch(() => []),
    c.edition && !wikiMode && (await events.canRunEdition(whoOf(req), c.edition)) ? `/series/${c.series!.slug}/${c.edition.slug}` : null,
    wikiMode || !c.scope.global.has('manageEvent') ? [] : events.placesFor(whoOf(req)),
  ]);
  const wikiScopeList = permission.eventWikiScope(req.subject);
  const names = await wikiNames([...c.allWikis.map((w) => w.wiki), shown.form.primaryWiki, ...(wikiScopeList || [])].filter(Boolean));
  const tzNow = String(shown.form.timezone || '');
  const dayOpts: Loose[] = time.dayStartOptions().map((o) => ({ ...o }));
  if (tzNow && time.isValidTimezone(tzNow)) {
    const off = time.offsetOf(tzNow);
    const m = dayOpts.find((o) => o.offset === off);
    if (m) m.zone = tzNow; else dayOpts.push({ offset: off, zone: tzNow });
    dayOpts.sort((x, y) => x.offset - y.offset);
  }
  // The draft's checklist (config.ejs).
  let todo: [string, string][] | null = null;
  if (can('editEvent') && !wikiMode && contest.status === 'draft') {
    const jury = await prisma.contestMembership.count({ where: { contestId: contest.id, role: 'jury', status: 'active' } });
    todo = ([
      [!contest.startDate || !contest.endDate, 'Set the start and end dates', 'basics'],
      [!c.eventWikis.length, 'Add at least one wiki', 'database'],
      [!contest.description, 'Write a short description', 'basics'],
      [c.settings.juryReviewEnabled && !jury, 'Add reviewers', 'access'],
    ] as [boolean, string, string][]).filter((x) => x[0]).map(([, label, pane]) => [label, pane]);
  }
  return {
    form: shown.form,
    errors: shown.errors || {},
    type: contest.type,
    types: typesView(),
    status: contest.status,
    draftType: contest.status === 'draft' && !contest.seriesId && !contest.editionId,
    wikiMode,
    wikiScope: c.wikiScope ? { wiki: c.wikiScope.wiki, code: c.wikiScope.code } : null,
    overridden: wikiMode ? [...(c.overridden as unknown as Set<string>)] : [],
    inherited,
    places,
    editionAdmin,
    moveTargets: targets,
    canManageWikis: !wikiMode && c.scope.isGlobalController,
    can: Object.fromEntries(['editEvent', 'manageEvent', 'deleteAnything'].map((p) => [p, can(p)])),
    contest: { id: contest.id, slug: contest.slug, path: contest.path, status: contest.status, seriesId: contest.seriesId, editionId: contest.editionId, timezone: contest.timezone },
    eventWikis: c.eventWikis.map((w) => ({ id: w.id, wiki: w.wiki, code: w.code, fountainCode: w.fountainCode, featherCode: w.featherCode })),
    allWikis: c.allWikis.map((w) => ({ id: w.id, wiki: w.wiki, code: w.code, status: w.status, fountainCode: w.fountainCode, fountainTrackOnly: w.fountainTrackOnly, fountainAuto: w.fountainAuto, fountainSyncedAt: w.fountainSyncedAt, href: contest.editionId && w.code === contest.slug ? c.eventBase : `${c.eventBase}/${w.code}` })),
    wikiNames: names,
    wikiScopeList,
    dateFields: form.DATE_FIELDS,
    projectCategories: form.PROJECT_CATEGORIES,
    ask: participation.ASK,
    dayOptions: dayOpts,
    todo,
    lang: languageFor(req),
  };
}

// The form for this page: a wiki part shows its own values.
function formFor(c: EventContext): Loose {
  const shown = c.wikiScope ? c.effectiveContest : c.contest;
  return form.toForm({ ...shown, series: c.edition ? null : c.series, editionOf: c.edition ? { ...c.edition, series: c.series } : null }, c.settings);
}

// Fields a wiki part always takes from the event.
const EVENT_ONLY = ['title', 'slug', 'seriesSlug', 'edition', 'organizingCommunity', 'primaryWiki', 'language', 'visibility', 'logoUrl', 'bannerUrl'];
const same = (a: unknown, b: unknown) => (a instanceof Date || b instanceof Date ? (a && (a as Date).getTime()) === (b && (b as Date).getTime()) : JSON.stringify(a) === JSON.stringify(b));

async function saveWikiConfig(req: Req, c: EventContext): Promise<Loose> {
  const type = c.contest.type;
  const eventForm = form.toForm({ ...c.contest, series: c.edition ? null : c.series, editionOf: c.edition ? { ...c.edition, series: c.series } : null }, c.baseSettings || c.eventSettings);
  const wiki = c.wikiScope!;
  const save = async (overrides: Loose) => prisma.$transaction(async (tx) => {
    await tx.contestWiki.update({ where: { id: wiki.id }, data: { overrides: JSON.stringify(overrides) } });
    const changed = [...Object.keys(overrides.contest).map((k) => `contest.${k}`), ...Object.keys(overrides.settings).map((k) => `settings.${k}`), ...Object.keys(overrides.typeConfig).map((k) => `type.${k}`)];
    await audit.record({ actorId: req.user!.id, contestId: c.contest.id, action: 'eventWiki.overridesSaved', entityType: 'ContestWiki', entityId: wiki.id, details: { wiki: wiki.wiki, overridden: changed } }, tx);
  });
  const body = req.body || {};
  if (body.reset) {
    await save({ contest: {}, settings: {}, typeConfig: {} });
    return { ok: true, success: say('This wiki now follows the event settings.') };
  }
  const merged: Loose = { ...body, type };
  for (const k of EVENT_ONLY) merged[k] = eventForm[k];
  const parsed = form.parse(merged, { type, wikiAllowed: () => true });
  if (Object.keys(parsed.errors).length) return { ok: false, errors: parsed.errors, form: { ...parsed.form, primaryWiki: wiki.wiki } };
  const baseline = form.parse({ ...eventForm, type }, { type, wikiAllowed: () => true });
  const typeValues = JSON.parse(parsed.settings.typeConfig);
  const baseType = JSON.parse(baseline.settings.typeConfig);
  const locked = Object.entries(await inherit.rulesFor(c.contest)).filter(([, r]) => r.mode === 'locked').map(([k]) => (inherit.KEYS[k].store === 'contest' ? `contest.${k}` : `settings.${inherit.KEYS[k].column || k}`));
  const chosen = [
    ...Object.keys(parsed.contest).filter((k) => !same(parsed.contest[k], baseline.contest[k])).map((k) => `contest.${k}`),
    ...Object.keys(parsed.settings).filter((k) => k !== 'typeConfig' && !same(parsed.settings[k], baseline.settings[k])).map((k) => `settings.${k}`),
    ...Object.keys(typeValues).filter((k) => !same(typeValues[k], baseType[k])).map((k) => `type.${k}`),
  ].filter((k) => !locked.includes(k));
  await save(effective.buildOverrides(parsed, typeValues, chosen));
  return { ok: true, success: chosen.length ? say(`Saved. ${chosen.length} setting${chosen.length === 1 ? '' : 's'} differ from the event.`) : say('Saved. This wiki follows the event settings.') };
}

async function saveConfig(req: Req, c: EventContext): Promise<Loose> {
  if (c.wikiScope) return saveWikiConfig(req, c);
  const body = req.body || {};
  const type = c.contest.status === 'draft' && eventTypes.EVENT_TYPES[body.type] ? body.type : c.contest.type;
  const loaded = await events.catalog();
  // An event may keep its primary wiki even if that wiki has since closed.
  const catalog = { ...loaded, open: (w: string) => w === c.contest.primaryWiki || loaded.open(w) };
  const wikiAllowed = (w: string) => w === c.contest.primaryWiki || permission.canUseWikiForEvents(req.subject, w);
  const parsed = form.parse({ ...body, type, extras_previous: c.settings.extras || '{}' }, { type, wikiAllowed, catalog });
  if (Object.keys(parsed.errors).length) return { ok: false, errors: parsed.errors, form: parsed.form };
  if (!(await events.mayPlace(whoOf(req), parsed.series, { seriesId: c.contest.seriesId, editionId: c.contest.editionId }))) {
    return { ok: false, errors: { seriesSlug: 'Only the organizers of that series or edition can add events to it.' }, form: parsed.form };
  }
  try {
    await events.update({ actorId: req.user!.id, contest: { ...c.contest, series: c.series }, settings: c.baseSettings || c.eventSettings, parsed, autoSlug: parsed.autoSlug });
  } catch (err) {
    if (err instanceof events.EventError) return { ok: false, errors: { [err.field || 'title']: err.message }, form: parsed.form };
    throw err;
  }
  // After saving: the fixed list joins and the eligible articles are fetched; says how it went.
  const notes: Loose[] = [{ kind: 'success', ...say('Event settings saved.') }];
  const r: Loose = await participation.afterSave({ actorId: req.user!.id, contest: c.contest }).catch((err: Error) => ({ eligibleError: err.message }));
  if (r.imported && r.imported.added) notes.push({ kind: 'success', ...say('{n} participants added from the list.', { n: r.imported.added }) });
  if (r.imported && r.imported.missing && r.imported.missing.length) notes.push({ kind: 'warning', ...say('Not added: {list}.', { list: r.imported.missing.slice(0, 20).join(', ') }) });
  if (r.eligible) notes.push({ kind: 'success', ...say('{n} eligible articles.', { n: r.eligible }) });
  if (r.eligibleError) notes.push({ kind: 'warning', ...say('The eligible articles could not be fetched: {error}', { error: r.eligibleError }) });
  if (parsed.lockedRefused && parsed.lockedRefused.length) notes.push({ kind: 'warning', text: 'Some settings are locked by the series or edition and were kept: {list}.', params: { list: parsed.lockedRefused.map((k) => inherit.KEYS[k].label) }, translate: ['list'] });
  // The address may have changed (a new slug, another series): the page goes there.
  const fresh = await prisma.contest.findUnique({ where: { id: c.contest.id }, select: { path: true } });
  const path = fresh?.path || c.eventBase;
  return { ok: true, notes, ...(path !== c.eventBase && { redirect: `${path}/config` }) };
}

export default async function orgConfigRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/config', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await orgEvent(req as Req, reply, 'editEvent', 'manageEvent');
    return pageData(req as Req, c, { form: formFor(c) });
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/config', async (req, reply) => {
    const c = await orgEvent(req as Req, reply, 'editEvent');
    const out = await saveConfig(req as Req, c);
    // Problems: the form comes back as it was sent, with them marked.
    if (!out.ok && out.errors) return { ...out, page: await pageData(req as Req, c, { form: out.form, errors: out.errors }) };
    return out;
  });

  // Is this address free? The live check under the form's address.
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/address', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await orgEvent(req as Req, reply, 'editEvent');
    const q = req.query;
    const excludeId = c.contest.id as number;
    const slug = String(q.slug || '').trim().toLowerCase();
    const bad = !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > 80;
    const parent: { seriesId: number | null; editionId: number | null } = { seriesId: null, editionId: null };
    const seriesSlug = String(q.series || '').trim().toLowerCase();
    if (seriesSlug) {
      const sr = await prisma.eventSeries.findUnique({ where: { slug: seriesSlug }, select: { id: true } });
      if (!sr) {
        // A new series: its name must be free at the top, and anything under it is.
        const taken = eventContext.RESERVED.has(seriesSlug) || !!(await prisma.contest.findFirst({ where: { path: `/${seriesSlug}` }, select: { id: true } }));
        return { free: !taken, path: `/${seriesSlug}/${slug}`, reason: taken ? 'series' : '' };
      }
      const ed = q.edition ? await prisma.edition.findUnique({ where: { seriesId_slug: { seriesId: sr.id, slug: String(q.edition) } }, select: { id: true } }) : null;
      if (ed) parent.editionId = ed.id;
      else parent.seriesId = sr.id;
    }
    if (parent.editionId) {
      // Under an edition: named by the wiki's code (/wam/2026/bn), one event per wiki.
      const code = q.wiki ? await events.defaultCode(String(q.wiki)) : slug;
      const free = await events.slugFree(code, parent, { excludeId });
      return { free, path: await events.pathFor(code, parent), reason: free ? '' : 'edition' };
    }
    if (bad) return { free: false, reason: 'form' };
    const free = await events.slugFree(slug, parent, { excludeId });
    let suggestion = '';
    if (!free) for (let i = 2; i < 50 && !suggestion; i++) if (await events.slugFree(`${slug.slice(0, 76)}-${i}`, parent, { excludeId })) suggestion = `${slug.slice(0, 76)}-${i}`;
    return { free, path: await events.pathFor(slug, parent), reason: free ? '' : 'taken', suggestion };
  });

  // Take the series' or edition's value again for one setting.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/config/follow', async (req, reply) => {
    const c = await orgEvent(req as Req, reply, 'editEvent');
    // The event's own settings change, not one wiki's part.
    eventWide(c, 'editEvent');
    try {
      await inherit.follow({ actorId: req.user!.id, contest: c.contest, key: String((req.body || {}).key || '') });
      return { ok: true, success: say('Saved.') };
    } catch (err) {
      if (!(err instanceof inherit.InheritError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  });

  // Refuse the series' or edition's update for one setting: the event keeps its current value as its own.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/config/keep', async (req, reply) => {
    const c = await orgEvent(req as Req, reply, 'editEvent');
    eventWide(c, 'editEvent');
    try {
      await inherit.keepOwn({ actorId: req.user!.id, contest: c.contest, key: String((req.body || {}).key || '') });
      return { ok: true, success: say('Saved.') };
    } catch (err) {
      if (!(err instanceof inherit.InheritError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  });
}
