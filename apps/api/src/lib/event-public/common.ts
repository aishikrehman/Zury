// Shared by an event's public pages (/api/events/:id/<page>): the event for this person, (?scope=<code> is the wiki part in view), and small readers.
import type { FastifyRequest } from 'fastify';
import { byId, type EventContext } from '../../event';
import { HttpError } from '../../auth';
import { languageFor } from '../../routes/shell';
import { wikiLocalFor } from '../../eventLook';

export type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type PReq = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;

export const notFound = (what = 'Event Not Found') => new HttpError(404, what);
export const json = (s: unknown, fallback: Loose = {}): Loose => { try { return JSON.parse(String(s || '')) || fallback; } catch { return fallback; } };
export const jsonList = (s: unknown): Loose[] => { try { const a = JSON.parse(String(s || '[]')); return Array.isArray(a) ? a : []; } catch { return []; } };

/** The event (or its wiki part) for this person; 404 when there is none or it is hidden from them. */
export async function eventFor(req: PReq): Promise<EventContext> {
  if (!/^\d{1,9}$/.test(String(req.params.id))) throw notFound();
  const c = await byId(req.subject, Number(req.params.id), typeof req.query.scope === 'string' && req.query.scope ? req.query.scope : null);
  if (!c) throw notFound();
  req.permissions = c.permissions;
  return c;
}

/** Wiki names in the reader's language. */
export const wikiNames = (req: FastifyRequest) => wikiLocalFor(languageFor(req));

/** The About page's extras kept in settings.extras. */
export function extrasOf(settings: Loose | null | undefined) {
  const x = json(settings && settings.extras);
  const listN = Number((/^{"n":(\d+)/.exec((settings && settings.worklist) || '') || [])[1] || 0);
  return {
    prizes: (x.prizes || []) as Loose[], topicsPage: (x.topicsPage || '') as string, topics: (x.topics || []) as string[], faq: (x.faq || []) as Loose[],
    announcements: (x.announcements || []) as Loose[], chat: x.chat !== false, juryChat: x.juryChat !== false,
    worklist: typeof x.worklist === 'boolean' ? x.worklist : listN > 0,
  };
}
