// Shared by an event's participant pages (submit, join, certificate, patrol): the event for this person
// (?scope=<code> is the wiki part in view), requireAuth for a page (back here after logging in),
// and the { text, params } messages the pages translate.
import type { FastifyRequest } from 'fastify';
import { HttpError } from '../../auth';

export type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type PReq = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;

export const notFound = (what = 'Event Not Found') => new HttpError(404, what);
export const say = (text: string, params: Loose = {}) => ({ text, params });

// The event (or its wiki part) for this person: the public pages' own.
export { eventFor } from '../event-public/common';

/** Signed in, or 401; a page's read (?back=<its address>) comes back there after logging in. */
export function signedIn(req: PReq): void {
  if (req.user) return;
  const back = typeof req.query.back === 'string' ? req.query.back : '';
  if (req.method === 'GET' && /^\/(?!\/)/.test(back) && back.length < 1000) req.session.returnTo = back;
  throw new HttpError(401, 'Log in first.');
}
