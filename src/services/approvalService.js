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
    prisma.contest.findMany({ where: { approval: 'pending', deletedAt: null, ...(global ? {} : { primaryWiki: { in: wikis } }) }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, title: true, path: true, primaryWiki: true, type: true, createdAt: true, startDate: true, endDate: true, timezone: true, createdById: true, createdBy: { select: { username: true } }, wikis: { select: { wiki: true, featherCode: true, fountainCode: true } } } }),
    global ? prisma.eventSeries.findMany({ where: { approval: 'pending', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, title: true, slug: true, createdAt: true, createdById: true } }) : [],
    global ? prisma.edition.findMany({ where: { approval: 'pending', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, title: true, slug: true, createdAt: true, createdById: true, series: { select: { slug: true, title: true } } } }) : [],
  ]);
  // Who asked, and how many of their events were approved before (a newcomer or a known organizer).
  const ids = [...new Set([...events, ...series, ...editions].map((x) => x.createdById).filter(Boolean))];
  const [people, before] = ids.length ? await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true } }),
    prisma.contest.groupBy({ by: ['createdById'], where: { createdById: { in: ids }, approval: 'approved', deletedAt: null }, _count: { _all: true } }),
  ]) : [[], []];
  const who = Object.fromEntries(people.map((u) => [u.id, { username: u.username, approved: (before.find((b) => b.createdById === u.id) || { _count: { _all: 0 } })._count._all }]));
  return { events, series, editions, who, total: events.length + series.length + editions.length };
}

// How many wait, for the menu's badge (kept for half a minute).
const counted = new Map();
async function countFor(req) {
  const global = req.permissions.has('approveEvents');
  const wikis = [...(req.subject?.adminWikis || [])].sort();
  if (!global && !wikis.length) return 0;
  const key = global ? '*' : wikis.join(',');
  const hit = counted.get(key);
  if (hit && hit.at > Date.now() - 30000) return hit.n;
  const [a, b, c] = await Promise.all([
    prisma.contest.count({ where: { approval: 'pending', deletedAt: null, ...(global ? {} : { primaryWiki: { in: wikis } }) } }),
    global ? prisma.eventSeries.count({ where: { approval: 'pending', deletedAt: null } }) : 0,
    global ? prisma.edition.count({ where: { approval: 'pending', deletedAt: null } }) : 0,
  ]);
  counted.set(key, { n: a + b + c, at: Date.now() });
  return a + b + c;
}
const forgetCounts = () => counted.clear();

// The latest decisions (to see what was done, and to change one's mind).
async function recent(req, take = 8) {
  const rows = await prisma.auditLog.findMany({ where: { action: { in: ['event.approved', 'event.rejected', 'series.approved', 'series.rejected', 'edition.approved', 'edition.rejected'] } }, orderBy: { createdAt: 'desc' }, take: 40, select: { action: true, entityId: true, createdAt: true, actor: { select: { username: true } } } });
  const seen = new Set(); const out = [];
  for (const r of rows) {
    const [kind, value] = r.action.split('.');
    const key = kind + ':' + r.entityId;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, id: Number(r.entityId), value, at: r.createdAt, by: r.actor && r.actor.username });
    if (out.length >= take) break;
  }
  const ofKind = (k) => out.filter((x) => x.kind === k).map((x) => x.id);
  const [ev, se, ed] = await Promise.all([
    ofKind('event').length ? prisma.contest.findMany({ where: { id: { in: ofKind('event') }, deletedAt: null }, select: { id: true, title: true, path: true, primaryWiki: true, approval: true } }) : [],
    ofKind('series').length ? prisma.eventSeries.findMany({ where: { id: { in: ofKind('series') }, deletedAt: null }, select: { id: true, title: true, slug: true, approval: true } }) : [],
    ofKind('edition').length ? prisma.edition.findMany({ where: { id: { in: ofKind('edition') }, deletedAt: null }, select: { id: true, title: true, slug: true, approval: true, series: { select: { slug: true, title: true } } } }) : [],
  ]);
  const global = req.permissions.has('approveEvents');
  const wikis = req.subject?.adminWikis || new Set();
  return out.map((x) => {
    const row = (x.kind === 'event' ? ev : x.kind === 'series' ? se : ed).find((r) => r.id === x.id);
    if (!row || row.approval === 'pending') return null;
    if (x.kind === 'event' ? !(global || wikis.has(row.primaryWiki)) : !global) return null;
    const href = x.kind === 'event' ? row.path : x.kind === 'series' ? '/series/' + row.slug : row.series ? '/series/' + row.series.slug + '/' + row.slug : '#';
    return { ...x, value: row.approval, title: x.kind === 'edition' && row.series ? row.series.title + ' · ' + row.title : row.title, href };
  }).filter(Boolean);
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

async function decide(req, kind, id, action, reason = '') {
  forgetCounts();
  const why = String(reason || '').trim().slice(0, 500);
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
    if (c.createdById) await notifications.notify(c.createdById, { kind: 'event.approval', message: value === 'approved' ? 'Your event {event} was approved.' : why ? 'Your event {event} was not approved: {reason}' : 'Your event {event} was not approved.', params: { event: c.title, reason: why }, link: c.path, contestId: c.id }).catch(() => null);
    await audit.record({ actorId: req.user.id, contestId: id, action: `event.${value}`, entityType: 'Contest', entityId: id, details: { title: c.title, ...(why && { reason: why }) } });
    return true;
  }
  if (!req.permissions.has('approveEvents')) return false;
  const model = kind === 'series' ? prisma.eventSeries : prisma.edition;
  const row = await model.findUnique({ where: { id }, select: { title: true, createdById: true } });
  if (!row) return false;
  await model.update({ where: { id }, data: { approval: value } });
  if (row.createdById && row.createdById !== req.user.id) await notifications.notify(row.createdById, { kind: 'event.approval', message: value === 'approved' ? '{event} was approved.' : why ? '{event} was not approved: {reason}' : '{event} was not approved.', params: { event: row.title, reason: why }, link: '/dashboard' }).catch(() => null);
  await audit.record({ actorId: req.user.id, action: `${kind}.${value}`, entityType: kind === 'series' ? 'EventSeries' : 'Edition', entityId: id, details: { title: row.title, ...(why && { reason: why }) } });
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
    await notifications.notify(userId, { kind: 'event.awaiting', message: 'A new event waits for approval: {event}.', params: { event: contest.title }, link: '/admin', contestId: contest.id }).catch(() => null);
  }
  forgetCounts();
  return ids.length;
}

module.exports = { canApproveWiki, pendingFor, countFor, recent, decide, notifyApprovers, hold };
