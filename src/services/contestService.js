const prisma = require('../config/prisma');
const { STATUS_GROUPS, CONTEST_TYPES } = require('../utils/contestLabels');

const PUBLIC_WHERE = { visibility: 'public', status: { not: 'draft' }, deletedAt: null };
const SORTS = {
  newest: [{ startDate: 'desc' }, { id: 'desc' }],
  soonest: [{ startDate: 'asc' }, { id: 'asc' }],
  title: [{ title: 'asc' }],
};

// Draft and private events are visible only to their members and to those
// with management authority over them (platform roles, local admins).
function isVisible(contest, scope) {
  // Unlisted events open from their link but are not listed anywhere.
  if (['public', 'unlisted'].includes(contest.visibility) && contest.status !== 'draft') return true;
  return scope.hasAnyRole || scope.permissions.has('manageEvent') || scope.wikisWith('manageEvent').length > 0;
}

const CARD_SELECT = {
  id: true,
  slug: true,
  title: true,
  type: true,
  status: true,
  visibility: true,
  primaryWiki: true,
  language: true,
  timezone: true,
  startDate: true,
  endDate: true,
  submissionDeadline: true,
  reviewDeadline: true,
  appealDeadline: true,
  path: true,
  logoUrl: true,
  description: true,
  organizingCommunity: true,
  seriesId: true,
  editionId: true,
  series: { select: { slug: true, title: true, logoUrl: true, bannerUrl: true, shortDescription: true, organizingCommunity: true } },
  editionOf: { select: { featherCode: true, title: true, slug: true, logoUrl: true, bannerUrl: true, description: true, organizingCommunity: true, series: { select: { slug: true, title: true, logoUrl: true, bannerUrl: true, shortDescription: true, organizingCommunity: true } } } },
  wikis: { where: { status: { not: 'pending' } }, select: { wiki: true, code: true, fountainCode: true, fountainAuto: true, fountainTrackOnly: true, featherCode: true, featherAuto: true, featherTrackOnly: true }, orderBy: { code: 'asc' } },
  _count: { select: { memberships: { where: { role: 'participant', status: 'active' } } } },
};

function listByGroup(group, take = 6) {
  return prisma.contest.findMany({
    where: { ...PUBLIC_WHERE, status: { in: STATUS_GROUPS[group] } },
    orderBy: group === 'completed' ? { endDate: 'desc' } : { startDate: 'asc' },
    select: CARD_SELECT,
    take,
  });
}

// Events on one project: their wikis' database names end the project's way.
const SPECIAL = ['commonswiki', 'wikidatawiki', 'metawiki', 'specieswiki', 'mediawikiwiki', 'incubatorwiki', 'wikifunctionswiki', 'sourceswiki', 'outreachwiki', 'foundationwiki'];
function projectWhere(project) {
  if (project === 'commons') return { wikis: { some: { wiki: 'commonswiki' } } };
  if (project === 'wikidata') return { wikis: { some: { wiki: 'wikidatawiki' } } };
  if (project === 'wikipedia') return { wikis: { some: { wiki: { endsWith: 'wiki', notIn: SPECIAL } } } };
  if (project === 'wikimedia') return { wikis: { some: { wiki: { in: SPECIAL.filter((w) => !['commonswiki', 'wikidatawiki'].includes(w)) } } } };
  return { wikis: { some: { wiki: { endsWith: project } } } };
}

async function listPublic({ group, type, wiki, project, q, organizer, sort, page = 1, perPage = 12 }) {
  const where = { ...PUBLIC_WHERE };
  if (STATUS_GROUPS[group]) where.status = { in: STATUS_GROUPS[group] };
  if (CONTEST_TYPES[type]) where.type = type;
  if (wiki) where.wikis = { some: { wiki, status: { not: 'pending' } } };
  else if (project) Object.assign(where, projectWhere(project));
  if (q) where.OR = [{ title: { contains: q } }, { organizingCommunity: { contains: q } }];
  // Named by the event (any role), by its exact name: "WMB" doesn't also bring "WMBD Youth".
  if (organizer) {
    const { namesOf } = require('./organizerService');
    const want = String(organizer).trim().toLowerCase();
    const near = await prisma.contest.findMany({ where: { ...where, organizingCommunity: { contains: organizer } }, select: { id: true, organizingCommunity: true }, take: 5000 });
    where.id = { in: near.filter((c) => namesOf(c.organizingCommunity).some((n) => n.toLowerCase() === want)).map((c) => c.id) };
  }

  const [items, total, wikis] = await Promise.all([
    prisma.contest.findMany({
      where,
      orderBy: SORTS[sort] || SORTS.newest,
      select: CARD_SELECT,
      skip: (page - 1) * perPage,
      take: perPage,
    }),
    prisma.contest.count({ where }),
    prisma.contestWiki.findMany({ where: { status: { not: 'pending' }, contest: PUBLIC_WHERE }, distinct: ['wiki'], select: { wiki: true }, orderBy: { wiki: 'asc' } }),
  ]);
  return { items, total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)), wikis: wikis.map((w) => w.wiki) };
}

// A user's events with all their roles in each, newest first.
async function listForUser(userId, { publicOnly = false } = {}) {
  const memberships = await prisma.contestMembership.findMany({
    where: { userId, status: 'active', contest: publicOnly ? PUBLIC_WHERE : { deletedAt: null } },
    include: { contest: { select: CARD_SELECT } },
    orderBy: { contest: { startDate: 'desc' } },
  });
  const byContest = new Map();
  for (const m of memberships) {
    if (!byContest.has(m.contestId)) byContest.set(m.contestId, { contest: m.contest, roles: [] });
    const roles = byContest.get(m.contestId).roles;
    if (!roles.includes(m.role)) roles.push(m.role);
  }
  return [...byContest.values()];
}

function members(contestId) {
  return prisma.contestMembership.findMany({
    where: { contestId, status: 'active' },
    include: { user: { select: { id: true, username: true, homeWiki: true, avatarUrl: true, lastLoginAt: true } }, team: { select: { name: true } } },
    orderBy: [{ role: 'asc' }, { user: { username: 'asc' } }],
  });
}

function overrides(contestId) {
  return prisma.contestPermission.findMany({
    where: { contestId },
    include: { user: { select: { id: true, username: true, homeWiki: true, avatarUrl: true, lastLoginAt: true } } },
    orderBy: [{ userId: 'asc' }, { permission: 'asc' }],
  });
}

function activity(contestId, take = 100) {
  return prisma.auditLog.findMany({
    where: { contestId },
    orderBy: { id: 'desc' },
    take,
    include: { actor: { select: { username: true } } },
  });
}

module.exports = { SORTS, CARD_SELECT, isVisible, listByGroup, listPublic, listForUser, members, overrides, activity };
