// Administration's services.
import os from 'os';
import fs from 'fs';
import path from 'path';
import type { FastifyRequest } from 'fastify';
import { prisma, ROOT } from '@zury/db';
import { audit, notification, lifecycle, registry, maintenance } from '@zury/core';
import type { Loose } from '@zury/core';
import { SWITCHES, NUMBERS } from '../../features';

const { PLATFORM_ROLES, EVENT_ROLES, PERMISSIONS } = registry;

// ---- Approvals
export function canApproveWiki(req: FastifyRequest, wiki: string): boolean {
  if (req.permissions.has('approveEvents')) return true;
  return !!(req.subject?.adminWikis && req.subject.adminWikis.has(wiki));
}

export async function pendingFor(req: FastifyRequest) {
  const global = req.permissions.has('approveEvents');
  const wikis = [...(req.subject?.adminWikis || [])];
  if (!global && !wikis.length) return null;
  const [events, series, editions] = await Promise.all([
    prisma.contest.findMany({ where: { approval: 'pending', deletedAt: null, ...(global ? {} : { primaryWiki: { in: wikis } }) }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, title: true, path: true, primaryWiki: true, type: true, createdAt: true, startDate: true, endDate: true, timezone: true, createdById: true, wikis: { select: { wiki: true, featherCode: true, fountainCode: true } } } }),
    global ? prisma.eventSeries.findMany({ where: { approval: 'pending', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, title: true, slug: true, createdAt: true, createdById: true } }) : [],
    global ? prisma.edition.findMany({ where: { approval: 'pending', deletedAt: null }, orderBy: { createdAt: 'asc' }, take: 50, select: { id: true, title: true, slug: true, createdAt: true, createdById: true, series: { select: { slug: true, title: true } } } }) : [],
  ]);
  const ids = [...new Set([...events, ...series, ...editions].map((x: Loose) => x.createdById).filter(Boolean))] as number[];
  const [people, before] = ids.length ? await Promise.all([
    prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true } }),
    prisma.contest.groupBy({ by: ['createdById'], where: { createdById: { in: ids }, approval: 'approved', deletedAt: null }, _count: { _all: true } }),
  ]) : [[], []];
  const who = Object.fromEntries((people as Loose[]).map((u) => [u.id, { username: u.username, approved: ((before as Loose[]).find((b) => b.createdById === u.id) || { _count: { _all: 0 } })._count._all }]));
  return { events, series, editions, who, total: events.length + series.length + editions.length };
}

export async function recent(req: FastifyRequest, take = 8) {
  const rows = await prisma.auditLog.findMany({ where: { action: { in: ['event.approved', 'event.rejected', 'series.approved', 'series.rejected', 'edition.approved', 'edition.rejected'] } }, orderBy: { createdAt: 'desc' }, take: 40, select: { action: true, entityId: true, createdAt: true, actor: { select: { username: true } } } });
  const seen = new Set<string>(); const out: Loose[] = [];
  for (const r of rows) {
    const [kind, value] = r.action.split('.');
    const key = kind + ':' + r.entityId;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ kind, id: Number(r.entityId), value, at: r.createdAt, by: r.actor && r.actor.username });
    if (out.length >= take) break;
  }
  const ofKind = (k: string) => out.filter((x) => x.kind === k).map((x) => x.id as number);
  const [ev, se, ed] = await Promise.all([
    ofKind('event').length ? prisma.contest.findMany({ where: { id: { in: ofKind('event') }, deletedAt: null }, select: { id: true, title: true, path: true, primaryWiki: true, approval: true } }) : [],
    ofKind('series').length ? prisma.eventSeries.findMany({ where: { id: { in: ofKind('series') }, deletedAt: null }, select: { id: true, title: true, slug: true, approval: true } }) : [],
    ofKind('edition').length ? prisma.edition.findMany({ where: { id: { in: ofKind('edition') }, deletedAt: null }, select: { id: true, title: true, slug: true, approval: true, series: { select: { slug: true, title: true } } } }) : [],
  ]);
  const global = req.permissions.has('approveEvents');
  const wikis = req.subject?.adminWikis || new Set<string>();
  return out.map((x) => {
    const row = ((x.kind === 'event' ? ev : x.kind === 'series' ? se : ed) as Loose[]).find((r) => r.id === x.id);
    if (!row || row.approval === 'pending') return null;
    if (x.kind === 'event' ? !(global || wikis.has(row.primaryWiki)) : !global) return null;
    const href = x.kind === 'event' ? row.path : x.kind === 'series' ? '/series/' + row.slug : row.series ? '/series/' + row.series.slug + '/' + row.slug : '#';
    return { ...x, value: row.approval, title: x.kind === 'edition' && row.series ? row.series.title + ' · ' + row.title : row.title, href };
  }).filter(Boolean);
}

