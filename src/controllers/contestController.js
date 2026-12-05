const contestService = require('../services/contestService');
const contestForm = require('../services/contestFormService');
const eventService = require('../services/eventService');
const membershipService = require('../services/membershipService');
const userDirectory = require('../services/userDirectoryService');
const lifecycle = require('../services/lifecycleService');
const statsService = require('../services/statsService');
const eventWikiService = require('../services/eventWikiService');
const prisma = require('../config/prisma');
const { effectiveFor, buildOverrides } = require('../events/effective');
const mergeService = require('../services/eventMergeService');
const permissionService = require('../services/permissionService');
const { eventPath } = require('../utils/format');

// Events this one could move into: same type, run by this person as a global controller.
async function moveTargets(req) {
  if (req.wikiScope || req.contest.editionId || req.eventWikis.length !== 1 || !req.scope.global.has('deleteAnything')) return [];
  const candidates = await prisma.contest.findMany({
    where: { type: req.contest.type, deletedAt: null, editionId: null, id: { not: req.contest.id } },
    include: { series: true, wikis: true },
    orderBy: { startDate: 'desc' },
    take: 100,
  });
  const allowed = [];
  for (const c of candidates) {
    const scope = await permissionService.contestScope(req.subject, c, { wikis: c.wikis.filter((w) => w.status !== 'pending').map((w) => w.wiki) });
    if (scope.global.has('manageEvent')) allowed.push({ id: c.id, title: c.title, path: eventPath(c), wikis: c.wikis.length });
  }
  return allowed;
}
const catalogService = require('../wiki/catalogService');
const { canUseWikiForEvents } = require('../services/permissionService');
const { EVENT_TYPES, readTypeConfig } = require('../events/eventTypes');
const { PERMISSIONS, EVENT_ROLES, OVERRIDABLE_PERMISSIONS, ROLE_MANAGEMENT_PERMISSION } = require('../permissions/registry');

const back = (req, suffix = "") => `${req.base}${suffix}`;
// After a change to someone's roles: back to the page it was made on (the overview or the participants), else the participants.
const peopleBack = (req) => { try { const u = new URL(req.get('Referer') || '', 'http://x'); if (u.pathname === req.base || u.pathname.startsWith(req.base + '/')) return u.pathname + u.search; } catch (e) { /* none */ } return `${req.base}/participants`; };

// Expected, user-facing failures become a flash message; anything else is a real error.
function handled(err) {
  return (
    err instanceof membershipService.MembershipError ||
    err instanceof eventService.EventError ||
    err instanceof lifecycle.LifecycleError
  );
}

async function show(req, res, next, view = 'pages/contest/show') {
  try {
    const [members, roles, participants, blocked] = await Promise.all([
      contestService.members(req.contest.id),
      req.user ? membershipService.activeRoles(req.contest.id, req.user.id) : [],
      membershipService.participantCount(req.contest.id),
      req.user ? membershipService.isBlocked(req.contest.id, req.user.id) : false,
    ]);
    const inView = members.filter((m) => !m.wiki || !req.contextWiki || m.wiki === req.contextWiki.wiki);
    const byRole = (role) => [...new Map(inView.filter((m) => m.role === role).map((m) => [m.user.id, m.user])).values()];
    const eligibility = membershipService.checkEligibility({
      user: req.user,
      contest: req.contest,
      settings: req.settings,
      roles,
      participants,
      blocked,
    });
    const mine = req.user && members.find((m) => m.user.id === req.user.id && m.role === 'participant');
    // The slower lookups at once, and each only for the pages that show it: the writing events'
    // overview (about) shows neither the statistics, one's own entries nor the reviewers' progress.
    const isAbout = view === 'pages/contest/about';
    const entriesOn = EVENT_TYPES[req.contest.type]?.entries !== false;
    const wiki = req.wikiScope?.wiki;
    const hiddenNow = require('../services/reviewService').hiddenFor(req);
    const juryShown = async () => {
      if (isAbout || !entriesOn || hiddenNow) return null;
      const anyReview = req.settings.juryReviewEnabled || (await prisma.review.count({ where: { contestId: req.contest.id }, take: 1 })) > 0;
      const allowed = require('../services/participationService').read(req.settings).rules.stats === 'anyone' || roles.includes('jury') || ['manageEvent', 'manageJury', 'reviewEvent', 'assignJury'].some((p) => req.scope.permissions.has(p));
      if (!anyReview || !allowed) return null;
      const reviews = require('../services/reviewService');
      const [progress, activity] = await Promise.all([reviews.progress(req.contest.id, { wiki }), reviews.juryActivity(req.contest.id, { wiki })]);
      return { progress, activity };
    };
    const [teamPeople, myEntries, juryProgress, parts, stats] = await Promise.all([
      // The team's table (roles, blocks, overrides) on the overview, for those who may change roles.
      // (the about page only links to the People tab)
      ['pages/contest/show', 'pages/contest/about'].includes(view) && Object.keys(EVENT_ROLES).some((r) => req.permissions.has(ROLE_MANAGEMENT_PERMISSION[r])) ? (view === 'pages/contest/about' ? true : peopleData(req)) : null,
      req.user && entriesOn && !isAbout ? require('../services/submissionService').myEntries(req.user.id, req.contest.id).then((m) => (hiddenNow && m ? require('../services/submissionService').maskMine(m) : m)) : null,
      juryShown(),
      wikiParts(req, members),
      // Statistics sit on the overview for whoever may see them.
      !isAbout && canSeeStats(req) && entriesOn ? statsService.eventStats(req.contest, { wiki }) : null,
    ]);
    res.render(view, {
      teamPeople,
      joinWikis: req.eventWikis.length > 1 && !req.wikiScope ? req.eventWikis.filter((w) => w.status === 'active') : [],
      defaultJoinWiki: defaultWikiFor(req),
      myWiki: mine?.wiki || '',
      title: res.locals.showTitle || `${req.contest.title} — Zury`,
      organizers: byRole('organizer'),
      eventWikiPage: require('../utils/eventWikiPage').eventWikiPage(req.contest, req.settings),
      jury: byRole('jury'),
      reviewers: byRole('jury'),
      participants: byRole('participant'),
      participantCount: participants,
      myEntries,
      isParticipant: roles.includes('participant'),
      // Reviewers' progress: for those who run or review the event (platform roles have these permissions too).
      jury: juryProgress,
      ...(() => {
        const ps = require('../services/participationService');
        const pp = ps.read(req.settings);
        const joined = roles.includes('participant');
        const elsewhere = pp.mode === 'onwiki' || pp.mode === 'campaign';
        const show = req.user && (pp.mode === 'campaign' ? !!pp.event : pp.page) && (elsewhere ? !joined : joined);
        return { signUp: show ? { url: ps.signUpUrl(req.contest, req.settings, req.user.username), onwiki: elsewhere, campaign: pp.mode === 'campaign' } : null };
      })(),
      eligibility,
      typeDef: EVENT_TYPES[req.contest.type],
      typeConfig: readTypeConfig(req.contest.type, req.settings.typeConfig),
      wikiParts: parts,
      requestableWikis: req.user && !req.scope.isGlobalController && !req.contest.editionId,
      dateFields: contestForm.DATE_FIELDS,
      featureFields: contestForm.FEATURE_FIELDS,
      permissionList: Object.keys(PERMISSIONS).filter((p) => req.scope.permissions.has(p)),
      permissionLabels: PERMISSIONS,
      stats,
      showNames: !req.settings.anonymousParticipants || req.permissions.has('viewAllSubmissions'),
    });
  } catch (err) {
    next(err);
  }
}

