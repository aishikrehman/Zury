// The event's list page: what it asks people to cover, on a map and in a table, each item with the
// entries that cover it. Organizers set the list on the same page.
const worklist = require('../services/worklistService');

const canEdit = (req) => req.permissions.has('manageEvent') && !req.wikiScope;

async function page(req, res, next) {
  try {
    const w = worklist.read(req.baseSettings || req.eventSettings);
    if (!w.items.length && !canEdit(req)) return res.redirect(req.base);
    const items = await worklist.progress(req.contest, w.items);
    res.render('pages/contest/worklist', { title: `${req.t('List')} — ${req.contest.title}`, w, items, canEdit: canEdit(req), photos: ['photo', 'photowalk'].includes(req.contest.type) });
  } catch (err) {
    next(err);
  }
}

async function save(req, res, next) {
  try {
    if (!canEdit(req)) return res.redirect(req.base + '/list');
    const r = await worklist.save({ actor: req.user, contest: req.contest, text: req.body.text });
    if (r.error) req.flash('warning', req.t(r.error));
    else req.flash('success', req.t('{n} items on the list.', { n: r.items }));
    res.redirect(req.base + '/list');
  } catch (err) {
    next(err);
  }
}

module.exports = { page, save };
