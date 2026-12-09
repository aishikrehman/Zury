// Recognition: the certificate and wiki-medal designs an event, an edition or a series keeps; for an event,
// publishing the certificates, posting the medals and every certificate given out; and the certificate tool,
// which makes a design for any of them with a live preview.
//   GET  /api/{events/:id | series/:series | series/:series/:edition}/certificates         the page's data
//   POST …/certificates (add), …/certificates/:tid/update, …/certificates/:tid/delete       { ok, success|danger }
//   GET  …/certificates/:tid/preview                                                        the design, drawn
//   POST /api/events/:id/certificates/publish, …/medals; GET …/issued, …/issued/:issueId.svg
//   GET  /api/tools/certificates (?for=event:12), POST /api/tools/certificates/preview
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { audit, notification } from '@zury/core';
import { HttpError, forbidden, requireAuth } from '../../auth';
import { eventFor, signedIn, type PReq } from '../../lib/event-part/common';
import { canRunEdition, canRunSeries } from '../../lib/series/levels';
import { placesFor } from '../../lib/event-org/events';
import * as msg from '../../lib/event-org/message';
import * as cert from '../../lib/tools/certificate';
import * as features from '../../features';
import { languageFor } from '../shell';
import { helpersFor } from '../review';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Req = FastifyRequest<{ Params: Loose; Querystring: Loose; Body: Loose }>;
type Level = 'event' | 'edition' | 'series';
interface Scope { level: Level; levelId: number; title: string; base: string; api: string; q: string; back: string; allowed: boolean }
const say = (text: string, params: Loose = {}) => ({ text, params });
const notFound = () => new HttpError(404, 'Not Found');

// Which thing the page is for, its addresses and whether this person may change its designs.
async function scopeOf(req: Req, level: Level): Promise<Scope> {
  if (level === 'event') {
    const c = await eventFor(req as unknown as PReq);
    signedIn(req as unknown as PReq);
    const q = c.wikiScope ? `?scope=${encodeURIComponent(c.wikiScope.code)}` : '';
    return { level, levelId: c.contest.id, title: c.contest.title, base: `${c.base}/certificates`, api: `/api/events/${c.contest.id}/certificates`, q, back: `${c.base}/config#step-prizes`, allowed: c.permissions.has('manageEvent') };
  }
  if (!req.user) throw new HttpError(401, 'Log in first.');
  const sr = await prisma.eventSeries.findFirst({ where: { slug: String(req.params.series || ''), deletedAt: null } });
  if (!sr) throw notFound();
  if (level === 'edition') {
    const edition = await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: String(req.params.edition || ''), deletedAt: null } });
    if (!edition) throw notFound();
    const at = `/series/${sr.slug}/${edition.slug}/certificates`;
    return { level, levelId: edition.id, title: edition.title, base: at, api: '/api' + at, q: '', back: `/series/${sr.slug}/${edition.slug}/settings`, allowed: await canRunEdition(req, edition) };
  }
  const at = `/series/${sr.slug}/certificates`;
  return { level, levelId: sr.id, title: sr.title, base: at, api: '/api' + at, q: '', back: `/${sr.slug}/settings`, allowed: await canRunSeries(req, sr.id) };
}
async function allowedScope(req: Req, level: Level): Promise<Scope> {
  const sc = await scopeOf(req, level);
  if (!sc.allowed) throw forbidden();
  return sc;
}

