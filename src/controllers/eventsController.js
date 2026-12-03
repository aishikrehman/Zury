const prisma = require('../config/prisma');
const contestService = require('../services/contestService');
const contestForm = require('../services/contestFormService');
const eventService = require('../services/eventService');
const { canUseWikiForEvents } = require('../services/permissionService');
const { EVENT_TYPES } = require('../events/eventTypes');
const catalogService = require('../wiki/catalogService');
const { CONTEST_TYPES, STATUS_GROUPS } = require('../utils/contestLabels');
const membershipService = require('../services/membershipService');
const userDirectory = require('../services/userDirectoryService');
const { eventPath } = require('../utils/format');
const scopeRoles = require('../services/scopeRoleService');

const GROUP_TITLES = { active: 'Active events', upcoming: 'Upcoming events', completed: 'Completed events' };

async function index(req, res, next) {
  try {
    const group = STATUS_GROUPS[req.params.group] ? req.params.group : undefined;
    const filters = {
      group,
      type: CONTEST_TYPES[req.query.type] ? req.query.type : '',
      wiki: typeof req.query.wiki === 'string' ? req.query.wiki.slice(0, 64) : '',
      q: typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '',
      sort: contestService.SORTS[req.query.sort] ? req.query.sort : 'newest',
      project: require('../utils/projectStyle').PROJECTS[req.query.project] ? req.query.project : '',
      // Three views: by series (default), all as cards, a list.
      view: ['all', 'list'].includes(req.query.view) ? req.query.view : 'series',
    };
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const grouped = filters.view === 'series';
    let result;
    if (grouped) {
      // Cards view: a page holds 12 cards, and one edition's (or series') events are one card,
      // so they are never split across pages. Running first, then upcoming, then finished.
      const all = await contestService.listPublic({ ...filters, page: 1, perPage: 3000 });
      const { STATUS_GROUPS } = require('../utils/contestLabels');
      const rank = (c) => (STATUS_GROUPS.active.includes(c.status) || c.status === 'paused' ? 0 : STATUS_GROUPS.upcoming.includes(c.status) || c.status === 'draft' ? 1 : 2);
      const keyOf = (c) => {
        const sr = (c.editionOf && c.editionOf.series) || c.series;
        return !sr ? `one:${c.id}` : c.editionId ? `${rank(c)}:e${c.editionId}` : `${rank(c)}:s${sr.slug}`;
      };
      const units = new Map();
      for (const c of all.items) { const k = keyOf(c); if (!units.has(k)) units.set(k, { rank: rank(c), items: [] }); units.get(k).items.push(c); }
      const ordered = [...units.values()].sort((a, b) => a.rank - b.rank);
      const per = 12;
      const pages = Math.max(1, Math.ceil(ordered.length / per));
      const p = Math.min(page, pages);
      result = { ...all, items: ordered.slice((p - 1) * per, p * per).flatMap((u) => u.items), page: p, perPage: per, pages, total: all.total };
    } else {
      result = await contestService.listPublic({ ...filters, page, perPage: filters.view === 'list' ? 30 : 12 });
    }
    // Entries and accepted per event, for the series cards' totals.
    const counts = {};
    if (result.items.length) {
      const rows = await require('../config/prisma').submission.groupBy({ by: ['contestId', 'status'], where: { contestId: { in: result.items.map((c) => c.id) }, status: { not: 'withdrawn' } }, _count: { _all: true } });
      for (const r of rows) { const c = counts[r.contestId] || (counts[r.contestId] = { entries: 0, accepted: 0 }); c.entries += r._count._all; if (r.status === 'approved') c.accepted += r._count._all; }
    }
    res.render('pages/events/index', {
      entryCounts: counts,
      title: `${GROUP_TITLES[group] || 'All events'} — Zury`,
      heading: GROUP_TITLES[group] || 'All events',
      filters,
      result,
      groups: Object.keys(GROUP_TITLES),
      PROJECTS: require('../utils/projectStyle').PROJECTS,
    });
  } catch (err) {
    next(err);
  }
}

// The type is chosen on the first page; ?type= preselects it (from "Create" links per type).
const PROJECTS = ['wikipedia', 'wikibooks', 'wiktionary', 'wikisource'];
function renderForm(res, { type, form, errors = {}, status = 200 }) {
  const p = (res.req.body && res.req.body.project) || res.req.query.project;
  res.locals.project = PROJECTS.includes(p) ? p : '';
  res.status(status).render('pages/events/create', {
    title: 'Create an event — Zury',
    type: EVENT_TYPES[type] ? type : '',
    typeDef: EVENT_TYPES[type] || null,
    form,
    errors,
  });
}

async function createForm(req, res, next) {
  // In a series every event has the series' type: straight to that type's form.
  if (/^[a-z0-9-]{1,80}$/.test(req.query.series || '')) {
    const sr = await prisma.eventSeries.findFirst({ where: { slug: req.query.series, deletedAt: null }, select: { id: true } }).catch(() => null);
    const fixed = sr ? await require('../services/editionService').seriesType(sr.id) : null;
    if (fixed && req.query.type !== fixed) {
      const q = new URLSearchParams({ ...req.query, type: fixed });
      return res.redirect(`/create/event?${q}`);
    }
    res.locals.typeFixed = !!fixed;
  }
  const type = EVENT_TYPES[req.query.type] ? req.query.type : '';
  const form = contestForm.newForm(type || 'writing');
  if (!type) form.type = '';
  // Wiktionary entries are short: no word or size minimum.
  if (req.query.project === 'wiktionary') { form.type_minWordCount = 0; form.type_minBytes = 0; }
  // From a series or edition page: the event is created there.
  if (/^[a-z0-9-]{1,80}$/.test(req.query.series || '')) form.seriesSlug = req.query.series;
  if (/^[a-z0-9-]{1,20}$/.test(req.query.edition || '')) form.edition = req.query.edition;
  renderForm(res, { type, form });
}

// Co-organizers and jury named on the form; people who can't be added are reported, not fatal.
async function addStartingTeam(req, contest, settings) {
  const problems = [];
  for (const [field, role] of [['organizers', 'organizer'], ['jury', 'jury']]) {
    for (const name of [].concat(req.body[field] || []).map((n) => String(n).trim()).filter(Boolean).slice(0, 20)) {
      try {
        const user = await userDirectory.findOrImport(name);
        if (!user) throw new Error(`No Wikimedia user named “${name}”.`);
        if (user.id === req.user.id && role === 'organizer') continue;
        await membershipService.addMember({ actorId: req.user.id, contest, settings, user, role });
      } catch (err) {
        problems.push(err.message);
      }
    }
  }
  return problems;
}

async function create(req, res, next) {
  const { type } = req.body;
  if (!EVENT_TYPES[type]) {
    return renderForm(res, { type: '', form: { ...contestForm.newForm('writing'), ...req.body, type: '' }, errors: { type: 'Choose the type of event.' }, status: 422 });
  }
  let catalog;
  try {
    catalog = await catalogService.validators();
  } catch (err) {
    return next(err);
  }
  const parsed = contestForm.parse(req.body, { type, wikiAllowed: (w) => canUseWikiForEvents(req.subject, w), catalog });
  if (Object.keys(parsed.errors).length) {
    return renderForm(res, { type, form: parsed.form, errors: parsed.errors, status: 422 });
  }
  if (!(await scopeRoles.mayPlace(req, parsed.series))) {
    return renderForm(res, { type, form: parsed.form, errors: { seriesSlug: 'Only the organizers of that series or edition can add events to it.' }, status: 403 });
  }
  try {
    const contest = await eventService.create({
      actorId: req.user.id,
      type,
      parsed,
      autoSlug: parsed.autoSlug,
    });
    const problems = await addStartingTeam(req, contest, { ...contestForm.defaultSettings(type), ...parsed.settings });
    if (!(await require('../services/approvalService').canApproveWiki(req, contest.primaryWiki))) {
      await prisma.contest.update({ where: { id: contest.id }, data: { approval: 'pending' } });
      require('../services/approvalService').notifyApprovers(contest).catch(() => null);
      req.flash('warning', req.t('The event waits for approval before it can be published. Its wiki’s local admins and Zury’s administrators have been told.'));
    }
    req.flash('success', 'Event created as a draft. Review the settings, then publish it when ready.');
    if (problems.length) req.flash('warning', `Not added: ${problems.join(' ')}`);
    const pr = await require('../services/participationService').afterSave({ actorId: req.user.id, contest }).catch(() => ({}));
    if (pr.eligibleError) req.flash('warning', req.t('The eligible articles could not be fetched: {error}', { error: pr.eligibleError }));
    const full = await prisma.contest.findUnique({ where: { id: contest.id }, select: { id: true, path: true } });
    res.redirect(`${eventPath(full)}/config`);
  } catch (err) {
    if (err instanceof eventService.EventError) {
      return renderForm(res, { type, form: parsed.form, errors: { [err.field]: err.message }, status: 422 });
    }
    next(err);
  }
}

