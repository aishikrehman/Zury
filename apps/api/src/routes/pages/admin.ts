// Administration: what waits for approval with every
// event under it, the overview's figures, users and their Zury roles, the permissions matrix, features, links,
// and the database with upkeep. Every address needs accessAdmin, some a stronger permission.
// The pages' forms post here and get { ok, success|warning|danger } back instead of a flash and a redirect.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fs from 'fs';
import path from 'path';
import { prisma } from '@zury/db';
import { audit, permission, registry } from '@zury/core';
import type { Loose } from '@zury/core';
import { i18n } from '@zury/shared';
import { HttpError, forbidden, requireAuth, requirePermission } from '../../auth';
import { dictionary, languageFor, viewerZone } from '../shell';
import { CONTEST_STATUSES, CONTEST_TYPES, wikiLocalFor } from '../../eventLook';
import * as features from '../../features';
import * as svc from '../../lib/admin/service';
import * as db from '../../lib/admin/database';
import * as structure from '../../lib/series/structure';
import * as upkeep from '../../lib/admin/health';
import * as wikiCatalog from '../../lib/admin/wikiCatalog';
import { recountAll, recountProgress } from '../../lib/event-part/patrolWatch';

const { PERMISSIONS, PLATFORM_ROLES, EVENT_ROLES } = registry;
type G = { Params: Loose; Querystring: Loose; Body: Loose };
type R = FastifyRequest<G>;
const say = (text: string, params: Loose = {}) => ({ text, params });
const helpers = (req: FastifyRequest) => { const code = languageFor(req); return i18n.helpers(code, dictionary(code), viewerZone(req)); };
const body = (req: R): Loose => (req.body && typeof req.body === 'object' ? req.body : {});
const isSuperuser = (req: FastifyRequest) => !!req.subject?.platformRoles?.has('superuser');
const need = (...p: string[]) => requirePermission(...p);
const roleDefs = () => Object.fromEntries(Object.entries(PLATFORM_ROLES).map(([k, r]) => [k, { label: r.label, description: r.description, source: r.source || '', scope: r.scope || '', cliOnly: !!r.cliOnly }]));

// Permissions in groups, for the matrix.
const PERMISSION_GROUPS: [string, RegExp][] = [
  ['Events', /Event$|^createEvent$|Series|Wiki/],
  ['Entries', /Submission|Entry|Entries|Submit|Appeal|Contribution|exportData/],
  ['Reviewers and results', /Review|review|Jury|Assignment|Results|Score|massReview/],
  ['People', /Participant|Member|Role|Block|Notification|Message|Organizer/],
  ['Site', /.*/],
];

// Every address the API answers, read from Fastify's own table (Admin › Links).
function apiRoutes(app: FastifyInstance): { path: string; methods: string[] }[] {
  const text = app.printRoutes({ commonPrefix: false });
  const stack: string[] = [];
  const out = new Map<string, Set<string>>();
  for (const line of text.split('\n')) {
    const m = line.match(/^((?:[│ ] {3})*)(?:├── |└── )(.*?)(?: \(([^)]*)\))?\s*$/);
    if (!m) continue;
    const depth = m[1].length / 4;
    stack.length = depth;
    const full = (stack[depth - 1] || '') + m[2];
    stack[depth] = full;
    if (m[3]) {
      const set = out.get(full) || new Set<string>();
      for (const x of m[3].split(',').map((s) => s.trim()).filter((s) => s && s !== 'HEAD' && s !== 'OPTIONS')) set.add(x);
      if (set.size) out.set(full, set);
    }
  }
  return [...out.entries()].map(([p, s]) => ({ path: p.startsWith('/') ? p : '/' + p, methods: [...s].sort() })).sort((a, b) => a.path.localeCompare(b.path));
}

