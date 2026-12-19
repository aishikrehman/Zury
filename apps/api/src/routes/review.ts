import crypto from 'crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { review as svc, assignment, reviewPages, eventContext, participation, eventTypes, award, entryMetadata, urls, audit, config, wikiApi } from '@zury/core';
import { i18n } from '@zury/shared';
import type { Loose } from '@zury/core';
import { byId, type EventContext } from '../event';
import { HttpError, requireAuth, forbidden } from '../auth';
import { languageFor, dictionary, viewerZone } from './shell';
import * as ranking from '../lib/event-org/rounds';
import * as assignLib from '../lib/event-org/assignments';
import * as discipline from '../lib/event-org/discipline';
import * as proofreadLib from '../lib/event-part/proofread';

const REVIEW_PERMISSION = 'reviewAssignedEntry';
const OPEN = ['pending', 'validated', 'under_review'];
export function bulkOk(c: Loose): boolean {
  const rule = participation.read(c.settings).rules.bulk;
  return rule === 'reviewers' || (rule === 'organizers' && c.permissions.has('manageEvent'));
}

export const notFound = (what = 'Submission Not Found') => new HttpError(404, what);

export type Req = FastifyRequest<{ Params: { id: string; sid?: string }; Querystring: Loose; Body: Loose }>;

export function notOver(c: EventContext): void {
  const ev = c.effectiveContest || c.contest;
  if (['completed', 'archived', 'cancelled'].includes(ev.status) && !c.permissions.has('deleteAnything')) throw new HttpError(409, 'This event is over: it can no longer change.');
}

export function lateOk(c: EventContext, status: string): void {
  const ev = c.effectiveContest || c.contest;
  if (ev.status !== 'completed' || !OPEN.includes(status)) notOver(c);
}

export async function load(req: Req, reply: unknown, { write = false, entries = true, closed = req.method === 'POST' } = {}): Promise<EventContext> {
  await requireAuth(req, reply as never);
  const c = await byId(req.subject, Number(req.params.id), typeof req.query.scope === 'string' ? req.query.scope : null);
  if (!c || (entries && !eventTypes.takesEntries(c.contest.type))) throw notFound('Event Not Found');
  req.permissions = c.permissions;
  if (closed) notOver(c);
  const from = c.syncFrom || c.linkedFrom;
  if (write && from) throw new HttpError(409, `This event is reviewed on ${from === 'feather' ? 'Feather' : 'Fountain'}. Turn the sync off to review here.`);
  return c;
}

const previewPath = (c: EventContext, id: number) => `/api/events/${c.contest.id}/review/${id}/preview${c.wikiScope ? `?scope=${encodeURIComponent(c.wikiScope.code)}` : ''}`;

export function helpersFor(req: FastifyRequest) {
  const code = languageFor(req);
  return i18n.helpers(code, dictionary(code), viewerZone(req));
}