// /<series>: every edition of a recurring event. Unknown slugs fall through to 404.
// Its organizers (a series role) and people who manage every event run it and start editions.
function canRunSeries(req, seriesId) {
  return scopeRoles.canRunSeries(req, seriesId);
}

function seriesForm(req, res) {
  res.render('pages/events/seriesNew', { title: 'New series — Zury', form: { slug: '', title: '', description: '' }, errors: {} });
}

async function createSeries(req, res, next) {
  const seriesService = require('../services/seriesService');
  try {
    const created = await seriesService.create({ actorId: req.user.id, slug: req.body.slug, title: req.body.title, description: req.body.description });
    req.flash('success', 'Series created. Create its first edition with “Part of” set to it.');
    res.redirect(`/${created.slug}`);
  } catch (err) {
    if (!(err instanceof seriesService.SeriesError)) return next(err);
    res.status(400).render('pages/events/seriesNew', { title: 'New series — Zury', form: req.body, errors: { [err.field || 'title']: err.message } });
  }
}

async function nextEdition(req, res, next) {
  const seriesService = require('../services/seriesService');
  try {
    const found = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } });
    if (!found) return next();
    if (!(await canRunSeries(req, found.id))) {
      const err = new Error("You don't have permission to do that.");
      err.status = 403;
      return next(err);
    }
    const created = await seriesService.nextEdition({ actorId: req.user.id, series: found });
    req.flash('success', 'The next edition is ready, with a draft copy of each event: check their dates and settings, then publish them.');
    res.redirect(`/${found.slug}/${created.slug}`);
  } catch (err) {
    const seriesService = require('../services/seriesService');
    if (!(err instanceof seriesService.SeriesError || err instanceof require('../services/structureService').StructureError)) return next(err);
    req.flash('danger', req.t(err.message));
    res.redirect(`/${req.params.series}`);
  }
}

// /series: every series and its editions, to edit or extend.




function forbiddenPage(next) {
  const err = new Error("You don't have permission to do that.");
  err.status = 403;
  return next(err);
}

async function seriesAction(req, res, next) {
  const seriesService = require('../services/seriesService');
  try {
    const found = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } });
    if (!found) return next();
    if (!(await canRunSeries(req, found.id))) {
      const err = new Error("You don't have permission to do that.");
      err.status = 403;
      return next(err);
    }
    if (req.params.action === 'delete') {
      // An empty series; or, with everything inside, once its address is typed to confirm.
      const all = req.body.all === '1';
      if (all && String(req.body.confirmation || '').trim() !== found.slug) throw new (require('../services/structureService').StructureError)('Type the address exactly to confirm.');
      await require('../services/structureService').deleteLevel({ actorId: req.user.id, level: { seriesId: found.id }, withEvents: all });
      req.flash('success', req.t('Series deleted.'));
    } else {
      const { _csrf, back, ...fields } = req.body;
      await seriesService.update({ actorId: req.user.id, series: found, ...fields });
      req.flash('success', 'Saved.');
    }
  } catch (err) {
    if (!(err instanceof seriesService.SeriesError) && !(err instanceof require('../services/structureService').StructureError)) return next(err);
    req.flash('danger', req.t(err.message));
    if (req.params.action === 'delete') return res.redirect(`/${req.params.series}?tab=settings`);
  }
  res.redirect(req.params.action === 'delete' ? '/series' : `/${req.params.series}${req.body.back === 'overview' ? '' : '?tab=settings'}`);
}


module.exports = { index, createForm, create, seriesForm, createSeries, nextEdition, seriesAction };

// A series' first edition from a few fields: edition, type, wiki and dates. The rest has
// sensible defaults; the organizer fine-tunes it in the edition's settings afterwards.
// A new, empty edition of a series (events are added to it afterwards).
async function firstEdition(req, res, next) {
  const seriesService = require('../services/seriesService');
  const series = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } }).catch(() => null);
  if (!series) return next();
  try {
    if (!(await canRunSeries(req, series.id))) {
      const err = new Error("You don't have permission to do that.");
      err.status = 403;
      return next(err);
    }
    const day = (v, end) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? new Date(`${v}T${end ? '23:59:59' : '00:00:00'}Z`) : null);
    const edition = await seriesService.createEdition({
      actorId: req.user.id, series, slug: req.body.edition, title: req.body.title, startDate: day(req.body.startDate), endDate: day(req.body.endDate, true),
    });
      if (!req.permissions.has('approveEvents')) await prisma.edition.update({ where: { id: edition.id }, data: { approval: 'pending' } });
    req.flash('success', req.t('Edition created. Add its events next.'));
    res.redirect(`/${series.slug}/${edition.slug}`);
  } catch (err) {
    if (!(err instanceof seriesService.SeriesError)) return next(err);
    req.flash('danger', req.t(err.message));
    res.redirect(`/${series.slug}`);
  }
}
module.exports.firstEdition = firstEdition;

// People of a series and its editions: a role on one level, optionally for everything below it.
// Series organizers give roles anywhere in the series; an edition's organizers only on that edition.
async function peopleAction(req, res, next, fn) {
  try {
    const sr = await prisma.eventSeries.findUnique({ where: { slug: req.params.series }, include: { editionRecords: { where: { deletedAt: null }, select: { id: true, slug: true, seriesId: true } } } });
    if (!sr) return next();
    const runsSeries = await canRunSeries(req, sr.id);
    const editionIds = [];
    for (const e of sr.editionRecords) if (runsSeries || (await scopeRoles.canRunEdition(req, e))) editionIds.push(e.id);
    if (!runsSeries && !editionIds.length) return forbiddenPage(next);
    await fn({ sr, runsSeries, editionIds });
  } catch (err) {
    if (!(err instanceof scopeRoles.ScopeRoleError)) return next(err);
    req.flash('danger', req.t(err.message));
  }
  const tab = 'settings';
  const ed = Number(req.body.editionId) ? await prisma.edition.findUnique({ where: { id: Number(req.body.editionId) }, select: { slug: true } }) : null;
  res.redirect(ed ? `/series/${req.params.series}/${ed.slug}?tab=${tab}` : `/${req.params.series}?tab=${tab}`);
}

function grantRole(req, res, next) {
  return peopleAction(req, res, next, async ({ sr, runsSeries, editionIds }) => {
    const editionId = Number(req.body.editionId) || null;
    if (editionId ? !editionIds.includes(editionId) : !runsSeries) throw new scopeRoles.ScopeRoleError("You can't give roles there.");
    await scopeRoles.grant({ actorId: req.user.id, username: req.body.username, role: req.body.role, level: editionId ? { editionId } : { seriesId: sr.id }, appliesToChildren: req.body.appliesToChildren === 'on' });
    req.flash('success', req.t('Role given.'));
  });
}

function revokeRole(req, res, next) {
  return peopleAction(req, res, next, async ({ sr, runsSeries, editionIds }) => {
    await scopeRoles.revoke({ actorId: req.user.id, id: Number(req.params.id), seriesId: runsSeries ? sr.id : -1, editionIds });
    req.flash('success', req.t('Role removed.'));
  });
}
module.exports.grantRole = grantRole;
module.exports.revokeRole = revokeRole;

