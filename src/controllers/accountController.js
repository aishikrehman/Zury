const prisma = require('../config/prisma');
const userService = require('../services/userService');
const contestService = require('../services/contestService');
const statsService = require('../services/statsService');
const catalogService = require('../wiki/catalogService');


// Dashboard extras: articles ready to submit, deadlines with a countdown, one's numbers and ranks,
// what waits on one's reply (appeals one can still make, review comments) and one's streak of active days.
async function dashExtras(req, myEvents) {
  const uid = req.user.id;
  const now = Date.now();
  const live = myEvents.filter((e) => ['active', 'submission_closed', 'under_review', 'results_pending'].includes(e.contest.status));
  // Events where one can still submit articles and Zury can find them (the pages one made or improved).
  const ready = myEvents
    .filter((e) => e.roles.includes('participant') && e.contest.status === 'active' && ['writing', 'editathon'].includes(e.contest.type))
    .slice(0, 4)
    .map((e) => ({ contest: e.contest, src: `${e.contest.path}/submit/mine.json` }));

  // Deadlines: the next one that concerns each person (submitting, appealing), soonest first; reviewing ones are on /review.
  const at = (d) => (d ? new Date(d).getTime() : null);
  const countdowns = [];
  for (const e of live) {
    const c = e.contest;
    const add = (kind, when) => { if (when && when > now) countdowns.push({ contest: c, kind, at: new Date(when).toISOString() }); };
    if (e.roles.includes('participant')) add('submit', at(c.submissionDeadline) || at(c.endDate));
    if (e.roles.includes('participant')) add('appeal', at(c.appealDeadline));
  }
  countdowns.sort((a, b) => new Date(a.at) - new Date(b.at));

  // My numbers: acceptance rate overall, and my place in each event I'm in (by accepted words, then entries).
  const decided = await prisma.submission.groupBy({ by: ['status'], where: { participantId: uid, status: { in: ['approved', 'rejected', 'disqualified'] }, contest: { deletedAt: null } }, _count: { _all: true } });
  const nOf = (s) => (decided.find((r) => r.status === s) || { _count: { _all: 0 } })._count._all;
  const acc = nOf('approved'); const rej = nOf('rejected') + nOf('disqualified');
  const rate = acc + rej ? Math.round((acc / (acc + rej)) * 100) : null;
  const rankIds = myEvents.filter((e) => e.roles.includes('participant') && e.contest.status !== 'draft').slice(0, 6).map((e) => e.contest.id);
  const rankRows = rankIds.length ? await prisma.submission.groupBy({ by: ['contestId', 'participantId'], where: { contestId: { in: rankIds }, status: 'approved' }, _sum: { wordCount: true }, _count: { _all: true } }) : [];
  const ranks = rankIds.map((cid) => {
    const rows = rankRows.filter((r) => r.contestId === cid)
      .sort((a, b) => (b._sum.wordCount || 0) - (a._sum.wordCount || 0) || b._count._all - a._count._all);
    const i = rows.findIndex((r) => r.participantId === uid);
    if (i < 0) return null;
    const ev = myEvents.find((e) => e.contest.id === cid);
    return { contest: ev.contest, place: i + 1, of: rows.length, words: rows[i]._sum.wordCount || 0, accepted: rows[i]._count._all };
  }).filter(Boolean).sort((a, b) => a.place - b.place).slice(0, 4);

  // Waiting on my reply: rejected entries I can still appeal (appeals on, before the deadline, none made yet).
  const rejected = await prisma.submission.findMany({
    where: { participantId: uid, status: { in: ['rejected', 'disqualified'] }, appeals: { none: {} }, contest: { deletedAt: null, status: { notIn: ['archived', 'cancelled', 'draft'] } } },
    orderBy: { updatedAt: 'desc' }, take: 20,
    select: { id: true, title: true, contestId: true, contest: { select: { id: true, title: true, path: true, appealDeadline: true } }, reviews: { where: { comment: { not: '' } }, select: { comment: true }, orderBy: { updatedAt: 'desc' }, take: 1 } },
  });
  const settingsRows = rejected.length ? await prisma.contestSettings.findMany({ where: { contestId: { in: [...new Set(rejected.map((s) => s.contestId))] } }, select: { contestId: true, appealsEnabled: true } }) : [];
  const appealsOn = new Set(settingsRows.filter((s) => s.appealsEnabled).map((s) => s.contestId));
  const appealable = rejected
    .filter((s) => appealsOn.has(s.contestId) && (!s.contest.appealDeadline || new Date(s.contest.appealDeadline).getTime() > now))
    .slice(0, 5)
    .map((s) => ({ id: s.id, title: s.title, contest: s.contest, comment: s.reviews[0] ? s.reviews[0].comment : '', until: s.contest.appealDeadline }));

  // Streak: days with an entry or a review, the last 12 weeks (the user's own time zone is not known here; UTC days).
  const since = new Date(now - 84 * 86400000);
  const [subDays, revDays] = await Promise.all([
    prisma.submission.findMany({ where: { OR: [{ participantId: uid }, { submittedById: uid }], submittedAt: { gte: since } }, select: { submittedAt: true } }),
    prisma.review.findMany({ where: { jurorId: uid, createdAt: { gte: since } }, select: { createdAt: true } }),
  ]);
  const days = new Map();
  for (const d of [...subDays.map((x) => x.submittedAt), ...revDays.map((x) => x.createdAt)]) {
    const k = new Date(d).toISOString().slice(0, 10);
    days.set(k, (days.get(k) || 0) + 1);
  }
  const key = (t) => new Date(t).toISOString().slice(0, 10);
  let current = 0;
  // Today without activity yet doesn't break the streak.
  for (let t = days.has(key(now)) ? now : now - 86400000; days.has(key(t)); t -= 86400000) current++;
  let best = 0; let run = 0;
  const cells = [];
  for (let i = 83; i >= 0; i--) {
    const k = key(now - i * 86400000);
    const n = days.get(k) || 0;
    run = n ? run + 1 : 0; best = Math.max(best, run);
    cells.push({ day: k, n });
  }
  const streak = { current, best, active: [...days.keys()].length, cells };

  // Certificates given to me (participant, reviewer, organizer, sessions), newest first.
  const certificates = (await prisma.certificateIssue.findMany({ where: { userId: uid, contest: { deletedAt: null } }, orderBy: { issuedAt: 'desc' }, take: 60, select: { kind: true, facts: true, issuedAt: true, contest: { select: { id: true, title: true, path: true } } } }))
    .map((c) => {
      let f = {};
      try { f = JSON.parse(c.facts || '{}'); } catch { f = {}; }
      return { contest: c.contest, kind: c.kind, accepted: f.accepted || 0, reviews: f.reviews || 0, sessions: f.sessions || 0, issuedAt: c.issuedAt };
    });


  // My own goal (saved with my preferences): accepted words and/or articles in a year, a month or in all.
  let goal = null;
  try { goal = JSON.parse(req.user.uiPrefs || '{}').goal || null; } catch { goal = null; }
  if (goal && (goal.words || goal.articles)) {
    const d = new Date(now);
    const from = goal.period === 'month' ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)) : goal.period === 'all' ? null : new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const to = goal.period === 'month' ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) : goal.period === 'all' ? null : new Date(Date.UTC(d.getUTCFullYear() + 1, 0, 1));
    const got = await prisma.submission.aggregate({ where: { participantId: uid, status: 'approved', ...(from && { submittedAt: { gte: from } }) }, _sum: { wordCount: true }, _count: { _all: true } });
    // Where one would be today at an even pace (none for "in all").
    const pace = from ? Math.min(1, (now - from) / (to - from)) : null;
    goal = { ...goal, words: Number(goal.words) || 0, articles: Number(goal.articles) || 0, gotWords: got._sum.wordCount || 0, gotArticles: got._count._all, pace };
  } else goal = null;

  return { goal, ready, countdowns: countdowns.slice(0, 6), myNumbers: { rate, accepted: acc, rejected: rej, ranks }, appealable, streak, certificates, hintsSrc: '/dashboard/hints.json', calendarFeed: require('../services/icsService').feedPath(uid), host: req.get('host') };
}