// The central dashboard of a multi-wiki event: one row per wiki with its own status and numbers.
async function wikiParts(req, members) {
  if (req.wikiScope || req.allWikis.length < 2) return [];
  const counts = await prisma.submission.groupBy({
    by: ['wiki'],
    where: { contestId: req.contest.id, status: { notIn: ['withdrawn', 'removed'] } },
    _count: { _all: true },
  });
  const entries = Object.fromEntries(counts.map((c) => [c.wiki, c._count._all]));
  const visible = req.scope.isGlobalController ? req.allWikis : req.eventWikis;
  return visible.map((w) => {
    const staff = members.filter((m) => m.wiki === w.wiki);
    return {
      ...w,
      status: w.status === 'active' ? effectiveFor(req.contest, req.eventSettings, w).contest.status : w.status,
      entries: entries[w.wiki] || 0,
      organizers: staff.filter((m) => m.role === 'organizer').length,
      jury: staff.filter((m) => m.role === 'jury').length,
      overridden: effectiveFor(req.contest, req.eventSettings, w).overridden.size,
    };
  });
}

// The wiki someone joins from: the page they're on, else their home wiki if it takes part, else the event's only wiki.
function defaultWikiFor(req, chosen) {
  const open = req.eventWikis.filter((w) => w.status === 'active');
  if (chosen && open.some((w) => w.wiki === chosen)) return chosen;
  if (req.wikiScope) return req.wikiScope.wiki;
  if (open.length === 1) return open[0].wiki;
  return open.find((w) => w.wiki === req.user?.homeWiki)?.wiki || '';
}

function wikiAllowedForEdit(req) {
  return (wiki) => wiki === req.contest.primaryWiki || canUseWikiForEvents(req.subject, wiki);
}

// Never rejects: errors go to Express's error handler.
async function renderConfig(req, res, { form, errors = {}, status = 200 }) {
  let targets;
  try {
    targets = await moveTargets(req);
  } catch (err) {
    return req.next(err);
  }
  try {
  const inherited = await require('../services/inheritService').viewFor(req.contest, req.baseSettings || req.eventSettings).catch(() => []);
  const editionAdmin = req.edition && !req.wikiScope && (await require('../services/scopeRoleService').canRunEdition(req, req.edition)) ? `/series/${req.series.slug}/${req.edition.slug}` : null;
  const places = req.wikiScope || !req.scope.global.has('manageEvent') ? [] : await require('../services/scopeRoleService').placesFor(req);
  res.status(status).render('pages/contest/config', {
    inherited,
    places,
    editionAdmin,
    moveTargets: targets,
    wikiMode: !!req.wikiScope,
    canManageWikis: !req.wikiScope && req.scope.isGlobalController,
    title: `Configuration — ${req.contest.title}`,
    type: req.contest.type,
    typeDef: EVENT_TYPES[req.contest.type],
    form,
    errors,
  });
  } catch (err) {
    return req.next(err);
  }
}

async function config(req, res) {
  const shown = req.wikiScope ? req.effective.contest : req.contest;
  renderConfig(req, res, { form: contestForm.toForm({ ...shown, series: req.edition ? null : req.series, editionOf: req.edition ? { ...req.edition, series: req.series } : null }, req.settings) });
}