// Settings a series or edition gives the events below (locked, default or optional).
function setLevelSetting(req, res, next) {
  const inherit = require('../services/inheritService');
  return peopleAction(req, res, next, async ({ sr, runsSeries, editionIds }) => {
    const editionId = Number(req.body.editionId) || null;
    if (editionId ? !editionIds.includes(editionId) : !runsSeries) throw new scopeRoles.ScopeRoleError("You can't change settings there.");
    try {
      const { changed, events } = await inherit.setRule({ actorId: req.user.id, level: editionId ? { editionId } : { seriesId: sr.id }, key: req.body.key, value: req.body.value, mode: req.body.mode });
      req.flash('success', req.t('Saved. {changed} of {events} events below changed.', { changed, events }));
    } catch (err) {
      if (err instanceof inherit.InheritError) throw new scopeRoles.ScopeRoleError(err.message);
      throw err;
    }
  });
}

function removeLevelSetting(req, res, next) {
  const inherit = require('../services/inheritService');
  return peopleAction(req, res, next, async ({ sr, runsSeries, editionIds }) => {
    try {
      await inherit.removeRule({ actorId: req.user.id, id: Number(req.params.id), seriesId: runsSeries ? sr.id : -1, editionIds });
    } catch (err) {
      if (err instanceof inherit.InheritError) throw new scopeRoles.ScopeRoleError(err.message);
      throw err;
    }
    req.flash('success', req.t('Removed. Events below keep their current values as their own.'));
  });
}
module.exports.setLevelSetting = setLevelSetting;
module.exports.removeLevelSetting = removeLevelSetting;

// The edition named in the address, for adding events to it; null when there is none.
async function editionFromParams(req) {
  const sr = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } });
  if (!sr) return null;
  const edition = await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: req.params.edition, deletedAt: null } });
  return edition ? { sr, edition } : null;
}

// /wam/2026 → "Add event" → "Import from Fountain": the editathon becomes an event of this edition.
async function editionFountain(req, res, next) {
  const fountain = require('../services/fountainService');
  const found = await editionFromParams(req).catch(next);
  if (!found) return next();
  const { sr, edition } = found;
  const back = `/${sr.slug}/${edition.slug}`;
  if (!(await scopeRoles.canRunEdition(req, edition))) return forbiddenPage(next);
  try {
    const type = ['writing', 'editathon'].includes(req.body.type) ? req.body.type : 'writing';
    const track = req.body.mode !== 'import';
    const trackers = require('../services/trackerService');
    // One link per line; a CampWiz line may carry its Commons category after "|".
    const lines = String(req.body.code || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 50);
    let done = 0; const failed = [];
    for (const line of lines) {
      const [link, cat] = line.split('|').map((x) => x.trim());
      try {
        if (/feather/i.test(link)) {
          // Feather: a contest becomes an event here, an umbrella brings all its contests; or only tracked.
          if (track) await trackers.add({ level: 'edition', levelId: edition.id, kind: 'feather', code: link, actorId: req.user.id });
          else {
            const since = new Date();
            const r = await require('../services/featherService').importEvent({ actorId: req.user.id, input: link, type, trackOnly: false, series: { slug: sr.slug, edition: edition.slug, title: sr.title }, kind: '' });
            const approvals = require('../services/approvalService');
            const fresh = r.contest ? (r.existed ? [] : [r.contest.id]) : (await prisma.contest.findMany({ where: { createdById: req.user.id, createdAt: { gte: since }, deletedAt: null }, select: { id: true } })).map((x) => x.id);
            let held = 0; for (const id of fresh) if (await approvals.hold(req, id)) held += 1;
            if (held) req.flash('warning', req.t('The event waits for approval before it can be published. Its wiki’s local admins and Zury’s administrators have been told.'));
          }
        } else if (/campwiz/i.test(link) || cat) {
          await trackers.add({ level: 'edition', levelId: edition.id, kind: 'campwiz', code: link, category: cat || '', actorId: req.user.id });
        } else if (track) {
          await trackers.add({ level: 'edition', levelId: edition.id, kind: 'fountain', code: link, actorId: req.user.id });
        } else {
          await fountain.importEvent({ actorId: req.user.id, input: link, type, series: { slug: sr.slug, edition: edition.slug, title: sr.title } });
        }
        done += 1;
      } catch (e) { failed.push(`${link}: ${req.t(e.message)}`); }
    }
    if (done) req.flash('success', req.t('{n} added.', { n: done }));
    if (failed.length) req.flash('danger', failed.join(' · '));
    res.redirect(track ? `${back}?tab=statistics` : back);
  } catch (err) {
    const { EventWikiError } = require('../services/eventWikiService');
    if (!(err instanceof fountain.FountainError || err instanceof EventWikiError || err instanceof eventService.EventError)) return next(err);
    req.flash('danger', req.t(err.message));
    res.redirect(back);
  }
}

module.exports.editionFountain = editionFountain;

