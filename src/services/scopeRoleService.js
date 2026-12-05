// Roles on a series or an edition (stage 3). A role covers its own level only:
// - a series role lets someone run the series (its details, new editions);
// - an edition role lets someone run that edition (its page, its drafts, adding events);
// - with appliesToChildren it also reaches down: a series role to every edition and event of
//   the series, an edition role to every event of the edition (see permissionService.inheritedRoles).
// Nothing reaches up: running an event gives nothing on its edition or series, and siblings
// (other editions, other events, other local events) never share roles.
const prisma = require('../config/prisma');
const audit = require('./auditService');
const notifications = require('./notificationService');
const LEVEL_MESSAGES = {
  organizer: 'You were made an organizer of {name}.',
  jury: 'You were added to the reviewers of {name}.',
  viewer: 'You can now follow {name}.',
  member: 'You were added to the team of {name}.',
};

// Two roles here: organizer (runs it) and member (part of its team, sees its drafts). Older reviewer and viewer
// roles stay where they were given (a series reviewer still reviews its events) but are not given any more.
const ROLES = ['organizer', 'member'];

class ScopeRoleError extends Error {}
// An edition with its groups (callers may pass one loaded without them).
const groupsOf = async (edition) => (edition.organizingCommunity !== undefined && edition.seriesId ? edition : prisma.edition.findUnique({ where: { id: edition.id }, select: { id: true, seriesId: true, organizingCommunity: true } }));

const platformRuns = (req) => !!req.user && req.permissions.has('manageAnyEvent');

async function canRunSeries(req, seriesId) {
  if (!req.user) return false;
  if (platformRuns(req)) return true;
  if (await prisma.scopeRole.findFirst({ where: { userId: req.user.id, role: 'organizer', seriesId } })) return true;
  return byGroup(req.user.id, { seriesId });
}

// Administrators of a group named as the organizer of the series (or the edition) run it, as its organizers do.
async function byGroup(userId, { seriesId, edition }) {
  const org = require('./organizerService');
  const names = await org.adminNames(userId);
  if (!names.size || (!seriesId && !edition)) return false;
  const sr = await prisma.eventSeries.findUnique({ where: { id: seriesId || edition.seriesId }, select: { organizingCommunity: true } });
  return org.organizedBy(names, sr && sr.organizingCommunity, edition && edition.organizingCommunity);
}

// An edition: its own organizers, or the series' organizers whose role applies to children.
async function canRunEdition(req, edition) {
  if (!req.user) return false;
  if (platformRuns(req)) return true;
  if (await prisma.scopeRole.findFirst({
    where: { userId: req.user.id, role: 'organizer', OR: [{ editionId: edition.id }, { seriesId: edition.seriesId, appliesToChildren: true }] },
  })) return true;
  return byGroup(req.user.id, { edition: await groupsOf(edition) });
}

// Who may see drafts at a level (any role there, including jury and viewers).
async function canSeeEdition(req, edition) {
  if (!req.user) return false;
  if (platformRuns(req)) return true;
  if (await prisma.scopeRole.findFirst({
    where: { userId: req.user.id, OR: [{ editionId: edition.id }, { seriesId: edition.seriesId, appliesToChildren: true }] },
  })) return true;
  return byGroup(req.user.id, { edition: await groupsOf(edition) });
}

// May this person put an event under the form's "Part of" (parsed.series)? A new series or
// edition is theirs to make; an existing one needs its organizer. Unchanged placement passes.
async function mayPlace(req, target, current = {}) {
  if (!target) return true;
  const sr = await prisma.eventSeries.findUnique({ where: { slug: target.slug } });
  if (!sr) return true;
  if (!target.edition) return current.seriesId === sr.id || canRunSeries(req, sr.id);
  const edition = await prisma.edition.findUnique({ where: { seriesId_slug: { seriesId: sr.id, slug: target.edition } } });
  if (!edition) return canRunSeries(req, sr.id);
  return current.editionId === edition.id || canRunEdition(req, edition);
}

