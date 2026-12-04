// Organizers' pages: every group that runs events, and one group's page (its profile, numbers
// and events). The profile is changed by Zury's administrators or by organizers of its events.
const prisma = require('../config/prisma');
const organizers = require('../services/organizerService');
const { CARD_SELECT } = require('../services/contestService');

const isAdmin = (req) => ((req.subject && req.subject.user && req.subject.user.globalRoles) || []).some((r) => ['superuser', 'platform-admin'].includes(r.role));

async function list(req, res, next) {
  try {
    res.render('pages/organizers/index', { title: `${req.t('Organizers')} — Zury`, list: await organizers.all() });
  } catch (err) { next(err); }
}

async function show(req, res, next) {
  try {
    const found = await organizers.find(String(req.params.slug).toLowerCase());
    if (!found) return next();
    const [events, totals, editable] = await Promise.all([
      found.ids.length ? prisma.contest.findMany({ where: { id: { in: found.ids } }, select: CARD_SELECT, orderBy: [{ startDate: 'desc' }] }) : [],
      organizers.totals(found.ids),
      organizers.canEdit(req.user, found, isAdmin(req)),
    ]);
    res.render('pages/organizers/show', { title: `${found.name} — Zury`, found, events, totals, editable, kinds: organizers.KINDS });
  } catch (err) { next(err); }
}

async function save(req, res, next) {
  try {
    const found = await organizers.find(String(req.params.slug).toLowerCase());
    if (!found) return next();
    if (!(await organizers.canEdit(req.user, found, isAdmin(req)))) { const e = new Error("You don't have permission to do that."); e.status = 403; return next(e); }
    await organizers.save(found, req.body, req.user.id);
    req.flash('success', req.t('Saved.'));
    res.redirect(`/organizers/${encodeURIComponent(found.slug)}`);
  } catch (err) { next(err); }
}

module.exports = { list, show, save };