export async function decide(req: FastifyRequest, kind: string, id: number, action: string, reason: unknown = ''): Promise<boolean> {
  const why = String(reason || '').trim().slice(0, 500);
  const value = action === 'approve' ? 'approved' : 'rejected';
  if (kind === 'event') {
    const c = await prisma.contest.findUnique({ where: { id }, select: { id: true, title: true, primaryWiki: true, createdById: true, path: true } });
    if (!c || !canApproveWiki(req, c.primaryWiki)) return false;
    await prisma.contest.update({ where: { id }, data: { approval: value } });
    // An event brought in from Feather or Fountain runs by its dates once approved.
    if (value === 'approved') {
      const ev = await prisma.contest.findUnique({ where: { id }, select: { status: true, startDate: true, endDate: true, submissionDeadline: true, wikis: { select: { featherCode: true, fountainCode: true } } } });
      if (ev && ev.status === 'draft' && ev.startDate && ev.endDate && ev.wikis.some((w) => w.featherCode || w.fountainCode)) {
        const status = lifecycle.computeAutoStatus({ startDate: ev.startDate, endDate: ev.endDate, submissionDeadline: ev.submissionDeadline || ev.endDate }, { juryReviewEnabled: false });
        await prisma.contest.update({ where: { id }, data: { status, statusMode: 'auto' } });
      }
    }
    if (c.createdById) await notification.notify(c.createdById, { kind: 'event.approval', message: value === 'approved' ? 'Your event {event} was approved.' : why ? 'Your event {event} was not approved: {reason}' : 'Your event {event} was not approved.', params: { event: c.title, reason: why }, link: c.path || '', contestId: c.id }).catch(() => null);
    await audit.record({ actorId: req.user!.id, contestId: id, action: `event.${value}`, entityType: 'Contest', entityId: id, details: { title: c.title, ...(why && { reason: why }) } });
    return true;
  }
  if (!req.permissions.has('approveEvents')) return false;
  const model = (kind === 'series' ? prisma.eventSeries : prisma.edition) as Loose;
  const row = await model.findUnique({ where: { id }, select: { title: true, createdById: true } });
  if (!row) return false;
  await model.update({ where: { id }, data: { approval: value } });
  if (row.createdById && row.createdById !== req.user!.id) await notification.notify(row.createdById, { kind: 'event.approval', message: value === 'approved' ? '{event} was approved.' : why ? '{event} was not approved: {reason}' : '{event} was not approved.', params: { event: row.title, reason: why }, link: '/dashboard' }).catch(() => null);
  await audit.record({ actorId: req.user!.id, action: `${kind}.${value}`, entityType: kind === 'series' ? 'EventSeries' : 'Edition', entityId: id, details: { title: row.title, ...(why && { reason: why }) } });
  return true;
}