// Fields a wiki part always takes from the event.
const EVENT_ONLY = ['title', 'slug', 'seriesSlug', 'edition', 'organizingCommunity', 'primaryWiki', 'language', 'visibility', 'logoUrl', 'bannerUrl'];
const same = (a, b) => (a instanceof Date || b instanceof Date ? (a && a.getTime()) === (b && b.getTime()) : JSON.stringify(a) === JSON.stringify(b));

// A wiki's settings form: every value that differs from the event's becomes an override.
async function updateWikiConfig(req, res, next) {
  try { return await saveWikiConfig(req, res, next); } catch (err) { return next(err); }
}
async function saveWikiConfig(req, res, next) {
  const type = req.contest.type;
  const eventForm = contestForm.toForm({ ...req.contest, series: req.edition ? null : req.series, editionOf: req.edition ? { ...req.edition, series: req.series } : null }, req.baseSettings || req.eventSettings);
  if (req.body.reset) {
    await eventWikiService.saveOverrides({ actorId: req.user.id, contest: req.contest, eventWiki: req.wikiScope, overrides: { contest: {}, settings: {}, typeConfig: {} } });
    req.flash('success', 'This wiki now follows the event settings.');
    return res.redirect(back(req, '/config'));
  }
  const body = { ...req.body, type };
  for (const k of EVENT_ONLY) body[k] = eventForm[k];
  const parsed = contestForm.parse(body, { type, wikiAllowed: () => true });
  if (Object.keys(parsed.errors).length) return renderConfig(req, res, { form: { ...parsed.form, primaryWiki: req.wikiScope.wiki }, errors: parsed.errors, status: 422 });
  const baseline = contestForm.parse({ ...eventForm, type }, { type, wikiAllowed: () => true });
  const typeValues = JSON.parse(parsed.settings.typeConfig);
  const baseType = JSON.parse(baseline.settings.typeConfig);
  // A setting locked by the series or edition is the same on every wiki.
  const locked = Object.entries(await require('../services/inheritService').rulesFor(req.contest)).filter(([, r]) => r.mode === 'locked').map(([k]) => `settings.${k}`);
  const chosen = [
    ...Object.keys(parsed.contest).filter((k) => !same(parsed.contest[k], baseline.contest[k])).map((k) => `contest.${k}`),
    ...Object.keys(parsed.settings).filter((k) => k !== 'typeConfig' && !same(parsed.settings[k], baseline.settings[k])).map((k) => `settings.${k}`),
    ...Object.keys(typeValues).filter((k) => !same(typeValues[k], baseType[k])).map((k) => `type.${k}`),
  ].filter((k) => !locked.includes(k));
  try {
    await eventWikiService.saveOverrides({ actorId: req.user.id, contest: req.contest, eventWiki: req.wikiScope, overrides: buildOverrides(parsed, typeValues, chosen) });
    req.flash('success', chosen.length ? `Saved. ${chosen.length} setting${chosen.length === 1 ? '' : 's'} differ from the event.` : 'Saved. This wiki follows the event settings.');
    res.redirect(back(req, '/config'));
  } catch (err) {
    next(err);
  }
}

// After saving: the fixed list joins and the eligible articles are fetched; says how it went.
async function participationNotes(req, contest) {
  const r = await require('../services/participationService').afterSave({ actorId: req.user.id, contest }).catch((err) => ({ eligibleError: err.message }));
  if (r.imported && r.imported.added) req.flash('success', req.t('{n} participants added from the list.', { n: r.imported.added }));
  if (r.imported && r.imported.missing.length) req.flash('warning', req.t('Not added: {list}.', { list: r.imported.missing.slice(0, 20).join(', ') }));
  if (r.eligible) req.flash('success', req.t('{n} eligible articles.', { n: r.eligible }));
  if (r.eligibleError) req.flash('warning', req.t('The eligible articles could not be fetched: {error}', { error: r.eligibleError }));
  // Photos taken in from a Commons category: a first look now, in the background.
  require('../services/commonsIntakeService').runNow(contest.id).catch((err) => console.error('Commons intake failed:', err.message));
}

async function updateConfig(req, res, next) {
  if (req.wikiScope) return updateWikiConfig(req, res, next);
  // The type can change while the event is a draft; its type settings then start from that type's defaults.
  const type = req.contest.status === 'draft' && EVENT_TYPES[req.body.type] ? req.body.type : req.contest.type;
  let loaded;
  try {
    loaded = await catalogService.validators();
  } catch (err) {
    return next(err);
  }
  // An event may keep its primary wiki even if that wiki has since closed.
  const catalog = { ...loaded, open: (w) => w === req.contest.primaryWiki || loaded.open(w) };
  // Announcements are kept from the saved settings, never from the form.
  const parsed = contestForm.parse({ ...req.body, type, extras_previous: req.settings.extras || '{}' }, { type, wikiAllowed: wikiAllowedForEdit(req), catalog });
  if (Object.keys(parsed.errors).length) return renderConfig(req, res, { form: parsed.form, errors: parsed.errors, status: 422 });
  if (!(await require('../services/scopeRoleService').mayPlace(req, parsed.series, { seriesId: req.contest.seriesId, editionId: req.contest.editionId }))) {
    return renderConfig(req, res, { form: parsed.form, errors: { seriesSlug: 'Only the organizers of that series or edition can add events to it.' }, status: 403 });
  }
  try {
    await eventService.update({ actorId: req.user.id, contest: { ...req.contest, series: req.series }, settings: req.baseSettings || req.eventSettings, parsed, autoSlug: parsed.autoSlug });
    req.flash('success', 'Event settings saved.');
    await participationNotes(req, req.contest);
    if (parsed.lockedRefused && parsed.lockedRefused.length) req.flash('warning', req.t('Some settings are locked by the series or edition and were kept: {list}.', { list: parsed.lockedRefused.map((k) => req.t(require('../services/inheritService').KEYS[k].label)).join(', ') }));
    res.redirect(back(req, '/config'));
  } catch (err) {
    if (err instanceof eventService.EventError) {
      return renderConfig(req, res, { form: parsed.form, errors: { [err.field]: err.message }, status: 422 });
    }
    next(err);
  }
}

