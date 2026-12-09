// One's own certificate in an event:
// GET /api/events/:id/certificate (?as=reviewer|organizer|sessions, ?user=Name for superusers and Zury
// administrators) is the page's data, or { redirect, warning } when there is none yet;
// GET /api/events/:id/certificate.svg is the certificate itself, served so that nothing in it can run.
import type { FastifyInstance, FastifyReply } from 'fastify';
import { prisma } from '@zury/db';
import { HttpError, forbidden } from '../../auth';
import type { EventContext } from '../../event';
import { eventFor, signedIn, say, type Loose, type PReq } from '../../lib/event-part/common';
import * as cert from '../../lib/event-part/certificate';
import { helpersFor } from '../review';

const KIND_OF: Record<string, string> = { reviewer: 'j', organizer: 'o', sessions: 's' };
const AS_OF: Record<string, string> = { j: 'reviewer', o: 'organizer', s: 'sessions' };

// A certificate opens only for its owner, superusers and Zury administrators (they add ?user=Name).
const staff = (req: PReq) => ((req.subject && req.subject.user && req.subject.user.globalRoles) || []).some((r: Loose) => ['superuser', 'platform-admin'].includes(r.role));
async function whose(req: PReq): Promise<Loose | null | undefined> {
  const name = String(req.query.user || '').trim();
  if (!name || name === req.user!.username) return req.user as Loose;
  if (!staff(req)) return null;
  return (await prisma.user.findUnique({ where: { username: name }, select: { id: true, username: true } })) || undefined;
}
// The certificate's own address part: ?as= for other kinds, ?user= when it is someone else's, the wiki part.
function query(kind: string, person: Loose, req: PReq, c: EventContext): string {
  const q = new URLSearchParams();
  if (AS_OF[kind]) q.set('as', AS_OF[kind]);
  if (person.id !== req.user!.id) q.set('user', person.username);
  if (c.wikiScope) q.set('scope', c.wikiScope.code);
  const s = q.toString();
  return s ? `?${s}` : '';
}

export default async function eventPartCertificate(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/certificate', async (req) => {
    const c = await eventFor(req as PReq);
    signedIn(req as PReq);
    const kind = KIND_OF[String(req.query.as || '')] || 'p';
    const person = await whose(req as PReq);
    if (person === null) throw forbidden();
    if (!person) throw new HttpError(404, 'Not Found');
    const r = await cert.issued(c.contest.id, person.id, kind);
    if (!r) {
      return {
        redirect: kind === 's' ? `${c.base}/sessions` : c.base || '/',
        warning: say(c.settings && c.settings.certificatesAt ? 'You have no certificate in this event.' : 'The organizers have not published the certificates yet.'),
      };
    }
    const certId = cert.idFor(kind, c.contest.id, person.id);
    const others = (await prisma.certificateIssue.findMany({ where: { contestId: c.contest.id, userId: person.id, kind: { not: kind } }, select: { kind: true } })).map((x) => x.kind);
    return {
      person: { id: person.id, username: person.username },
      forUser: person.id !== req.user!.id ? person.username : '',
      kind,
      facts: r.facts,
      issuedAt: r.issuedAt,
      certId,
      verify: cert.verifyUrl(req, certId),
      src: `/api/events/${c.contest.id}/certificate.svg${query(kind, person, req as PReq, c)}`,
      others,
    };
  });

  app.get<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/certificate.svg', async (req, reply: FastifyReply) => {
    const c = await eventFor(req as PReq);
    signedIn(req as PReq);
    const kind = KIND_OF[String(req.query.as || '')] || 'p';
    const person = await whose(req as PReq);
    if (person === null) return reply.code(403).send();
    if (!person) return reply.code(404).send();
    const r = await cert.issued(c.contest.id, person.id, kind);
    if (!r) return reply.code(404).send();
    const design = await cert.designFor(r);
    const certId = cert.idFor(kind, c.contest.id, person.id);
    const t = helpersFor(req).t;
    const vals = cert.values(r, { id: certId, url: cert.verifyUrl(req, certId), t });
    const out = await cert.render(design ? design.body : cert.defaultSvg(r, vals, t), vals);
    reply.headers({
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; sandbox",
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    if (req.query.download === '1') reply.header('Content-Disposition', `attachment; filename="certificate-${certId}.svg"`);
    return reply.send(out);
  });
}
