import { prisma } from '@zury/db';
import { participation, registry, assignment } from '@zury/core';
import type { EventContext } from '../../event';
import type { Loose } from './common';
import { json } from './common';
import { entryUrl } from './front';
import { SOURCES, sourcesFor, notesFor } from './peopleExtras';
import { autoKind } from '../event-org/discipline';
import { previousOf, earlierPeople } from './statistics';

const PER = 50;
const SEC_ICON: Record<string, string> = { gone: 'user-off', organizer: 'crown', jury: 'gavel', participant: 'users', viewer: 'eye', blocked: 'ban', none: 'user' };
const ROLE_COLOR: Record<string, string> = { organizer: 'green', jury: 'orange', participant: 'blue', viewer: 'secondary' };
const userSel = { select: { id: true, username: true, homeWiki: true, avatarUrl: true, lastLoginAt: true } };

export interface PeopleOptions { only: '' | 'staff' | 'participants'; query: Loose; user: Loose | null; features: Loose; wikiLocal: (db: string) => string }

export async function peopleModel(c: EventContext, o: PeopleOptions): Promise<Loose> {
  const can = (p: string) => c.permissions.has(p);
  const contest = c.effectiveContest;
  const wiki = c.wikiScope?.wiki;
  const [allMembers, overrides] = await Promise.all([
    prisma.contestMembership.findMany({ where: { contestId: c.contest.id, status: 'active' }, include: { user: userSel, team: { select: { name: true } } }, orderBy: [{ role: 'asc' }, { user: { username: 'asc' } }] }),
    prisma.contestPermission.findMany({ where: { contestId: c.contest.id }, include: { user: userSel }, orderBy: [{ userId: 'asc' }, { permission: 'asc' }] }),
  ]);
  const staff = ['manageParticipants', 'manageJury', 'manageEvent'].some((p) => can(p));
  const blocks = staff ? await prisma.eventBlock.findMany({ where: { contestId: c.contest.id, liftedAt: null }, include: { user: userSel } }) : [];
  const pp = participation.read(c.settings);
  const fromWikis: Record<number, string[]> = {};
  if (!wiki && c.eventWikis.length > 1) {
    const g = await prisma.submission.groupBy({ by: ['participantId', 'wiki'], where: { contestId: c.contest.id, status: { not: 'withdrawn' } } });
    for (const r of g) (fromWikis[r.participantId] = fromWikis[r.participantId] || []).push(r.wiki);
  }
  const importable = (pp.mode === 'onwiki' && !!pp.page) || (pp.mode === 'campaign' && !!(pp as Loose).event) || pp.mode === 'list';
  const canBlock = (c.wikiScope || c.eventWikis.length > 1 ? c.scope.global : c.permissions).has('manageParticipants');
  const members = (wiki ? allMembers.filter((m) => !m.wiki || m.wiki === wiki) : allMembers).filter((m) => staff || !(c.settings.anonymousParticipants && m.role === 'participant'));
  const memberWikis = !c.wikiScope && c.eventWikis.length > 1 ? c.eventWikis : [];
  const EVENT_ROLES = registry.EVENT_ROLES;
  const RMP = registry.ROLE_MANAGEMENT_PERMISSION;
  const roleOptions = Object.entries(EVENT_ROLES).filter(([role]) => can(RMP[role]));

  const staffView = can('manageParticipants') || can('manageEvent');
  const roleOrder = Object.keys(EVENT_ROLES);
  type P = { user: Loose; roles: Loose[]; block: Loose | null; overrides: Loose[]; since: Date | null };
  const people = new Map<number, P>();
  const person = (user: Loose) => { if (!people.has(user.id)) people.set(user.id, { user, roles: [], block: null, overrides: [], since: null }); return people.get(user.id)!; };
  members.forEach((m) => { const p = person(m.user); p.roles.push(m); if (!p.since || m.assignedAt < p.since) p.since = m.assignedAt; });
  blocks.forEach((b) => { person(b.user).block = b; });
  if (staff) overrides.forEach((ov) => { person(ov.user).overrides.push(ov); });
  const rank = (p: P) => Math.min(...p.roles.map((m) => roleOrder.indexOf(m.role)), p.block ? 98 : 99);
  const only = o.only;
  const inList = (p: P) => (only === 'staff' ? p.roles.some((m) => m.role !== 'participant') : only === 'participants' ? (!p.roles.length || p.roles.some((m) => m.role === 'participant')) : true);
  const peopleClosed = ['completed', 'archived', 'cancelled'].includes(contest.status);
  const roleOpts = roleOptions.filter(([key]) => (only === 'staff' ? key !== 'participant' : only === 'participants' ? key === 'participant' : true));
  const rows = [...people.values()].filter(inList).sort((a, b) => rank(a) - rank(b) || a.user.username.localeCompare(b.user.username));
  const qShow = typeof o.query.show === 'string' ? o.query.show : '';
  const show = ['blocked', ...roleOrder].includes(qShow) ? qShow : '';
  const matches = (p: P) => !show || (show === 'blocked' ? !!p.block : p.roles.some((m) => m.role === show));
  const qRaw = typeof o.query.q === 'string' ? o.query.q.trim().slice(0, 100) : '';
  const q = qRaw.toLowerCase();
  const team = can('manageParticipants') || can('manageEvent');
  const via = team ? await sourcesFor(c.contest.id, rows.map((p) => ({ id: p.user.id, participant: p.roles.some((m) => m.role === 'participant') })), pp.mode) : new Map<number, string>();
  const notes = team ? await notesFor(c.contest.id) : new Map();
  const isPart = (p: P) => p.roles.some((m) => m.role === 'participant');
  const earlier = only !== 'staff' && (staff || !c.settings.anonymousParticipants) ? await previousOf(c.contest) : null;
  const then = earlier ? await earlierPeople(earlier.before.id) : null;
  const retOf = (p: P) => (then && isPart(p) ? (then.has(p.user.id) ? 'back' : 'new') : '');
  const goneIds = then ? [...then].filter((id) => !(people.has(id) && isPart(people.get(id)!))) : [];
  const qRet = then && ['back', 'new', 'gone'].includes(o.query.ret) ? String(o.query.ret) : '';
  const goneRows: P[] = qRet === 'gone' ? (await prisma.user.findMany({ where: { id: { in: goneIds.slice(0, 3000) } }, ...userSel, orderBy: { username: 'asc' } })).map((user) => people.get(user.id) || { user, roles: [], block: null, overrides: [], since: null }) : [];
  const qVia = team && typeof o.query.via === 'string' && SOURCES[o.query.via] ? o.query.via : '';
  const shown = qRet === 'gone' ? goneRows.filter((p) => !q || p.user.username.toLowerCase().includes(q)) : rows.filter(matches).filter((p) => !q || p.user.username.toLowerCase().includes(q)).filter((p) => !qVia || via.get(p.user.id) === qVia).filter((p) => !qRet || retOf(p) === qRet);
  const pages = Math.max(1, Math.ceil(shown.length / PER));
  const pageNo = Math.min(pages, Math.max(1, Number.parseInt(o.query.page, 10) || 1));
  const pageRows = shown.slice((pageNo - 1) * PER, pageNo * PER);
  const count = (key: string) => rows.filter((p) => (key === 'blocked' ? p.block : p.roles.some((m) => m.role === key))).length;
  const canRemove = (m: Loose) => (m.wiki ? c.scope.forWiki(m.wiki) : (c.wikiScope && m.role !== 'participant' ? c.scope.global : c.scope.permissions)).has(RMP[m.role]);
  const manage = can('manageEvent');
  const secOf = (p: P) => { if (qRet === 'gone') return 'gone'; if (only === 'participants' && p.roles.some((m) => m.role === 'participant')) return 'participant'; const r = rank(p); return r >= 98 ? (p.block ? 'blocked' : 'none') : roleOrder[r]; };
  const secCount: Record<string, number> = {};
  for (const p of rows) { const s = secOf(p); secCount[s] = (secCount[s] || 0) + 1; }
  const me = o.user;
  const labelOf = (role: string) => EVENT_ROLES[role]?.label || role;
  const out: Loose[] = [];
  let lastSec: string | null = null;
  const jurorIds = pageRows.filter((p) => p.roles.some((m) => m.role === 'jury')).map((p) => p.user.id);
  const busy = new Map<number, assignment.Busy>();
  if (jurorIds.length) {
    for (const u of await prisma.user.findMany({ where: { id: { in: jurorIds }, profile: { contains: '"busy"' } }, select: { id: true, profile: true } })) {
      const b = assignment.busyOf(u.profile);
      if (b) busy.set(u.id, b);
    }
  }
  for (const p of pageRows) {
    const u = p.user;
    const sec = secOf(p);
    if (sec !== lastSec) {
      lastSec = sec;
      out.push({ section: sec, icon: SEC_ICON[sec] || 'user', label: sec === 'gone' ? 'Did not come back' : sec === 'blocked' ? 'Blocked' : EVENT_ROLES[sec] ? EVENT_ROLES[sec].label : 'Others', n: sec === 'gone' ? goneRows.length : secCount[sec] || 0 });
    }
    const pm = p.roles.find((m) => m.role === 'participant');
    const det = json(pm && pm.details);
    const pw = u.homeWiki || contest.primaryWiki;
    const canAdd = roleOpts.filter(([key]) => !p.roles.some((m) => m.role === key && (!m.wiki || c.wikiScope || !memberWikis.length)));
    out.push({
      user: { id: u.id, username: u.username, avatarUrl: u.avatarUrl || null, lastLoginAt: staff ? u.lastLoginAt ?? null : null },
      team: pm && pm.team ? pm.team.name : null,
      details: manage && Object.keys(det).length ? Object.values(det).join(' · ') : '',
      fromWikis: (fromWikis[u.id] || []).map(o.wikiLocal).join(', '),
      roles: p.roles.map((m) => ({ id: m.id, role: m.role, color: ROLE_COLOR[m.role], label: labelOf(m.role), wiki: m.wiki && !c.wikiScope && c.allWikis.length > 1 ? o.wikiLocal(m.wiki) : '', canRemove: canRemove(m) })),
      overrides: p.overrides.map((ov) => ({ id: ov.id, allowed: ov.allowed, label: registry.PERMISSIONS[ov.permission] || ov.permission })),
      canAdd: canAdd.map(([key, role]) => ({ key, label: role.label })),
      block: p.block ? { id: p.block.id, reason: p.block.reason || '', createdAt: p.block.createdAt, auto: autoKind(p.block.reason) } : null,
      busy: busy.get(u.id) || null,
      via: team && p.roles.length ? via.get(u.id) || 'unknown' : '',
      ret: qRet === 'gone' ? 'gone' : retOf(p),
      note: team ? notes.get(u.id) || null : undefined,
      since: p.since,
      talk: entryUrl({ wiki: pw, title: 'User talk:' + u.username }),
      contribs: entryUrl({ wiki: pw, title: 'Special:Contributions/' + u.username }),
      chat: me && o.features.directMessages && u.id !== me.id ? `/chat/@${String(u.username).replace(/ /g, '_')}` : null,
    });
  }
  return {
    only,
    staffView,
    manage,
    canBlock,
    canMessage: can('sendNotifications'),
    canInviteGone: qRet === 'gone' && goneIds.length > 0 && !peopleClosed && c.permissions.has(registry.ROLE_MANAGEMENT_PERMISSION.participant),
    canImport: only !== 'staff' && can('manageParticipants') && importable && !peopleClosed,
    roleOpts: roleOpts.map(([key, role]) => ({ key, label: role.label })),
    memberWikis: memberWikis.map((w) => ({ wiki: w.wiki, name: o.wikiLocal(w.wiki) })),
    overridable: !manage ? [] : registry.OVERRIDABLE_PERMISSIONS.map((p) => ({ key: p, label: registry.PERMISSIONS[p] })),
    team,
    prev: then && earlier ? { title: earlier.before.title, path: earlier.before.path, label: earlier.prev.identifier || earlier.prev.slug, back: rows.filter((p) => retOf(p) === 'back').length, fresh: rows.filter((p) => retOf(p) === 'new').length, gone: goneIds.length } : null,
    sources: team ? Object.entries(SOURCES).map(([key, [label, icon, color]]) => ({ key, label, icon, color, n: rows.filter((p) => p.roles.length && via.get(p.user.id) === key).length })).filter((x) => x.n || x.key === qVia) : [],
    ids: team ? shown.map((p) => p.user.id) : [],
    filter: { via: qVia, ret: qRet, show, q: qRaw, total: rows.length, roles: roleOrder.filter((r) => count(r)).map((r) => ({ key: r, label: labelOf(r), n: count(r) })), blocked: count('blocked') },
    page: { no: pageNo, pages, per: PER, shown: shown.length },
    rows: out,
  };
}