// Stage 5 on an edition or a series: copy an edition, archive or unarchive a level.
async function levelAction(req, res, next) {
  const structureService = require('../services/structureService');
  const back = `${req.params.edition ? `/series/${req.params.series}/${req.params.edition}` : `/${req.params.series}`}${req.body && req.body.back === 'overview' ? '' : '?tab=settings'}`;
  try {
    const sr = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } });
    if (!sr) return next();
    let edition = null;
    if (req.params.edition) {
      edition = await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: req.params.edition, deletedAt: null } });
      if (!edition) return next();
    }
    const allowed = edition ? await scopeRoles.canRunEdition(req, edition) : await canRunSeries(req, sr.id);
    // Copying an edition makes a new one in the series: that is for those who run the series.
    if (!allowed || (req.params.action === 'copy' && !(await canRunSeries(req, sr.id)))) return forbiddenPage(next);
    const level = edition ? { editionId: edition.id } : { seriesId: sr.id };
    if (req.params.action === 'delete') {
      if (!req.permissions.has('deleteAnything')) return forbiddenPage(next);
      const all = req.body.all === '1';
      if (all && String(req.body.confirmation || '').trim() !== edition.slug) throw new structureService.StructureError('Type the address exactly to confirm.');
      await structureService.deleteLevel({ actorId: req.user.id, level, withEvents: all });
      req.flash('success', req.t('Edition deleted.'));
      return res.redirect(`/${sr.slug}?tab=overview`);
    }
    if (req.params.action === 'update') {
      const title = String(req.body.title || '').trim().slice(0, 200);
      if (!title) throw new structureService.StructureError('Give the edition a title.');
      const day = (v, end) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? new Date(`${v}T${end ? '23:59:59' : '00:00:00'}Z`) : null);
      const startDate = day(req.body.startDate);
      const endDate = day(req.body.endDate, true);
      if (startDate && endDate && endDate < startDate) throw new structureService.StructureError('The end date must be after the start date.');
      const data = { title, description: String(req.body.description || '').trim().slice(0, 2000), startDate, endDate };
      // The rest only when the settings form sends it (an inline edit sends a few fields).
      if (req.body.identifier !== undefined) data.identifier = String(req.body.identifier).trim().slice(0, 100) || edition.slug;
      if (req.body.cycleType !== undefined) data.cycleType = ['annual', 'season', 'phase', 'special', 'other'].includes(req.body.cycleType) ? req.body.cycleType : null;
      if (req.body.year !== undefined) {
        const y = Number.parseInt(req.body.year, 10);
        data.year = Number.isInteger(y) && y >= 1900 && y <= 2200 ? y : null;
      }
      if (req.body.logoUrl !== undefined) { const u = String(req.body.logoUrl).trim().slice(0, 1000); data.logoUrl = /^https:\/\//.test(u) ? u : null; }
      if (req.body.prizes !== undefined) data.prizes = JSON.stringify(require('../services/extrasService').parsePrizes(req.body.prizes));
      if (req.body.visibility !== undefined) data.visibility = ['public', 'unlisted', 'private'].includes(req.body.visibility) ? req.body.visibility : 'public';
      // Archived has its own button.
      if (req.body.status !== undefined && ['draft', 'planned', 'upcoming', 'active', 'completed', 'cancelled'].includes(req.body.status) && edition.status !== 'archived') data.status = req.body.status;
      // A new address: the edition and every event in it move there (the old address stops).
      const newSlug = String(req.body.slug || '').trim().toLowerCase();
      if (newSlug && newSlug !== edition.slug) {
        if (!/^[a-z0-9][a-z0-9-]{0,19}$/.test(newSlug) || ['new-edition', 'detach', 'order', 'deleted', 'settings', 'people', 'fountain'].includes(newSlug)) throw new structureService.StructureError('Give the edition a short address, such as 2026.');
        if (await prisma.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId: sr.id, slug: newSlug } } })) throw new structureService.StructureError(`/${sr.slug}/${newSlug} is taken.`);
        await prisma.$transaction(async (tx) => {
          await tx.edition.update({ where: { id: edition.id }, data: { slug: newSlug, ...(data.identifier === edition.slug && { identifier: newSlug }), ...(data.title && data.title.includes(edition.slug) && { title: data.title.split(edition.slug).join(newSlug) }) } });
          await tx.seriesSlug.updateMany({ where: { editionId: edition.id }, data: { slug: newSlug } });
          for (const ev of await tx.contest.findMany({ where: { editionId: edition.id, deletedAt: null }, select: { id: true } })) await require('../services/editionService').sync(ev.id, tx);
        });
        edition.slug = newSlug;
        if (data.identifier === req.body.identifier && /^d{4}$/.test(newSlug)) data.year = Number(newSlug);
      }
      await prisma.edition.update({ where: { id: edition.id }, data });
      await require('../services/auditService').record({ actorId: req.user.id, action: 'edition.updated', entityType: 'Edition', entityId: edition.id, details: { title } });
      req.flash('success', req.t('Saved.'));
      return res.redirect(`${req.body && req.body.back === 'overview' ? '' : ''}/series/${sr.slug}/${edition.slug}${req.body && req.body.back === 'overview' ? '' : '?tab=settings'}`);
    }
    if (req.params.action === 'copy') {
      const years = Math.max(0, Math.min(10, Number.parseInt(req.body.years, 10) || 0));
      const created = await structureService.copyEdition({ actorId: req.user.id, edition, slug: req.body.slug, title: req.body.title, years });
      req.flash('success', req.t('Edition copied, with a draft of each event. Check their dates and settings, then publish them.'));
      return res.redirect(`/${sr.slug}/${created.slug}`);
    }
    if (req.params.action === 'archive') {
      await structureService.archive({ actorId: req.user.id, level });
      req.flash('success', req.t('Archived.'));
    } else {
      await structureService.unarchive({ actorId: req.user.id, level });
      req.flash('success', req.t('Taken out of the archive.'));
    }
    res.redirect(back);
  } catch (err) {
    if (!(err instanceof structureService.StructureError)) return next(err);
    req.flash('danger', req.t(err.message));
    res.redirect(back);
  }
}
module.exports.levelAction = levelAction;

// The series page (/wam) and the edition page (/wam/2026), in tabs. Settings and People are for
// those who run that level, and hold that level's own settings and roles only.
// Three tabs: overview (with editions and direct events), statistics, settings (with organizers).
const SERIES_TABS = ['overview', 'statistics', 'settings'];
const EDITION_TABS = ['overview', 'statistics', 'settings'];
const tabOf = (q, list) => (list.includes(q) ? q : 'overview');
const RUNNERS_ONLY = ['settings', 'people'];


async function levelExtras(level, tab) {
  const inherit = require('../services/inheritService');
  if (tab === 'statistics') {
    const tk = require('../services/trackerService');
    return { trackers: await tk.withNumbers(await tk.list(level.editionId ? 'edition' : 'series', level.editionId || level.seriesId)) };
  }
  if (tab === 'settings') {
    const inside = await require('../services/structureService').impact(level);
    const ids = level.editionId ? { seriesId: -1, editionIds: [level.editionId] } : { seriesId: level.seriesId };
    const [rules, history] = await Promise.all([
      prisma.levelSetting.findMany({ where: level, orderBy: { key: 'asc' } }),
      inherit.history(ids),
    ]);
    const levelTrackers = await require('../services/trackerService').list(level.editionId ? 'edition' : 'series', level.editionId || level.seriesId);
    return { rules, history, KEYS: inherit.KEYS, inside, levelTrackers, ...(await levelExtras(level, 'people')) };
  }
  if (tab === 'people') {
    const people = await prisma.scopeRole.findMany({ where: level, include: { user: { select: { id: true, username: true } } }, orderBy: [{ role: 'asc' }, { assignedAt: 'asc' }] });
    // An edition also has the series' people whose role reaches its editions (shown apart, managed on the series).
    let inherited = [];
    if (level.editionId) {
      const ed1 = await prisma.edition.findUnique({ where: { id: level.editionId }, select: { seriesId: true } });
      inherited = await prisma.scopeRole.findMany({ where: { seriesId: ed1.seriesId, appliesToChildren: true }, include: { user: { select: { id: true, username: true } } }, orderBy: [{ role: 'asc' }] });
    }
    return { people, inherited, ROLES: scopeRoles.ROLES };
  }
  return {};
}

async function seriesPage(req, res, next) {
  try {
    const { RESERVED } = require('../middleware/permissions');
    if (RESERVED.has(req.params.series)) return next();
    const found = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } });
    if (!found || found.deletedAt) return next();
    // A draft series with a published event in it is active.
    if (found.status === 'draft' && (await prisma.contest.count({ where: { deletedAt: null, status: { notIn: ['draft'] }, OR: [{ seriesId: found.id }, { editionOf: { seriesId: found.id } }] } }))) { await prisma.eventSeries.update({ where: { id: found.id }, data: { status: 'active' } }); found.status = 'active'; }
    const canRun = await canRunSeries(req, found.id);
    // A draft or private series is only for those who run it.
    if (!canRun && (found.status === 'draft' || found.visibility === 'private')) return next();
    let tab = tabOf(req.query.tab, SERIES_TABS);
    if (!canRun && RUNNERS_ONLY.includes(tab)) tab = 'overview';
    // The series' chat button (signed in; not for drafts or archived series).
    if (req.user && res.locals.features.levelChat && !['draft', 'archived'].includes(found.status) && found.visibility !== 'private') res.locals.levelChat = `s${found.id}`;
    const directEvents = await prisma.contest.findMany({
      where: { seriesId: found.id, deletedAt: null, ...(canRun ? {} : { visibility: 'public', status: { not: 'draft' } }) },
      orderBy: [{ sortOrder: 'asc' }, { startDate: 'desc' }],
      select: contestService.CARD_SELECT,
    });
    const summary = await require('../services/seriesService').summary(found.id, { drafts: canRun });
    const stats = require('../services/statsService');
    // The whole series at once: a person or an entry in several editions counts once.
    const totals = await stats.rollup([...summary.flatMap((e) => e.events.map((ev) => ev.id)), ...directEvents.map((ev) => ev.id)]);
    const rows = summary.map((e) => ({ label: e.slug, sub: e.title, href: `/${found.slug}/${e.slug}`, status: e.status, stats: e }));
    const each = await stats.rollupEach(directEvents.map((ev) => ev.id));
    for (const c of directEvents) rows.push({ label: c.title, sub: req.t('Event of the series'), href: eventPath(c), status: c.status, stats: each.get(c.id) });
    const levelIds = [...summary.flatMap((e) => e.events.map((ev) => ev.id)), ...directEvents.map((ev) => ev.id)];
    const wikiRows = tab === 'statistics' ? await stats.byWiki(levelIds) : [];
    // The all-time leaderboard (insights) takes the place of the plain participant table here.
    res.locals.topPeople = [];
    res.locals.fountainCount = canRun ? await prisma.contestWiki.count({ where: { contestId: { in: levelIds }, fountainCode: { not: '' } } }) : 0;
    const seriesService = require('../services/seriesService');
    const insights = ['overview', 'statistics', 'editions'].includes(tab) ? await seriesService.insights(summary) : { trend: [], leaders: [], fame: [] };
    const current = seriesService.currentOf(summary);
    const latest = [...summary].sort((a, b) => seriesService.when(b) - seriesService.when(a))[0] || null;
    res.render('pages/events/series', { insights, current, latest, wikiRows, title: `${found.title} — Zury`, series: found, editions: summary, directEvents, summary, totals, rows, canRun, tab, ...(await levelExtras({ seriesId: found.id }, tab)) });
  } catch (err) {
    next(err);
  }
}

