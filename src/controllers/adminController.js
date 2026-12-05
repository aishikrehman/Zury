const prisma = require('../config/prisma');
const statsService = require('../services/statsService');
const platformRoles = require('../services/platformRoleService');
const { buildSubject, expand } = require('../services/permissionService');
const { PERMISSIONS, PLATFORM_ROLES, EVENT_ROLES, IMPLIES } = require('../permissions/registry');

const { pageParam } = require('../utils/text');

async function index(req, res, next) {
  try {
    const [users, contests, admins, auditEntries, platform, active, entries, approvals] = await Promise.all([
      prisma.user.count(),
      prisma.contest.count({ where: { deletedAt: null } }),
      prisma.userGlobalRole.count({ where: { role: 'platform-admin' } }),
      prisma.auditLog.count(),
      statsService.platformStats(),
      prisma.contest.count({ where: { deletedAt: null, status: 'active' } }),
      prisma.submission.count({ where: { contest: { deletedAt: null } } }),
      require('../services/approvalService').pendingFor(req),
    ]);
    res.render('pages/admin/index', { title: 'Administration — Zury', stats: { users, contests, admins, auditEntries, active, entries }, platform, approvals });
  } catch (err) {
    next(err);
  }
}

// Administration's first page: what waits for approval, wikis asking to join events, and the latest decisions.
async function approvals(req, res, next) {
  try {
    const service = require('../services/approvalService');
    const global = req.permissions.has('approveEvents');
    const wikis = [...(req.subject?.adminWikis || [])];
    const [ap, recent, joining, evs] = await Promise.all([
      service.pendingFor(req),
      service.recent(req),
      global || wikis.length ? prisma.contestWiki.findMany({ where: { status: 'pending', contest: { deletedAt: null }, ...(global ? {} : { wiki: { in: wikis } }) }, select: { id: true, wiki: true, createdAt: true, contest: { select: { id: true, title: true, path: true } } }, orderBy: { createdAt: 'asc' }, take: 30 }) : [],
      eventList(req),
    ]);
    res.render('pages/admin/approvals', { title: req.t('Administration') + ' — Zury', approvals: ap, recent, joining, ...evs });
  } catch (err) {
    next(err);
  }
}

// Several at once: the ticked ones approved or turned down (with one reason for all).
async function bulkDecide(req, res, next) {
  try {
    const action = req.body.action === 'reject' ? 'reject' : 'approve';
    const items = [].concat(req.body.items || []).map(String).filter((x) => /^(event|series|edition):\d+$/.test(x)).slice(0, 100);
    if (!items.length) { req.flash('danger', req.t('Tick at least one.')); return res.redirect('/admin'); }
    const service = require('../services/approvalService');
    let done = 0;
    for (const it of items) {
      const [kind, id] = it.split(':');
      if (await service.decide(req, kind, Number(id), action, req.body.reason)) done += 1;
    }
    req.flash('success', req.t(action === 'approve' ? '{n} approved.' : '{n} not approved.', { n: res.locals.formatNumber ? res.locals.formatNumber(done) : done }));
    res.redirect('/admin');
  } catch (err) {
    next(err);
  }
}

async function users(req, res, next) {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 85) : '';
    const page = pageParam(req);
    const perPage = 50;
    const roleFilter = typeof req.query.role === 'string' && PLATFORM_ROLES[req.query.role] ? req.query.role : '';
    // Wikimedia-derived roles live in wikiRoles; Zury's own in globalRoles.
    const byRole = {
      steward: { wikiRoles: { some: { wiki: '*', rightName: 'steward' } } },
      'global-sysop': { wikiRoles: { some: { wiki: '*', rightName: 'global-sysop' } } },
      'local-admin': { wikiRoles: { some: { rightName: 'sysop', NOT: { wiki: '*' } } } },
    }[roleFilter] || (roleFilter ? { globalRoles: { some: { role: roleFilter } } } : {});
    const login = ['yes', 'no'].includes(req.query.login) ? req.query.login : '';
    // Sorted by a column, either way (the column headings link here).
    const SORTS = { name: { username: 'asc' }, '-name': { username: 'desc' }, wiki: [{ homeWiki: { sort: 'asc', nulls: 'last' } }, { username: 'asc' }], '-wiki': [{ homeWiki: { sort: 'desc', nulls: 'last' } }, { username: 'asc' }], lastLogin: { lastLoginAt: { sort: 'desc', nulls: 'last' } }, '-lastLogin': { lastLoginAt: { sort: 'asc', nulls: 'last' } }, firstLogin: { firstLoginAt: { sort: 'desc', nulls: 'last' } }, '-firstLogin': { firstLoginAt: { sort: 'asc', nulls: 'last' } }, newest: { createdAt: 'desc' } };
    const sort = SORTS[req.query.sort] ? req.query.sort : 'name';
    const where = { ...(q && { username: { contains: q } }), ...byRole, ...(login === 'yes' && { lastLoginAt: { not: null } }), ...(login === 'no' && { lastLoginAt: null }) };
    const [list, total] = await Promise.all([
      prisma.user.findMany({
        where,
        include: { globalRoles: true, wikiRoles: true },
        orderBy: SORTS[sort],
        skip: (page - 1) * perPage,
        take: perPage,
      }),
      prisma.user.count({ where }),
    ]);
    res.render('pages/admin/users', {
      title: 'Users — Administration',
      q,
      roleFilter,
      login,
      sort,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / perPage)),
      rows: list.map((u) => ({ user: u, subject: buildSubject(u) })),
      assignableRoles: Object.entries(PLATFORM_ROLES).filter(([, r]) => r.source === 'zury' && !r.cliOnly),
    });
  } catch (err) {
    next(err);
  }
}