// ---- The figures of Overview (statsService.platformStats)
const DAY_MS = 86400000;
const QUARTER = 15 * 60 * 1000;
const dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
function dailySeries(dates: Date[], from: Date, to: Date) {
  const counts = new Map<string, number>();
  for (const d of dates) { const key = dayFmt.format(new Date(Math.floor(new Date(d).getTime() / QUARTER) * QUARTER)); counts.set(key, (counts.get(key) || 0) + 1); }
  const labels: string[] = []; const values: number[] = [];
  const days = Math.min(400, Math.max(1, Math.ceil((to.getTime() - from.getTime()) / DAY_MS) + 1));
  for (let i = 0; i < days; i++) {
    const at = from.getTime() + i * DAY_MS;
    if (at > to.getTime()) break;
    const key = dayFmt.format(new Date(at));
    if (labels[labels.length - 1] === key) continue;
    labels.push(key); values.push(counts.get(key) || 0);
  }
  const lastKey = dayFmt.format(to);
  if (labels[labels.length - 1] !== lastKey && labels.length < 400) { labels.push(lastKey); values.push(counts.get(lastKey) || 0); }
  return { labels, values };
}
const toMap = (rows: Loose[], key: string) => Object.fromEntries(rows.map((r) => [r[key], r._count._all]));
export async function platformStats(now = new Date(), days = 30) {
  const from = new Date(now.getTime() - (days - 1) * DAY_MS);
  const [subs, signups, byType, byStatus, nRejected, nDeleted, byWiki, evWiki] = await Promise.all([
    prisma.submission.findMany({ where: { submittedAt: { gte: from } }, select: { submittedAt: true } }),
    prisma.user.findMany({ where: { createdAt: { gte: from } }, select: { createdAt: true } }),
    prisma.contest.groupBy({ by: ['type'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.contest.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.contest.count({ where: { deletedAt: null, approval: 'rejected' } }),
    prisma.contest.count({ where: { deletedAt: { not: null } } }),
    prisma.submission.groupBy({ by: ['wiki'], _count: { _all: true }, orderBy: { _count: { wiki: 'desc' } }, take: 6 }),
    prisma.contest.groupBy({ by: ['primaryWiki'], where: { deletedAt: null }, _count: { _all: true } }),
  ]);
  return {
    submissions: dailySeries(subs.map((s) => s.submittedAt as Date), from, now),
    signups: dailySeries(signups.map((s) => s.createdAt), from, now),
    eventsByType: toMap(byType, 'type'),
    eventsByStatus: { ...toMap(byStatus, 'status'), ...(nRejected ? { notApproved: nRejected } : {}), ...(nDeleted ? { deleted: nDeleted } : {}) },
    submissionsByWiki: toMap(byWiki as Loose[], 'wiki'),
    eventsByWiki: toMap(evWiki, 'primaryWiki'),
  };
}

// ---- Zury's own roles (platformRoleService)
export class AdminError extends Error {}
function assertAssignable(role: string) {
  const def = PLATFORM_ROLES[role];
  if (def?.source !== 'zury' || def.cliOnly) throw new AdminError(`"${role}" can't be assigned here.`);
}
export async function grantRole({ actorId, userId, role }: { actorId: number; userId: number; role: string }) {
  assertAssignable(role);
  return prisma.$transaction(async (tx) => {
    const target = await tx.user.findUnique({ where: { id: userId } });
    if (!target) throw new AdminError('User not found.');
    const existing = await tx.userGlobalRole.findUnique({ where: { userId_role: { userId, role } } });
    if (existing) return existing;
    const created = await tx.userGlobalRole.create({ data: { userId, role, assignedById: actorId } });
    await audit.record({ actorId, action: 'platformRole.granted', entityType: 'User', entityId: userId, details: { role, username: target.username } }, tx);
    return created;
  });
}
export async function revokeRole({ actorId, userId, role }: { actorId: number; userId: number; role: string }) {
  assertAssignable(role);
  if (actorId === userId) throw new AdminError("You can't remove your own Zury role. Ask another administrator.");
  return prisma.$transaction(async (tx) => {
    const target = await tx.user.findUnique({ where: { id: userId } });
    const { count } = await tx.userGlobalRole.deleteMany({ where: { userId, role } });
    if (count) await audit.record({ actorId, action: 'platformRole.revoked', entityType: 'User', entityId: userId, details: { role, username: target?.username } }, tx);
    return count;
  });
}

// ---- What each role may do: the built-in lists plus the changes made on the Permissions page
// (rolePermissionService). The roles' lists are changed in place, so every check sees a change at once.
const TABLES: Record<string, Record<string, Loose>> = { platform: PLATFORM_ROLES, event: EVENT_ROLES };
const DEFAULTS: Record<string, Record<string, string[]>> = Object.fromEntries(Object.entries(TABLES).map(([kind, roles]) => [kind, Object.fromEntries(Object.entries(roles).map(([key, r]) => [key, [...r.permissions]]))]));
export const LOCKED = (kind: string, role: string) => kind === 'platform' && role === 'superuser';
let loaded: Loose[] = [];
function applyAll(changes: Loose[]) {
  for (const [kind, roles] of Object.entries(TABLES)) {
    for (const [key, role] of Object.entries(roles)) {
      const set = new Set(DEFAULTS[kind][key]);
      for (const c of changes) if (c.kind === kind && c.role === key && !LOCKED(kind, key)) { if (c.allowed) set.add(c.permission); else set.delete(c.permission); }
      role.permissions.splice(0, role.permissions.length, ...set);
    }
  }
}
export async function loadRolePermissions() {
  loaded = await prisma.rolePermissionChange.findMany();
  applyAll(loaded);
  return loaded;
}
export const roleChanges = () => loaded;
const isDefault = (kind: string, role: string, permission: string) => !!DEFAULTS[kind][role]?.includes(permission);
export async function setRolePermission({ actor, kind, role, permission, allowed }: { actor: Loose; kind: string; role: string; permission: string; allowed: boolean }) {
  if (!TABLES[kind]?.[role] || !PERMISSIONS[permission]) throw new AdminError('Unknown role or permission.');
  if (LOCKED(kind, role)) throw new AdminError('Superusers always have every permission.');
  if (allowed === isDefault(kind, role, permission)) await prisma.rolePermissionChange.deleteMany({ where: { kind, role, permission } });
  else await prisma.rolePermissionChange.upsert({ where: { kind_role_permission: { kind, role, permission } }, update: { allowed, changedById: actor.id, changedAt: new Date() }, create: { kind, role, permission, allowed, changedById: actor.id } });
  await audit.record({ actorId: actor.id, action: allowed ? 'rolePermission.granted' : 'rolePermission.revoked', entityType: 'Role', entityId: `${kind}:${role}`, details: { permission } });
  await loadRolePermissions();
}
export async function resetRolePermissions(actor: Loose) {
  const { count } = await prisma.rolePermissionChange.deleteMany({});
  await audit.record({ actorId: actor.id, action: 'rolePermission.reset', entityType: 'Role', entityId: 'all', details: { count } });
  await loadRolePermissions();
  return count;
}

// ---- Features (featureService.save)
export async function saveFeatures(body: Loose) {
  const ops: [string, string][] = [];
  for (const k of Object.keys(SWITCHES)) if (body[k] === 'on' || body[k] === 'off') ops.push([k, body[k]]);
  for (const [k, def] of Object.entries(NUMBERS)) { const n = Math.round(Number(body[k])); if (body[k] !== undefined && body[k] !== '' && Number.isFinite(n)) ops.push([k, String(Math.min(def[4], Math.max(def[3], n)))]); }
  for (const [key, value] of ops) await prisma.siteSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
}

// As saved now (the site's own copy is read again within a minute).
export async function freshFeatures(): Promise<Record<string, boolean | number>> {
  const rows = await prisma.siteSetting.findMany({ where: { NOT: [{ key: { startsWith: 'eventDraft:' } }, { key: { startsWith: 'results:' } }] } }).catch(() => []);
  const raw: Record<string, string> = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const out: Record<string, boolean | number> = {};
  for (const [k, def] of Object.entries(SWITCHES)) out[k] = raw[k] === undefined ? def[3] : raw[k] === 'on';
  for (const [k, def] of Object.entries(NUMBERS)) { const n = Number(raw[k]); out[k] = Number.isFinite(n) && n >= def[3] && n <= def[4] ? n : def[2]; }
  return out;
}

// ---- Upkeep (maintenanceService)
async function databaseBytes(): Promise<number> {
  const [row] = await prisma.$queryRawUnsafe<Loose[]>('SELECT COALESCE(SUM(data_length + index_length), 0) AS bytes FROM information_schema.tables WHERE table_schema = DATABASE()');
  return Number(row.bytes);
}
let version = '';
const versionOf = () => { if (!version) { try { version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || ''; } catch { version = ''; } } return version; };
export async function status() {
  const [expired, oldestLog, dbBytes] = await Promise.all([
    prisma.session.count({ where: { expiresAt: { lt: new Date() } } }),
    prisma.auditLog.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
    databaseBytes(),
  ]);
  const mem = process.memoryUsage();
  return { dbBytes, expiredSessions: expired, oldestLog: oldestLog?.createdAt || null, node: process.version, uptimeSeconds: Math.round(process.uptime()), memoryMB: Math.round(mem.rss / 1048576), host: os.hostname(), version: versionOf() };
}
export async function cleanUp({ actorId, task }: { actorId: number; task: string }) {
  let removed = 0;
  if (task === 'sessions') removed = (await prisma.session.deleteMany({ where: { expiresAt: { lt: new Date() } } })).count;
  else if (task === 'activity') removed = (await prisma.auditLog.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - 365 * 86400000) } } })).count;
  else throw new AdminError('Unknown task.');
  await audit.record({ actorId, action: `site.cleanup.${task}`, entityType: 'Site', entityId: task, details: { removed } });
  return removed;
}