async function editionTabs(req, res, next) {
  try {
    const { RESERVED } = require('../middleware/permissions');
    if (RESERVED.has(req.params.series)) return next();
    const sr = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } });
    if (!sr) return next();
    const entry = await prisma.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId: sr.id, slug: req.params.edition } } });
    if (!entry || !entry.editionId) return next(); // a direct event of the series, or nothing
    const edition = await prisma.edition.findFirst({ where: { id: entry.editionId, deletedAt: null } });
    if (!edition) return next();
    // A draft edition (and its series) with a published event in it is active.
    if (edition.status === 'draft' && (await prisma.contest.count({ where: { deletedAt: null, editionId: edition.id, status: { notIn: ['draft'] } } }))) {
      await prisma.edition.update({ where: { id: edition.id }, data: { status: 'active' } }); edition.status = 'active';
      if (sr.status === 'draft') await prisma.eventSeries.update({ where: { id: sr.id }, data: { status: 'active' } });
    }
    // Its event, when it has one, is at this address; the edition's own tabs are under /series.
    if (!req.path.startsWith('/series/') && (await prisma.contest.findFirst({ where: { path: `/${sr.slug}/${edition.slug}`, deletedAt: null }, select: { id: true } }))) return next();
    // The edition's own people (or the series' with a role for its children) see its drafts.
    const canRun = await scopeRoles.canRunEdition(req, edition);
    const canSee = canRun || (await scopeRoles.canSeeEdition(req, edition));
    let tab = tabOf(req.query.tab, EDITION_TABS);
    // A draft edition stays hidden, unless it already holds a public event (whose page links up to it).
    const hasPublic = !canSee && edition.visibility !== 'private' && edition.status === 'draft'
      ? await prisma.contest.count({ where: { editionId: edition.id, deletedAt: null, visibility: 'public', status: { not: 'draft' } } })
      : 0;
    if (!canSee && (edition.visibility === 'private' || (edition.status === 'draft' && !hasPublic))) return next();
    if (!canRun && RUNNERS_ONLY.includes(tab)) tab = 'overview';
    // An edition's statistics live on its overview, below the events.
    if (tab === 'statistics') tab = 'overview';
    if (req.user && res.locals.features.levelChat && !['draft', 'archived'].includes(edition.status) && edition.visibility !== 'private') res.locals.levelChat = `x${edition.id}`;
    const events = await prisma.contest.findMany({
      where: { editionId: edition.id, deletedAt: null, ...(canSee ? {} : { visibility: 'public', status: { not: 'draft' } }) },
      orderBy: { startDate: 'asc' },
      select: contestService.CARD_SELECT,
    });
    // Running events first, then the rest, finished ones last (each by start date).
    const rank = (c) => (c.status === 'active' ? 0 : ['completed', 'archived', 'cancelled'].includes(c.status) || (c.endDate && new Date(c.endDate) < new Date()) ? 2 : 1);
    events.sort((a, b) => rank(a) - rank(b) || (a.startDate ? new Date(a.startDate) : 0) - (b.startDate ? new Date(b.startDate) : 0));
    const stats = require('../services/statsService');
    let totals = null;
    let rows = [];
    if (tab === 'overview' || tab === 'statistics') {
      totals = await stats.rollup(events.map((ev) => ev.id));
      const each = await stats.rollupEach(events.map((ev) => ev.id));
      rows = events.map((c) => ({ label: c.title, href: eventPath(c), status: c.status, stats: each.get(c.id) }));
    }
    const canRunSeriesHere = canRun && (await canRunSeries(req, sr.id));
    // An edition with its one event shows that event's status (an archived edition stays archived).
    const shown = { ...edition, status: edition.status !== 'archived' && events.length === 1 ? events[0].status : edition.status };
    const wikiRows = tab === 'overview' ? await stats.byWiki(events.map((ev) => ev.id)) : [];
    res.locals.topPeople = tab === 'overview' ? await stats.topPeople(events.map((ev) => ev.id)) : [];
    res.locals.fountainCount = canRun ? await prisma.contestWiki.count({ where: { contestId: { in: events.map((ev) => ev.id) }, fountainCode: { not: '' } } }) : 0;
    const seriesType = await require('../services/editionService').seriesType(sr.id);
    // Its neighbours in the series (oldest to newest) and who came back from the one before.
    const seriesService = require('../services/seriesService');
    const siblings = (await seriesService.summary(sr.id, { drafts: canRun })).sort((a, b) => seriesService.when(a) - seriesService.when(b));
    const at = siblings.findIndex((e) => e.id === edition.id);
    const nav = { prev: at > 0 ? siblings[at - 1] : null, next: at >= 0 && at < siblings.length - 1 ? siblings[at + 1] : null };
    let carry = null;
    if (tab === 'overview' && nav.prev && events.length) {
      const prevIds = nav.prev.events.map((ev) => ev.id);
      const nowSet = new Set((await prisma.submission.findMany({ where: { contestId: { in: events.map((ev) => ev.id) }, status: { not: 'withdrawn' } }, distinct: ['participantId'], select: { participantId: true } })).map((r) => r.participantId));
      const before = prevIds.length ? (await prisma.submission.findMany({ where: { contestId: { in: prevIds }, status: { not: 'withdrawn' } }, distinct: ['participantId'], select: { participantId: true } })).map((r) => r.participantId) : [];
      const backIds = before.filter((u) => nowSet.has(u));
      const backNames = backIds.length ? (await prisma.user.findMany({ where: { id: { in: backIds } }, select: { username: true } })).map((u) => u.username).sort((a, b) => a.localeCompare(b)) : [];
      carry = { before: before.length, back: backIds.length, now: nowSet.size, backNames };
    }
    res.locals.nav = nav;
    res.locals.carry = carry;
    res.render('pages/events/edition', { seriesType, wikiRows, title: `${edition.title} — Zury`, sr, edition: shown, ownStatus: edition.status, events, canRun, canRunSeries: canRunSeriesHere, tab, totals, rows, ...(await levelExtras({ editionId: edition.id }, tab === 'overview' ? 'statistics' : tab)) });
  } catch (err) {
    next(err);
  }
}

// The old management pages now live in the tabs.
function manageOneSeriesTabs(req, res) {
  res.redirect(`/${req.params.series}?tab=settings`);
}
function manageEditionTabs(req, res, next) {
  return editionTabs(req, res, next);
}
module.exports.series = seriesPage;
module.exports.editionPage = editionTabs;
module.exports.manageOneSeries = manageOneSeriesTabs;
module.exports.manageEdition = manageEditionTabs;