// The levels above this one, with how many designs each keeps (an event falls back to them).
async function inherited(sc: Scope): Promise<Loose[]> {
  if (sc.level === 'series') return [];
  const out: Loose[] = [];
  if (sc.level === 'event') {
    const c = await prisma.contest.findUnique({ where: { id: sc.levelId }, select: { editionId: true, seriesId: true, editionOf: { select: { seriesId: true, title: true } }, series: { select: { title: true } } } });
    if (c && c.editionId && c.editionOf) out.push({ level: 'edition', levelId: c.editionId, title: c.editionOf.title });
    const sid = c && (c.seriesId || (c.editionOf && c.editionOf.seriesId));
    if (c && sid) out.push({ level: 'series', levelId: sid, title: c.series ? c.series.title : ((await prisma.eventSeries.findUnique({ where: { id: sid }, select: { title: true } })) || { title: '' }).title });
  } else {
    const e = await prisma.edition.findUnique({ where: { id: sc.levelId }, select: { seriesId: true, series: { select: { title: true } } } });
    if (e) out.push({ level: 'series', levelId: e.seriesId, title: e.series.title });
  }
  for (const o of out) o.count = await prisma.certificateTemplate.count({ where: { level: o.level, levelId: o.levelId } });
  return out;
}

// An event's own details for a preview; for an edition or a series, its latest event's.
async function previewContest(level: string, id: number): Promise<Loose | null> {
  if (!id) return null;
  if (level === 'event') return cert.loadContest(id);
  if (level !== 'edition' && level !== 'series') return null;
  const where = level === 'edition' ? { editionId: id, deletedAt: null } : { deletedAt: null, OR: [{ seriesId: id }, { editionOf: { seriesId: id } }] };
  const latest = await prisma.contest.findFirst({ where, orderBy: { startDate: 'desc' }, select: { id: true } });
  return latest ? cert.loadContest(latest.id) : null;
}

