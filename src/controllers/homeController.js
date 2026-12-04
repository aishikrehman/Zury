const prisma = require('../config/prisma');
const contestService = require('../services/contestService');
const statsService = require('../services/statsService');

// The site-wide numbers on the home page are counted at most every few minutes (they are heavy and change slowly).
const kept = new Map();
function every(key, ms, fn) {
  const k = kept.get(key);
  if (k && Date.now() - k.at < ms) return k.p;
  const p = fn().catch((e) => { kept.delete(key); throw e; });
  kept.set(key, { at: Date.now(), p });
  return p;
}

async function index(req, res, next, home = false) {
  // Like GitHub: the home page is for visitors; people who are logged in start on their dashboard
  // (their home page is at /home; an old /?home=1 link goes there).
  if (req.user && !home) return res.redirect(req.query.home === '1' ? 301 : 302, req.query.home === '1' ? '/home' : '/dashboard');
  try {
    // Every running event, from any wiki.
    const [active, eventCount, platform, home] = await Promise.all([
      contestService.listByGroup('active', 200),
      prisma.contest.count({ where: { deletedAt: null, visibility: 'public', status: { not: 'draft' } } }),
      every('platform', 5 * 60000, () => statsService.platformStats()),
      every('overview', 2 * 60000, () => require('../services/homeService').overview()),
    ]);
    const calendar = await require('../services/calendarService').month(req.query.month, { visibility: 'public' });
    // Running now: the same series and edition side by side; ten at most (the rest under "See all").
    const groupKey = (c) => (c.editionOf && c.editionOf.series ? c.editionOf.series.slug : c.series ? c.series.slug : '~' + c.title) + '|' + (c.editionId || 0);
    const activeAll = [...active].sort((a, b) => groupKey(a).localeCompare(groupKey(b)) || a.title.localeCompare(b.title));
    const recentDone = await contestService.listByGroup('completed', 6).catch(() => []);
    res.render('pages/home', {
      activeTotal: activeAll.length,
      recentDone,
      home,
      title: 'Zury — Wikimedia Contests & Events',
      stats: { events: eventCount },
      trend: platform.submissions,
      active: activeAll.slice(0, 10),
      calendar,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { index };
