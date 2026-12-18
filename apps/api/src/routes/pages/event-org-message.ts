import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Loose } from '@zury/core';
import { orgEvent } from './event-org-config';
import { languageFor } from '../shell';
import { wikiLocalFor } from '../../eventLook';
import * as features from '../../features';
import * as msg from '../../lib/event-org/message';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;
const listOf = (v: unknown) => String(v || '').split(/[\n,]/).map((s) => s.trim()).filter(Boolean);

export default async function orgMessageRoutes(app: FastifyInstance) {
  async function view(req: Req, c: Awaited<ReturnType<typeof orgEvent>>, form: Loose, people: msg.Person[] | null, extra: Loose = {}) {
    const wiki = c.wikiScope ? c.wikiScope.wiki : c.contest.primaryWiki;
    const mmOk = await msg.canMassMessage((req.user as Loose).username, wiki);
    const feats = await features.all();
    const methods = feats.massMessages && mmOk ? msg.METHODS : Object.fromEntries(Object.entries(msg.METHODS).filter(([k]) => k !== 'massmessage'));
    const local = await wikiLocalFor(languageFor(req));
    const many = c.eventWikis.length > 1 && !c.wikiScope;
    return {
      ok: true,
      form: { audience: 'participant', method: 'talk', ...form },
      people: people && people.map((u) => ({ username: u.username, wiki: many && u.wiki ? local(u.wiki) : '' })),
      methods,
      audiences: msg.AUDIENCES,
      maxRecipients: msg.MAX_RECIPIENTS,
      hasToken: !!req.session.wikimediaToken,
      scopeWiki: c.wikiScope ? local(c.wikiScope.wiki) : null,
      ...extra,
    };
  }
  const findPeople = (c: Awaited<ReturnType<typeof orgEvent>>, form: Loose) =>
    msg.recipients({ contestId: c.contest.id, audience: form.audience, wiki: c.wikiScope ? c.wikiScope.wiki : null, usernames: listOf(form.only) });

  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/message', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await orgEvent(req as Req, reply, 'sendNotifications');
    const asked = String((req.query as Loose).audience || '');
    const audience = msg.AUDIENCES[asked] ? asked : 'participant';
    return view(req as Req, c, audience === 'participant' ? {} : { audience, method: 'bell' }, await findPeople(c, { audience }).catch(() => []));
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/message', { config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await orgEvent(req as Req, reply, 'sendNotifications');
    const b = req.body || {};
    const f = { audience: b.audience, method: b.method, subject: b.subject, body: b.body, only: b.only };
    try {
      const people = await findPeople(c, f);
      if (b.step !== 'send') return view(req as Req, c, f, people);
      const result = await msg.send({
        actor: req.user as Loose,
        accessToken: req.session.wikimediaToken as never,
        contest: c.contest,
        method: String(f.method || ''),
        subject: f.subject,
        body: f.body,
        people,
        fallbackWiki: (c.contextWiki && c.contextWiki.wiki) || c.contest.primaryWiki,
      });
      return view(req as Req, c, f, people, { result });
    } catch (err) {
      if (!(err instanceof msg.MessageError)) throw err;
      return view(req as Req, c, f, null, { ok: false, error: err.message });
    }
  });
}
