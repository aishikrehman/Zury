import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import type { Loose } from '@zury/core';
import { orgEvent } from './event-org-config';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;

const KINDS: Record<string, string[]> = {
  settings: ['contest.', 'settings.', 'rounds.', 'round.', 'levelSetting.', 'wiki', 'feather.', 'fountain.', 'recognition.', 'list.'],
  people: ['membership.added', 'membership.removed', 'membership.role', 'membership.detailsChanged', 'membership.left', 'scopeRole.', 'contestPermission.', 'people.', 'personNote.', 'invitation.', 'eventBlock.', 'chat.'],
  reviews: ['review.', 'assignments.', 'appeal.', 'submission.', 'proofread.', 'conflict.', 'patrol.'],
  messages: ['message.', 'medals.', 'report.'],
};
const NOISE = ['submissions.created', 'membership.joined', 'entries.imported'];
const DECISIONS = ['reviewed', 'review_changed', 'status_changed'];
const TAKE = 100;

const parse = (s: unknown): Loose => { try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };
const kindOf = (action: string) => Object.keys(KINDS).find((k) => KINDS[k].some((p) => action.startsWith(p))) || 'other';

export default async function orgHistoryRoutes(app: FastifyInstance) {
  app.get('/events/:id/org/history', async (req: Req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await orgEvent(req, reply, 'manageEvent');
    if (!c.scope.global.has('deleteAnything')) return reply.code(403).send({ error: 'Only Zury admins can see the log' });
    const kind = Object.keys(KINDS).includes(req.query.kind) ? String(req.query.kind) : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const before = req.query.before && !Number.isNaN(Date.parse(String(req.query.before))) ? new Date(String(req.query.before)) : null;
    const contestId = c.contest.id;
    const who = q ? (await prisma.user.findMany({ where: { username: { contains: q } }, select: { id: true }, take: 50 })).map((u) => u.id) : [];
    const audits = await prisma.auditLog.findMany({
      where: {
        contestId,
        ...(before && { createdAt: { lt: before } }),
        AND: [
          kind ? { OR: KINDS[kind].map((p) => ({ action: { startsWith: p } })) } : { action: { notIn: NOISE } },
          ...(q ? [{ OR: [{ action: { contains: q } }, { details: { contains: q } }, ...(who.length ? [{ actorId: { in: who } }] : [])] }] : []),
        ],
      },
      orderBy: { createdAt: 'desc' }, take: TAKE,
      select: { id: true, action: true, entityType: true, entityId: true, details: true, createdAt: true, actor: { select: { username: true } } },
    });
    const decisions = !kind || kind === 'reviews' ? await prisma.submissionHistory.findMany({
      where: {
        action: { in: DECISIONS },
        submission: { contestId, ...(c.wikiScope && { wiki: c.wikiScope.wiki }) },
        ...(before && { createdAt: { lt: before } }),
        ...(q && { OR: [{ submission: { title: { contains: q } } }, ...(who.length ? [{ actorId: { in: who } }] : [])] }),
      },
      orderBy: { createdAt: 'desc' }, take: TAKE,
      select: { id: true, action: true, previousValue: true, newValue: true, createdAt: true, actor: { select: { username: true } }, submission: { select: { id: true, title: true } } },
    }) : [];
    const subIds = [...new Set(audits.filter((a) => a.entityType === 'Submission' && a.entityId).map((a) => Number(a.entityId)).filter(Boolean))];
    const userIds = [...new Set(audits.filter((a) => a.entityType === 'User' && a.entityId).map((a) => Number(a.entityId)).filter(Boolean))];
    const [subs, users] = await Promise.all([
      subIds.length ? prisma.submission.findMany({ where: { id: { in: subIds } }, select: { id: true, title: true } }) : [],
      userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true } }) : [],
    ]);
    const title = new Map(subs.map((s) => [s.id, s.title]));
    const uname = new Map(users.map((u) => [u.id, u.username]));
    const rows = [
      ...audits.map((a) => {
        const d = parse(a.details);
        const target = a.entityType === 'Submission' ? title.get(Number(a.entityId)) || null : a.entityType === 'User' ? uname.get(Number(a.entityId)) || d.username || null : null;
        return { key: `a${a.id}`, at: a.createdAt, by: a.actor ? a.actor.username : null, action: a.action, kind: kindOf(a.action), target, entry: a.entityType === 'Submission' ? Number(a.entityId) || null : null, d };
      }),
      ...decisions.map((h) => ({ key: `h${h.id}`, at: h.createdAt, by: h.actor ? h.actor.username : null, action: `entry.${h.action}`, kind: 'reviews', target: h.submission.title, entry: h.submission.id, d: { from: h.previousValue, to: h.newValue } })),
    ].sort((x, y) => +new Date(y.at) - +new Date(x.at)).slice(0, TAKE);
    const more = audits.length === TAKE || decisions.length === TAKE;
    return { rows, kind, q, kinds: Object.keys(KINDS), next: more && rows.length ? rows[rows.length - 1].at : null };
  });
}
