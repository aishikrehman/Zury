const express = require('express');
const accountController = require('../controllers/accountController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/dashboard', requireAuth, accountController.dashboard);
router.get('/dashboard/hints.json', requireAuth, accountController.hints);
router.post('/approvals/:kind(event|series|edition)/:id(\\d{1,9})/:action(approve|reject)', requireAuth, accountController.approval);
router.get('/user/settings', requireAuth, accountController.showSettings);
router.post('/user/settings', requireAuth, accountController.updateSettings);
router.post('/user/settings/avatar', requireAuth, accountController.updateAvatar);

module.exports = router;

// My goal on the dashboard: accepted words and/or articles, in a year, a month or in all. Empty clears it.
router.post('/account/goal', require('../middleware/auth').requireAuth, async (req, res, next) => {
  try {
    const prisma = require('../config/prisma');
    const u = await prisma.user.findUnique({ where: { id: req.user.id }, select: { uiPrefs: true } });
    let p = {}; try { p = JSON.parse(u.uiPrefs || '{}') || {}; } catch { p = {}; }
    const num = (v) => Math.min(100000000, Math.max(0, Number.parseInt(String(v || '').replace(/[^\d০-৯]/g, '').replace(/[০-৯]/g, (c) => '০১২৩৪৫৬৭৮৯'.indexOf(c)), 10) || 0));
    const goal = { words: num(req.body.words), articles: num(req.body.articles), period: ['year', 'month', 'all'].includes(req.body.period) ? req.body.period : 'year' };
    if (req.body.clear || (!goal.words && !goal.articles)) delete p.goal; else p.goal = goal;
    await prisma.user.update({ where: { id: req.user.id }, data: { uiPrefs: JSON.stringify(p) } });
    res.redirect('/dashboard#my-goal');
  } catch (err) { next(err); }
});

// Push notifications on this device: the server's public key, then the device's subscription.
router.get('/push/key', (req, res) => res.json({ key: require('../services/pushService').publicKey() }));
router.post('/push/subscribe', require('../middleware/auth').requireAuth, async (req, res, next) => {
  try {
    const ok = await require('../services/pushService').subscribe(req.user.id, req.body);
    res.status(ok ? 200 : 400).json({ ok });
  } catch (err) { next(err); }
});
router.post('/push/unsubscribe', require('../middleware/auth').requireAuth, async (req, res, next) => {
  try {
    await require('../services/pushService').unsubscribe(req.user.id, String((req.body && req.body.endpoint) || ''));
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// No mass messages: leaves this person out of wiki messages sent to many people at once.
router.post('/account/mass-messages', require('../middleware/auth').requireAuth, async (req, res, next) => {
  try {
    const prisma = require('../config/prisma');
    const u = await prisma.user.findUnique({ where: { id: req.user.id }, select: { uiPrefs: true } });
    let p = {}; try { p = JSON.parse(u.uiPrefs || '{}') || {}; } catch { p = {}; }
    p.noMass = req.body.noMass === 'on';
    await prisma.user.update({ where: { id: req.user.id }, data: { uiPrefs: JSON.stringify(p) } });
    req.flash('success', p.noMass ? 'You will not get mass messages.' : 'You will get mass messages again.');
    res.redirect('/user/settings#messages');
  } catch (err) { next(err); }
});