async function grantRole(req, res, next) {
  try {
    await platformRoles.grant({ actorId: req.user.id, userId: Number(req.params.userId), role: req.body.role });
    res.redirect('/admin/users');
  } catch (err) {
    next(err);
  }
}

async function revokeRole(req, res, next) {
  try {
    await platformRoles.revoke({ actorId: req.user.id, userId: Number(req.params.userId), role: req.body.role });
    res.redirect('/admin/users');
  } catch (err) {
    next(err);
  }
}

const rolePermissions = require('../services/rolePermissionService');

// Permissions in groups, for the matrix.
const PERMISSION_GROUPS = [
  ['Events', /Event$|^createEvent$|Series|Wiki/],
  ['Entries', /Submission|Entry|Entries|Submit|Appeal|Contribution|exportData/],
  ['Reviewers and results', /Review|review|Jury|Assignment|Results|Score|massReview/],
  ['People', /Participant|Member|Role|Block|Notification|Message|Organizer/],
  ['Site', /.*/],
];

function permissions(req, res) {
  const roles = [
    ...Object.entries(PLATFORM_ROLES).map(([key, r]) => ({ key, kind: 'platform', kindLabel: r.source === 'wikimedia' ? 'Wikimedia' : 'Zury', ...r })),
    ...Object.entries(EVENT_ROLES).map(([key, r]) => ({ key, kind: 'event', kindLabel: 'Event', ...r })),
  ].map((r) => ({ ...r, effective: expand(r.permissions), viaGlobal: new Set(r.globalPermissions || []), locked: rolePermissions.LOCKED(r.kind, r.key) }));
  const groups = PERMISSION_GROUPS.map(([label]) => ({ label, keys: [] }));
  for (const key of Object.keys(PERMISSIONS)) groups[PERMISSION_GROUPS.findIndex(([, re]) => re.test(key))].keys.push(key);
  res.render('pages/admin/permissions', {
    title: 'Permissions — Administration',
    roles,
    groups: groups.filter((g) => g.keys.length),
    PERMISSIONS,
    IMPLIES,
    changed: new Set(rolePermissions.changes().map((c) => `${c.kind}:${c.role}:${c.permission}`)),
    canEdit: req.permissions.has('maintainSite'),
  });
}