// Moves an edition or a direct event of a series up or down, or makes it the featured one.
async function seriesOrder(req, res, next) {
  try {
    const sr = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } });
    if (!sr) return next();
    if (!(await canRunSeries(req, sr.id))) return forbiddenPage(next);
    const kind = req.body.kind === 'event' ? 'event' : 'edition';
    const id = Number(req.body.id);
    const model = kind === 'event' ? prisma.contest : prisma.edition;
    const where = kind === 'event' ? { seriesId: sr.id, deletedAt: null } : { seriesId: sr.id, deletedAt: null };
    const list = await model.findMany({ where, orderBy: kind === 'event' ? [{ sortOrder: 'asc' }, { startDate: 'desc' }] : [{ sortOrder: 'asc' }, { year: 'desc' }, { slug: 'desc' }], select: { id: true, featured: true } });
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) return next();
    await prisma.$transaction(async (tx) => {
      const m = kind === 'event' ? tx.contest : tx.edition;
      if (req.body.action === 'feature') {
        const on = !list[i].featured;
        await m.updateMany({ where, data: { featured: false } });
        if (on) await m.update({ where: { id }, data: { featured: true } });
      } else {
        const j = req.body.action === 'up' ? i - 1 : i + 1;
        if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
        for (let k = 0; k < list.length; k += 1) await m.update({ where: { id: list[k].id }, data: { sortOrder: k + 1 } });
      }
    });
    await require('../services/auditService').record({ actorId: req.user.id, action: `series.${req.body.action === 'feature' ? 'featured' : 'reordered'}`, entityType: 'EventSeries', entityId: sr.id, details: { kind, id } });
  } catch (err) {
    return next(err);
  }
  res.redirect(`/${req.params.series}?tab=${req.body.kind === 'event' ? 'events' : 'editions'}`);
}
module.exports.seriesOrder = seriesOrder;

// An event out of a series or edition, keeping everything it has: under the series directly, or standalone.
async function detachEvent(req, res, next) {
  const structureService = require('../services/structureService');
  const back = req.body.back === 'edition' && req.body.edition ? `/series/${req.params.series}/${req.body.edition}?tab=settings` : `/${req.params.series}?tab=settings`;
  try {
    const sr = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } });
    if (!sr) return next();
    if (!(await canRunSeries(req, sr.id))) return forbiddenPage(next);
    const contest = await prisma.contest.findFirst({ where: { id: Number(req.body.eventId), deletedAt: null, OR: [{ seriesId: sr.id }, { editionOf: { seriesId: sr.id } }] } });
    if (!contest) return next();
    const target = req.body.to === 'series' ? { seriesId: sr.id } : {};
    const moved = await structureService.moveEvent({ actorId: req.user.id, contest, target });
    req.flash('success', req.t('The event is now at {path}.', { path: moved.path }));
  } catch (err) {
    if (!(err instanceof structureService.StructureError)) return next(err);
    req.flash('danger', req.t(err.message));
  }
  res.redirect(back);
}

module.exports.detachEvent = detachEvent;

// A new edition: blank (nothing copied) or copied from an earlier one, choosing what to copy.
async function newEditionForm(req, res, next) {
  try {
    const sr = await prisma.eventSeries.findFirst({ where: { slug: req.params.series, deletedAt: null } });
    if (!sr) return next();
    if (!(await canRunSeries(req, sr.id))) return forbiddenPage(next);
    const list = await prisma.edition.findMany({ where: { seriesId: sr.id, deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { year: 'desc' }, { slug: 'desc' }], select: { id: true, slug: true, identifier: true, title: true, _count: { select: { events: { where: { deletedAt: null } } } } } });
    const { COPY_PARTS } = require('../services/structureService');
    const from = list.find((e) => e.slug === req.query.from) || list[0] || null;
    const next1 = from && /^\d{4}$/.test(from.slug) ? String(Number(from.slug) + 1) : '';
    res.render('pages/events/editionNew', { title: `${req.t('New edition')} — ${sr.title}`, sr, list, from, COPY_PARTS, method: req.query.method === 'copy' && from ? 'copy' : 'blank', suggested: next1 || String(new Date().getFullYear()) });
  } catch (err) {
    next(err);
  }
}

async function newEdition(req, res, next) {
  const seriesService = require('../services/seriesService');
  const structureService = require('../services/structureService');
  const sr = await prisma.eventSeries.findFirst({ where: { slug: req.params.series, deletedAt: null } }).catch(() => null);
  if (!sr) return next();
  try {
    if (!(await canRunSeries(req, sr.id))) return forbiddenPage(next);
    const day = (v, end) => (/^\d{4}-\d{2}-\d{2}$/.test(v || '') ? new Date(`${v}T${end ? '23:59:59' : '00:00:00'}Z`) : null);
    let edition;
    if (req.body.method === 'copy') {
      const source = await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: String(req.body.from || ''), deletedAt: null } });
      if (!source) throw new structureService.StructureError('Choose the edition to copy.');
      const parts = [].concat(req.body.parts || []).filter((k) => structureService.ALL_PARTS.includes(k));
      // An event's details go with it: its wikis and settings need the event.
      const years = Math.max(0, Math.min(10, Number.parseInt(req.body.years, 10) || 0));
      edition = await structureService.copyEdition({ actorId: req.user.id, edition: source, slug: req.body.edition, title: req.body.title, years, parts });
      if (!req.permissions.has('approveEvents')) await prisma.edition.update({ where: { id: edition.id }, data: { approval: 'pending' } });
      req.flash('success', req.t('Edition created from {from}. Check its dates and settings before publishing.', { from: source.identifier || source.slug }));
    } else {
      // Blank: a completely new edition, nothing copied.
      edition = await seriesService.createEdition({ actorId: req.user.id, series: sr, slug: req.body.edition, title: req.body.title, startDate: day(req.body.startDate), endDate: day(req.body.endDate, true) });
      req.flash('success', req.t('Edition created. Add its event next.'));
    }
    res.redirect(`/series/${sr.slug}/${edition.slug}`);
  } catch (err) {
    if (!(err instanceof seriesService.SeriesError) && !(err instanceof structureService.StructureError)) return next(err);
    req.flash('danger', req.t(err.message));
    res.redirect(`/series/${sr.slug}/new-edition${req.body.method === 'copy' ? `?method=copy&from=${encodeURIComponent(req.body.from || '')}` : ''}`);
  }
}
module.exports.newEditionForm = newEditionForm;
module.exports.newEdition = newEdition;

async function syncLevelFountain(req, res, next) {
  try {
    const sr = await prisma.eventSeries.findFirst({ where: { slug: req.params.series, deletedAt: null } });
    if (!sr) return next();
    const edition = req.params.edition ? await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: req.params.edition, deletedAt: null } }) : null;
    if (req.params.edition && !edition) return next();
    const allowed = edition ? await scopeRoles.canRunEdition(req, edition) : await canRunSeries(req, sr.id);
    if (!allowed) return forbiddenPage(next);
    const where = edition ? { editionId: edition.id } : { OR: [{ seriesId: sr.id }, { editionOf: { seriesId: sr.id } }] };
    const wikis = await prisma.contestWiki.findMany({ where: { fountainCode: { not: '' }, contest: { deletedAt: null, ...where } } });
    const fountain = require('../services/fountainService');
    setImmediate(async () => {
      for (const w of wikis) await fountain.sync(w, { actorId: req.user.id }).catch(() => null);
    });
    req.flash('success', req.t('Updating {n} from Fountain. It takes a few minutes; reload to see the numbers.', { n: wikis.length }));
  } catch (err) {
    return next(err);
  }
  res.redirect(req.params.edition ? `/series/${req.params.series}/${req.params.edition}?tab=statistics` : `/${req.params.series}?tab=statistics`);
}
module.exports.syncLevelFountain = syncLevelFountain;

// /<series>/current: always the edition people should be looking at now.
async function currentEdition(req, res, next) {
  try {
    const found = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } });
    if (!found || found.deletedAt) return next();
    const seriesService = require('../services/seriesService');
    const cur = seriesService.currentOf(await seriesService.summary(found.id, { drafts: false }));
    res.redirect(cur ? `/${found.slug}/${cur.slug}` : `/${found.slug}`);
  } catch (err) {
    next(err);
  }
}
module.exports.currentEdition = currentEdition;