// A design as an SVG file, served so that nothing in it can run.
function sendSvg(reply: FastifyReply, svg: string, filename: string, download: boolean) {
  reply.headers({
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  if (download) reply.header('Content-Disposition', `attachment; filename="${filename}"`);
  return reply.send(svg);
}
function sendText(reply: FastifyReply, text: string) {
  reply.headers({ 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store' });
  return reply.send(text);
}

const int = (v: unknown, min: number, max: number, dflt: number) => {
  const n = parseInt(String(v), 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : dflt;
};
function fields(body: Loose) {
  const audience = cert.AUDIENCES.includes(body.audience) ? String(body.audience) : 'participant';
  return {
    name: String(body.name || '').trim().slice(0, 200) || 'Certificate',
    audience,
    minAccepted: ['participant', 'winner'].includes(audience) ? int(body.minAccepted, 0, 100000, 0) : 0,
    maxRank: audience === 'winner' ? int(body.maxRank, 1, 1000, 3) : 0,
    minReviews: audience === 'reviewer' ? int(body.minReviews, 1, 100000, 1) : 1,
    sort: int(body.sort, -1000, 1000, 0),
  };
}

export default async function (app: FastifyInstance) {
  const LEVELS: [string, Level][] = [['/events/:id', 'event'], ['/series/:series', 'series'], ['/series/:series/:edition', 'edition']];

  for (const [at, level] of LEVELS) {
    // The page: the designs here, the levels above, and (an event) where publishing stands.
    app.get<{ Params: Loose; Querystring: Loose }>(`${at}/certificates`, async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      const sc = await allowedScope(req as Req, level);
      const [templates, above] = await Promise.all([cert.list(sc.level, sc.levelId) as Promise<Loose[]>, inherited(sc)]);
      let status: Loose | null = null;
      if (sc.level === 'event') {
        const contest = await cert.loadContest(sc.levelId);
        const [now, given, medals, medalFails, have] = await Promise.all([
          cert.holders(contest),
          prisma.certificateIssue.groupBy({ by: ['kind'], where: { contestId: sc.levelId }, _count: { _all: true } }),
          prisma.certificateIssue.count({ where: { contestId: sc.levelId, medalAt: { not: null } } }),
          prisma.certificateIssue.findMany({ where: { contestId: sc.levelId, medalAt: null, medalError: { not: '' } }, select: { medalError: true, user: { select: { username: true } } }, take: 20 }),
          prisma.certificateIssue.findMany({ where: { contestId: sc.levelId }, select: { userId: true, kind: true } }),
        ]);
        const by = (k: string) => (given.find((g) => g.kind === k) || { _count: { _all: 0 } })._count._all;
        const haveSet = new Set(have.map((h) => h.userId + ':' + h.kind));
        const qualify = (k: string) => now.filter((h) => h.kind === k).length;
        status = {
          publishedAt: contest.settings && contest.settings.certificatesAt,
          given: { p: by('p'), j: by('j'), o: by('o'), s: by('s'), all: have.length },
          waiting: now.filter((h) => !haveSet.has(h.user.id + ':' + h.kind)).length,
          qualify: { p: qualify('p'), j: qualify('j'), o: qualify('o'), s: qualify('s') },
          medals,
          medalFails: medalFails.map((f) => ({ username: f.user.username, error: f.medalError })),
          certificateMin: contest.settings ? contest.settings.certificateMin : 1,
          canPost: !!req.session.wikimediaToken,
        };
      }
      return {
        sc: { level: sc.level, title: sc.title, base: sc.base, api: sc.api, q: sc.q, back: sc.back },
        templates: templates.map((x) => ({ id: x.id, type: x.type, name: x.name, audience: x.audience, minAccepted: x.minAccepted, maxRank: x.maxRank, minReviews: x.minReviews, sort: x.sort, body: x.type === 'medal' ? x.body : undefined })),
        above,
        status,
        placeholders: cert.PLACEHOLDERS,
      };
    });

    // Adding, changing or removing a design.
    const save = async (req: Req) => {
      const sc = await allowedScope(req, level);
      const b = req.body || {};
      const contestId = sc.level === 'event' ? sc.levelId : null;
      const id = req.params.tid ? Number(req.params.tid) : null;
      if (id !== null && (!/^\d{1,9}$/.test(String(req.params.tid)) || !['update', 'delete'].includes(req.params.action))) throw notFound();
      const existing = id ? await prisma.certificateTemplate.findFirst({ where: { id, level: sc.level, levelId: sc.levelId } }) : null;
      if (id && !existing) throw notFound();
      if (existing && req.params.action === 'delete') {
        await prisma.certificateTemplate.delete({ where: { id: existing.id } });
        await audit.record({ actorId: req.user!.id, contestId, action: 'recognition.design.removed', entityType: 'CertificateTemplate', entityId: existing.id, details: { level: sc.level, levelId: sc.levelId, name: existing.name, type: existing.type } });
        return { ok: true, success: say('Design removed.') };
      }
      const type = existing ? existing.type : cert.TYPES.includes(b.type) ? String(b.type) : 'certificate';
      const data: Loose = fields(b);
      const raw = String(b.body || '').trim();
      if (raw) {
        try { data.body = type === 'medal' ? cert.cleanWiki(raw) : cert.sanitize(raw); } catch (e) { return { ok: false, danger: say((e as Error).message) }; }
      } else if (!existing) {
        return { ok: false, danger: say(type === 'medal' ? 'Write the medal text.' : 'Choose an SVG file.') };
      }
      const saved = existing
        ? await prisma.certificateTemplate.update({ where: { id: existing.id }, data })
        : await prisma.certificateTemplate.create({ data: { ...(data as { name: string; audience: string; body: string }), type, level: sc.level, levelId: sc.levelId, createdById: req.user!.id } });
      await audit.record({ actorId: req.user!.id, contestId, action: existing ? 'recognition.design.updated' : 'recognition.design.added', entityType: 'CertificateTemplate', entityId: saved.id, details: { level: sc.level, levelId: sc.levelId, name: data.name, type, audience: data.audience } });
      return { ok: true, success: say(existing ? 'Design saved.' : 'Design added.'), go: sc.base };
    };
    app.post<{ Params: Loose; Querystring: Loose; Body: Loose }>(`${at}/certificates`, (req) => save(req as Req));
    app.post<{ Params: Loose; Querystring: Loose; Body: Loose }>(`${at}/certificates/:tid/:action`, (req) => save(req as Req));

    // The design with sample details (the viewer's own name): an SVG, or a medal's wikitext.
    app.get<{ Params: Loose; Querystring: Loose }>(`${at}/certificates/:tid/preview`, async (req, reply) => {
      const sc = await allowedScope(req as Req, level);
      if (!/^\d{1,9}$/.test(String(req.params.tid))) throw notFound();
      const tpl = await prisma.certificateTemplate.findFirst({ where: { id: Number(req.params.tid), level: sc.level, levelId: sc.levelId } });
      if (!tpl) throw notFound();
      const t = helpersFor(req).t;
      const contest = (await previewContest(sc.level, sc.levelId)) || { id: 0, title: sc.title, language: languageFor(req), timezone: 'UTC', startDate: new Date(), endDate: new Date() };
      const r = cert.sample(contest, req.user as Loose, tpl.audience);
      const id = cert.idFor(r.letter, contest.id || 1, req.user!.id);
      const vals = cert.values(r, { id, url: cert.verifyUrl(req, id), t });
      if (tpl.type === 'medal') return sendText(reply, cert.renderWiki(tpl.body, vals));
      return sendSvg(reply, await cert.render(tpl.body, vals, { keepUnknown: true }), `preview-${tpl.id}.svg`, req.query.download === '1');
    });
  }

  // ---- An event's certificates: publishing, medals, and every one given out.
  const manager = async (req: Req) => {
    const c = await eventFor(req as unknown as PReq);
    signedIn(req as unknown as PReq);
    if (!c.permissions.has('manageEvent')) throw forbidden();
    return c;
  };

  // Everyone who qualifies now gets a certificate and a bell; an email or a talk-page message too if chosen.
  app.post<{ Params: Loose; Querystring: Loose; Body: Loose }>('/events/:id/certificates/publish', async (req) => {
    const c = await manager(req as Req);
    const { t } = helpersFor(req);
    const contest = await cert.loadContest(c.contest.id);
    const fresh = await cert.publish({ contest, actor: req.user as Loose });
    const ids = [...new Set(fresh.map((h) => h.user.id))];
    let text = t('Certificates published: {n} new.', { n: fresh.length });
    if (ids.length) {
      const path = contest.path || '/contest/' + contest.id;
      await notification.notify(ids, { kind: 'certificate.ready', message: '{event}: your certificate is ready', params: { event: contest.title }, link: `${path}/certificate`, contestId: contest.id });
      const method = ['email', 'talk'].includes((req.body || {}).method) ? String(req.body.method) : null;
      if (method) {
        const people = [...new Map(fresh.map((h) => [h.user.id, { ...h.user, homeWiki: null, wiki: contest.primaryWiki }])).values()];
        const link = `${cert.origin(req)}${path}/certificate`;
        try {
          const out = await msg.send({ actor: req.user as Loose, accessToken: req.session.wikimediaToken as never, contest, method, subject: t('Your certificate for {event}', { event: contest.title }), body: `${t('Your certificate is ready.')}\n${link}`, people: people as msg.Person[], fallbackWiki: contest.primaryWiki });
          text += ' ' + t('Sent to {n}.', { n: out.sent }) + (out.failed.length ? ' ' + t('Not sent: {names}', { names: out.failed.map((f) => f.username).join(', ') }) : '');
        } catch (e) {
          if (!(e instanceof msg.MessageError)) throw e;
          text += ' ' + t(e.message);
        }
      }
    }
    return { ok: true, success: say(text) };
  });

  // The wiki medal on the talk page of each certificate holder who hasn't had it yet (100 at a time).
  app.post<{ Params: Loose; Querystring: Loose; Body: Loose }>('/events/:id/certificates/medals', async (req) => {
    const c = await manager(req as Req);
    if (!req.session.wikimediaToken) return { ok: false, danger: say('Log in with your Wikimedia account to send messages.') };
    const { t } = helpersFor(req);
    const contest = await cert.loadContest(c.contest.id);
    const out = await cert.sendMedals({ contest, actor: req.user as Loose, accessToken: req.session.wikimediaToken, site: cert.origin(req), t });
    const parts = [t('Medals posted: {n}.', { n: out.sent })];
    if (out.failed.length) parts.push(t('Not sent: {names}', { names: out.failed.map((f) => f.username).join(', ') }));
    if (out.none) parts.push(t('No medal design fits {n}.', { n: out.none }));
    if (out.left - out.none - out.failed.length > 0) parts.push(t('{n} left: send again.', { n: out.left - out.none - out.failed.length }));
    return out.failed.length ? { ok: true, warning: say(parts.join(' ')) } : { ok: true, success: say(parts.join(' ')) };
  });

  // Every certificate given out, for the organizers to download together (the page fetches the list, then each SVG).
  app.get<{ Params: Loose; Querystring: Loose }>('/events/:id/certificates/issued', async (req, reply) => {
    const c = await manager(req as Req);
    reply.header('Cache-Control', 'no-store');
    const rows = await prisma.certificateIssue.findMany({ where: { contestId: c.contest.id }, select: { id: true, kind: true, user: { select: { username: true } } }, orderBy: [{ kind: 'asc' }, { id: 'asc' }] });
    return rows.map((r) => ({ id: r.id, kind: cert.KINDS[r.kind] || r.kind, name: r.user.username, file: `${cert.KINDS[r.kind] || r.kind}-${r.user.username}`.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-') }));
  });
  app.get<{ Params: Loose; Querystring: Loose }>('/events/:id/certificates/issued/:file', async (req, reply) => {
    const c = await manager(req as Req);
    const m = /^(\d{1,9})\.svg$/.exec(String(req.params.file));
    if (!m) throw notFound();
    const row = await prisma.certificateIssue.findFirst({ where: { id: Number(m[1]), contestId: c.contest.id }, select: { userId: true, kind: true } });
    if (!row) return reply.code(404).send();
    const r = await cert.issued(c.contest.id, row.userId, row.kind);
    if (!r) return reply.code(404).send();
    const t = helpersFor(req).t;
    const design = await cert.designFor(r);
    const certId = cert.idFor(row.kind, c.contest.id, row.userId);
    const vals = cert.values(r, { id: certId, url: cert.verifyUrl(req, certId), t });
    return sendSvg(reply, await cert.render(design ? design.body : cert.defaultSvg(r, vals, t), vals), `certificate-${certId}.svg`, false);
  });

  // ---- The certificate tool: a design for any event, edition or series one runs.
  const toolOn = async () => { if ((await features.all()).certificateTool === false) throw notFound(); };

  // Every place this person may give designs to, with the addresses its designs are kept at.
  async function places(req: FastifyRequest): Promise<Loose[]> {
    const user = req.user as Loose;
    const any = req.permissions.has('manageAnyEvent');
    const own = any ? null : (await prisma.contestMembership.findMany({ where: { userId: user.id, role: 'organizer', status: 'active' }, select: { contestId: true } })).map((m) => m.contestId);
    const events = await prisma.contest.findMany({ where: { deletedAt: null, ...(own ? { id: { in: own } } : {}) }, select: { id: true, title: true, path: true }, orderBy: { startDate: 'desc' }, take: 300 });
    const out: Loose[] = events.map((c) => ({ value: `event:${c.id}`, group: 'event', level: 'event', levelId: c.id, label: c.title, base: `${c.path || '/contest/' + c.id}/certificates`, api: `/api/events/${c.id}/certificates` }));
    const levels = await placesFor({ user, permissions: req.permissions });
    const sIds = levels.filter((l) => l.seriesId).map((l) => l.seriesId as number);
    const eIds = levels.filter((l) => l.editionId).map((l) => l.editionId as number);
    const [series, editions] = await Promise.all([
      prisma.eventSeries.findMany({ where: { id: { in: sIds } }, select: { id: true, slug: true, title: true } }),
      prisma.edition.findMany({ where: { id: { in: eIds } }, select: { id: true, slug: true, title: true, series: { select: { slug: true } } } }),
    ]);
    for (const s of series) out.push({ value: `series:${s.id}`, group: 'series', level: 'series', levelId: s.id, label: s.title, base: `/series/${s.slug}/certificates`, api: `/api/series/${s.slug}/certificates` });
    for (const e of editions) out.push({ value: `edition:${e.id}`, group: 'edition', level: 'edition', levelId: e.id, label: e.title, base: `/series/${e.series.slug}/${e.slug}/certificates`, api: `/api/series/${e.series.slug}/${e.slug}/certificates` });
    const counts = out.length ? await prisma.certificateTemplate.groupBy({ by: ['level', 'levelId', 'type'], where: { OR: out.map((p) => ({ level: p.level, levelId: p.levelId })) }, _count: { _all: true } }) : [];
    for (const p of out) {
      const n = (type: string) => (counts.find((c) => c.level === p.level && c.levelId === p.levelId && c.type === type) || { _count: { _all: 0 } })._count._all;
      p.certificates = n('certificate');
      p.medals = n('medal');
    }
    return out;
  }

  app.get<{ Querystring: Loose }>('/tools/certificates', { preHandler: requireAuth }, async (req, reply) => {
    await toolOn();
    reply.header('Cache-Control', 'no-store');
    const list = await places(req);
    const pick = list.find((p) => p.value === req.query.for) || null;
    return { places: list, pick: pick ? pick.value : null, groups: cert.PLACEHOLDER_GROUPS, filters: cert.FILTERS, audiences: cert.AUDIENCES };
  });

  // An unsaved design drawn with sample details (the viewer's name).
  app.post<{ Body: Loose }>('/tools/certificates/preview', { preHandler: requireAuth, config: { rateLimit: { max: 120, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    await toolOn();
    const b = req.body || {};
    const { t } = helpersFor(req);
    const type = b.type === 'medal' ? 'medal' : 'certificate';
    const audience = cert.AUDIENCES.includes(b.audience) ? String(b.audience) : 'participant';
    const raw = String(b.body || '').trim();
    const [level, levelId] = String(b.for || '').split(':');
    let contest = await previewContest(level, Number(levelId) || 0);
    const user = req.user as Loose;
    if (contest && !req.permissions.has('manageAnyEvent') && !(await prisma.contestMembership.findFirst({ where: { userId: user.id, contestId: contest.id, role: 'organizer', status: 'active' }, select: { id: true } }))) contest = null;
    if (!contest) contest = { id: 0, title: t('Example event'), language: languageFor(req), timezone: 'UTC', startDate: new Date(), endDate: new Date() };
    const r = cert.sample(contest, user, audience);
    const certId = cert.idFor(r.letter, contest.id || 1, user.id);
    const vals = cert.values(r, { id: certId, url: cert.verifyUrl(req, certId), t });
    if (type === 'medal') {
      let text = '';
      try { text = raw ? cert.renderWiki(cert.cleanWiki(raw), vals) : ''; } catch (e) { return reply.code(422).type('text/plain; charset=utf-8').send(t((e as Error).message)); }
      return sendText(reply, text);
    }
    let body: string | null;
    try { body = raw ? cert.sanitize(raw) : null; } catch (e) { return reply.code(422).type('text/plain; charset=utf-8').send(t((e as Error).message)); }
    return sendSvg(reply, await cert.render(body || cert.defaultSvg(r, vals, t), vals, { keepUnknown: true }), 'preview.svg', false);
  });
}