// Improvement hints: quick checks on one's latest accepted articles (sources, categories, links, the wiki's
// own lint errors), worth fixing later. Asked for by the dashboard after the page has loaded.
async function hints(req, res, next) {
  try {
    const wikiApi = require('../wiki/wikiApi');
    const subs = await prisma.submission.findMany({
      where: { participantId: req.user.id, status: 'approved', entryType: 'article', contest: { deletedAt: null } },
      orderBy: { updatedAt: 'desc' }, take: 8,
      select: { id: true, wiki: true, title: true, url: true, contest: { select: { title: true, path: true } } },
    });
    const out = [];
    for (const s of subs) {
      const d = await wikiApi.get(s.wiki, { action: 'query', titles: s.title, prop: 'revisions|categories|links|info', rvprop: 'content', rvslots: 'main', cllimit: 'max', clshow: '!hidden', plnamespace: '0', pllimit: '50' }).catch(() => null);
      const p = d && d.query && d.query.pages && d.query.pages[0];
      if (!p || p.missing) continue;
      const text = (p.revisions && p.revisions[0] && p.revisions[0].slots && p.revisions[0].slots.main && p.revisions[0].slots.main.content) || '';
      const refs = (text.match(/<ref[\s>]/gi) || []).length + (text.match(/\{\{\s*(sfn|harv)/gi) || []).length;
      const lint = await wikiApi.get(s.wiki, { action: 'query', list: 'linterrors', lnpageid: String(p.pageid), lnlimit: '50' }).catch(() => null);
      const lints = ((lint && lint.query && lint.query.linterrors) || []).filter((e) => !['obsolete-tag', 'night-mode-unaware-background-color', 'large-tables', 'missing-image-alt-text', 'duplicate-ids'].includes(e.category) && !e.templateInfo).length;
      const issues = [];
      if (!refs) issues.push('norefs');
      if (!(p.categories || []).length) issues.push('nocat');
      if ((p.links || []).length < 3) issues.push('fewlinks');
      if (lints) issues.push('lint:' + lints);
      if (issues.length) out.push({ title: s.title, url: s.url, edit: s.url.replace(/\/wiki\/(.*)$/, (m, t) => '/w/index.php?title=' + t + '&action=edit'), contest: s.contest, issues });
      if (out.length >= 5) break;
    }
    res.json({ items: out });
  } catch (err) {
    next(err);
  }
}

async function dashboard(req, res, next) {
  try {
    const canSeePending = req.permissions.has('manageAnyEvent') || req.permissions.has('importEvents');
    const [myEvents, submissionCount, activity, calendar, pendingWikis, myCounts] = await Promise.all([
      contestService.listForUser(req.user.id),
      prisma.submission.count({ where: { participantId: req.user.id, contest: { deletedAt: null } } }),
      statsService.userStats(req.user.id),
      require('../services/calendarService').month(req.query.month, { memberships: { some: { userId: req.user.id, status: 'active' } } }),
      // Wikis asking to join an event, for those who can approve them.
      canSeePending ? prisma.contestWiki.findMany({ where: { status: 'pending', contest: { deletedAt: null } }, include: { contest: { include: { series: true } } }, orderBy: { createdAt: 'asc' }, take: 20 }) : [],
      require('../services/submissionService').myCountsByEvent(req.user.id),
    ]);
    // Suggested: public running or upcoming events they are not in yet, their language's wikis first.
    const inEvents = new Set(myEvents.map((e) => e.contest.id));
    // Suggested: running or coming events the person isn't in, on wikis in their language
    // (Bangla: every Bangla wiki — Wikipedia, Wikisource, Wiktionary…), plus events spanning several wikis.
    const langCode = req.user.preferredLanguage || req.lang || 'bn';
    const inLang = (w) => (w || '').startsWith(langCode) && ['wiki', 'wikisource', 'wiktionary', 'wikibooks', 'wikiquote', 'wikivoyage', 'wikinews', 'wikiversity'].includes((w || '').slice(langCode.length));
    const submissionService = require('../services/submissionService');
    const mineFilters = {
      status: submissionService.STATUSES.includes(req.query.status) ? req.query.status : '',
      contestId: Number.parseInt(req.query.event, 10) || null,
      q: typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '',
      sort: Object.keys(submissionService.MINE_SORTS).includes(req.query.sort) ? req.query.sort : 'newest',
    };
    const watch = require('../services/articleWatchService');
    const orgIds = myEvents.filter((e) => e.roles.includes('organizer')).map((e) => e.contest.id).slice(0, 30);
    const brief = { select: { id: true, title: true, status: true, contest: { select: { id: true, title: true, path: true } } }, orderBy: { submittedAt: 'desc' }, take: 200 };
    const day = new Date(Date.now() - 86400000);
    // My events that are not over yet: everything not archived or cancelled (running, review or results still to do, waiting to be archived, drafts).
    const openEvents = myEvents.filter((e) => !['archived', 'cancelled'].includes(e.contest.status));
    const runIds = openEvents.map((e) => e.contest.id).slice(0, 80);
    const notifications = require('../services/notificationService');
    // Everything below depends only on the person and their events: asked for at once.
    // Events hidden until results: nothing about how one's entries there fared.
    const hiddenIds = await require('../services/reviewService').hiddenEventIds();
    const [approvals, suggestedRows, flaggedRows, [mine1], mine, [myWaiting, myRejected], [todayRows, waitRows, peopleRows, pubRows], extra, notableRows, noteRows] = await Promise.all([
      require('../services/approvalService').pendingFor(req),
      prisma.contest.findMany({
        where: { deletedAt: null, visibility: 'public', status: { in: ['active', 'upcoming', 'published'] } },
        include: { series: true, wikis: { select: { wiki: true } } },
        orderBy: [{ endDate: 'asc' }],
        take: 60,
      }).catch(() => []),
      orgIds.length ? prisma.submission.findMany({ where: { contestId: { in: orgIds }, status: { not: 'withdrawn' }, metadata: { contains: '"watch"' } }, select: { contestId: true, metadata: true } }) : [],
      prisma.$queryRaw`SELECT COUNT(*) AS entries, COALESCE(SUM(status = 'approved'), 0) AS accepted, COALESCE(SUM(CASE WHEN status = 'approved' THEN wordCount ELSE 0 END), 0) AS words, COUNT(DISTINCT contestId) AS events FROM Submission WHERE participantId = ${req.user.id} AND status <> 'withdrawn'`,
      submissionService.listMine(req.user.id, mineFilters),
      Promise.all([
        prisma.submission.findMany({ where: { participantId: req.user.id, status: { in: ['pending', 'validated', 'under_review', 'appealed'] }, contest: { deletedAt: null } }, ...brief }),
        prisma.submission.findMany({ where: { participantId: req.user.id, status: { in: ['rejected', 'disqualified', 'invalid'] }, contest: { deletedAt: null }, contestId: { notIn: hiddenIds } }, ...brief }),
      ]),
      runIds.length ? Promise.all([
        prisma.submission.groupBy({ by: ['contestId'], where: { contestId: { in: runIds }, submittedAt: { gte: day } }, _count: { _all: true } }),
        prisma.submission.groupBy({ by: ['contestId'], where: { contestId: { in: runIds }, status: { in: ['pending', 'validated', 'under_review'] } }, _count: { _all: true } }),
        prisma.contestMembership.groupBy({ by: ['contestId'], where: { contestId: { in: runIds }, role: 'participant', status: 'active' }, _count: { _all: true } }),
        prisma.contest.findMany({ where: { id: { in: runIds } }, select: { id: true, resultsPublishedAt: true } }),
      ]) : [[], [], [], []],
      dashExtras(req, myEvents),
      prisma.submission.findMany({
        where: { participantId: req.user.id, contest: { deletedAt: null, status: 'active' }, contestId: { notIn: hiddenIds }, OR: [{ status: 'rejected' }, { status: 'approved', reviews: { some: { comment: { not: '' } } } }] },
        orderBy: { updatedAt: 'desc' }, take: 8,
        select: { title: true, status: true, contest: { select: { title: true, path: true, id: true } }, reviews: { where: { comment: { not: '' } }, select: { comment: true }, orderBy: { updatedAt: 'desc' }, take: 1 } },
      }),
      notifications.latest(req.user.id, 5),
    ]);
    const suggested = suggestedRows
      .filter((ev) => !inEvents.has(ev.id) && (!ev.approval || ev.approval === 'approved'))
      .filter((ev) => inLang(ev.primaryWiki) || (ev.wikis || []).some((w) => inLang(w.wiki)) || (ev.wikis || []).length > 1)
      .sort((x, y) => Number(y.status === 'active') - Number(x.status === 'active'))
      .slice(0, 6);
    // Deadlines coming up in the running events they're in.
    const now = Date.now();
    const deadlines = myEvents.filter((e) => e.contest.status === 'active' && e.contest.endDate && new Date(e.contest.endDate).getTime() > now)
      .sort((x, y) => new Date(x.contest.endDate) - new Date(y.contest.endDate)).slice(0, 5)
      .map((e) => ({ contest: e.contest, days: Math.ceil((new Date(e.contest.endDate).getTime() - now) / 86400000) }));
    // Organizers: Patrol room marks (deleted, redirected, moved, much shorter articles).
    const patrolBy = new Map();
    for (const r of flaggedRows) if (watch.flagsOf(r).length) patrolBy.set(r.contestId, (patrolBy.get(r.contestId) || 0) + 1);
    const patrol = myEvents.filter((e) => patrolBy.has(e.contest.id)).map((e) => ({ contest: e.contest, n: patrolBy.get(e.contest.id) }));
    // Their own contribution, over all events.
    const contribution = { entries: Number(mine1.entries || 0), accepted: Number(mine1.accepted || 0), words: Number(mine1.words || 0), events: Number(mine1.events || 0) };
    if (hiddenIds.length) {
      const h = await prisma.submission.aggregate({ where: { participantId: req.user.id, status: 'approved', contestId: { in: hiddenIds } }, _count: { _all: true }, _sum: { wordCount: true } });
      contribution.accepted -= h._count._all; contribution.words -= h._sum.wordCount || 0;
    }
    res.locals.glance = { myWaiting, myRejected };
    // Organizers: each running event they run, with today's entries, those waiting for review and participants.
    const countOf = (rows, id) => (rows.find((r) => r.contestId === id) || { _count: { _all: 0 } })._count._all;
    const published = new Map(pubRows.map((r) => [r.id, r.resultsPublishedAt]));
    const LIVE = ['published', 'upcoming', 'active', 'submission_closed', 'paused'];
    const ORDER = ['live', 'review', 'results', 'draft'];
    const running = openEvents.filter((e) => runIds.includes(e.contest.id)).map((e) => {
      const c = e.contest;
      const waiting = countOf(waitRows, c.id);
      const tags = [];
      // Only what still needs one: running, a draft, entries waiting for one's review, results one has to publish.
      // A finished event (completed) stays out: its reviews left are on /review, one's entries there under My entries.
      const staff = e.roles.some((x) => x !== 'participant');
      if (LIVE.includes(c.status)) tags.push('live');
      if (staff && (waiting || c.status === 'under_review')) tags.push('review');
      if (staff && !['draft', 'completed'].includes(c.status) && !published.get(c.id)) tags.push('results');
      if (c.status === 'draft') tags.push('draft');
      return { contest: c, roles: e.roles, tags, today: countOf(todayRows, c.id), waiting, people: countOf(peopleRows, c.id) };
    }).filter((r) => r.tags.length && r.contest.status !== 'completed').sort((a, b) => Math.min(...a.tags.map((x) => ORDER.indexOf(x)), 9) - Math.min(...b.tags.map((x) => ORDER.indexOf(x)), 9) || new Date(b.contest.endDate || 0) - new Date(a.contest.endDate || 0));
    res.render('pages/account/dashboard', {
      ...extra,
      running,
      notable: notableRows.map((x) => ({ ...x, comment: x.reviews[0] ? x.reviews[0].comment : '' })),
      notes: noteRows.map((n) => ({ ...n, text: notifications.text(req.t, n) })),
      mine, filters: mineFilters, statuses: submissionService.STATUSES, withdrawable: submissionService.WITHDRAWABLE,
      deadlines, patrol, contribution,
      approvals,
      suggested,
      title: 'Dashboard — Zury',
      myEvents,
      myCounts,
      submissionCount,
      activity,
      calendar,
      pendingWikis,
      juryEvents: myEvents.filter((e) => e.roles.includes('jury')),
      wikiRoles: req.subject.user.wikiRoles,
    });
  } catch (err) {
    next(err);
  }
}

const { userPath } = require('../utils/format');
const prefsUrl = (req, query = '') => `/user/settings${query}`;

// Settings: account, display and accessibility, messages.
function showSettings(req, res) {
  res.render('pages/account/settings', {
    title: 'Settings — Zury',
    prefs: { values: { preferredLanguage: req.user.preferredLanguage, timezone: req.user.timezone }, errors: {}, saved: req.query.saved === '1', timezones: require('../utils/time').TIMEZONES },
    calendarUrl: `${req.protocol}://${req.get('host')}${require('../services/icsService').feedPath(req.user.id)}`,
  });
}

async function updateSettings(req, res, next) {
  try {
    const catalog = await catalogService.validators();
    const { errors, values } = userService.validatePreferences(req.body, catalog.language);
    if (Object.keys(errors).length) {
      req.flash('danger', req.t(Object.values(errors)[0]));
      return res.redirect(prefsUrl(req));
    }
    await userService.updatePreferences(req.user.id, values);
    res.redirect(prefsUrl(req, '?saved=1'));
  } catch (err) {
    next(err);
  }
}

// Profile picture: a file on Commons, or none.
async function updateAvatar(req, res, next) {
  const { thumbnailFor, AvatarError } = require('../services/commonsAvatarService');
  try {
    if (req.body.remove === '1') {
      await prisma.user.update({ where: { id: req.user.id }, data: { avatarUrl: null } });
      req.flash('success', 'Profile picture removed.');
    } else {
      const { url } = await thumbnailFor(req.body.file);
      await prisma.user.update({ where: { id: req.user.id }, data: { avatarUrl: url } });
      req.flash('success', 'Profile picture saved.');
    }
  } catch (err) {
    if (!(err instanceof AvatarError)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(prefsUrl(req));
}

module.exports = { dashboard, hints, showSettings, updateSettings, updateAvatar };

async function approval(req, res, next) {
  try {
    const ok = await require('../services/approvalService').decide(req, req.params.kind, Number(req.params.id), req.params.action, req.body.reason);
    if (!ok) return next();
    req.flash('success', req.params.action === 'approve' ? req.t('Approved.') : req.t('Not approved.'));
  } catch (err) {
    return next(err);
  }
  // Back where it was decided (the dashboard, or the admin overview).
  const back = typeof req.body.back === 'string' && /^\/[a-z]/i.test(req.body.back) ? req.body.back : '/dashboard';
  res.redirect(back);
}
module.exports.approval = approval;