// Tells the previous edition's participants (and reviewers) that this edition is open, by bell.
async function inviteEarlier(req, res, next) {
  const back = `/series/${req.params.series}/${req.params.edition}`;
  try {
    const sr = await prisma.eventSeries.findUnique({ where: { slug: req.params.series } });
    if (!sr) return next();
    const edition = await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: req.params.edition, deletedAt: null } });
    if (!edition) return next();
    if (!(await scopeRoles.canRunEdition(req, edition))) return forbiddenPage(next);
    const seriesService = require('../services/seriesService');
    const all = await seriesService.summary(sr.id, { drafts: true });
    const chrono = [...all].sort((a, b) => seriesService.when(a) - seriesService.when(b));
    const i = chrono.findIndex((e) => e.id === edition.id);
    const prev = i > 0 ? chrono[i - 1] : null;
    if (!prev) { req.flash('warning', req.t('There is no earlier edition.')); return res.redirect(back); }
    const prevIds = prev.events.map((ev) => ev.id);
    const roles = req.body.who === 'reviewers' ? ['jury'] : req.body.who === 'both' ? ['participant', 'jury'] : ['participant'];
    const fromEntries = roles.includes('participant') && prevIds.length ? (await prisma.submission.findMany({ where: { contestId: { in: prevIds }, status: { not: 'withdrawn' } }, distinct: ['participantId'], select: { participantId: true } })).map((r) => r.participantId) : [];
    const fromRoles = prevIds.length ? (await prisma.contestMembership.findMany({ where: { contestId: { in: prevIds }, role: { in: roles }, status: 'active' }, select: { userId: true } })).map((r) => r.userId) : [];
    const ids = [...new Set([...fromEntries, ...fromRoles])].filter((id) => id !== req.user.id);
    const target = await prisma.contest.findFirst({ where: { editionId: edition.id, deletedAt: null }, orderBy: { startDate: 'asc' }, select: { id: true, path: true } });
    await require('../services/notificationService').notify(ids, { kind: 'edition.invite', message: '{edition} has started. You took part in the last edition; join again!', params: { edition: edition.title }, link: target?.path || `/${sr.slug}/${edition.slug}`, contestId: target?.id || null });
    await require('../services/auditService').record({ actorId: req.user.id, action: 'edition.invited', entityType: 'Edition', entityId: edition.id, details: { from: prev.id, people: ids.length, who: req.body.who || 'participants' } });
    req.flash('success', req.t('{n} people from {edition} were told.', { n: ids.length, edition: prev.identifier || prev.slug }));
  } catch (err) {
    return next(err);
  }
  res.redirect(back);
}
module.exports.inviteEarlier = inviteEarlier;

// Every public series, for the Events menu.
async function seriesList(req, res, next) {
  try {
    const all = await require('../services/seriesService').listAll();
    // Everyone sees the public series; those who may make series also see the rest, with their tools.
    const manager = req.permissions.has('importEvents');
    const list = all.filter((sr) => manager || (sr.visibility === 'public' && sr.status !== 'draft'));
    res.render('pages/events/seriesList', { title: `${req.t('Series')} — Zury`, list, manager });
  } catch (err) {
    next(err);
  }
}
module.exports.seriesList = seriesList;


// Tracking on a series or an edition (add, or remove with :id).
async function track(req, res, next) {
  const back = req.params.edition ? `/series/${req.params.series}/${req.params.edition}?tab=settings` : `/${req.params.series}?tab=settings`;
  try {
    const sr = await prisma.eventSeries.findFirst({ where: { slug: req.params.series, deletedAt: null } });
    if (!sr) return next();
    const edition = req.params.edition ? await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: req.params.edition, deletedAt: null } }) : null;
    if (req.params.edition && !edition) return next();
    const allowed = edition ? await scopeRoles.canRunEdition(req, edition) : await canRunSeries(req, sr.id);
    if (!allowed) return forbiddenPage(next);
    const trackers = require('../services/trackerService');
    const level = edition ? 'edition' : 'series'; const levelId = edition ? edition.id : sr.id;
    if (req.params.id && req.path.endsWith('/import')) {
      const tr = await prisma.tracker.findFirst({ where: { id: Number(req.params.id), level, levelId, kind: 'fountain' } });
      if (!tr) throw new trackers.TrackerError('Only a Fountain editathon can be imported.');
      await require('../services/fountainService').importEvent({ actorId: req.user.id, input: tr.code, type: 'writing', series: { slug: sr.slug, edition: edition ? edition.slug : null, title: sr.title } });
      await trackers.remove(tr.id, level, levelId);
      req.flash('success', req.t('Imported from Fountain.'));
      return res.redirect(back);
    }
    if (req.params.id) await trackers.remove(Number(req.params.id), level, levelId);
    else {
      const lines = String(req.body.code || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 50);
      for (const line of lines) { const [link, cat] = line.split('|').map((x) => x.trim()); await trackers.add({ level, levelId, kind: /campwiz/i.test(link) || cat ? 'campwiz' : (req.body.kind === 'campwiz' ? 'campwiz' : 'fountain'), code: link, category: cat || req.body.category || '', actorId: req.user.id }); }
    }
    req.flash('success', req.t(req.params.id ? 'Stopped tracking.' : 'Tracking; nothing is copied.'));
  } catch (err) {
    if (!(err instanceof require('../services/trackerService').TrackerError || err instanceof require('../services/fountainService').FountainError || err instanceof eventService.EventError)) return next(err);
    req.flash('error', req.t(err.message));
  }
  res.redirect(back);
}
module.exports.track = track;

// Tracking on one event.
async function trackEvent(req, res, next) {
  try {
    const trackers = require('../services/trackerService');
    if (req.params.id && req.path.endsWith('/import')) {
      const tr = await prisma.tracker.findFirst({ where: { id: Number(req.params.id), level: 'event', levelId: req.contest.id, kind: 'fountain' } });
      if (!tr) throw new trackers.TrackerError('Only a Fountain editathon can be imported.');
      await require('../services/fountainService').link({ actorId: req.user.id, contest: req.contest, input: tr.code, trackOnly: false });
      await trackers.remove(tr.id, 'event', req.contest.id);
      req.flash('success', req.t('Imported from Fountain.'));
      return res.redirect(`${req.base}/config#database`);
    }
    if (req.params.id) await trackers.remove(Number(req.params.id), 'event', req.contest.id);
    else {
      const lines = String(req.body.code || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 50);
      for (const line of lines) { const [link, cat] = line.split('|').map((x) => x.trim()); await trackers.add({ level: 'event', levelId: req.contest.id, kind: /campwiz/i.test(link) || cat ? 'campwiz' : (req.body.kind === 'campwiz' ? 'campwiz' : 'fountain'), code: link, category: cat || req.body.category || '', actorId: req.user.id }); }
    }
    req.flash('success', req.t(req.params.id ? 'Stopped tracking.' : 'Tracking; nothing is copied.'));
  } catch (err) {
    if (!(err instanceof require('../services/trackerService').TrackerError || err instanceof require('../services/fountainService').FountainError)) return next(err);
    req.flash('error', req.t(err.message));
  }
  res.redirect(`${req.base}/config#database`);
}
module.exports.trackEvent = trackEvent;

