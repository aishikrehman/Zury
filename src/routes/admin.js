const express = require('express');
const adminController = require('../controllers/adminController');
const { requirePermission } = require('../middleware/permissions');

const router = express.Router();

router.use('/admin', requirePermission('accessAdmin'));

// Administration opens on what waits for approval; the figures are under Overview.
router.get('/admin', adminController.approvals);
router.get('/admin/overview', adminController.index);
router.post('/admin/approvals/bulk', adminController.bulkDecide);
router.get('/admin/users', adminController.users);
// Every kind of Zury address, the full list read from the routers.
router.get('/admin/links', (req, res) => res.render('pages/admin/links', { title: 'Links — Zury', routeMap: require('../services/routeMapService').all() }));
router.post('/admin/users/:userId(\\d{1,9})/roles', requirePermission('managePlatformRoles'), adminController.grantRole);
router.post('/admin/users/:userId(\\d{1,9})/delete', requirePermission('deleteAnything'), adminController.deleteUser);
router.post('/admin/users/:userId(\\d{1,9})/roles/revoke', requirePermission('managePlatformRoles'), adminController.revokeRole);
router.get('/admin/events', adminController.events);
router.post('/admin/events/:contestId(\\d{1,9})/hold', requirePermission('deleteAnything'), adminController.holdEvent);
router.post('/admin/events/:contestId(\\d{1,9})/delete', requirePermission('deleteAnything'), adminController.deleteEvent);
router.post('/admin/events/:contestId(\\d{1,9})/purge', requirePermission('deleteAnything'), adminController.purgeEvent);
router.get('/admin/permissions', adminController.permissions);
router.get('/admin/features', requirePermission('maintainSite'), (req, res) => res.render('pages/admin/features', { title: 'Features', saved: req.query.saved === '1', SWITCHES: require('../services/featureService').SWITCHES, NUMBERS: require('../services/featureService').NUMBERS }));
router.post('/admin/features', requirePermission('maintainSite'), async (req, res, next) => {
  try {
    await require('../services/featureService').save(req.body);
    await require('../services/auditService').record({ actorId: req.user.id, action: 'site.features', entityType: 'Site', entityId: 0, details: req.body }).catch(() => null);
    res.redirect('/admin/features?saved=1');
  } catch (err) { next(err); }
});
router.post('/admin/permissions', requirePermission('maintainSite'), adminController.setRolePermission);
router.post('/admin/permissions/reset', requirePermission('maintainSite'), adminController.resetRolePermissions);
router.get('/admin/database', requirePermission('viewDatabase'), (req, res, next) => { res.locals.wordsRecount = require('../services/articleWatchService').recountProgress(); next(); }, require('../controllers/databaseController').index);
// Every entered article's words read again from its wiki (by each event's word-count setting), in the background.
router.post('/admin/maintenance/words', requirePermission('maintainSite'), (req, res) => {
  const started = require('../services/articleWatchService').recountAll();
  req.flash(started ? 'success' : 'info', req.t(started ? 'Word counts are being updated.' : 'Word counts are already being updated.'));
  res.redirect('/admin/database');
});
router.post('/admin/database/:table([A-Za-z]+)/:id/remove', requirePermission('maintainSite'), require('../controllers/databaseController').removeRow);
router.post('/admin/maintenance/backup', requirePermission('maintainSite'), adminController.downloadBackup);
router.post('/admin/maintenance/clean/:task(sessions|activity)', requirePermission('maintainSite'), adminController.cleanUp);

module.exports = router;
