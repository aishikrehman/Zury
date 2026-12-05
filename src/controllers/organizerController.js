// Organizers' pages: every group that runs events, and one group's page in three tabs, like a series:
// overview (profile, people, events), statistics and settings. The profile is changed by Zury's
// administrators or by organizers of its events.
const prisma = require('../config/prisma');
const organizers = require('../services/organizerService');
const { CARD_SELECT } = require('../services/contestService');

const isAdmin = (req) => ((req.subject && req.subject.user && req.subject.user.globalRoles) || []).some((r) => ['superuser', 'platform-admin'].includes(r.role));
const href = (slug) => `/organizers/${encodeURIComponent(slug)}`;

async function list(req, res, next) {
  try {
    res.render('pages/organizers/index', { title: `${req.t('Organizers')} — Zury`, list: await organizers.all() });
  } catch (err) { next(err); }
}

// The organizer, or where it is now (an old or local-name address); null: no such page.
async function load(req, res, tab) {
  const found = await organizers.find(String(req.params.slug).toLowerCase());
  if (!found) return null;
  if (found.moved) { res.redirect(301, href(found.moved) + (tab === 'overview' ? '' : '/' + tab)); return false; }
  const [editable, teamEditable] = await Promise.all([organizers.canEdit(req.user, found, isAdmin(req)), organizers.canManageTeam(req.user, found, isAdmin(req))]);
  return { found, editable, teamEditable, base: href(found.slug), kinds: organizers.KINDS };
}

async function show(req, res, next) {
  try {
    const v = await load(req, res, 'overview');
    if (v === false) return; if (!v) return next();
    const { found } = v;
    const [events, totals, people, members] = await Promise.all([
      found.ids.length ? prisma.contest.findMany({ where: { id: { in: found.ids } }, select: CARD_SELECT, orderBy: [{ startDate: 'desc' }] }) : [],
      organizers.totals(found.ids),
      organizers.people(found.ids),
      organizers.team(found),
    ]);
    // The team first, then the events' organizers who are not in it.
    const inTeam = new Set(members.map((m) => m.user.id));
    const team = [...members.map((m) => ({ username: m.user.username, role: m.role === 'admin' ? 'Administrator' : 'Member' })), ...people.filter((u) => !inTeam.has(u.id)).map((u) => ({ username: u.username, role: 'Organizer' }))];
    const entryCounts = {};
    if (events.length) {
      const rows = await prisma.submission.groupBy({ by: ['contestId', 'status'], where: { contestId: { in: events.map((c) => c.id) }, status: { not: 'withdrawn' } }, _count: { _all: true } });
      for (const r of rows) { const c = entryCounts[r.contestId] || (entryCounts[r.contestId] = { entries: 0, accepted: 0 }); c.entries += r._count._all; if (r.status === 'approved') c.accepted += r._count._all; }
    }
    res.render('pages/organizers/show', { ...v, title: `${found.name} — Zury`, tab: 'overview', events, totals, team, entryCounts });
  } catch (err) { next(err); }
}

async function statistics(req, res, next) {
  try {
    const v = await load(req, res, 'statistics');
    if (v === false) return; if (!v) return next();
    const [totals, parts] = await Promise.all([organizers.totals(v.found.ids), organizers.breakdown(v.found.ids)]);
    res.render('pages/organizers/statistics', { ...v, title: `${req.t('Statistics')} — ${v.found.name}`, tab: 'statistics', totals, ...parts });
  } catch (err) { next(err); }
}

async function settings(req, res, next) {
  try {
    const v = await load(req, res, 'settings');
    if (v === false) return; if (!v) return next();
    if (!v.editable) return res.redirect(v.base);
    // The team, then the events' organizers who are not in it (they can be added in one click).
    const [members, people] = await Promise.all([organizers.team(v.found), organizers.people(v.found.ids)]);
    const inTeam = new Set(members.map((m) => m.user.id));
    res.render('pages/organizers/settings', { ...v, title: `${req.t('Settings')} — ${v.found.name}`, tab: 'settings', members, others: people.filter((u) => !inTeam.has(u.id)) });
  } catch (err) { next(err); }
}

async function save(req, res, next) {
  try {
    const found = await organizers.find(String(req.params.slug).toLowerCase());
    if (!found || found.moved) return next();
    if (!(await organizers.canEdit(req.user, found, isAdmin(req)))) { const e = new Error("You don't have permission to do that."); e.status = 403; return next(e); }
    const saved = await organizers.save(found, req.body, req.user.id);
    req.flash('success', req.t('Saved.'));
    res.redirect(href(saved.slug) + '/settings#details');
  } catch (err) {
    if (!(err instanceof organizers.OrganizerError)) return next(err);
    req.flash('danger', req.t(err.message));
    res.redirect(href(String(req.params.slug).toLowerCase()) + '/settings');
  }
}

// The team: add someone (or change their role), or take them off.
async function teamChange(req, res, next) {
  try {
    const found = await organizers.find(String(req.params.slug).toLowerCase());
    if (!found || found.moved) return next();
    if (!(await organizers.canManageTeam(req.user, found, isAdmin(req)))) { const e = new Error("You don't have permission to do that."); e.status = 403; return next(e); }
    if (req.params.id) await organizers.removeMember(found, req.params.id);
    else await organizers.addMember(found, req.body.username, req.body.role);
    req.flash('success', req.t('Saved.'));
  } catch (err) {
    if (!(err instanceof organizers.OrganizerError)) return next(err);
    req.flash('danger', req.t(err.message));
  }
  res.redirect(href(String(req.params.slug).toLowerCase()) + '/settings#people');
}

module.exports = { list, show, statistics, settings, save, teamChange };