async function changeStatus(req, res, next) {
  try {
    await eventService.changeStatus({ actorId: req.user.id, contest: req.contest, settings: req.settings, action: req.body.action, status: req.body.status });
    if (req.body.action === 'archive') {
      if (!req.contest.resultsPublishedAt) await require('../services/reviewService').setResultsPublished({ actor: req.user, contest: req.contest, published: true }).catch(() => null);
      await require('../services/chatService').pruneArchived().catch(() => null);
    }
    req.flash('success', 'Event status updated.');
  } catch (err) {
    if (!handled(err)) return next(err);
    req.flash('danger', err.message);
  }
  const ref = req.get('Referer') || '';
  res.redirect(ref.includes(req.base) ? ref : back(req, '/config'));
}

// Move into another event: first a confirmation page with what will move, then the move.
async function move(req, res, next) {
  try {
    const target = await prisma.contest.findFirst({ where: { id: Number(req.body.target), deletedAt: null }, include: { series: true, wikis: true } });
    if (!target || !(await moveTargets(req)).some((t) => t.id === target.id)) throw new mergeService.MergeError('Choose an event you run.');
    if (req.body.confirmation === undefined) {
      const plan = await mergeService.preview({ source: req.contest, target });
      return res.render('pages/contest/move', { title: `Move — ${req.contest.title}`, target, targetPath: eventPath(target), plan });
    }
    if (req.body.confirmation.trim() !== req.contest.slug) throw new mergeService.MergeError('Type the address exactly to confirm.');
    const result = await mergeService.mergeInto({ actorId: req.user.id, source: req.contest, target });
    req.flash('success', `Moved into “${target.title}”: ${result.submissions} entries, ${result.people} people, ${result.sessions} sessions. The old address now leads here.`);
    res.redirect(`${eventPath(target)}/${result.code}`);
  } catch (err) {
    if (!(err instanceof mergeService.MergeError)) return next(err);
    req.flash('danger', err.message);
    res.redirect(back(req, '/config#move'));
  }
}

async function destroy(req, res, next) {
  try {
    await eventService.softDelete({ actorId: req.user.id, contest: req.contest, confirmation: (req.body.confirmation || '').trim() });
    req.flash('success', `“${req.contest.title}” was deleted.`);
    res.redirect('/dashboard');
  } catch (err) {
    if (!handled(err)) return next(err);
    req.flash('danger', err.message);
    res.redirect(back(req, '/config'));
  }
}

// The jury hub's table as a CSV file.
async function juryCsv(req, res, next) {
  try {
    const reviews = require('../services/reviewService');
    if (reviews.hiddenFor(req)) return res.status(404).send('Not found');
    const pp = require('../services/participationService').read(req.settings);
    const mine = req.user ? await membershipService.activeRoles(req.contest.id, req.user.id) : [];
    const hasReviews = req.settings.juryReviewEnabled || (await prisma.review.count({ where: { contestId: req.contest.id }, take: 1 })) > 0;
    const allowed = hasReviews && (pp.rules.stats === 'anyone' || mine.includes('jury') || ['manageEvent', 'manageJury', 'reviewEvent', 'assignJury'].some((p) => req.scope.permissions.has(p)));
    if (!allowed) return res.status(403).send('Forbidden');
    const rows = await reviews.juryActivity(req.contest.id, { wiki: req.wikiScope?.wiki });
    const esc = require('../services/eventDataService').csvCell;
    const lines = [['reviewer', 'assigned', 'remaining', 'reviews', 'accepted', 'not_accepted', 'agreement_percent', 'last_review'].join(',')]
      .concat(rows.map((j) => [j.username, j.assigned ?? '', j.remaining ?? '', j.reviews, j.accepted, j.rejected, j.agreement ?? '', j.lastAt ? new Date(j.lastAt).toISOString() : ''].map(esc).join(',')));
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${req.contest.slug}-reviewers.csv"`);
    res.send('﻿' + lines.join('\n'));
  } catch (err) { next(err); }
}

