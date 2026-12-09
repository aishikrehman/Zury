// A person's profile: who they are, their numbers, badges,
// teams and public events. Only for the person themself (and platform administrators); anyone else goes on to
// the person's Wikimedia account.
import { prisma } from '@zury/db';
import { permission, registry } from '@zury/core';
import type { i18n } from '@zury/shared';
import { listForUser, hiddenEventIds } from './dash';
import { eventPath } from './cards';
import { CONTEST_STATUSES, CONTEST_TYPES } from '../../eventLook';
import * as badges from './badges';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const ROLE: Record<string, string> = { organizer: 'Organizer', member: 'Member', jury: 'Reviewer', viewer: 'Viewer', admin: 'Administrator' };

/** The person asked for by an address name; wiki style, "Aishik_Rehman" is "Aishik Rehman". Active ones only. */
export async function findUser(asked: string) {
  const include = { globalRoles: true, wikiRoles: true } as const;
  const u = (await prisma.user.findUnique({ where: { username: asked }, include }))
    || (asked.includes('_') ? await prisma.user.findUnique({ where: { username: asked.replace(/_/g, ' ') }, include }) : null);
  return u && u.status === 'active' ? u : null;
}

export const centralAuth = (username: string) => `https://meta.wikimedia.org/wiki/Special:CentralAuth/${encodeURIComponent(username.replace(/ /g, '_'))}`;

export async function profile(u: NonNullable<Awaited<ReturnType<typeof findUser>>>, own: boolean, h: i18n.Helpers, wikiLocal: (db: string | null | undefined) => string) {
  const uid = u.id;
  // Public page: only public events are listed, even to the person themself.
  const events = await listForUser(uid, { publicOnly: true });
  // Events hidden until results: their accepted entries are not counted yet.
  const hiddenIds = await hiddenEventIds();
  const [subs, acc, words, reviews, perEvent, perEventRev, joined, organizedN, groupRows, levelRows] = await Promise.all([
    prisma.submission.count({ where: { participantId: uid, status: { not: 'withdrawn' } } }),
    prisma.submission.count({ where: { participantId: uid, status: 'approved', contestId: { notIn: hiddenIds } } }),
    prisma.submission.aggregate({ where: { participantId: uid, status: 'approved', contestId: { notIn: hiddenIds } }, _sum: { wordCount: true } }),
    prisma.review.count({ where: { jurorId: uid } }),
    prisma.submission.groupBy({ by: ['contestId', 'status'], where: { participantId: uid, status: { not: 'withdrawn' } }, _count: { _all: true } }),
    prisma.review.groupBy({ by: ['contestId'], where: { jurorId: uid }, _count: { _all: true } }),
    // Badges and level count every event, not only the public ones listed.
    prisma.contestMembership.groupBy({ by: ['contestId'], where: { userId: uid, role: 'participant', contest: { deletedAt: null } } }).then((r) => r.length),
    prisma.contestMembership.groupBy({ by: ['contestId'], where: { userId: uid, role: 'organizer', contest: { deletedAt: null } } }).then((r) => r.length),
    // The teams they are in: organizer groups, series and editions (with their role there).
    prisma.organizerMember.findMany({ where: { userId: uid }, include: { organizer: { select: { slug: true, name: true, localName: true, logoUrl: true } } } }),
    prisma.scopeRole.findMany({ where: { userId: uid }, include: { series: { select: { slug: true, title: true, deletedAt: true } }, edition: { select: { slug: true, title: true, deletedAt: true, series: { select: { slug: true } } } } } }),
  ]);
  const mine: Record<number, { entries: number; accepted: number; reviews: number }> = {};
  const one = (id: number) => mine[id] || (mine[id] = { entries: 0, accepted: 0, reviews: 0 });
  for (const r of perEvent) { const m = one(r.contestId); m.entries += r._count._all; if (r.status === 'approved' && !hiddenIds.includes(r.contestId)) m.accepted += r._count._all; }
  for (const r of perEventRev) one(r.contestId).reviews = r._count._all;
  const numbers = { entries: subs, accepted: acc, words: words._sum.wordCount || 0, reviews };

  const B = badges.of({ accepted: acc, words: numbers.words, reviews, events: joined, organized: organizedN });
  const badgeList = B.badges.map((b) => ({
    key: b.key, icon: b.icon, color: b.color, label: b.label, n: b.n, step: b.step, next: b.next, pct: b.pct,
    wiki: b.step && own ? badges.wikitext(b, { username: u.username, t: h.t, fmt: (n) => h.formatNumber(n) }) : null,
  }));

  const teams = [
    ...groupRows.map((r) => ({ icon: 'users-group', logo: r.organizer.logoUrl, name: r.organizer.name, href: `/organizers/${encodeURIComponent(r.organizer.slug)}`, role: ROLE[r.role] || r.role })),
    ...levelRows.filter((r) => (r.series && !r.series.deletedAt) || (r.edition && !r.edition.deletedAt)).map((r) => (r.series
      ? { icon: 'stack-2', logo: null, name: r.series.title, href: `/${r.series.slug}`, role: ROLE[r.role] || r.role }
      : { icon: 'calendar-stats', logo: null, name: r.edition!.title, href: `/${r.edition!.series.slug}/${r.edition!.slug}`, role: ROLE[r.role] || r.role })),
  ];

  // The roles shown (partials/accessSummary): Superuser already includes the administrator.
  const subj = permission.buildSubject(u);
  const roleKeys = [...subj.platformRoles].filter((k) => !(subj.platformRoles.has('superuser') && k === 'platform-admin'));
  const roles = roleKeys.map((k) => {
    const def = registry.PLATFORM_ROLES[k];
    return { label: def.label, description: def.description, source: def.source, wikis: def.scope === 'wiki' ? [...subj.adminWikis].map(wikiLocal) : [] };
  });

  const row = (e: { contest: Loose; roles: string[] }) => {
    const c = e.contest;
    const st = CONTEST_STATUSES[c.status] || { label: c.status, badge: 'secondary' };
    return {
      id: c.id, title: c.title, status: c.status, stLabel: st.label, stBadge: st.badge === 'dark' ? 'secondary' : st.badge,
      typeLabel: CONTEST_TYPES[c.type] || c.type, wikiName: wikiLocal(c.primaryWiki), seriesTitle: c.series ? c.series.title : null,
      startDate: c.startDate, endDate: c.endDate, timezone: c.timezone, href: eventPath(c), participants: c._count ? c._count.memberships : 0,
    };
  };
  return {
    own,
    user: { username: u.username, avatarUrl: u.avatarUrl, lastLoginAt: u.lastLoginAt, homeWikiName: u.homeWiki ? wikiLocal(u.homeWiki) : 'Wikimedia', wikimediaRegisteredAt: u.wikimediaRegisteredAt, createdAt: u.createdAt, centralAuth: centralAuth(u.username) },
    roles,
    numbers,
    badges: { level: B.level, steps: B.steps, all: B.all, goal: B.goal ? { next: B.goal.next, label: B.goal.label } : null, list: badgeList },
    teams,
    organized: events.filter((e) => e.roles.includes('organizer')).map(row),
    judged: events.filter((e) => e.roles.includes('jury')).map(row),
    participated: events.filter((e) => e.roles.includes('participant')).map(row),
    mine,
  };
}