export default async function adminRoutes(app: FastifyInstance) {
  // The changes made on the Permissions page apply from the start.
  await svc.loadRolePermissions().catch((err) => app.log.error(err));

  // Administration's first page: what waits for approval, wikis asking to join, the latest decisions, every event.
  app.get<G>('/admin', { preHandler: need('accessAdmin') }, async (req: R, reply) => {
    reply.header('Cache-Control', 'no-store');
    const global = req.permissions.has('approveEvents');
    const wikis = [...(req.subject?.adminWikis || [])];
    const [ap, recent, joining, evs, wikiLocal] = await Promise.all([
      svc.pendingFor(req),
      svc.recent(req),
      global || wikis.length ? prisma.contestWiki.findMany({ where: { status: 'pending', contest: { deletedAt: null }, ...(global ? {} : { wiki: { in: wikis } }) }, select: { id: true, wiki: true, createdAt: true, contest: { select: { id: true, title: true, path: true } } }, orderBy: { createdAt: 'asc' }, take: 30 }) : [],
      svc.eventList(req.query || {}),
      wikiLocalFor(languageFor(req)),
    ]);
    const names: Record<string, string> = {};
    for (const w of [...(ap ? ap.events.map((e) => e.primaryWiki) : []), ...(joining as Loose[]).map((j) => j.wiki), ...evs.list.map((c) => c.primaryWiki)]) if (w) names[w] = wikiLocal(w);
    return { approvals: ap || { total: 0, events: [], series: [], editions: [], who: {} }, recent, joining, events: evs, wikiNames: names, statuses: CONTEST_STATUSES, canDelete: req.permissions.has('deleteAnything') };
  });

  // The activity log: who did what, newest first; by kind of action, person or event, a page at a time.
  app.get<G>('/admin/activity', { preHandler: need('accessAdmin') }, async (req: R, reply) => {
    reply.header('Cache-Control', 'no-store');
    const qy = req.query || {};
    const page = Math.max(1, Math.min(100000, parseInt(qy.page, 10) || 1));
    const perPage = 50;
    const action = typeof qy.action === 'string' ? qy.action.slice(0, 80) : '';
    const who = typeof qy.who === 'string' ? qy.who.trim().slice(0, 85) : '';
    const where: Loose = {
      ...(action && (action.endsWith('.') ? { action: { startsWith: action } } : { action })),
      ...(who && { actor: { username: { contains: who } } }),
    };
    const [rows, total, kinds] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: { id: 'desc' }, skip: (page - 1) * perPage, take: perPage, include: { actor: { select: { username: true, avatarUrl: true } }, contest: { select: { id: true, title: true, path: true } } } }),
      prisma.auditLog.count({ where }),
      prisma.auditLog.groupBy({ by: ['action'], _count: { _all: true }, orderBy: { action: 'asc' } }),
    ]);
    const list = rows.map((r) => {
      let details: unknown = null;
      try { details = r.details ? JSON.parse(r.details) : null; } catch { details = r.details; }
      return { id: r.id, action: r.action, entityType: r.entityType, entityId: r.entityId, at: r.createdAt, actor: r.actor, contest: r.contest ? { ...r.contest, path: r.contest.path || `/contest/${r.contest.id}` } : null, details };
    });
    return { list, total, page, pages: Math.max(1, Math.ceil(total / perPage)), action, who, kinds: kinds.map((k) => [k.action, k._count._all]) };
  });

  app.get<G>('/admin/overview', { preHandler: need('accessAdmin') }, async (req: R, reply) => {
    reply.header('Cache-Control', 'no-store');
    const [users, contests, active, entries, platform, approvals, wikiLocal] = await Promise.all([
      prisma.user.count(),
      prisma.contest.count({ where: { deletedAt: null } }),
      prisma.contest.count({ where: { deletedAt: null, status: 'active' } }),
      prisma.submission.count({ where: { contest: { deletedAt: null } } }),
      svc.platformStats(),
      svc.pendingFor(req),
      wikiLocalFor(languageFor(req)),
    ]);
    const names = Object.fromEntries(Object.keys(platform.submissionsByWiki).map((w) => [w, wikiLocal(w)]));
    return { stats: { users, contests, active, entries }, platform, approvalsTotal: approvals ? approvals.total : null, wikiNames: names, statuses: CONTEST_STATUSES, types: CONTEST_TYPES };
  });

  app.get<G>('/admin/users', { preHandler: need('accessAdmin') }, async (req: R, reply) => {
    reply.header('Cache-Control', 'no-store');
    const qy = req.query || {};
    const q = typeof qy.q === 'string' ? qy.q.trim().slice(0, 85) : '';
    const page = Math.max(1, Math.min(100000, parseInt(qy.page, 10) || 1));
    const perPage = 50;
    const roleFilter = typeof qy.role === 'string' && PLATFORM_ROLES[qy.role] ? qy.role : '';
    const byRole: Loose = ({
      steward: { wikiRoles: { some: { wiki: '*', rightName: 'steward' } } },
      'global-sysop': { wikiRoles: { some: { wiki: '*', rightName: 'global-sysop' } } },
      'local-admin': { wikiRoles: { some: { rightName: 'sysop', NOT: { wiki: '*' } } } },
    } as Loose)[roleFilter] || (roleFilter ? { globalRoles: { some: { role: roleFilter } } } : {});
    const login = ['yes', 'no'].includes(qy.login) ? qy.login : '';
    const SORTS: Loose = { name: { username: 'asc' }, '-name': { username: 'desc' }, wiki: [{ homeWiki: { sort: 'asc', nulls: 'last' } }, { username: 'asc' }], '-wiki': [{ homeWiki: { sort: 'desc', nulls: 'last' } }, { username: 'asc' }], lastLogin: { lastLoginAt: { sort: 'desc', nulls: 'last' } }, '-lastLogin': { lastLoginAt: { sort: 'asc', nulls: 'last' } }, firstLogin: { firstLoginAt: { sort: 'desc', nulls: 'last' } }, '-firstLogin': { firstLoginAt: { sort: 'asc', nulls: 'last' } }, newest: { createdAt: 'desc' } };
    const sort = SORTS[qy.sort] ? qy.sort : 'name';
    const where: Loose = { ...(q && { username: { contains: q } }), ...byRole, ...(login === 'yes' && { lastLoginAt: { not: null } }), ...(login === 'no' && { lastLoginAt: null }) };
    const [list, total, wikiLocal] = await Promise.all([
      prisma.user.findMany({ where, include: { globalRoles: true, wikiRoles: true }, orderBy: SORTS[sort], skip: (page - 1) * perPage, take: perPage }),
      prisma.user.count({ where }),
      wikiLocalFor(languageFor(req)),
    ]);
    const names: Record<string, string> = {};
    const rows = list.map((u) => {
      const s = permission.buildSubject(u);
      for (const w of [u.homeWiki, ...s.adminWikis]) if (w) names[w] = wikiLocal(w);
      return { user: { id: u.id, username: u.username, avatarUrl: u.avatarUrl, homeWiki: u.homeWiki, firstLoginAt: u.firstLoginAt, lastLoginAt: u.lastLoginAt, globalRoles: u.globalRoles.map((g) => g.role) }, roles: [...s.platformRoles], adminWikis: [...s.adminWikis] };
    });
    return {
      q, roleFilter, login, sort, total, page, pages: Math.max(1, Math.ceil(total / perPage)), rows, wikiNames: names,
      roleDefs: roleDefs(),
      assignableRoles: Object.entries(PLATFORM_ROLES).filter(([, r]) => r.source === 'zury' && !r.cliOnly).map(([k]) => k),
    };
  });

  app.get<G>('/admin/permissions', { preHandler: need('accessAdmin') }, async (req: R, reply) => {
    reply.header('Cache-Control', 'no-store');
    const roles = [
      ...Object.entries(PLATFORM_ROLES).map(([key, r]) => ({ key, kind: 'platform', kindLabel: r.source === 'wikimedia' ? 'Wikimedia' : 'Zury', r })),
      ...Object.entries(EVENT_ROLES).map(([key, r]) => ({ key, kind: 'event', kindLabel: 'Event', r })),
    ].map(({ key, kind, kindLabel, r }) => ({ key, kind, kindLabel, label: r.label, description: r.description, permissions: [...r.permissions], effective: [...permission.expand(r.permissions)], viaGlobal: [...(r.globalPermissions || [])], locked: svc.LOCKED(kind, key) }));
    const groups = PERMISSION_GROUPS.map(([label]) => ({ label, keys: [] as string[] }));
    for (const key of Object.keys(PERMISSIONS)) groups[PERMISSION_GROUPS.findIndex(([, re]) => re.test(key))].keys.push(key);
    return { roles, groups: groups.filter((g) => g.keys.length), permissions: PERMISSIONS, changed: svc.roleChanges().map((c) => `${c.kind}:${c.role}:${c.permission}`), canEdit: req.permissions.has('maintainSite') };
  });

  app.get<G>('/admin/features', { preHandler: need('accessAdmin') }, async (req: R, reply) => {
    if (!req.permissions.has('maintainSite')) throw forbidden();
    reply.header('Cache-Control', 'no-store');
    return { switches: features.SWITCHES, numbers: features.NUMBERS, features: await svc.freshFeatures() };
  });

  app.get<G>('/admin/links', { preHandler: need('accessAdmin') }, async () => ({ api: apiRoutes(app) }));

  app.get<G>('/admin/database', { preHandler: need('accessAdmin') }, async (req: R, reply) => {
    if (!req.permissions.has('viewDatabase')) throw forbidden();
    reply.header('Cache-Control', 'no-store');
    const maintain = req.permissions.has('maintainSite');
    const [v, status, chatCount] = await Promise.all([
      db.view(String((req.query || {}).table || ''), (req.query || {}).page, maintain),
      maintain ? svc.status() : null,
      isSuperuser(req) ? prisma.chatMessage.count().catch(() => null) : null,
    ]);
    const health = maintain ? await upkeep.health().catch(() => null) : null;
    const wikiList = maintain ? await wikiCatalog.catalogStatus().catch(() => null) : null;
    return { ...v, status, chatCount, health, wordsRecount: maintain ? recountProgress() : null, wikiList };
  });

  // ---- Actions
  const guard = (perm: string) => async (req: FastifyRequest, reply: FastifyReply) => {
    await need('accessAdmin')(req, reply);
    if (perm && !req.permissions.has(perm)) throw forbidden();
  };
  const idOf = (v: unknown) => { const s = String(v || ''); if (!/^\d{1,9}$/.test(s)) throw new HttpError(404, 'Not Found'); return Number(s); };

  // One request decided (also from the dashboard): approvers everywhere, or a wiki's local admins for its events.
  app.post<G>('/approvals/:kind/:id/:action', async (req: R, reply) => {
    await requireAuth(req, reply);
    const { kind, action } = req.params;
    if (!['event', 'series', 'edition'].includes(kind) || !['approve', 'reject'].includes(action)) throw new HttpError(404, 'Not Found');
    const ok = await svc.decide(req, kind, idOf(req.params.id), action, body(req).reason);
    if (!ok) throw new HttpError(404, 'Not Found');
    return { ok: true, success: say(action === 'approve' ? 'Approved.' : 'Not approved.') };
  });
  // Several at once: the ticked ones approved or turned down (with one reason for all).
  app.post<G>('/admin/approvals/bulk', { preHandler: guard('') }, async (req: R) => {
    const b = body(req);
    const action = b.action === 'reject' ? 'reject' : 'approve';
    const items = ([] as unknown[]).concat(b.items || []).map(String).filter((x) => /^(event|series|edition):\d+$/.test(x)).slice(0, 100);
    if (!items.length) return { ok: false, danger: say('Tick at least one.') };
    let done = 0;
    for (const it of items) { const [kind, id] = it.split(':'); if (await svc.decide(req, kind, Number(id), action, b.reason)) done += 1; }
    return { ok: true, success: say(action === 'approve' ? '{n} approved.' : '{n} not approved.', { n: helpers(req).formatNumber(done) }) };
  });

  app.post<G>('/admin/users/:id/roles', { preHandler: guard('managePlatformRoles') }, async (req: R) => {
    try { await svc.grantRole({ actorId: req.user!.id, userId: idOf(req.params.id), role: String(body(req).role || '') }); } catch (err) { if (err instanceof svc.AdminError) return { ok: false, danger: say(err.message) }; throw err; }
    return { ok: true };
  });
  app.post<G>('/admin/users/:id/roles/revoke', { preHandler: guard('managePlatformRoles') }, async (req: R) => {
    try { await svc.revokeRole({ actorId: req.user!.id, userId: idOf(req.params.id), role: String(body(req).role || '') }); } catch (err) { if (err instanceof svc.AdminError) return { ok: false, danger: say(err.message) }; throw err; }
    return { ok: true };
  });
  app.post<G>('/admin/users/:id/delete', { preHandler: guard('deleteAnything') }, async (req: R) => {
    const id = idOf(req.params.id);
    if (id === req.user!.id) return { ok: false, danger: say("You can't delete your own account.") };
    const u = await svc.deleteUser(req.user!.id, id);
    return u ? { ok: true, success: say('Account {name} deleted.', { name: u.username }) } : { ok: true };
  });

  app.post<G>('/admin/events/:id/hold', { preHandler: guard('deleteAnything') }, async (req: R) => {
    const to = await svc.holdEvent(req.user!.id, idOf(req.params.id));
    return to ? { ok: true, success: say(to === 'paused' ? 'Event on hold.' : 'Event resumed.') } : { ok: true };
  });
  app.post<G>('/admin/events/:id/delete', { preHandler: guard('deleteAnything') }, async (req: R) => {
    const done = await svc.softDeleteEvent(req.user!.id, idOf(req.params.id));
    return done ? { ok: true, success: say('Event deleted.') } : { ok: true };
  });
  // Restore a deleted event, edition or series at its old address; refused when that is taken or its parent is deleted.
  app.post<G>('/admin/:kind/:id/restore', { preHandler: guard('deleteAnything') }, async (req: R) => {
    const kind = String(req.params.kind || '');
    const fn = kind === 'events' ? structure.restoreEvent : kind === 'editions' ? structure.restoreEdition : kind === 'series' ? structure.restoreSeries : null;
    if (!fn) throw new HttpError(404, 'Not Found');
    try {
      const r = await fn({ actorId: req.user!.id, id: idOf(req.params.id) });
      return { ok: true, success: say('Restored at {path}.', { path: r.path || '' }) };
    } catch (err) { if (err instanceof structure.StructureError) return { ok: false, danger: say(err.message, err.params) }; throw err; }
  });
  app.post<G>('/admin/events/:id/purge', { preHandler: guard('deleteAnything') }, async (req: R) => {
    const r = await svc.purgeEvent(req.user!.id, idOf(req.params.id), String(body(req).confirm || '').trim());
    if (r === 'wrong') return { ok: false, danger: say('Type the event address to delete it for good.') };
    return r === 'done' ? { ok: true, success: say('Event deleted for good.') } : { ok: true };
  });

  app.post<G>('/admin/permissions', { preHandler: guard('maintainSite') }, async (req: R) => {
    const b = body(req);
    try { await svc.setRolePermission({ actor: req.user!, kind: String(b.kind || ''), role: String(b.role || ''), permission: String(b.permission || ''), allowed: b.allowed === '1' }); } catch (err) { if (err instanceof svc.AdminError) return { ok: false, danger: say(err.message) }; throw err; }
    return { ok: true, success: say('Saved.') };
  });
  app.post<G>('/admin/permissions/reset', { preHandler: guard('maintainSite') }, async (req: R) => {
    const n = await svc.resetRolePermissions(req.user!);
    return { ok: true, success: say('{n} changes undone.', { n }) };
  });

  app.post<G>('/admin/features', { preHandler: guard('maintainSite') }, async (req: R) => {
    await svc.saveFeatures(body(req));
    await audit.record({ actorId: req.user!.id, action: 'site.features', entityType: 'Site', entityId: 0, details: body(req) }).catch(() => null);
    return { ok: true, success: say('Saved.') };
  });

  // Every entered article's words read again from its wiki (by each event's word-count setting), in the background.
  app.post<G>('/admin/maintenance/words', { preHandler: guard('maintainSite') }, async () => (recountAll()
    ? { ok: true, success: say('Word counts are being updated.') }
    : { ok: true, info: say('Word counts are already being updated.') }));
  // The wiki list read again from Wikimedia's site matrix, in the background.
  app.post<G>('/admin/maintenance/wikis', { preHandler: guard('maintainSite') }, async () => (wikiCatalog.refreshInBackground()
    ? { ok: true, success: say('The wiki list is being updated.') }
    : { ok: true, info: say('The wiki list is already being updated.') }));
  app.post<G>('/admin/database/:table/:id/remove', { preHandler: guard('maintainSite') }, async (req: R) => {
    try {
      if (!(await db.removeRow(req.user!.id, String(req.params.table || ''), String(req.params.id || '')))) return { ok: false, danger: say('This table cannot be changed here.') };
      return { ok: true, success: say('Row removed.') };
    } catch {
      return { ok: false, danger: say('That row could not be removed: other records still need it.') };
    }
  });
  app.post<G>('/admin/maintenance/backup', { preHandler: guard('maintainSite') }, async (req: R, reply) => {
    const file = await db.backup(req.user!.id, (await svc.status()).version);
    reply.header('Content-Type', 'application/gzip');
    reply.header('Content-Disposition', `attachment; filename="${path.basename(file)}"`);
    return reply.send(fs.createReadStream(file));
  });
  app.post<G>('/admin/maintenance/clean/:task', { preHandler: guard('maintainSite') }, async (req: R) => {
    if (!['sessions', 'activity'].includes(req.params.task)) throw new HttpError(404, 'Not Found');
    const removed = await svc.cleanUp({ actorId: req.user!.id, task: req.params.task });
    return { ok: true, success: say('{n} rows removed.', { n: removed }) };
  });
  // Upkeep: run the Commons intake now, retry or clear failed jobs, remove old read notifications.
  app.post<G>('/admin/maintenance/upkeep/:task', { preHandler: guard('maintainSite') }, async (req: R) => {
    if (!['intake', 'retry', 'clear-failed', 'notes'].includes(req.params.task)) throw new HttpError(404, 'Not Found');
    try {
      const n = await upkeep.act(req.user!.id, req.params.task);
      return { ok: true, success: say(req.params.task === 'intake' ? 'Started.' : '{n} done.', { n }) };
    } catch (e) { return { ok: false, danger: say((e as Error).message) }; }
  });
  // Superusers: every chat message on Zury deleted.
  app.post<G>('/admin/chat/clear', { preHandler: guard('') }, async (req: R) => {
    if (!isSuperuser(req)) throw forbidden();
    const { count } = await prisma.chatMessage.deleteMany({});
    await prisma.chatRead.deleteMany({});
    return { ok: true, success: say('{n} messages deleted.', { n: count }) };
  });
}