// The people of an event, for the people table (participants on their tab, the team on the overview).
async function peopleData(req) {
  const [members, overrides] = await Promise.all([contestService.members(req.contest.id), contestService.overrides(req.contest.id)]);
  const wiki = req.wikiScope?.wiki;
  // Everyone may see who runs, reviews and takes part; blocks and (in anonymous events) participants only for those who manage people.
  const staff = ['manageParticipants', 'manageJury', 'manageEvent'].some((p) => req.permissions.has(p));
  const blocks = staff ? await membershipService.activeBlocks(req.contest.id) : [];
  const pp = require('../services/participationService').read(req.settings);
  // On the all-wikis page: the wikis each person submitted from.
  const fromWikis = {};
  if (!wiki && req.eventWikis.length > 1) {
    const g = await prisma.submission.groupBy({ by: ['participantId', 'wiki'], where: { contestId: req.contest.id, status: { not: 'withdrawn' } } });
    for (const r of g) (fromWikis[r.participantId] = fromWikis[r.participantId] || []).push(r.wiki);
  }
  // Each person's progress (shown to everyone instead of status and dates).
  const pg = await prisma.submission.groupBy({ by: ['participantId', 'status'], where: { contestId: req.contest.id, status: { not: 'withdrawn' }, ...(wiki ? { wiki } : {}) }, _count: { _all: true } });
  const progress = {};
  for (const g of pg) { const r = (progress[g.participantId] ||= { entries: 0, accepted: 0 }); r.entries += g._count._all; if (g.status === 'approved' && !require('../services/reviewService').hiddenFor(req)) r.accepted += g._count._all; }
  return {
    progress,
    fromWikis,
    importable: (pp.mode === 'onwiki' && !!pp.page) || (pp.mode === 'campaign' && !!pp.event) || pp.mode === 'list',
    blocks,
    canBlock: (req.wikiScope || req.eventWikis.length > 1 ? req.scope.global : req.permissions).has('manageParticipants'),
    members: (wiki ? members.filter((m) => !m.wiki || m.wiki === wiki) : members).filter((m) => staff || !(req.settings.anonymousParticipants && m.role === 'participant')),
    memberWikis: !req.wikiScope && req.eventWikis.length > 1 ? req.eventWikis : [],
    overrides,
    roleOptions: Object.entries(EVENT_ROLES).filter(([role]) => req.permissions.has(ROLE_MANAGEMENT_PERMISSION[role])),
    ROLE_MANAGEMENT_PERMISSION,
    overridable: OVERRIDABLE_PERMISSIONS,
    permissionLabels: PERMISSIONS,
    query: { show: typeof req.query.show === 'string' ? req.query.show : '', q: typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '', page: Number.parseInt(req.query.page, 10) || 1 },
  };
}

// Reviewers' statistics (the patrol room): who may see them as on the overview; reviews kept here or brought in.
async function juryHubData(req) {
  const pp = require('../services/participationService').read(req.settings);
  const members = await contestService.members(req.contest.id);
  const roles = req.user ? members.filter((m) => m.user && m.user.id === req.user.id).map((m) => m.role) : [];
  const hasReviews = req.settings.juryReviewEnabled || (await prisma.review.count({ where: { contestId: req.contest.id }, take: 1 })) > 0;
  const seeJury = EVENT_TYPES[req.contest.type]?.entries !== false && hasReviews
    && (pp.rules.stats === 'anyone' || roles.includes('jury') || ['manageEvent', 'manageJury', 'reviewEvent', 'assignJury'].some((p) => req.scope.permissions.has(p)));
  if (!seeJury) return null;
  const wiki = req.wikiScope?.wiki;
  const reviews = require('../services/reviewService');
  const [jp, activity] = await Promise.all([reviews.progress(req.contest.id, { wiki }), reviews.juryActivity(req.contest.id, { wiki })]);
  // Reviewers who haven't reviewed anything yet are listed too, with zeros.
  const seen = new Set(activity.map((x) => x.id));
  for (const m of members) {
    if (m.role !== 'jury' || !m.user || seen.has(m.user.id) || (wiki && m.wiki && m.wiki !== wiki)) continue;
    seen.add(m.user.id);
    activity.push({ id: m.user.id, username: m.user.username, assigned: null, remaining: null, accepted: 0, rejected: 0, reviews: 0, lastAt: null, agreement: null, share: 0 });
  }
  const roleOf = {};
  for (const m of members) if (m.user) (roleOf[m.user.username] ||= []).push(m.role);
  const assignedMode = ['assigned', 'equal', 'fixed'].includes(req.settings.reviewAssignment);
  return {
    jury: { progress: jp, activity },
    roleOf,
    canRebalance: assignedMode && !['completed', 'archived', 'cancelled'].includes(req.contest.status) && (req.permissions.has('assignJury') || req.permissions.has('manageAssignments')),
    canReviewHere: req.permissions.has('reviewEvent') && !['completed', 'archived', 'cancelled'].includes(req.contest.status),
  };
}

// /participants: everyone with a role (organizers, reviewers, participants), filtered by role.
async function people(req, res, next) {
  try {
    res.render('pages/contest/participants', { ...(await peopleData(req)), title: `${res.locals.t('People')} — ${req.contest.title}` });
  } catch (err) {
    next(err);
  }
}

// Everyone on the on-wiki sign-up page (or the fixed list) becomes a participant.
async function importParticipants(req, res, next) {
  try {
    const r = await require('../services/participationService').importParticipants({ actorId: req.user.id, contest: req.contest, settings: req.settings });
    req.flash('success', req.t('{n} participants added from the list.', { n: r.added }));
    if (r.missing.length) req.flash('warning', req.t('Not added: {list}.', { list: r.missing.slice(0, 20).join(', ') }));
  } catch (err) {
    req.flash('danger', err.message);
  }
  res.redirect(peopleBack(req));
}

async function resolveUser(req) {
  const user = await userDirectory.findOrImport(req.body.username);
  if (!user) throw new membershipService.MembershipError(`No Wikimedia user named “${String(req.body.username || '').trim()}” was found.`);
  return user;
}