// Series and editions this person may put events in, for a "Move to" or "Copy to" list.
async function placesFor(req) {
  if (!req.user) return [];
  const all = platformRuns(req);
  const roles = all ? [] : await prisma.scopeRole.findMany({ where: { userId: req.user.id, role: 'organizer' } });
  const series = await prisma.eventSeries.findMany({
    where: { deletedAt: null, status: { not: 'archived' } },
    include: { editionRecords: { where: { deletedAt: null, status: { not: 'archived' } }, orderBy: { slug: 'desc' } } },
    orderBy: { title: 'asc' },
  });
  const out = [];
  for (const s of series) {
    const sr = roles.find((r) => r.seriesId === s.id);
    if (all || sr) out.push({ value: `s:${s.id}`, label: `${s.title} (/${s.slug})`, seriesId: s.id });
    for (const e of s.editionRecords) {
      if (all || sr?.appliesToChildren || roles.some((r) => r.editionId === e.id)) out.push({ value: `e:${e.id}`, label: `${e.title} (/${s.slug}/${e.slug})`, editionId: e.id });
    }
  }
  return out;
}

function list({ seriesId, editionIds = [] }) {
  return prisma.scopeRole.findMany({
    where: { OR: [{ seriesId }, ...(editionIds.length ? [{ editionId: { in: editionIds } }] : [])] },
    include: { user: { select: { id: true, username: true } }, edition: { select: { slug: true } } },
    orderBy: [{ seriesId: 'desc' }, { editionId: 'asc' }, { role: 'asc' }],
  });
}

// level: { seriesId } or { editionId } — exactly one.
async function grant({ actorId, username, role, level, appliesToChildren }) {
  if (!ROLES.includes(role)) throw new ScopeRoleError('Choose a role.');
  if (!!level.seriesId === !!level.editionId) throw new ScopeRoleError('Choose the series or one of its editions.');
  const user = await require('./userDirectoryService').findOrImport(username);
  if (!user) throw new ScopeRoleError('No Wikimedia user has that name.');
  const where = { userId: user.id, role, seriesId: level.seriesId || null, editionId: level.editionId || null };
  const existing = await prisma.scopeRole.findFirst({ where });
  const row = existing
    ? await prisma.scopeRole.update({ where: { id: existing.id }, data: { appliesToChildren: !!appliesToChildren } })
    : await prisma.scopeRole.create({ data: { ...where, appliesToChildren: !!appliesToChildren, assignedById: actorId } });
  if (!existing && user.id !== actorId) {
    const lvl = level.seriesId
      ? await prisma.eventSeries.findUnique({ where: { id: level.seriesId } })
      : await prisma.edition.findUnique({ where: { id: level.editionId }, include: { series: true } });
    const link = level.seriesId ? `/${lvl.slug}` : `/${lvl.series.slug}/${lvl.slug}`;
    await notifications.notify(user.id, { kind: 'role.given', message: LEVEL_MESSAGES[role], params: { name: lvl.title }, link });
  }
  await audit.record({ actorId, action: 'scopeRole.grant', entityType: level.seriesId ? 'EventSeries' : 'Edition', entityId: level.seriesId || level.editionId, details: { user: user.username, role, appliesToChildren: !!appliesToChildren } });
  return row;
}

async function revoke({ actorId, id, seriesId, editionIds }) {
  const row = await prisma.scopeRole.findFirst({ where: { id, OR: [{ seriesId }, { editionId: { in: editionIds } }] }, include: { user: true } });
  if (!row) throw new ScopeRoleError('That role is not on this series.');
  await prisma.scopeRole.delete({ where: { id: row.id } });
  await audit.record({ actorId, action: 'scopeRole.revoke', entityType: row.seriesId ? 'EventSeries' : 'Edition', entityId: row.seriesId || row.editionId, details: { user: row.user.username, role: row.role } });
}

module.exports = { ROLES, ScopeRoleError, canRunSeries, canRunEdition, canSeeEdition, mayPlace, placesFor, list, grant, revoke };
