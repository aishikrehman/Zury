// The bell: unread count on every page, its menu (loaded when opened), the full list, and
// opening one (marks it read, then goes where it leads).
const express = require('express');
const notifications = require('../services/notificationService');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

// Every page: how many are unread (only for signed-in people; one indexed count).
router.use(async (req, res, next) => {
  res.locals.unreadNotifications = 0;
  res.locals.unreadRooms = 0;
  if (req.user && req.method === 'GET' && req.accepts('html')) {
    let latest; let rooms;
    [res.locals.unreadNotifications, rooms, latest] = await Promise.all([
      notifications.unreadCount(req.user.id).catch(() => 0),
      require('../services/chatService').unreadRoomList(req.user.id).catch(() => []),
      notifications.latest(req.user.id, 6).catch(() => []),
    ]);
    res.locals.unreadRooms = rooms.length;
    // Under the chat icon: each room with something new, linked to where it lives.
    res.locals.chatNews = rooms.slice(0, 8).map((r) => ({ title: r.title, room: r.room, preview: r.preview, person: r.person || null, href: r.room === 'event' ? `${r.path}/chat` : r.room === 'jury' ? `${r.path}/chat?room=jury` : `/inbox?c=${r.channel}` }));
    res.locals.bellNotes = latest.map((n) => view(req, res, n));
  }
  next();
});

function view(req, res, n) {
  return ({
  id: n.id,
  text: notifications.text(req.t, n),
  href: `/notifications/${n.id}`,
  when: res.locals.formatDateTime ? res.locals.formatDateTime(n.createdAt) : n.createdAt.toISOString(),
  unread: !n.readAt,
  kind: n.kind,
  level: /not accepted|was appealed|blocked|removed/i.test(n.message || '') ? 'urgent' : /accepted|upheld|now /i.test(n.message || '') ? 'good' : 'normal',
  });
}

// Just the unread count, for the bell's quiet check every minute.
router.get('/notifications/count.json', (req, res, next) => (req.user ? next() : res.status(401).json({ signedOut: true })), async (req, res, next) => {
  try {
    res.set('Cache-Control', 'no-store').json({ unread: await notifications.unreadCount(req.user.id) });
  } catch (err) {
    next(err);
  }
});

router.get('/notifications.json', requireAuth, async (req, res, next) => {
  try {
    const [items, unread] = await Promise.all([notifications.latest(req.user.id), notifications.unreadCount(req.user.id)]);
    res.json({ unread, items: items.map((n) => view(req, res, n)) });
  } catch (err) {
    next(err);
  }
});

router.get('/notifications', requireAuth, require('../controllers/inboxController').page);

router.get('/notifications/:id(\\d+)', requireAuth, async (req, res, next) => {
  try {
    const n = await notifications.open(req.user.id, Number(req.params.id));
    let link = n && n.link;
    // Events can move (e.g. into a series), so an event's link is rebuilt on its address of today.
    if (link && n.contestId) {
      const m = link.match(/\/(submissions|review|patrol|results|participants|statistics|about|appeals|chat)(?:[/?#].*)?$/);
      const c = m && await require('../config/prisma').contest.findUnique({ where: { id: n.contestId }, select: { id: true, path: true } });
      if (c) link = (c.path || `/contest/${c.id}`) + m[0];
    }
    // Only addresses inside Zury.
    res.redirect(require('../utils/safePath').localOr(link, '/notifications'));
  } catch (err) {
    next(err);
  }
});

router.post('/notifications/read-all', requireAuth, async (req, res, next) => {
  try {
    await notifications.markAllRead(req.user.id);
    if (req.accepts(['json', 'html']) === 'json') return res.json({ ok: true });
    res.redirect('/notifications');
  } catch (err) {
    next(err);
  }
});

module.exports = router;
