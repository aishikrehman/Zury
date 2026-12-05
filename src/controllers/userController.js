const prisma = require('../config/prisma');
const contestService = require('../services/contestService');
const { buildSubject } = require('../services/permissionService');

async function showProfile(req, res, next) {
  try {
    // Wiki style: "Aishik_Rehman" in an address is the user "Aishik Rehman".
    const include = { globalRoles: true, wikiRoles: true };
    const asked = req.params.username;
    const profileUser = await prisma.user.findUnique({ where: { username: asked }, include })
      || (asked.includes('_') ? await prisma.user.findUnique({ where: { username: asked.replace(/_/g, ' ') }, include }) : null);
    if (!profileUser || profileUser.status !== 'active') {
      return res.status(404).render('pages/404', { title: 'User Not Found' });
    }
    // No public profiles: this page is for its owner (and platform admins). Others see a
    // person's work on the event, edition or series pages (/EVENT/user/NAME).
    const own = req.user?.id === profileUser.id;
    // Names across the site link here, so anyone else goes on to the person's Wikimedia account
    // (a real page for every name) instead of a dead end.
    if (!own && !req.permissions?.has('managePlatformRoles')) {
      return res.redirect(`https://meta.wikimedia.org/wiki/Special:CentralAuth/${encodeURIComponent(profileUser.username.replace(/ /g, '_'))}`);
    }
    // Public page: only public events are listed, even to the user themself.
    const events = await contestService.listForUser(profileUser.id, { publicOnly: true });
    // Numbers: entries, accepted, words, reviews; and each event's own counts for the cards.
    const uid = profileUser.id;
    // Events hidden until results: their accepted entries are not counted yet.
    const hiddenIds = await require('../services/reviewService').hiddenEventIds();
    const [subs, acc, words, reviews, perEvent, perEventRev] = await Promise.all([
      prisma.submission.count({ where: { participantId: uid, status: { not: 'withdrawn' } } }),
      prisma.submission.count({ where: { participantId: uid, status: 'approved', contestId: { notIn: hiddenIds } } }),
      prisma.submission.aggregate({ where: { participantId: uid, status: 'approved', contestId: { notIn: hiddenIds } }, _sum: { wordCount: true } }),
      prisma.review.count({ where: { jurorId: uid } }),
      prisma.submission.groupBy({ by: ['contestId', 'status'], where: { participantId: uid, status: { not: 'withdrawn' } }, _count: { _all: true } }),
      prisma.review.groupBy({ by: ['contestId'], where: { jurorId: uid }, _count: { _all: true } }),
    ]);
    const mine = {};
    for (const r of perEvent) { const m = mine[r.contestId] || (mine[r.contestId] = { entries: 0, accepted: 0, reviews: 0 }); m.entries += r._count._all; if (r.status === 'approved' && !hiddenIds.includes(r.contestId)) m.accepted += r._count._all; }
    for (const r of perEventRev) { const m = mine[r.contestId] || (mine[r.contestId] = { entries: 0, accepted: 0, reviews: 0 }); m.reviews = r._count._all; }
    res.locals.numbers = { entries: subs, accepted: acc, words: words._sum.wordCount || 0, reviews };
    // Badges and level across all events (counts every event, not only the public ones listed below).
    const [joined, organizedN] = await Promise.all([
      prisma.contestMembership.groupBy({ by: ['contestId'], where: { userId: uid, role: 'participant', contest: { deletedAt: null } } }).then((r) => r.length),
      prisma.contestMembership.groupBy({ by: ['contestId'], where: { userId: uid, role: 'organizer', contest: { deletedAt: null } } }).then((r) => r.length),
    ]);
    const badges = require('../services/badgeService');
    res.locals.badgeInfo = badges.of({ accepted: acc, words: words._sum.wordCount || 0, reviews, events: joined, organized: organizedN });
    res.locals.badgeWiki = (b) => badges.wikitext(b, { username: profileUser.username, t: req.t, fmt: res.locals.formatNumber || String });
    res.locals.mine = mine;
    // The teams they are in: organizer groups, series and editions (with their role there).
    const [groupRows, levelRows] = await Promise.all([
      prisma.organizerMember.findMany({ where: { userId: uid }, include: { organizer: { select: { slug: true, name: true, localName: true, logoUrl: true } } } }),
      prisma.scopeRole.findMany({ where: { userId: uid }, include: { series: { select: { slug: true, title: true, deletedAt: true } }, edition: { select: { slug: true, title: true, deletedAt: true, series: { select: { slug: true } } } } } }),
    ]);
    const ROLE = { organizer: 'Organizer', member: 'Member', jury: 'Reviewer', viewer: 'Viewer', admin: 'Administrator' };
    res.locals.teams = [
      ...groupRows.map((r) => ({ icon: 'users-group', logo: r.organizer.logoUrl, name: r.organizer.name, href: `/organizers/${encodeURIComponent(r.organizer.slug)}`, role: ROLE[r.role] || r.role })),
      ...levelRows.filter((r) => (r.series && !r.series.deletedAt) || (r.edition && !r.edition.deletedAt)).map((r) => (r.series
        ? { icon: 'stack-2', name: r.series.title, href: `/${r.series.slug}`, role: ROLE[r.role] || r.role }
        : { icon: 'calendar-stats', name: r.edition.title, href: `/${r.edition.series.slug}/${r.edition.slug}`, role: ROLE[r.role] || r.role })),
    ];
    res.locals.show = ['organized', 'reviewer', 'participated'].includes(req.query.show) ? req.query.show : null;
    res.locals.when = ['running', 'done'].includes(req.query.when) ? req.query.when : 'all';
    res.render('pages/users/profile', {
      title: `${profileUser.username} — Zury`,
      profileUser,
      profileSubject: buildSubject(profileUser),
      isOwnProfile: req.user?.id === profileUser.id,
      organized: events.filter((e) => e.roles.includes('organizer')),
      judged: events.filter((e) => e.roles.includes('jury')),
      participated: events.filter((e) => e.roles.includes('participant')),
      prefs: req.user?.id === profileUser.id ? { values: { preferredLanguage: req.user.preferredLanguage, timezone: req.user.timezone }, errors: {}, saved: req.query.saved === '1', timezones: require('../utils/time').TIMEZONES } : null,
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { showProfile };
