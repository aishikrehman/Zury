import type { FastifyRequest } from 'fastify';
import { HttpError } from '../../auth';

export type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type PReq = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;

export const notFound = (what = 'Event Not Found') => new HttpError(404, what);
export const say = (text: string, params: Loose = {}) => ({ text, params });

export { eventFor } from '../event-public/common';

export function signedIn(req: PReq): void {
  if (req.user) return;
  const back = typeof req.query.back === 'string' ? req.query.back : '';
  if (req.method === 'GET' && /^\/(?!\/)/.test(back) && back.length < 1000) req.session.returnTo = back;
  throw new HttpError(401, 'Log in first.');
}