async function addMember(req, res, next) {
  const { role } = req.body;
  if (!EVENT_ROLES[role] || !req.permissions.has(ROLE_MANAGEMENT_PERMISSION[role])) {
    req.flash('danger', "You can't add people with that role.");
    return res.redirect(peopleBack(req));
  }
  try {
    const user = await resolveUser(req);
    const wiki = req.wikiScope ? req.wikiScope.wiki : req.eventWikis.some((w) => w.wiki === req.body.wiki) ? req.body.wiki : '';
    await membershipService.addMember({ actorId: req.user.id, contest: req.contest, settings: req.settings, user, role, wiki });
    req.flash('success', `${user.username} added as ${EVENT_ROLES[role].label.toLowerCase()}${wiki ? ` for ${wiki}` : ''}.`);
  } catch (err) {
    if (!handled(err)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(peopleBack(req));
}

async function removeMember(req, res, next) {
  try {
    await membershipService.removeMember({
      actorId: req.user.id,
      contest: req.contest,
      membershipId: Number(req.params.membershipId),
      // Event-wide staff can only be removed with event-wide authority (unless the event has one wiki).
      allowed: (p, wiki) => (wiki ? req.scope.forWiki(wiki) : req.eventWikis.length > 1 && !p.includes('Participants') ? req.scope.global : req.permissions).has(p),
    });
    // A reviewer leaving: unfinished assignments go back; their reviews stay or go (the event's setting).
    const gone = await prisma.contestMembership.findUnique({ where: { id: Number(req.params.membershipId) } });
    if (gone && gone.role === 'jury') {
      const reviewService = require('../services/reviewService');
      await reviewService.releaseJuror({ actor: req.user, contest: req.contest, jurorId: gone.userId, wiki: gone.wiki || null });
      if (require('../services/participationService').read(req.settings).rules.jurorRemoved === 'delete') {
        const theirs = await prisma.review.findMany({ where: { contestId: req.contest.id, jurorId: gone.userId, ...(gone.wiki && { submission: { wiki: gone.wiki } }) }, select: { id: true, submissionId: true } });
        await prisma.review.deleteMany({ where: { id: { in: theirs.map((x) => x.id) } } });
        for (const sid of new Set(theirs.map((x) => x.submissionId))) {
          const s = await prisma.submission.findUnique({ where: { id: sid } });
          const left = await prisma.review.findMany({ where: { submissionId: sid }, orderBy: { createdAt: 'asc' } });
          const next = left.length ? reviewService.decide(left, req.eventSettings) : { status: 'pending', score: null };
          if (['pending', 'validated', 'under_review', 'approved', 'rejected'].includes(s.status)) await prisma.submission.update({ where: { id: sid }, data: { status: next.status, score: next.score } });
        }
      }
    }
    req.flash('success', 'Removed.');
  } catch (err) {
    if (!handled(err)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(peopleBack(req));
}

async function setOverride(req, res, next) {
  try {
    const user = await resolveUser(req);
    await membershipService.setOverride({ actorId: req.user.id, contest: req.contest, user, permission: req.body.permission, allowed: req.body.allowed === 'true' });
    req.flash('success', `Override saved for ${user.username}.`);
  } catch (err) {
    if (!handled(err)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(peopleBack(req));
}

async function removeOverride(req, res, next) {
  try {
    await membershipService.removeOverride({ actorId: req.user.id, contest: req.contest, overrideId: Number(req.params.overrideId) });
    req.flash('success', 'Override removed.');
  } catch (err) {
    if (!handled(err)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(peopleBack(req));
}

// The join form, when the event asks for details or a team; otherwise the event page has the button.
async function joinForm(req, res, next) {
  try {
    const participation = require('../services/participationService');
    const p = participation.read(req.settings);
    if (!p.ask.length && req.settings.participationMode === 'individual') return res.redirect(req.base);
    let profile = {};
    try { profile = JSON.parse((await require('../config/prisma').user.findUnique({ where: { id: req.user.id }, select: { profile: true } })).profile || '{}'); } catch { profile = {}; }
    res.render('pages/contest/join', {
      title: req.t('Join this event') + ' — ' + req.contest.title,
      ask: p.ask, ASK: participation.ASK, profile,
      teams: req.settings.participationMode === 'individual' ? [] : await participation.teams(req.contest.id),
      teamMode: req.settings.participationMode,
      joinWikis: req.eventWikis.length > 1 && !req.wikiScope ? req.eventWikis.filter((w) => w.status === 'active') : [],
    });
  } catch (err) {
    next(err);
  }
}

async function join(req, res, next) {
  try {
    const wiki = defaultWikiFor(req, req.body.wiki);
    if (req.eventWikis.length > 1 && !wiki) throw new membershipService.MembershipError('Choose the wiki you will take part from.');
    await membershipService.join({ user: req.user, contest: req.contest, settings: req.settings, wiki, details: req.body, team: req.body.team });
    req.flash('success', wiki && req.eventWikis.length > 1 ? `You've joined this event on ${wiki}.` : "You've joined this event.");
  } catch (err) {
    if (!handled(err)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(back(req));
}

async function leave(req, res, next) {
  try {
    await membershipService.leave({ user: req.user, contest: req.contest });
    req.flash('success', "You've left this event.");
  } catch (err) {
    if (!handled(err)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(back(req));
}

async function blockUser(req, res, next) {
  try {
    const user = await resolveUser(req);
    await membershipService.block({ actorId: req.user.id, contest: req.contest, user, reason: String(req.body.reason || '').trim() });
    req.flash('success', `${user.username} is blocked from this event.`);
  } catch (err) {
    if (!handled(err)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(peopleBack(req));
}

async function unblockUser(req, res, next) {
  try {
    await membershipService.unblock({ actorId: req.user.id, contest: req.contest, blockId: Number(req.params.blockId) });
    req.flash('success', 'Block lifted.');
  } catch (err) {
    if (!handled(err)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(peopleBack(req));
}

const canSeeStats = (req) => !require('../services/reviewService').hiddenFor(req) && (req.settings.publicStatisticsEnabled || req.permissions.has('viewStatistics'));

// Statistics and analysis: the event's numbers, wikis, reviewers, rules, and the charts.
async function statistics(req, res, next) {
  if (require('../services/reviewService').hiddenFor(req)) return res.status(404).render('pages/404', { title: 'Page Not Found' });
  if (!canSeeStats(req) && !req.permissions.has('reviewEvent') && !req.permissions.has('manageEvent')) return res.status(404).render('pages/404', { title: 'Page Not Found' });
  res.locals.compare = await require('../services/seriesService').compareWithPrevious(req.contest).catch(() => null);
  // Wikis that only track a Fountain editathon: its numbers, read from Fountain now.
  const trackedWikis = await require('../config/prisma').contestWiki.findMany({ where: { contestId: req.contest.id, fountainTrackOnly: true, fountainCode: { not: '' } }, select: { wiki: true, fountainCode: true } }).catch(() => []);
  res.locals.fountainTracked = (await Promise.all(trackedWikis.map((w) => require('../services/fountainService').trackedStats(w.fountainCode).then((s) => ({ ...s, wiki: w.wiki })).catch(() => null)))).filter(Boolean);
  res.locals.showTitle = `Statistics — ${req.contest.title}`;
  return show(req, res, next, 'pages/contest/statistics');
}

async function activity(req, res, next) {
  try {
    res.render('pages/contest/activity', { title: `Activity — ${req.contest.title}`, entries: await contestService.activity(req.contest.id) });
  } catch (err) {
    next(err);
  }
}

const eventData = require('../services/eventDataService');

// /export/entries.csv and the like: one dataset in one format.
async function exportData(req, res, next) {
  try {
    const { dataset, format } = req.params;
    if (!eventData.DATASETS[dataset] || !eventData.FORMATS[format]) return res.status(404).render('pages/404', { title: 'Not Found' });
    const title = `${req.contest.title} — ${eventData.DATASETS[dataset]}`;
    const file = dataset === 'summary'
      ? await eventData.summary(req.contest, req.eventSettings, format, { wiki: req.wikiScope?.wiki, t: req.t })
      : eventData.render(await eventData.table(req.contest, req.eventSettings, dataset, { wiki: req.wikiScope?.wiki }), format, title);
    const name = `${req.contest.slug}${req.wikiScope ? '-' + req.wikiScope.code : ''}-${dataset}.${file.ext}`;
    res.setHeader('Content-Type', file.type);
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(file.body);
  } catch (err) {
    next(err);
  }
}

// About an event: intro, timeline, rules, how to take part, wikis and people.
async function about(req, res, next) {
  try {
    res.locals.participation = require('../services/participationService').read(req.settings);
    res.locals.extras = require('../services/extrasService').read(req.settings);
    res.locals.myProgress = req.user ? await myProgress(req) : null;
  } catch (err) {
    return next(err);
  }
  return show(req, res, next, 'pages/contest/about');
}

// A participant's own figures in an event, and their place on the leaderboard.
async function myProgress(req) {
  const rows = await prisma.submission.groupBy({ by: ['status'], where: { contestId: req.contest.id, participantId: req.user.id, status: { not: 'withdrawn' } }, _count: { _all: true }, _sum: { wordCount: true } });
  if (!rows.length) return null;
  const entries = rows.reduce((a, r) => a + r._count._all, 0);
  const ok = rows.find((r) => r.status === 'approved');
  let rank = null;
  try {
    const board = await require('../services/reviewService').leaderboard({ contest: req.contest, settings: req.eventSettings, wiki: null });
    const me = board.find((r) => r.username === req.user.username);
    rank = me ? me.rank : null;
  } catch { rank = null; }
  const accepted = ok ? ok._count._all : 0;
  const S = req.settings || req.eventSettings || {};
  const need = S.certificateMin == null ? 1 : Number(S.certificateMin);
  // A certificate shows once the organizers have published them and one was given to this person.
  const issued = await prisma.certificateIssue.findUnique({ where: { contestId_userId_kind: { contestId: req.contest.id, userId: req.user.id, kind: 'p' } }, select: { id: true } });
  return { entries, accepted, words: ok ? ok._sum.wordCount || 0 : 0, rank, certNeed: need, certificate: !!issued, certificatesOut: !!S.certificatesAt };
}

// Organizers post a short announcement on the About page; participants get a bell notification.
async function announce(req, res, next) {
  try {
    const text = String(req.body.text || '').trim().slice(0, 500);
    if (text) {
      const extrasService = require('../services/extrasService');
      const x = extrasService.read(req.settings);
      x.announcements.push({ at: new Date().toISOString(), text, by: req.user.username });
      await prisma.contestSettings.update({ where: { contestId: req.contest.id }, data: { extras: JSON.stringify(x) } });
      const people = await prisma.contestMembership.findMany({ where: { contestId: req.contest.id, role: 'participant', status: 'active' }, select: { userId: true } });
      await require('../services/notificationService').notify(people.map((p) => p.userId).filter((id) => id !== req.user.id), { kind: 'event.announcement', message: '{event}: {text}', params: { event: req.contest.title, text }, link: req.base || '/', contestId: req.contest.id });
      req.flash('success', req.t('Announcement posted.'));
    }
  } catch (err) {
    return next(err);
  }
  res.redirect(req.base || '/');
}

module.exports = {
  peopleData,
  juryHubData,
  juryCsv, about, announce, exportData,
  show,
  config,
  updateConfig,
  changeStatus,
  move,
  destroy,
  people,
  addMember,
  removeMember,
  setOverride,
  removeOverride,
  join,
  joinForm,
  importParticipants,
  leave,
  blockUser,
  unblockUser,
  defaultWikiFor,
  activity,
  statistics,
};

// Take the series' or edition's value again for one setting.
async function followSetting(req, res, next) {
  const inherit = require('../services/inheritService');
  try {
    await inherit.follow({ actorId: req.user.id, contest: req.contest, key: String(req.body.key || '') });
    req.flash('success', req.t('Saved.'));
  } catch (err) {
    if (!(err instanceof inherit.InheritError)) return next(err);
    req.flash('danger', req.t(err.message));
  }
  res.redirect(`${req.eventBase}/config#inherited`);
}
module.exports.followSetting = followSetting;

// Stage 5 on one event: move it (or detach it) to another series or edition, or copy it there.
// The event's managers may do it when they also run the place it goes to; taking it out of a
// series or edition needs whoever runs that series or edition (or a platform manager).
async function structure(req, res, next) {
  const structureService = require('../services/structureService');
  const scopeRoles = require('../services/scopeRoleService');
  try {
    const raw = String(req.body.target || 'none');
    const m = /^([se]):(\d+)$/.exec(raw);
    const target = m ? (m[1] === 's' ? { seriesId: Number(m[2]) } : { editionId: Number(m[2]) }) : {};
    if (m && !(await scopeRoles.placesFor(req)).some((p) => p.value === raw)) throw new structureService.StructureError('Choose a series or edition you run.');
    const slug = String(req.body.slug || '').trim().toLowerCase() || undefined;
    if (req.params.action === 'move') {
      const parentRun = req.contest.editionId
        ? await scopeRoles.canRunEdition(req, req.edition)
        : req.contest.seriesId ? await scopeRoles.canRunSeries(req, req.contest.seriesId) : true;
      if (!parentRun) throw new structureService.StructureError('Only those who run its series or edition can take the event out of it.');
      const moved = await structureService.moveEvent({ actorId: req.user.id, contest: req.contest, target, slug });
      req.flash('success', req.t('Moved. The event is now at {path}; the old address no longer works.', { path: moved.path }));
      return res.redirect(`${moved.path}/config`);
    }
    const copy = await structureService.copyEvent({ actorId: req.user.id, contest: req.contest, target, slug });
    if (await require('../services/approvalService').hold(req, copy.id)) req.flash('warning', req.t('The event waits for approval before it can be published. Its wiki’s local admins and Zury’s administrators have been told.'));
    req.flash('success', req.t('Copied as a draft at {path}. Check its dates and settings, then publish it.', { path: copy.path }));
    res.redirect(`${copy.path}/config`);
  } catch (err) {
    if (!(err instanceof structureService.StructureError)) return next(err);
    req.flash('danger', req.t(err.message));
    res.redirect(`${req.eventBase}/config#structure`);
  }
}
module.exports.structure = structure;

// One field edited in place on the event's pages: its title or its description.
async function inlineUpdate(req, res, next) {
  try {
    const data = {};
    if ('title' in req.body) {
      const title = String(req.body.title || '').trim().slice(0, 1000);
      if (!title) {
        req.flash('danger', req.t('Give the event a title.'));
        return res.redirect(req.eventBase);
      }
      data.title = title;
    }
    if ('description' in req.body) data.description = String(req.body.description || '').trim().slice(0, 10000);
    const changed = Object.keys(data).filter((k) => data[k] !== req.contest[k]);
    if (changed.length) {
      await prisma.contest.update({ where: { id: req.contest.id }, data });
      await require('../services/auditService').record({ actorId: req.user.id, contestId: req.contest.id, action: 'contest.updated', entityType: 'Contest', entityId: req.contest.id, details: { changed } });
      req.flash('success', req.t('Saved.'));
    }
    res.redirect(req.eventBase);
  } catch (err) {
    next(err);
  }
}
module.exports.inlineUpdate = inlineUpdate;

// The talk-page template queue (dry run, queue, run a few at a time, retry failures).
const talkJobs = require('../services/talkJobService');
async function talkJobsPage(req, res, next) {
  try {
    const dry = req.query.dry ? await talkJobs.plan(req.contest, req.settings) : null;
    res.render('pages/contest/talkJobs', {
      title: `Talk-page templates — ${req.contest.title}`,
      texts: talkJobs.textsOf(req.contest, req.settings),
      counts: await talkJobs.counts(req.contest.id),
      failedJobs: await talkJobs.failed(req.contest.id),
      dry,
      wikiHost: require('../wiki/wikiUrls').dbnameToHost,
    });
  } catch (err) { next(err); }
}
async function talkJobsQueue(req, res, next) {
  try {
    const n = await talkJobs.queue({ actor: req.user, contest: req.contest, settings: req.settings });
    req.flash('success', req.t('{n} pages queued.', { n }));
    res.redirect(`${req.base}/talk-jobs`);
  } catch (err) { next(err); }
}
async function talkJobsRun(req, res, next) {
  try {
    const counts = await talkJobs.run({ contest: req.contest, settings: req.settings, token: req.session.wikimediaToken, url: `${req.protocol}://${req.get('host')}${req.base}` });
    res.json(counts);
  } catch (err) { next(err); }
}
async function talkJobsRetry(req, res, next) {
  try {
    await talkJobs.retry(req.contest.id);
    res.redirect(`${req.base}/talk-jobs`);
  } catch (err) { next(err); }
}
Object.assign(module.exports, { talkJobsPage, talkJobsQueue, talkJobsRun, talkJobsRetry });