// /tracking: what is followed on Fountain or CampWiz — series, editions and events (public ones).
async function trackingList(req, res, next) {
  try {
    const rows = await prisma.tracker.findMany({ orderBy: { id: 'desc' } });
    const ids = (lvl) => [...new Set(rows.filter((r) => r.level === lvl).map((r) => r.levelId))];
    const [series, editions, events] = await Promise.all([
      prisma.eventSeries.findMany({ where: { id: { in: ids('series') }, deletedAt: null, visibility: { not: 'private' } }, select: { id: true, slug: true, title: true, status: true, _count: { select: { editions: true, editionRecords: true } } } }),
      prisma.edition.findMany({ where: { id: { in: ids('edition') }, deletedAt: null, visibility: { not: 'private' } }, select: { id: true, slug: true, title: true, status: true, series: { select: { slug: true, title: true } } } }),
      prisma.contest.findMany({ where: { id: { in: ids('event') }, deletedAt: null, visibility: 'public' }, select: { id: true, title: true, path: true, status: true, logoUrl: true } }),
    ]);
    const of = (lvl, id) => rows.filter((r) => r.level === lvl && r.levelId === id);
    const lone = rows.filter((r) => r.level === 'none');
    const items = [
      ...lone.map((t) => ({ kind: 'none', title: t.category || t.code.replace(/^https?:\/\/[^/]+\//, ''), href: '/tools/tracking/' + t.id, trackers: [t] })),
      ...series.map((s) => ({ kind: 'series', title: s.title, href: '/' + s.slug + '?tab=statistics', onlyTracking: !s._count.editions && !s._count.editionRecords, trackers: of('series', s.id) })),
      ...editions.map((e) => ({ kind: 'edition', title: e.title || e.slug, sub: e.series.title, href: `/series/${e.series.slug}/${e.slug}?tab=statistics`, trackers: of('edition', e.id) })),
      ...events.map((c) => ({ kind: 'event', title: c.title, href: (c.path || '/contest/' + c.id) + '/statistics', logo: c.logoUrl, trackers: of('event', c.id) })),
    ];
    res.render('pages/events/tracking', { title: 'Tracking — Zury', items });
  } catch (err) { next(err); }
}
module.exports.trackingList = trackingList;

// Tracking on its own (no event): anyone signed in adds links, one per line.
async function trackingAdd(req, res, next) {
  const trackers = require('../services/trackerService');
  const lines = String(req.body.code || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 50);
  let last = null; const failed = [];
  for (const line of lines) {
    const [link, cat] = line.split('|').map((x) => x.trim());
    try { last = await trackers.add({ level: 'none', levelId: 0, kind: /campwiz/i.test(link) || cat ? 'campwiz' : 'fountain', code: link, category: cat || '', actorId: req.user.id }); }
    catch (e) { if (!(e instanceof trackers.TrackerError)) return next(e); failed.push(`${link}: ${req.t(e.message)}`); }
  }
  if (failed.length) req.flash('danger', failed.join(' · '));
  res.redirect(last && lines.length === 1 ? '/tools/tracking/' + last.id : '/tools/tracking');
}
module.exports.trackingAdd = trackingAdd;

// One tracker on its own: its numbers (and the combined card when it is part of something else, it is not).
async function trackingOne(req, res, next) {
  try {
    const t = await prisma.tracker.findUnique({ where: { id: Number(req.params.id) } });
    if (!t) return next();
    const trackers = await require('../services/trackerService').withNumbers([t]);
    const mine = req.user && (t.createdById === req.user.id || req.permissions.has('manageEvent'));
    res.render('pages/events/trackingOne', { title: 'Tracking — Zury', tracker: t, trackers, mine });
  } catch (err) { next(err); }
}
module.exports.trackingOne = trackingOne;

async function trackingRemove(req, res, next) {
  try {
    const t = await prisma.tracker.findUnique({ where: { id: Number(req.params.id) } });
    if (t && (t.createdById === req.user.id || req.permissions.has('manageEvent'))) await prisma.tracker.delete({ where: { id: t.id } });
    req.flash('success', req.t('Stopped tracking.'));
    res.redirect('/tools/tracking');
  } catch (err) { next(err); }
}
module.exports.trackingRemove = trackingRemove;

// The word count tool: one article, many articles (one per line) or a Fountain editathon's articles.
async function wordTool(req, res, next) {
  // A public tool: signed-out visitors get a form token too.
  require('../middleware/csrf').ensureCsrfToken(req, res);
  const form = { wiki: String(req.body.wiki || req.query.wiki || 'bnwiki').trim(), titles: String(req.body.titles || ''), fountain: String(req.body.fountain || '').trim(), source: ['titles', 'fountain', 'dashboard'].includes(req.body.source) ? req.body.source : 'titles' };
  let rows = null; let error = null;
  try {
    if (req.method === 'POST') {
      const fountain = require('../services/fountainService');
      const wikiApi = require('../wiki/wikiApi');
      let wiki = form.wiki; let pages = [];
      const urls = require('../wiki/wikiUrls');
      if (form.source === 'dashboard' && form.fountain) {
        // A Programs & Events Dashboard course: its tracked articles, on every wiki it covers.
        const m = form.fountain.match(/^https:\/\/(outreachdashboard\.wmflabs\.org|dashboard\.wikiedu\.org)\/courses\/([^/?#]+)\/([^/?#]+)/);
        if (!m) throw new Error('Give the Dashboard course link.');
        const r = await fetch(`https://${m[1]}/courses/${m[2]}/${m[3]}/articles.json`, { headers: { 'User-Agent': require('../config/env').userAgent }, signal: AbortSignal.timeout(30000) });
        const j = r.ok ? await r.json().catch(() => null) : null;
        if (!j || !j.course) throw new Error('Could not read that Dashboard course.');
        const byWiki = new Map();
        for (const a of (j.course.articles || []).filter((x) => !x.deleted && x.namespace === 0).slice(0, 1000)) {
          let db = null; try { db = urls.hostToDbname(new URL(a.url).host); } catch (e) { db = null; }
          if (!db) continue;
          if (!byWiki.has(db)) byWiki.set(db, []);
          byWiki.get(db).push({ id: a.mw_page_id || null, title: a.title, wiki: db });
        }
        rows = [];
        for (const [db, list] of byWiki) {
          const counts = await fountain.wordCounts(db, list.map((p) => p.id).filter(Boolean));
          for (const p of list) rows.push({ ...p, words: p.id ? counts.get(String(p.id)) || 0 : null, url: urls.pageUrl(db, p.title) });
        }
        form.wiki = [...byWiki.keys()].join(', ');
      } else if (form.source === 'fountain' && form.fountain) {
        const e = await fountain.fetchEditathon(fountain.parseCode(form.fountain));
        wiki = fountain.wikiOf(e);
        const list = (e.articles || []).slice(0, 1000);
        const ids = await fountain.pageIds(wiki, list.map((a) => a.name));
        pages = list.map((a) => ({ id: ids.get(a.name) || null, title: a.name, user: a.user }));
      } else {
        const titles = form.titles.split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 500);
        for (let i = 0; i < titles.length; i += 50) {
          const d = await wikiApi.get(wiki, { action: 'query', titles: titles.slice(i, i + 50).join('|'), redirects: '1' });
          for (const p of d.query?.pages || []) pages.push({ id: p.missing ? null : p.pageid, title: p.title });
        }
      }
      if (!rows) {
      const counts = await fountain.wordCounts(wiki, pages.map((p) => p.id).filter(Boolean));
      rows = pages.map((p) => ({ ...p, words: p.id ? counts.get(String(p.id)) || 0 : null, url: `https://${require('../wiki/wikiUrls').dbnameToHost(wiki)}/wiki/${encodeURIComponent(String(p.title).replace(/ /g, '_'))}` })).sort((a, b) => (b.words || 0) - (a.words || 0));
      form.wiki = wiki;
      }
    }
  } catch (err) { error = req.t(err.message || 'Could not count.'); }
  res.render('pages/tools/words', { title: 'Word count — Zury', form, rows, error });
}
module.exports.wordTool = wordTool;

// An edition that follows a Feather umbrella: sync now, or turn the sync off/on (organizers of the edition).
async function editionFeather(req, res, next) {
  try {
    const found = await editionFromParams(req);
    if (!found) return next();
    const { sr, edition } = found;
    if (!(await scopeRoles.canRunEdition(req, edition))) return forbiddenPage(next);
    const feather = require('../services/featherService');
    if (!edition.featherCode) return res.redirect(`/${sr.slug}/${edition.slug}`);
    if (req.params.what === 'sync') {
      const actorId = req.user.id;
      setImmediate(() => feather.syncUmbrella(edition.id, { actorId }).catch((err) => console.warn('Feather umbrella: ' + err.message)));
      req.flash('success', req.t('Looking for new contests under the umbrella; reload in a minute.'));
    } else {
      const on = req.body.on === '1';
      await feather.setUmbrellaAuto({ actorId: req.user.id, editionId: edition.id, on });
      req.flash('success', req.t(on ? 'Sync with Feather is on.' : 'Sync with Feather is off. Everything brought in stays.'));
    }
    res.redirect(`/${sr.slug}/${edition.slug}`);
  } catch (err) { next(err); }
}
module.exports.editionFeather = editionFeather;
