// Series and edition chats (?c=s<id> or x<id>); an event's rooms live under the event (routes/events.js).
const express = require('express');
const chatController = require('../controllers/chatController');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.get('/chat/stream', requireAuth, chatController.stream);
router.get('/chat/panel', requireAuth, chatController.levelPanel);
router.get('/inbox', requireAuth, require('../controllers/inboxController').page);
router.get('/inbox/news.json', (req, res, next) => (req.user ? next() : res.status(401).json({ signedOut: true })), require('../controllers/inboxController').news);
// @names while writing: Zury accounts starting with the typed text (the chat's own writers come first, in the page).
router.get('/inbox/people.json', requireAuth, async (req, res, next) => {
  try {
    const term = String(req.query.q || '').replace(/_/g, ' ').trim().slice(0, 85);
    if (!term) return res.json({ people: [] });
    const rows = await require('../config/prisma').user.findMany({ where: { username: { startsWith: term }, status: { not: 'blocked' }, NOT: { id: req.user.id } }, select: { username: true }, orderBy: { lastLoginAt: 'desc' }, take: 8 });
    res.json({ people: rows.map((u) => u.username) });
  } catch (err) {
    next(err);
  }
});
router.get('/tools/mass', requireAuth, require('../controllers/massController').page);
router.post('/tools/mass', requireAuth, require('../controllers/massController').send);
router.post('/inbox/new', requireAuth, require('../controllers/inboxController').start);
router.get('/chat/download', requireAuth, chatController.levelDownload);
// A chat by its readable address (after /inbox/news.json and /inbox/new, which it must not catch).
router.get('/inbox/*', requireAuth, require('../controllers/inboxController').page);
router.post('/chat/send', requireAuth, chatController.sendGlobal);
router.post('/chat/clear', requireAuth, chatController.clearGlobal);
router.post('/chat/:id(\\d{1,9})/hide', requireAuth, chatController.hideGlobal);
module.exports = router;