// ---- Events (adminController.eventList, holdEvent, deleteEvent, purgeEvent)
export async function eventList(q: Loose) {
  const text = typeof q.q === 'string' ? q.q.trim().slice(0, 100) : '';
  const st = typeof q.status === 'string' ? q.status : '';
  const wiki = typeof q.wiki === 'string' ? q.wiki.trim().slice(0, 40) : '';
  const sort = ['newest', 'oldest', 'title', 'entries'].includes(q.sort) ? q.sort : 'newest';
  const page = Math.max(1, Math.min(100000, parseInt(q.page, 10) || 1));
  const perPage = 50;
  const deleted = q.deleted === '1';
  const where: Loose = { deletedAt: deleted ? { not: null } : null, ...(text && { title: { contains: text } }), ...(st && { status: st }), ...(wiki && { primaryWiki: wiki }) };
  const orderBy: Loose = sort === 'oldest' ? { createdAt: 'asc' } : sort === 'title' ? { title: 'asc' } : sort === 'entries' ? { submissions: { _count: 'desc' } } : { createdAt: 'desc' };
  const [list, total] = await Promise.all([
    prisma.contest.findMany({ where, orderBy: deleted && sort === 'newest' ? { deletedAt: 'desc' } : orderBy, skip: (page - 1) * perPage, take: perPage, select: { id: true, slug: true, title: true, path: true, status: true, approval: true, primaryWiki: true, createdAt: true, deletedAt: true, mergedIntoId: true, deletedBy: { select: { username: true } }, series: { select: { deletedAt: true } }, editionOf: { select: { deletedAt: true } }, _count: { select: { submissions: true, memberships: true } } } }),
    prisma.contest.count({ where }),
  ]);
  return { list, total, page, pages: Math.max(1, Math.ceil(total / perPage)), q: text, status: st, wiki, sort, deleted, ...(deleted && { levels: await deletedLevels(text) }) };
}