async function setRolePermission(req, res, next) {
  try {
    await rolePermissions.set({ actor: req.user, kind: req.body.kind, role: req.body.role, permission: req.body.permission, allowed: req.body.allowed === '1' });
    req.flash('success', 'Saved.');
  } catch (err) {
    if (!(err instanceof rolePermissions.RolePermissionError)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(`/admin/permissions#perm-${req.body.permission}`);
}

async function resetRolePermissions(req, res, next) {
  try {
    const n = await rolePermissions.resetAll(req.user);
    req.flash('success', req.t('{n} changes undone.', { n }));
    res.redirect('/admin/permissions');
  } catch (err) {
    next(err);
  }
}


const maintenance = require('../services/maintenanceService');


async function downloadBackup(req, res, next) {
  try {
    const file = await maintenance.backup(req.user.id);
    res.download(file, require('path').basename(file));
  } catch (err) {
    next(err);
  }
}

async function cleanUp(req, res, next) {
  try {
    const removed = await maintenance.cleanUp({ actorId: req.user.id, task: req.params.task });
    req.flash('success', req.t('{n} rows removed.', { n: removed }));
    res.redirect('/admin/database');
  } catch (err) {
    next(err);
  }
}

module.exports = { bulkDecide,
  approvals, setRolePermission, resetRolePermissions, downloadBackup, cleanUp, index, users, grantRole, revokeRole, permissions };

// Superusers: remove an account from Zury, with its entries, reviews and roles (not one's own).
async function deleteUser(req, res, next) {
  try {
    const id = Number(req.params.userId);
    if (id === req.user.id) {
      req.flash('danger', req.t("You can't delete your own account."));
      return res.redirect('/admin/users');
    }
    const u = await prisma.user.findUnique({ where: { id }, select: { id: true, username: true } });
    if (u) {
      const [entries, reviews] = await Promise.all([prisma.submission.count({ where: { participantId: id } }), prisma.review.count({ where: { jurorId: id } })]);
      await prisma.$executeRaw`UPDATE Submission SET submittedById = participantId WHERE submittedById = ${id} AND participantId <> ${id}`;
      await prisma.user.delete({ where: { id } });
      await require('../services/maintenanceService').cleanOrphans().catch((err) => console.error('Orphan clean-up:', err.message));
      await require('../services/auditService').record({ actorId: req.user.id, action: 'user.deleted', entityType: 'User', entityId: id, details: { username: u.username, entries, reviews } });
      req.flash('success', req.t('Account {name} deleted.', { name: u.username }));
    }
    res.redirect('/admin/users');
  } catch (err) {
    next(err);
  }
}
module.exports.deleteUser = deleteUser;

// Every event in one place: search, filter by status and wiki, sort; hold (pause or resume) and delete.
// All events, searched, filtered and in pages: shown under the requests on Administration's first page.
async function eventList(req) {
  {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const wiki = typeof req.query.wiki === 'string' ? req.query.wiki.trim().slice(0, 40) : '';
    const sort = ['newest', 'oldest', 'title', 'entries'].includes(req.query.sort) ? req.query.sort : 'newest';
    const page = pageParam(req);
    const perPage = 50;
    const deleted = req.query.deleted === '1';
    const where = { deletedAt: deleted ? { not: null } : null, ...(q && { title: { contains: q } }), ...(status && { status }), ...(wiki && { primaryWiki: wiki }) };
    const orderBy = sort === 'oldest' ? { createdAt: 'asc' } : sort === 'title' ? { title: 'asc' } : sort === 'entries' ? { submissions: { _count: 'desc' } } : { createdAt: 'desc' };
    const [list, total] = await Promise.all([
      prisma.contest.findMany({ where, orderBy, skip: (page - 1) * perPage, take: perPage, include: { series: true, _count: { select: { submissions: true, memberships: true } } } }),
      prisma.contest.count({ where }),
    ]);
    return { list, total, page, pages: Math.max(1, Math.ceil(total / perPage)), q, status, wiki, sort, deleted };
  }
}
// The old address of the list: the same filters, on Administration's first page.
function events(req, res) {
  const qs = new URLSearchParams(Object.entries(req.query).filter(([, v]) => typeof v === 'string' && v)).toString();
  res.redirect('/admin' + (qs ? '?' + qs : '') + '#events');
}

async function holdEvent(req, res, next) {
  try {
    const c = await prisma.contest.findFirst({ where: { id: Number(req.params.contestId), deletedAt: null } });
    if (c) {
      const to = c.status === 'paused' ? 'active' : 'paused';
      await prisma.contest.update({ where: { id: c.id }, data: { status: to } });
      await require('../services/auditService').record({ actorId: req.user.id, contestId: c.id, action: to === 'paused' ? 'contest.held' : 'contest.resumed', entityType: 'Contest', entityId: c.id, details: { title: c.title } });
      req.flash('success', req.t(to === 'paused' ? 'Event on hold.' : 'Event resumed.'));
    }
  } catch (err) {
    return next(err);
  }
  // Back to the same list (its filters and page), only on this site.
  let from = '';
  try { const u = new URL(req.get('referer') || ''); if (u.host === req.get('host') && /^\/admin\/?$/.test(u.pathname)) from = u.pathname + u.search + '#events'; } catch { /* none */ }
  res.redirect(from || '/admin#events');
}

async function deleteEvent(req, res, next) {
  try {
    const c = await prisma.contest.findFirst({ where: { id: Number(req.params.contestId), deletedAt: null } });
    if (c) {
      await require('../services/eventService').softDelete({ actorId: req.user.id, contest: c, confirmation: c.slug });
      req.flash('success', req.t('Event deleted.'));
    }
  } catch (err) {
    return next(err);
  }
  res.redirect('/admin#events');
}
module.exports.events = events;
module.exports.holdEvent = holdEvent;
module.exports.deleteEvent = deleteEvent;

// For good: the event and everything in it leave the database. The typed address confirms it.
async function purgeEvent(req, res, next) {
  try {
    const cst = await prisma.contest.findUnique({ where: { id: Number(req.params.contestId) } });
    if (!cst) return res.redirect('/admin#events');
    const typed = String(req.body.confirm || '').trim();
    if (typed !== cst.slug && typed !== String(cst.id)) {
      req.flash('danger', req.t('Type the event address to delete it for good.'));
      return res.redirect('/admin#events');
    }
    await prisma.$transaction(async (tx) => {
      await tx.localEvent.deleteMany({ where: { contestId: cst.id } });
      await tx.seriesSlug.deleteMany({ where: { contestId: cst.id } });
      await tx.contest.updateMany({ where: { mergedIntoId: cst.id }, data: { mergedIntoId: null } });
      await tx.contest.delete({ where: { id: cst.id } });
    });
    await require('../services/maintenanceService').cleanOrphans().catch((err) => console.error('Orphan clean-up:', err.message));
    await require('../services/auditService').record({ actorId: req.user.id, action: 'contest.purged', entityType: 'Contest', entityId: cst.id, details: { title: cst.title, slug: cst.slug } });
    req.flash('success', req.t('Event deleted for good.'));
  } catch (err) {
    return next(err);
  }
  res.redirect('/admin#events');
}
module.exports.purgeEvent = purgeEvent;