function sendHtml(req: FastifyRequest, reply: FastifyReply, html: string, headers: Record<string, string> = {}) {
  for (const [k, v] of Object.entries(headers)) reply.header(k, v);
  const body = Buffer.from(html, 'utf8');
  const tag = `W/"${body.length.toString(16)}-${crypto.createHash('sha1').update(body).digest('base64').substring(0, 27)}"`;
  reply.header('ETag', tag).type('text/html; charset=utf-8');
  const inm = String(req.headers['if-none-match'] || '');
  const fresh = inm && !/(?:^|,)\s*no-cache/.test(String(req.headers['cache-control'] || '')) && (inm.trim() === '*' || inm.split(',').map((x) => x.trim().replace(/^W\//, '')).includes(tag.slice(2)));
  if (fresh) return reply.code(304).send();
  return reply.send(body);
}

export function judgedWikis(c: EventContext): string[] | null {
  if (c.wikiScope) return c.permissions.has(REVIEW_PERMISSION) ? [c.wikiScope.wiki] : [];
  if (c.eventWikis.length <= 1 || c.scope.global.has(REVIEW_PERMISSION)) return c.permissions.has(REVIEW_PERMISSION) ? null : [];
  return c.scope.wikisWith(REVIEW_PERMISSION);
}
export const canJudge = (c: EventContext, submission: Loose) => { const w = judgedWikis(c); return w === null || w.includes(submission.wiki); };

export function reviewFilters(query: Loose, body: Loose | null = null) {
  const src: Loose = { ...query, ...(body && typeof body.filters === 'string' ? Object.fromEntries(new URLSearchParams(body.filters)) : {}) };
  return {
    mode: ['open', 'mine'].includes(src.mode) ? src.mode : '',
    held: src.held === '1',
    participantId: Number.parseInt(src.participant, 10) || null,
    q: typeof src.q === 'string' ? src.q.trim().slice(0, 100) : '',
    minWords: Math.max(0, Number.parseInt(src.minWords, 10) || 0) || null,
    wiki: typeof src.wiki === 'string' && /^[a-z0-9_]+$/.test(src.wiki) ? src.wiki : '',
    sort: Object.keys(svc.QUEUE_SORTS).includes(src.sort) && src.sort !== 'oldest' ? src.sort : '',
    maxWords: Math.max(0, Number.parseInt(src.maxWords, 10) || 0) || null,
    status: ['pending', 'validated', 'under_review', 'approved', 'rejected', 'appealed', 'needs_fix'].includes(src.status) ? src.status : '',
    reviews: ['none', 'some'].includes(src.reviews) ? src.reviews : '',
    checks: src.checks === 'warnings' ? 'warnings' : '',
    by: ([] as unknown[]).concat(src.by || []).filter((v): v is string => typeof v === 'string' && ['organizer', 'jury'].includes(v)).sort(),
    from: /^\d{4}-\d{2}-\d{2}$/.test(src.from || '') ? new Date(`${src.from}T00:00:00Z`) : null,
    to: /^\d{4}-\d{2}-\d{2}$/.test(src.to || '') ? new Date(`${src.to}T23:59:59Z`) : null,
  };
}
type Filters = ReturnType<typeof reviewFilters>;

export function filterQuery(f: Filters, extra: Record<string, string | number> = {}): string {
  const p = new URLSearchParams();
  if (f.mode) p.set('mode', f.mode);
  if (f.held) p.set('held', '1');
  if (f.participantId) p.set('participant', String(f.participantId));
  if (f.q) p.set('q', f.q);
  if (f.minWords) p.set('minWords', String(f.minWords));
  if (f.wiki) p.set('wiki', f.wiki);
  if (f.sort) p.set('sort', f.sort);
  if (f.maxWords) p.set('maxWords', String(f.maxWords));
  if (f.status) p.set('status', f.status);
  if (f.reviews) p.set('reviews', f.reviews);
  if (f.checks) p.set('checks', f.checks);
  for (const b of f.by || []) p.append('by', b);
  if (f.from) p.set('from', f.from.toISOString().slice(0, 10));
  if (f.to) p.set('to', f.to.toISOString().slice(0, 10));
  for (const [k, v] of Object.entries(extra)) p.set(k, String(v));
  return p.toString();
}
const anyFilter = (f: Filters) => !!(f.held || f.participantId || f.q || f.minWords || f.maxWords || f.wiki || f.status || f.reviews || f.checks || (f.by || []).length || f.from || f.to);

const parse = (s: unknown): Loose => { try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };
export function slim(row: Loose): Loose {
  if (!row || !('metadata' in row)) return row;
  const { metadata, ...rest } = row;
  const m = parse(metadata);
  const f = m.file || {};
  return { ...rest, source: m.source ?? (m.auto ? 'auto' : null), thumb: f.thumbUrl ? { thumbUrl: f.thumbUrl, width: f.width ?? null, url: f.url ?? null } : null, hold: m.hold && m.hold.at ? { by: m.hold.by, at: m.hold.at } : null };
}

const lastRevs = new Map<string, { at: number; last: number }>();
async function revChanged(c: EventContext, entry: Loose | null): Promise<boolean> {
  const over = c.contest.endDate && new Date(c.contest.endDate) < new Date();
  if (!(over && entry && entry.revId && !eventContext.resultsFinal(c.effectiveContest, c.settings))) return false;
  const key = `${entry.wiki}|${entry.title}`;
  const hit = lastRevs.get(key);
  let last = hit && Date.now() - hit.at < 60000 ? hit.last : null;
  if (last == null) {
    const host = urls.dbnameToHost(entry.wiki);
    const q = new URLSearchParams({ action: 'query', prop: 'info', titles: entry.title, format: 'json', formatversion: '2' });
    const info: Loose | null = host ? await fetch(`https://${host}/w/api.php?${q}`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null) : null;
    last = (info && info.query && info.query.pages && info.query.pages[0] && info.query.pages[0].lastrevid) || 0;
    if (lastRevs.size > 2000) lastRevs.clear();
    lastRevs.set(key, { at: Date.now(), last: last as number });
  }
  return !!(last && last !== entry.revId);
}

function fillMetadata(c: EventContext, entry: Loose) {
  if (entry.entryType !== 'article') return;
  const m0 = parse(entry.metadata);
  if (m0.createdAt && m0.sizeBytes != null) return;
  entryMetadata.fetchEntryMetadata({ wiki: entry.wiki, title: entry.title }, { language: c.contest.language }).then((fresh: Loose | null) => {
    if (!fresh || !fresh.exists) return null;
    const merged = { ...fresh, ...m0, createdAt: fresh.createdAt, creator: fresh.creator, sizeBytes: m0.sizeBytes ?? fresh.sizeBytes, currentRevId: fresh.revId };
    return prisma.submission.update({ where: { id: entry.id }, data: { metadata: JSON.stringify(merged) } });
  }).catch(() => null);
}

const WINDOW_SETTINGS = ['reviewMethod', 'reviewAssignment', 'requiredReviews', 'passScore', 'scoreMin', 'scoreMax', 'secretBallot', 'wordCountEnabled', 'roundsOn', 'roundPaused', 'roundJurors', 'roundNote', 'currentRound', 'appealsEnabled'];
const pickSettings = (s: Loose) => Object.fromEntries(WINDOW_SETTINGS.map((k) => [k, s[k] ?? null]));

export async function windowData(c: EventContext, user: Loose, session: Loose, query: Loose): Promise<Loose> {
  if (c.settings.reviewMethod === 'rank') {
    if (!c.permissions.has('reviewEvent')) throw forbidden();
    const board = await ranking.rankBoard(c.contest, c.settings, user as { id: number });
    const blind = eventContext.blindFor(c.permissions, c.contest, c.eventSettings);
    if (blind) board.entries.forEach((e) => { e.title = ''; });
    return { rank: true, board, blind, reviewsLocked: eventContext.reviewsLocked(c.effectiveContest || c.contest, c.eventSettings), settings: pickSettings(c.settings), roundNow: c.roundNow, permissions: [...c.permissions].sort() };
  }
  const wikis = judgedWikis(c);
  if (wikis && !wikis.length) throw forbidden();
  const after = Number(query.after) || 0;
  const filters = reviewFilters(query);
  if (typeof query.go === 'string' && query.go.trim()) {
    const go = query.go.trim().replace(/^#/, '');
    const found = await prisma.submission.findFirst({
      where: { contestId: c.contest.id, ...(wikis && { wiki: { in: wikis } }), OR: [...(/^\d+$/.test(go) ? [{ id: Number(go) }] : []), { title: { contains: go } }] },
      select: { id: true }, orderBy: { id: 'asc' },
    });
    return { go: found ? found.id : null, query: filterQuery(filters, found ? { entry: found.id } : {}), ...(found ? {} : { warning: { text: 'No entry matches “{q}”.', params: { q: go.slice(0, 80) } } }) };
  }
  const asId = Number(query.as) || 0;
  const canViewAs = c.permissions.has('manageEvent') || c.permissions.has('assignJury');
  const viewer = asId && canViewAs ? await prisma.user.findUnique({ where: { id: asId }, select: { id: true, username: true } }) : null;
  await svc.releaseStaleHolds(c.contest.id).catch(() => null);
  const q = await svc.queue({ contestId: c.contest.id, settings: c.eventSettings, jurorId: viewer ? viewer.id : user.id, wikis: viewer ? null : wikis, after, filters });
  const id = Number(query.entry) || q.nextId;
  const nextIds = id ? (() => { const at = q.ids.indexOf(id); return at >= 0 ? q.ids.slice(at + 1, at + 3) : q.ids.filter((x) => x !== id).slice(0, 2); })() : [];
  if (id) { const at = q.ids.indexOf(id); reviewPages.warmPreviews(c.contest.id, [id, ...(at >= 0 ? q.ids.slice(at + 1, at + 6) : q.ids.slice(0, 5)), ...(at > 0 ? [q.ids[at - 1]] : [])], c.settings); }
  const entry: Loose | null = id ? await svc.entryForReview(c.contest.id, id) : null;
  if (entry && !canJudge(c, entry)) throw notFound();
  if (entry) fillMetadata(c, entry);
  const filtered = anyFilter(filters);
  const ids = q.ids.slice(0, 300);
  if (entry && !filtered && !ids.includes(entry.id)) ids.unshift(entry.id);
  const rowSelect = { id: true, title: true, wiki: true, wordCount: true, submittedAt: true, status: true, metadata: true, participant: { select: { username: true } }, _count: { select: { reviews: true } } };
  const rows = ids.length ? await prisma.submission.findMany({ where: { id: { in: ids } }, select: rowSelect }) : [];
  const rowById = new Map(rows.map((r) => [r.id, r]));
  const pickList: Loose[] = ids.map((x) => rowById.get(x)).filter(Boolean) as Loose[];
  if (!filtered) {
    const heldRows = await prisma.submission.findMany({ where: { contestId: c.contest.id, status: { in: OPEN }, metadata: { contains: '"hold":{' }, id: { notIn: pickList.map((r) => r.id) }, ...(wikis && { wiki: { in: wikis } }) }, select: rowSelect, orderBy: { id: 'asc' }, take: 100 }).catch(() => []);
    pickList.push(...heldRows.filter((r) => svc.holdOf(r)));
  }
  {
    const holder = viewer ? viewer.id : user.id;
    const mineHeld = pickList.filter((r) => { const h = svc.holdOf(r); return h && Number(h.byId) === holder; });
    if (mineHeld.length) { const set = new Set(mineHeld.map((r) => r.id)); pickList.splice(0, pickList.length, ...mineHeld, ...pickList.filter((r) => !set.has(r.id))); }
  }
  const pickLocks = await svc.locksAmong(ids, user.id).catch(() => new Map<number, string>());
  const openAp = c.settings.appealsEnabled || (await prisma.appeal.count({ where: { contestId: c.contest.id, status: 'open' } }).catch(() => 0)) ? (await svc.appeals(c.contest.id).catch(() => [] as Loose[])).filter((a: Loose) => a.status === 'open') : [];
  const mineAp: { a: Loose; r: Loose }[] = [];
  for (const a of openAp) {
    const r = await svc.appealRights({ actor: user, permissions: c.permissions, appeal: a }).catch(() => ({} as Loose));
    if (r && (r.accept || r.uphold || r.dismiss)) mineAp.push({ a, r });
  }
  const appealList = mineAp.map(({ a }) => ({ id: a.id, sid: a.submission.id, title: a.submission.title, by: a.user ? a.user.username : '', reason: a.reason }));
  const here = entry ? mineAp.find(({ a }) => a.submission.id === entry.id) : null;
  const myList = await prisma.review.findMany({ where: { contestId: c.contest.id, jurorId: user.id }, orderBy: { updatedAt: 'desc' }, take: 300, select: { decision: true, points: true, comment: true, submission: { select: { id: true, title: true, metadata: true, status: true, participant: { select: { username: true } } } } } }).catch(() => []);
  const meId = viewer ? viewer.id : user.id;
  const [asg, myDec] = await Promise.all([
    prisma.reviewAssignment.findMany({ where: { contestId: c.contest.id, jurorId: meId, submission: { status: { notIn: ['withdrawn'] } } }, orderBy: { createdAt: 'asc' }, take: 500, select: { createdAt: true, submission: { select: { id: true, title: true, status: true, wiki: true, metadata: true, participant: { select: { username: true } }, reviews: { where: { jurorId: meId }, select: { decision: true } } } } } }).catch(() => []),
    prisma.review.groupBy({ by: ['decision'], where: { contestId: c.contest.id, jurorId: meId }, _count: { _all: true } }).catch(() => []),
  ]);
  const dueN = assignment.dueDays(c.eventSettings);
  const assignedList: Loose[] = asg.filter((a) => !a.submission.reviews.length && OPEN.includes(a.submission.status))
    .map((a) => ({ ...a.submission, due: assignment.dueAt(a.createdAt, dueN), late: assignment.overdue(a.createdAt, dueN) }));
  const lateCount = assignedList.filter((s) => s.late).length;
  const nextDue = assignedList.filter((s) => s.due && !s.late).map((s) => s.due as Date).sort((x, y) => x.getTime() - y.getTime())[0] || null;
  const nDec = (d: string) => ((myDec as Loose[]).find((x) => x.decision === d) || { _count: { _all: 0 } })._count._all;
  const lr = session.lastReview as Loose | undefined;
  const undoable = lr && lr.contestId === c.contest.id && Date.now() - lr.at < 30000 ? lr : null;
  const lockedBy = entry && !viewer && OPEN.includes(entry.status) ? await svc.takeLock(c.contest.id, entry.id, user.id).catch(() => null) : null;
  const [changed, handTo, blocked] = await Promise.all([
    revChanged(c, entry),
    entry ? svc.handOverChoices({ contest: c.contest, settings: c.eventSettings, entry, me: user.id }).catch(() => []) : [],
    entry ? (viewer ? Promise.resolve('You are looking at another reviewer’s queue (read-only).') : svc.reviewBlock(c.eventSettings, entry, user.id, { contest: c.effectiveContest, permissions: c.permissions })) : null,
  ]);
  let minWords = 0;
  try { minWords = Number(eventTypes.readTypeConfig(c.contest.type, (c.eventSettings || {}).typeConfig).minWordCount) || 0; } catch { minWords = 0; }
  const blind = eventContext.blindFor(c.permissions, c.contest, c.eventSettings);
  const photo = ['photo', 'photowalk'].includes(c.contest.type);
  let myFaves: number[] = [];
  let faveList: Loose[] = [];
  if (photo) {
    const fv = await prisma.fave.findMany({ where: { contestId: c.contest.id, userId: user.id }, orderBy: { createdAt: 'desc' }, take: 300, select: { submissionId: true } });
    myFaves = fv.map((f) => f.submissionId);
    faveList = fv.length ? await prisma.submission.findMany({ where: { id: { in: myFaves } }, select: { id: true, title: true, metadata: true } }) : [];
  }
  if (blind) {
    const strip = (s: Loose) => {
      if (!s || typeof s !== 'object') return;
      if ('participant' in s) s.participant = null;
      if ('submittedBy' in s) s.submittedBy = null;
      if ('participantId' in s) s.participantId = null;
      if ('submittedById' in s) s.submittedById = null;
      if (typeof s.metadata === 'string') { const m = parse(s.metadata); delete m.creator; delete m.behalf; if (m.file && typeof m.file === 'object') delete m.file.user; s.metadata = JSON.stringify(m); }
    };
    strip(entry as Loose);
    pickList.forEach(strip);
    assignedList.forEach(strip);
    myList.forEach((r) => strip(r.submission));
    appealList.forEach((a) => { a.by = ''; });
  }
  const hidden = eventContext.hiddenFor(c.permissions, c.contest, c.eventSettings);
  const rules = participation.read(c.eventSettings || {}).rules;
  const org = c.scope.permissions.has('manageEvent');
  const showActivity = !hidden && (org ? true : rules.stats === 'anyone' || rules.stats === 'reviewers');
  const ov = entry ? svc.overrideOf(entry) : null;
  const finalBox = entry && (org || (ov && !hidden)) ? {
    status: entry.status,
    score: entry.score ?? null,
    override: ov,
    canSet: org && !eventContext.archivedFor(c.effectiveContest || c.contest, c.permissions) && (svc.OVERRIDABLE.includes(entry.status) || !!ov),
    method: c.eventSettings.reviewMethod || 'marks',
  } : null;
  if (entry && !org && typeof entry.metadata === 'string' && entry.metadata.includes('"behalf"')) { const { behalf: _b, ...m } = parse(entry.metadata); entry.metadata = JSON.stringify(m); }
  const writers = blind ? [] : await prisma.submission.groupBy({ by: ['participantId'], where: { contestId: c.contest.id, ...(wikis && { wiki: { in: wikis } }) }, _count: { _all: true }, orderBy: { _count: { participantId: 'desc' } }, take: 200 })
    .then(async (rs) => (await prisma.user.findMany({ where: { id: { in: rs.map((r) => r.participantId) } }, select: { id: true, username: true } })).sort((x, y) => x.username.localeCompare(y.username)));
  return {
    viewingAs: viewer,
    pickList: pickList.map((r) => { const h = svc.holdOf(r); return { ...slim(r), heldMine: !!h && Number(h.byId) === meId }; }),
    pickLocks: Object.fromEntries(pickLocks),
    pickMore: Math.max(0, q.ids.length - 300),
    holdLimit: svc.holdRules(c.eventSettings),
    appealList,
    entryAppeal: here ? { ...here.a, rights: here.r } : null,
    myList: myList.map((r) => ({ ...r, submission: slim(r.submission) })),
    assignedList: assignedList.map(slim),
    assignedIds: assignedList.map((s) => s.id),
    myStats: { accepted: nDec('accept'), rejected: nDec('reject'), assigned: asg.length, assignedLeft: assignedList.length, overdue: lateCount, nextDue },
    undoable: undoable ? { id: undoable.id, title: undoable.title, decision: undoable.decision } : null,
    lockedBy,
    revMode: 'pinned',
    revChanged: changed,
    blind,
    reviewKind: eventTypes.reviewKind(c.contest.type),
    hideNames: blind && photo,
    myFaves,
    faveList: faveList.map(slim),
    reviewChecklist: participation.read(c.eventSettings || {}).checklist,
    awards: award.list(eventTypes.readTypeConfig(c.contest.type, (c.eventSettings || {}).typeConfig)),
    minWords,
    hiddenEvent: eventContext.hiddenMode(c.eventSettings) && !c.contest.resultsPublishedAt,
    handTo,
    blocked,
    entry: entry && (hidden || (c.eventSettings.secretBallot && OPEN.includes(entry.status) && !c.scope.permissions.has('manageEvent'))) ? { ...entry, reviews: entry.reviews.filter((r: Loose) => r.jurorId === user.id) } : entry,
    final: finalBox,
    meta: entry ? (({ behalf, ...m }: Loose) => (behalf && org ? { ...m, behalf } : m))(parse(entry.metadata)) : null,
    preview: entry && !['file', 'item', 'property', 'lexeme'].includes(entry.entryType) && urls.dbnameToHost(entry.wiki) ? previewPath(c, entry.id) : null,
    nextPreviews: nextIds.map((n) => previewPath(c, n)),
    validation: entry ? parse(entry.validation) : null,
    mine: entry ? entry.reviews.find((r: Loose) => r.jurorId === user.id) || null : null,
    others: entry && !hidden && !(c.eventSettings.secretBallot && OPEN.includes(entry.status) && !c.scope.permissions.has('manageEvent')) ? entry.reviews.filter((r: Loose) => r.jurorId !== user.id) : [],
    scheme: svc.markScheme(c.eventSettings),
    required: Math.max(1, c.eventSettings.requiredReviews || 1),
    queue: { nextId: q.nextId, remaining: q.remaining, reviewedByMe: q.reviewedByMe, mode: q.mode },
    progress: await svc.progress(c.contest.id, { wiki: c.wikiScope?.wiki }),
    activity: showActivity ? await svc.juryActivity(c.contest.id, { wiki: c.wikiScope?.wiki }) : [],
    position: id ? q.ids.indexOf(id) + 1 : 0,
    filters,
    filterQuery: filterQuery(filters),
    writers,
    reviewWikiList: wikis || c.eventWikis.map((w) => w.wiki),
    settings: pickSettings(c.settings),
    permissions: [...c.permissions].sort(),
  };
}

export const sid = (req: Req) => { const n = Number(req.params.sid); if (!/^\d{1,9}$/.test(String(req.params.sid))) throw notFound(); return n; };
export const say = (text: string, params: Loose = {}) => ({ text, params });

export default async function reviewRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/review', async (req, reply) => {
    const c = await load(req as Req, reply);
    const from = c.syncFrom || c.linkedFrom;
    if (from) return { redirect: `${c.base}/submissions`, warning: { text: 'This event is reviewed on {name}. Turn the sync off to review here.', params: { name: from === 'feather' ? 'Feather' : 'Fountain' } } };
    return windowData(c, req.user!, req.session, req.query);
  });

  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/review/live', async (req, reply) => {
    const c = await load(req as Req, reply);
    const wikis = judgedWikis(c);
    if (wikis && !wikis.length) throw forbidden();
    const filters = reviewFilters(req.query);
    const [q, progress] = await Promise.all([
      svc.queue({ contestId: c.contest.id, settings: c.eventSettings, jurorId: req.user!.id, wikis, filters }),
      svc.progress(c.contest.id, { wiki: c.wikiScope?.wiki }),
    ]);
    const total = progress.waiting + progress.decided;
    const out: Loose = { remaining: q.remaining, reviewedByMe: q.reviewedByMe, done: total ? Math.round((progress.decided / total) * 100) : 0 };
    const id = Number(req.query.entry);
    if (id) {
      const s = await prisma.submission.findFirst({ where: { id, contestId: c.contest.id }, select: { wiki: true, status: true, _count: { select: { reviews: true } } } });
      if (s && canJudge(c, s)) {
        out.entry = { status: s.status, reviews: s._count.reviews, decided: !OPEN.includes(s.status) };
        out.entry.lockedBy = (await svc.locksAmong([id], req.user!.id)).get(id) || null;
      }
    }
    reply.header('Cache-Control', 'no-store');
    return out;
  });

  const pickerQueues = new Map<string, { at: number; q: Loose }>();
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/review/entries', async (req, reply) => {
    const c = await load(req as Req, reply);
    const wikis = judgedWikis(c);
    if (wikis && !wikis.length) { reply.code(403); return { items: [] }; }
    const filters = reviewFilters(req.query);
    const key = [c.contest.id, req.user!.id, JSON.stringify(filters), (wikis || []).join(',')].join('|');
    const hit = pickerQueues.get(key);
    const q = hit && Date.now() - hit.at < 30000 ? hit.q : await svc.queue({ contestId: c.contest.id, settings: c.eventSettings, jurorId: req.user!.id, wikis, filters });
    if (!hit || hit.q !== q) { if (pickerQueues.size > 500) pickerQueues.clear(); pickerQueues.set(key, { at: Date.now(), q }); }
    const page = Math.max(1, Number.parseInt(String(req.query.page), 10) || 1);
    let ids: number[] = q.ids;
    if (!ids.length) ids = (await prisma.submission.findMany({ where: { contestId: c.contest.id, ...(wikis ? { wiki: { in: wikis } } : {}) }, select: { id: true }, orderBy: { id: 'asc' } })).map((r) => r.id);
    const result = await svc.queuePage({ ids, q: typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '', page });
    const locks = await svc.locksAmong(result.items.map((r: Loose) => r.id), req.user!.id);
    const blind = eventContext.blindFor(c.permissions, c.contest, c.eventSettings);
    return {
      ...result,
      items: result.items.map((r: Loose) => ({ value: String(r.id), text: r.title, position: r.position, participant: blind ? null : r.participant.username, words: r.wordCount, status: r.status, lockedBy: locks.get(r.id) || null })),
      next: result.more ? page + 1 : null,
    };
  });

  app.post<{ Params: { id: string; sid: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/:sid', async (req, reply) => {
    const c = await load(req as Req, reply, { write: true, closed: false });
    const id = sid(req as Req);
    const body = req.body || {};
    const filters = reviewFilters(req.query, body);
    const entry = await svc.entryForReview(c.contest.id, id);
    if (!entry || !canJudge(c, entry)) throw notFound();
    lateOk(c, entry.status);
    const marks: Loose = {};
    for (const [k, v] of Object.entries(body)) if (k.startsWith('mark:')) marks[k.slice(5)] = v;
    svc.releaseLock(id, req.user!.id).catch(() => null);
    const before = entry.reviews.find((r) => r.jurorId === req.user!.id) || null;
    let result;
    try {
      result = await svc.saveReview({
        actor: req.user, contest: c.contest, settings: c.eventSettings, submission: entry,
        decision: body.decision, marks, score: body.score, comment: body.comment,
        notify: ['auto', 'bell', 'onwiki', 'none'].includes(body.notify) ? body.notify : 'bell',
        note: String(body.note || '').trim().slice(0, 2000),
        permissions: c.permissions,
        checks: Object.fromEntries(Object.entries(body).filter(([k]) => /^check:\d+$/.test(k)).map(([k, v]) => [Number(k.slice(6)), String(v)])),
      });
    } catch (err) {
      if (!(err instanceof svc.ReviewError)) throw err;
      reply.code(400);
      return { ok: false, message: err.message, needReason: err.message === 'Give a reason to reject.', query: filterQuery(filters, { entry: id }) };
    }
    discipline.afterDecision(c.contest.id, id);
    const validated = body.decision === 'accept' && body.validate === '1' && c.contest.type === 'proofread' ? await proofreadLib.validateOnAccept({ c, entry, user: req.user as Loose, token: req.session.wikimediaToken }).catch((e: Error) => ({ ok: false, message: 'The wiki refused the edit: {why}', params: { why: e.message } })) : null;
    req.session.lastReview = { contestId: c.contest.id, id, title: entry.title, decision: body.decision, at: Date.now(), status: entry.status, before: before ? { decision: before.decision, marks: before.marks, points: before.points, comment: before.comment } : null };
    return { ok: true, status: result.status, decision: body.decision, query: filterQuery(filters, { after: id }), ...(validated && { validated }) };
  });

  app.post<{ Params: { id: string; sid: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/:sid/fix', async (req, reply) => {
    const c = await load(req as Req, reply, { write: true, closed: false });
    const id = sid(req as Req);
    const body = req.body || {};
    const filters = reviewFilters(req.query, body);
    const entry = await svc.entryForReview(c.contest.id, id);
    if (!entry || !canJudge(c, entry)) throw notFound();
    lateOk(c, entry.status);
    try {
      await svc.sendBack({ actor: req.user, contest: c.effectiveContest || c.contest, settings: c.eventSettings, submission: entry, note: body.note, permissions: c.permissions });
    } catch (err) {
      if (!(err instanceof svc.ReviewError)) throw err;
      reply.code(err.status || 400);
      return { ok: false, message: err.message };
    }
    svc.releaseLock(id, req.user!.id).catch(() => null);
    return { ok: true, success: say('Sent back to the participant to fix.'), query: filterQuery(filters, { after: id }) };
  });

  app.post<{ Params: { id: string; sid: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/:sid/hold', async (req, reply) => {
    const c = await load(req as Req, reply, { write: true });
    const id = sid(req as Req);
    const user = req.user!;
    const body = req.body || {};
    const entry = await svc.entryForReview(c.contest.id, id);
    if (!entry || !canJudge(c, entry)) throw notFound();
    const m = parse(entry.metadata);
    if (m.hold && !svc.holdOf(entry) && m.hold.byId !== user.id) delete m.hold;
    const release = !!m.hold;
    const organizer = c.permissions.has('manageEvent') || c.permissions.has('manageAppeals');
    if (release && m.hold.byId && m.hold.byId !== user.id && !organizer) throw forbidden();
    const warn = (text: string, params: Loose = {}) => ({ ok: false, warning: say(text, params), query: `entry=${id}` });
    if (!release) {
      const scored = ['stars', 'number'].includes((c.eventSettings || {}).reviewMethod);
      const block = scored ? 'This entry cannot be kept under review.' : await svc.reviewBlock(c.eventSettings, entry, user.id, { contest: c.effectiveContest, permissions: c.permissions });
      if (block) return typeof block === 'string' ? warn(block) : warn(block.text, { name: block.name });
      if (Number((c.eventSettings || {}).requiredReviews || 1) > 1) return warn('Entries need more than one review here, so they cannot be kept under review.');
    }
    const lim = svc.holdRules(c.eventSettings || c.settings);
    if (!release && !lim.days) return warn('This entry cannot be kept under review.');
    if (!release) {
      const held = await prisma.submission.findMany({ where: { contestId: c.contest.id, metadata: { contains: '"hold":{' } }, select: { id: true, metadata: true } });
      const mine = held.filter((s) => { const h = svc.holdOf(s); return h && h.byId === user.id; }).length;
      if (mine >= lim.max) return warn('You already keep {n} under consideration. Release one first.', { n: lim.max });
    }
    const now = new Date();
    if (release) delete m.hold; else m.hold = { by: user.username, byId: user.id, at: now.toISOString(), until: new Date(now.getTime() + lim.days * 864e5).toISOString(), note: String(body.note || body.comment || '').trim().slice(0, 500) };
    await prisma.submission.update({ where: { id }, data: { metadata: JSON.stringify(m) } });
    await audit.record({ actorId: user.id, contestId: c.contest.id, action: release ? 'submission.released' : 'submission.held', entityType: 'Submission', entityId: id, details: { title: entry.title, note: m.hold ? m.hold.note : undefined } });
    svc.releaseLock(id, user.id).catch(() => null);
    return { ok: true, success: say(release ? 'Released from hold.' : 'Put on hold.'), query: release ? `entry=${id}` : `after=${id}` };
  });

  app.post<{ Params: { id: string; sid: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/:sid/handover', async (req, reply) => {
    const c = await load(req as Req, reply, { write: true });
    const id = sid(req as Req);
    const entry = await prisma.submission.findFirst({ where: { id, contestId: c.contest.id }, select: { wiki: true, participantId: true } });
    if (!entry || !canJudge(c, entry) || entry.participantId === req.user!.id) throw notFound();
    try {
      await svc.handOver({ actor: req.user, contest: c.contest, settings: c.eventSettings, submissionId: id, toId: Number((req.body || {}).to) });
    } catch (err) {
      if (!(err instanceof svc.ReviewError)) throw err;
      return { ok: false, danger: say(err.message), query: `after=${id}` };
    }
    return { ok: true, success: say('Handed over; they have been told.'), query: `after=${id}` };
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/rank', async (req, reply) => {
    const c = await load(req as Req, reply, { write: true });
    if (!c.permissions.has('reviewEvent') || c.settings.reviewMethod !== 'rank') throw forbidden();
    try {
      const r = await ranking.saveRanking({ actor: req.user as { id: number }, contest: c.contest, settings: c.settings, order: (req.body || {}).order, permissions: c.permissions });
      return { ok: true, success: say('Your order of {n} photos is saved.', { n: r.ranked }) };
    } catch (err) {
      if (!(err instanceof ranking.RoundError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/undo', async (req, reply) => {
    const c = await load(req as Req, reply, { write: true });
    const last = req.session.lastReview as Loose | undefined;
    if (!last || last.contestId !== c.contest.id || Date.now() - last.at > 30000) return { ok: false, warning: say('Too late to undo; open the entry and decide again.'), query: '' };
    delete req.session.lastReview;
    if (eventContext.reviewsLocked(c.effectiveContest || c.contest, c.eventSettings)) return { ok: false, warning: say('The results are out: reviews are locked.'), query: '' };
    const mine = await prisma.review.findFirst({ where: { submissionId: last.id, jurorId: req.user!.id } });
    if (mine) {
      if (last.before) await prisma.review.update({ where: { id: mine.id }, data: last.before });
      else await prisma.review.delete({ where: { id: mine.id } });
    }
    const s = await prisma.submission.findUnique({ where: { id: last.id } });
    const left = await prisma.review.findMany({ where: { submissionId: last.id }, orderBy: { createdAt: 'asc' } });
    const nextState = left.length ? svc.decide(left, c.eventSettings) : { status: last.status || 'pending', score: null };
    if (s && ['pending', 'validated', 'under_review', 'approved', 'rejected'].includes(s.status)) await prisma.submission.update({ where: { id: s.id }, data: svc.settled(s, nextState, c.eventSettings) });
    await audit.record({ actorId: req.user!.id, contestId: c.contest.id, action: 'review.undone', entityType: 'Submission', entityId: last.id, details: { title: last.title } });
    return { ok: true, success: say('Undone.'), query: `entry=${last.id}` };
  });

  app.post<{ Params: { id: string; sid: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/:sid/conflict', async (req, reply) => {
    const c = await load(req as Req, reply, { write: true });
    const id = sid(req as Req);
    const body = req.body || {};
    const filters = reviewFilters(req.query, body);
    const entry = await prisma.submission.findFirst({ where: { id, contestId: c.contest.id }, select: { wiki: true } });
    if (!entry || !canJudge(c, entry)) throw notFound();
    if (!(c.permissions.has('reviewEvent') || c.permissions.has(REVIEW_PERMISSION) || c.permissions.has('manageEvent'))) throw forbidden();
    try {
      await assignLib.declareConflict({ actor: req.user!, contest: c.effectiveContest || c.contest, settings: c.eventSettings, submissionId: id, reason: body.reason });
    } catch (err) {
      if (!(err instanceof assignLib.AssignError)) throw err;
      reply.code(400);
      return { ok: false, message: err.message };
    }
    svc.releaseLock(id, req.user!.id).catch(() => null);
    return { ok: true, success: say('Conflict of interest noted; the entry goes to another reviewer.'), query: filterQuery(filters, { after: id }) };
  });

  app.post<{ Params: { id: string; sid: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/:sid/override', async (req, reply) => {
    const c = await load(req as Req, reply, { write: true });
    if (!c.permissions.has('manageEvent')) throw forbidden();
    const id = sid(req as Req);
    const here = await prisma.submission.findFirst({ where: { id, contestId: c.contest.id }, select: { wiki: true } });
    if (!here || !canJudge(c, here)) throw notFound();
    const body = req.body || {};
    const remove = body.remove === true || body.remove === 'on' || body.remove === '1';
    try {
      await (remove
        ? svc.clearOverride({ actor: req.user, contest: c.effectiveContest || c.contest, settings: c.eventSettings, submissionId: id, permissions: c.permissions })
        : svc.setOverride({ actor: req.user, contest: c.effectiveContest || c.contest, settings: c.eventSettings, submissionId: id, score: body.score, decision: body.decision, reason: body.reason, permissions: c.permissions }));
    } catch (err) {
      if (!(err instanceof svc.ReviewError)) throw err;
      reply.code(err.status || 400);
      return { ok: false, message: err.message };
    }
    discipline.afterDecision(c.contest.id, id);
    return { ok: true, success: say(remove ? 'Back to the jury’s value.' : 'Set by hand.') };
  });

  app.post<{ Params: { id: string; sid: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/:sid/award', async (req, reply) => {
    const c = await load(req as Req, reply, { write: true });
    const id = sid(req as Req);
    const entry = await svc.entryForReview(c.contest.id, id);
    if (!entry || !canJudge(c, entry)) throw notFound();
    if (eventContext.archivedFor(c.effectiveContest, c.permissions)) throw new HttpError(403, 'This event is over: it can no longer change.');
    const awards = award.list(eventTypes.readTypeConfig(c.contest.type, c.eventSettings.typeConfig));
    const chosen = award.pick(String((req.body || {}).award || ''), awards);
    if (chosen !== entry.award) {
      await prisma.submission.update({ where: { id }, data: { award: chosen } });
      await audit.record({ actorId: req.user!.id, contestId: c.contest.id, action: 'submission.award', entityType: 'Submission', entityId: id, details: { title: entry.title, from: entry.award, to: chosen } });
    }
    return { ok: true, award: chosen };
  });

  type R = { Params: { id: string; sid: string }; Querystring: Loose };
  const entryOf = async (c: EventContext, req: Req) => prisma.submission.findFirst({ where: { id: sid(req), contestId: c.contest.id } });

  app.get<R>('/events/:id/review/:sid/preview', async (req, reply) => {
    const c = await load(req as Req, reply);
    const entry = await entryOf(c, req as Req);
    if (!entry || !canJudge(c, entry)) return reply.code(404).send();
    const host = urls.dbnameToHost(entry.wiki);
    if (!host) return reply.code(404).send();
    const html = await reviewPages.previewHtml(entry, c.settings);
    return sendHtml(req, reply, html as string, reviewPages.previewHeaders(host));
  });

  app.get<R>('/events/:id/review/:sid/wikitext', async (req, reply) => {
    const c = await load(req as Req, reply);
    const entry = await entryOf(c, req as Req);
    if (!entry || !canJudge(c, entry) || !urls.dbnameToHost(entry.wiki)) return reply.code(404).send();
    const html = await reviewPages.wikitextHtml(entry, c.settings, helpersFor(req).t);
    return sendHtml(req, reply, html, reviewPages.wikitextHeaders);
  });

  app.get<R>('/events/:id/review/:sid/raw', async (req, reply) => {
    const c = await load(req as Req, reply);
    const entry = await entryOf(c, req as Req);
    const host = entry ? urls.dbnameToHost(entry.wiki) : null;
    if (!entry || !canJudge(c, entry) || !host || ['file', 'item', 'property', 'lexeme'].includes(entry.entryType)) { reply.code(404); return { text: '' }; }
    const { pinned } = reviewPages.previewKey(entry, c.settings);
    const q = new URLSearchParams({ action: 'raw', ...(pinned ? { oldid: String(entry.revId) } : { title: entry.title }) });
    const r = await fetch(`https://${host}/w/index.php?${q}`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(20000) }).catch(() => null);
    reply.header('Cache-Control', 'private, max-age=300');
    return { text: r && r.ok ? await r.text() : '' };
  });

  app.get<R>('/events/:id/review/:sid/span', async (req, reply) => {
    const c = await load(req as Req, reply);
    if (eventTypes.reviewKind(c.contest.type) !== 'proofread') throw notFound();
    const entry = await entryOf(c, req as Req);
    if (!entry || !canJudge(c, entry)) throw notFound();
    const start = (c.effectiveContest || c.contest).startDate;
    const revOf = (d: Loose | null) => (d && d.query && d.query.pages && d.query.pages[0] && d.query.pages[0].revisions && d.query.pages[0].revisions[0] && d.query.pages[0].revisions[0].revid) || null;
    const base = { action: 'query', prop: 'revisions', titles: entry.title, rvlimit: '1', rvprop: 'ids' };
    let from: number | null = start ? revOf(await wikiApi.get(entry.wiki, { ...base, rvdir: 'older', rvstart: new Date(start).toISOString() }).catch(() => null)) : null;
    const created = !from;
    if (!from) from = revOf(await wikiApi.get(entry.wiki, { ...base, rvdir: 'newer' }).catch(() => null));
    if (!from) return { diff: '', from: null, to: null, created };
    const d: Loose | null = await wikiApi.get(entry.wiki, { action: 'compare', fromrev: String(from), torelative: 'cur', prop: 'diff|ids' }).catch(() => null);
    const cmp = (d && d.compare) || {};
    reply.header('Cache-Control', 'private, max-age=120');
    return { diff: proofreadLib.cleanDiff(cmp.body || ''), from, to: cmp.torevid || null, created };
  });

  app.get<R>('/events/:id/review/:sid/metadata', async (req, reply) => {
    const c = await load(req as Req, reply);
    const entry = await entryOf(c, req as Req);
    if (!entry || !canJudge(c, entry) || entry.entryType !== 'file') return reply.code(404).send();
    const h = helpersFor(req);
    const { html, found } = await reviewPages.photoMetadataHtml(entry, { t: h.t, formatNumber: h.formatNumber, formatDateTime: h.formatDateTime, timezone: c.contest.timezone, blind: eventContext.blindFor(c.permissions, c.contest, c.eventSettings) });
    return sendHtml(req, reply, html, found ? { 'Cache-Control': 'private, max-age=300' } : {});
  });

  app.get<R>('/events/:id/review/:sid/checks', async (req, reply) => {
    const c = await load(req as Req, reply);
    const entry = await prisma.submission.findFirst({ where: { id: sid(req as Req), contestId: c.contest.id }, select: { id: true, wiki: true, title: true, participantId: true, entryType: true } });
    if (!entry || !canJudge(c, entry)) { reply.code(404); return {}; }
    const { data, fresh } = await reviewPages.entryChecks(entry, languageFor(req));
    if (fresh) reply.header('Cache-Control', 'private, max-age=300');
    return data;
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/review/bulk', async (req, reply) => {
    const c = await load(req as Req, reply, { write: true, closed: false });
    const body = { ...(req.body || {}) };
    const t = helpersFor(req).t;
    if (req.query.one) body.ids = [req.query.one];
    if (!req.query.one && (Array.isArray(body.ids) ? body.ids : [body.ids]).filter(Boolean).length > 1 && !bulkOk(c)) throw new HttpError(403, 'Reviewing many entries at once is off for this event.');
    if ((c.effectiveContest || c.contest).status === 'completed') {
      const asked = (Array.isArray(body.ids) ? body.ids : [body.ids]).map(Number).filter(Boolean);
      body.ids = (await prisma.submission.findMany({ where: { contestId: c.contest.id, id: { in: asked }, status: { in: OPEN } }, select: { id: true } })).map((s) => String(s.id));
    } else notOver(c);
    if (body.decision === 'reject' && !String(body.comment || '').trim()) body.comment = t('Not accepted in quick review.');
    const marks: Loose = {};
    for (const [k, v] of Object.entries(body)) if (k.startsWith('mark:')) marks[k.slice(5)] = v;
    const { saved, problems } = await svc.bulkSave({ actor: req.user, contest: c.contest, settings: c.eventSettings, ids: body.ids, decision: body.decision, marks, comment: body.comment, source: req.query.one ? '' : 'bulk', permissions: c.permissions, canJudge: (e: Loose) => canJudge(c, e) });
    if (saved) discipline.afterDecision(c.contest.id, body.ids);
    const message = [saved ? t('{n} entries reviewed.', { n: saved }) : '', ...problems.map((m) => t(m))].filter(Boolean).join(' ');
    const kind = problems.length ? (saved ? 'warning' : 'danger') : 'success';
    return { ok: !problems.length, saved, message, ...(message && { [kind]: say(message) }) };
  });

  app.post<R & { Body: Loose }>('/events/:id/review/:sid/fave', async (req, reply) => {
    const c = await load(req as Req, reply);
    const id = sid(req as Req);
    const s = await prisma.submission.findFirst({ where: { id, contestId: c.contest.id }, select: { id: true } });
    if (!s || !c.permissions.has('reviewEvent')) { reply.code(404); return { ok: false }; }
    const on = String((req.body || {}).on) === '1' || (req.body || {}).on === true;
    await svc.setFave({ contestId: c.contest.id, userId: req.user!.id, submissionId: id, on });
    return { ok: true, on };
  });

  app.post<R & { Body: Loose }>('/events/:id/review/:sid/flag', async (req, reply) => {
    const c = await load(req as Req, reply);
    const id = sid(req as Req);
    const body = req.body || {};
    const why = String(body.reason || body.note || '').trim().slice(0, 500);
    const s = await prisma.submission.findFirst({ where: { id, contestId: c.contest.id }, select: { id: true, title: true } });
    if (!s || !c.permissions.has('reviewEvent')) { reply.code(404); return { ok: false }; }
    if (!why) { reply.code(400); return { ok: false, message: helpersFor(req).t('Say what is wrong.') }; }
    await svc.flagEntry({ actor: req.user, contest: c.contest, submission: s, why, link: `${c.base}/submissions/${id}` });
    return { ok: true };
  });
}
