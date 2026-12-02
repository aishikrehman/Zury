// New events, series and editions waiting for approval, and who may approve them.
const prisma = require('../config/prisma');
const audit = require('./auditService');
const notifications = require('./notificationService');

// Approvers everywhere: stewards, global sysops, Zury administrators, superusers. Local admins: their wiki's events.
async function canApproveWiki(req, wiki) {
  if (req.permissions.has('approveEvents')) return true;
  return !!(req.subject?.adminWikis && req.subject.adminWikis.has(wiki));
}

async function pendingFor(req) {
  const global = req.permissions.has('approveEvents');
  const wikis = [...(req.subject?.adminWikis || [])];
  if (!global && !wikis.length) return null;
  const [events, series, editions] = await Promise.all([
    prisma.contest.findMany({ where: { approval: 'pending', deletedAt: null, ...(global ? {} : { primaryWiki: { in: wikis } }) }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, title: true, path: true, primaryWiki: true, type: true, createdAt: true, createdBy: { select: { username: true } } } }),
    global ? prisma.eventSeries.findMany({ where: { approval: 'pending', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, title: true, slug: true, createdAt: true } }) : [],
    global ? prisma.edition.findMany({ where: { approval: 'pending', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, title: true, slug: true, createdAt: true, series: { select: { slug: true, title: true } } } }) : [],
  ]);
  return { events, series, editions, total: events.length + series.length + editions.length };
}

// An event made, imported or copied by someone who may not approve it: it waits, unpublished, and
// those who may approve it hear of it. Returns true when it was held.
async function hold(req, contestId) {
  const c = await prisma.contest.findUnique({ where: { id: contestId }, select: { id: true, title: true, primaryWiki: true, createdById: true, approval: true } });
  if (!c || (await canApproveWiki(req, c.primaryWiki))) return false;
  await prisma.contest.update({ where: { id: c.id }, data: { approval: 'pending', status: 'draft', statusMode: 'manual' } });
  notifyApprovers(c).catch(() => null);
  return true;
}

async function decide(req, kind, id, action) {
  const value = action === 'approve' ? 'approved' : 'rejected';
  if (kind === 'event') {
    const c = await prisma.contest.findUnique({ where: { id }, select: { id: true, title: true, primaryWiki: true, createdById: true, path: true } });
    if (!c || !(await canApproveWiki(req, c.primaryWiki))) return false;
    await prisma.contest.update({ where: { id }, data: { approval: value } });
    // An event brought in from Feather or Fountain runs by its dates once approved.
    if (value === 'approved') {
      const ev = await prisma.contest.findUnique({ where: { id }, select: { status: true, startDate: true, endDate: true, submissionDeadline: true, wikis: { select: { featherCode: true, fountainCode: true } } } });
      if (ev && ev.status === 'draft' && ev.startDate && ev.endDate && ev.wikis.some((w) => w.featherCode || w.fountainCode)) {
        const status = require('./lifecycleService').computeAutoStatus({ startDate: ev.startDate, endDate: ev.endDate, submissionDeadline: ev.submissionDeadline || ev.endDate }, { juryReviewEnabled: false });
        await prisma.contest.update({ where: { id }, data: { status, statusMode: 'auto' } });
      }
    }
    if (c.createdById) await notifications.notify(c.createdById, { kind: 'event.approval', message: value === 'approved' ? 'Your event {event} was approved.' : 'Your event {event} was not approved.', params: { event: c.title }, link: c.path, contestId: c.id }).catch(() => null);
    await audit.record({ actorId: req.user.id, contestId: id, action: `event.${value}`, entityType: 'Contest', entityId: id, details: { title: c.title } });
    return true;
  }
  if (!req.permissions.has('approveEvents')) return false;
  if (kind === 'series') await prisma.eventSeries.update({ where: { id }, data: { approval: value } });
  else await prisma.edition.update({ where: { id }, data: { approval: value } });
  await audit.record({ actorId: req.user.id, action: `${kind}.${value}`, entityType: kind === 'series' ? 'EventSeries' : 'Edition', entityId: id });
  return true;
}

// A new event waits for approval: its wiki's local admins (with Zury accounts) and Zury's
// administrators hear of it, with a link to their list of what waits.
async function notifyApprovers(contest) {
  const { RIGHTS_MAX_AGE_MS } = require('./permissionService');
  const [locals, admins] = await Promise.all([
    prisma.userWikiRole.findMany({ where: { wiki: contest.primaryWiki, rightName: 'sysop', verifiedAt: { gte: new Date(Date.now() - RIGHTS_MAX_AGE_MS) }, user: { status: 'active' } }, select: { userId: true } }),
    prisma.userGlobalRole.findMany({ where: { role: { in: ['platform-admin', 'superuser'] } }, select: { userId: true } }),
  ]);
  const ids = [...new Set([...locals, ...admins].map((r) => r.userId))].filter((id) => id !== contest.createdById);
  for (const userId of ids.slice(0, 50)) {
    await notifications.notify(userId, { kind: 'event.awaiting', message: 'A new event waits for approval: {event}.', params: { event: contest.title }, link: '/dashboard#approvals', contestId: contest.id }).catch(() => null);
  }
  return ids.length;
}

module.exports = { canApproveWiki, pendingFor, decide, notifyApprovers, hold };