// Deleted series and editions, newest first, with who deleted them (from the activity log) and their old address.
export async function deletedLevels(text = '') {
  const match = text ? { title: { contains: text } } : {};
  const [series, editions] = await Promise.all([
    prisma.eventSeries.findMany({ where: { deletedAt: { not: null }, ...match }, orderBy: { deletedAt: 'desc' }, take: 100, select: { id: true, slug: true, originalSlug: true, title: true, deletedAt: true } }),
    prisma.edition.findMany({ where: { deletedAt: { not: null }, ...match }, orderBy: { deletedAt: 'desc' }, take: 100, select: { id: true, slug: true, originalSlug: true, title: true, deletedAt: true, series: { select: { slug: true, originalSlug: true, title: true, deletedAt: true } } } }),
  ]);
  const logs = series.length || editions.length ? await prisma.auditLog.findMany({
    where: { OR: [{ action: 'series.deleted', entityId: { in: series.map((s) => String(s.id)) } }, { action: 'edition.deleted', entityId: { in: editions.map((e) => String(e.id)) } }] },
    orderBy: { id: 'desc' }, select: { action: true, entityId: true, actor: { select: { username: true } } },
  }) : [];
  const by = (action: string, id: number) => { const l = logs.find((x) => x.action === action && x.entityId === String(id)); return (l && l.actor && l.actor.username) || null; };
  const name = (r: { id: number; slug: string; originalSlug: string | null }) => r.originalSlug || (r.slug.startsWith(`~${r.id}-`) ? r.slug.slice(`~${r.id}-`.length) : r.slug);
  return {
    series: series.map((s) => ({ kind: 'series', id: s.id, title: s.title, path: `/${name(s)}`, deletedAt: s.deletedAt, by: by('series.deleted', s.id) })),
    editions: editions.map((e) => ({ kind: 'edition', id: e.id, title: e.title, path: `/${e.series.deletedAt ? name({ id: 0, ...e.series, slug: e.series.slug.replace(/^~\d+-/, '') }) : e.series.slug}/${name(e)}`, seriesTitle: e.series.title, seriesDeleted: !!e.series.deletedAt, deletedAt: e.deletedAt, by: by('edition.deleted', e.id) })),
  };
}
export async function holdEvent(actorId: number, id: number) {
  const c = await prisma.contest.findFirst({ where: { id, deletedAt: null } });
  if (!c) return null;
  const to = c.status === 'paused' ? 'active' : 'paused';
  await prisma.contest.update({ where: { id: c.id }, data: { status: to } });
  await audit.record({ actorId, contestId: c.id, action: to === 'paused' ? 'contest.held' : 'contest.resumed', entityType: 'Contest', entityId: c.id, details: { title: c.title } });
  return to;
}
// Out of view, kept in the database; the event gives up its address (eventService.softDelete with editionService.sync).
export async function softDeleteEvent(actorId: number, id: number) {
  const c = await prisma.contest.findFirst({ where: { id, deletedAt: null } });
  if (!c) return false;
  await prisma.$transaction(async (tx) => {
    await tx.contest.update({ where: { id: c.id }, data: { deletedAt: new Date(), deletedById: actorId, slug: `deleted-${c.id}-${c.slug}`.slice(0, 190), path: null } });
    await tx.seriesSlug.deleteMany({ where: { contestId: c.id } });
    await audit.record({ actorId, contestId: c.id, action: 'contest.deleted', entityType: 'Contest', entityId: c.id, details: { title: c.title, slug: c.slug, path: c.path } }, tx);
  });
  return true;
}
// For good: the event and everything in it leave the database. The typed address confirms it.
export async function purgeEvent(actorId: number, id: number, typed: string): Promise<'gone' | 'wrong' | 'done'> {
  const cst = await prisma.contest.findUnique({ where: { id } });
  if (!cst) return 'gone';
  if (typed !== cst.slug && typed !== String(cst.id)) return 'wrong';
  await prisma.$transaction(async (tx) => {
    await tx.localEvent.deleteMany({ where: { contestId: cst.id } });
    await tx.seriesSlug.deleteMany({ where: { contestId: cst.id } });
    await tx.contest.updateMany({ where: { mergedIntoId: cst.id }, data: { mergedIntoId: null } });
    await tx.contest.delete({ where: { id: cst.id } });
  });
  await maintenance.cleanOrphans().catch(() => 0);
  await audit.record({ actorId, action: 'contest.purged', entityType: 'Contest', entityId: cst.id, details: { title: cst.title, slug: cst.slug } });
  return 'done';
}

// Superusers: an account out of Zury, with its entries, reviews and roles (not one's own).
export async function deleteUser(actorId: number, id: number) {
  const u = await prisma.user.findUnique({ where: { id }, select: { id: true, username: true } });
  if (!u) return null;
  const [entries, reviews] = await Promise.all([prisma.submission.count({ where: { participantId: id } }), prisma.review.count({ where: { jurorId: id } })]);
  await prisma.$executeRaw`UPDATE Submission SET submittedById = participantId WHERE submittedById = ${id} AND participantId <> ${id}`;
  await prisma.user.delete({ where: { id } });
  await maintenance.cleanOrphans().catch(() => 0);
  await audit.record({ actorId, action: 'user.deleted', entityType: 'User', entityId: id, details: { username: u.username, entries, reviews } });
  return u;
}
