// The rounds page of photo events (/wlm/2026/bd/rounds): the rounds, closing or reopening one, pausing it,
// the later rounds' settings, and each round's votes and photos as CSV. The actions answer here and the page reads itself again.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { rounds as core } from '@zury/core';
import type { Loose } from '@zury/core';
import { i18n } from '@zury/shared';
import { HttpError } from '../../auth';
import { languageFor, dictionary } from '../shell';
import { orgEvent, eventWide } from './event-org-config';
import * as R from '../../lib/event-org/rounds';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });
const tr = (req: FastifyRequest) => { const code = languageFor(req); return i18n.translator(code, dictionary(code)); };

// Organizers of the whole event, and photo events only.
async function photoEvent(req: Req, reply: FastifyReply) {
  const c = await orgEvent(req, reply);
  eventWide(c, 'manageEvent');
  if (!core.PHOTO_TYPES.includes(c.contest.type)) throw new HttpError(404, 'Not Found');
  return { c, base: c.baseSettings || c.eventSettings };
}

export default async function orgRoundsRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/rounds', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { c, base } = await photoEvent(req as Req, reply);
    const settings = { ...base, currentRound: base.currentRound };
    const overview = await R.overview(c.contest, settings);
    const jury = await prisma.contestMembership.findMany({ where: { contestId: c.contest.id, role: 'jury', status: 'active' }, select: { user: { select: { id: true, username: true } } }, distinct: ['userId'] });
    const figures = await Promise.all(overview.rounds.map((_r, i) => (i + 1 <= overview.current && overview.counts[i].total ? R.stats(c.contest, settings, i + 1).catch(() => null) : null)));
    return {
      overview,
      figures,
      later: core.later(base),
      roundMeta: core.meta(base, overview.rounds.length),
      jury: jury.map((j) => j.user).sort((a, b) => a.username.localeCompare(b.username)),
      tz: c.contest.timezone,
    };
  });

  // The form sends parallel lists: name[], method[], requiredReviews[], advance[], top[], minScore[], scoreMin[], scoreMax[], due[].
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/rounds', async (req, reply) => {
    const { c, base } = await photoEvent(req as Req, reply);
    const b = req.body || {};
    const arr = (k: string): unknown[] => (Array.isArray(b[k]) ? b[k] : b[k] == null ? [] : [b[k]]);
    const names = arr('name');
    // remove[] holds the form positions of later rounds (0 = round 2). A round that has begun stays.
    const removed = new Set(arr('remove').map(Number).filter(Number.isInteger));
    const cur = core.current(c.contest, base);
    if ([...removed].some((i) => i + 2 <= cur)) return { ok: false, danger: say('A round that has begun cannot be removed.') };
    const list: Loose[] = names.map((name, i) => ({ name, method: arr('method')[i], requiredReviews: arr('requiredReviews')[i], advance: arr('advance')[i], top: arr('top')[i], minScore: arr('minScore')[i], scoreMin: arr('scoreMin')[i], scoreMax: arr('scoreMax')[i], due: arr('due')[i] }))
      .filter((_r, i) => !removed.has(i));
    // Per round (1 first), by the form's own positions: directions, jurors (jurors_<n>), paused as it was;
    // the removed rounds' rows go with them, so the others keep theirs.
    const old = core.meta(base, names.length + 1);
    const metaList: Loose[] = Array.from({ length: names.length + 1 }, (_x, i) => ({ note: String(b['note_' + (i + 1)] || ''), jurors: arr('jurors_' + (i + 1)), paused: (old[i] || {}).paused }))
      .filter((_m, i) => i === 0 || !removed.has(i - 1));
    if (b.add) {
      list.push({ name: '', method: list.length ? 'number' : 'stars', requiredReviews: 3, advance: 'top', top: 10 });
      metaList.push({ note: '', jurors: [], paused: false });
    }
    await R.save({ actorId: req.user!.id, contest: c.contest, list, round1Due: b.round1Due, metaList });
    return { ok: true, success: say('Rounds saved.') };
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/rounds/close', async (req, reply) => {
    const { c, base } = await photoEvent(req as Req, reply);
    try {
      const r = await R.close({ actorId: req.user!.id, contest: c.contest, settings: base });
      return { ok: true, success: say(tr(req)('Round {n} has begun: {count} entries went through.').replace('{n}', String(r.round)).replace('{count}', String(r.advanced))) };
    } catch (err) {
      if (!(err instanceof R.RoundError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/rounds/reopen', async (req, reply) => {
    const { c, base } = await photoEvent(req as Req, reply);
    try {
      const r = await R.reopen({ actorId: req.user!.id, contest: c.contest, settings: base });
      return { ok: true, success: say(tr(req)('Round {n} is open again.').replace('{n}', String(r.round))) };
    } catch (err) {
      if (!(err instanceof R.RoundError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/rounds/pause', async (req, reply) => {
    const { c, base } = await photoEvent(req as Req, reply);
    const r = await R.setPaused({ actorId: req.user!.id, contest: c.contest, settings: base, paused: String((req.body || {}).paused) === '1' });
    return { ok: true, success: say(r.paused ? 'Round {n} is paused.' : 'Round {n} goes on.', { n: r.round }) };
  });

  // A round's votes, and its photos with how they did, as CSV files.
  const csv = (reply: FastifyReply, name: string, head: string[], rows: Loose[]) => {
    reply.headers({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    return reply.send('﻿' + [head.join(','), ...rows.map((r) => head.map((k) => R.csvCell(r[k])).join(','))].join('\n'));
  };
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/rounds/votes.csv', async (req, reply) => {
    const { c, base } = await photoEvent(req as Req, reply);
    const n = Math.max(1, Number.parseInt(String(req.query.round), 10) || 1);
    return csv(reply, `round-${n}-votes.csv`, ['round', 'file', 'photographer', 'juror', 'decision', 'points', 'comment', 'at'], await R.votes(c.contest, base, n));
  });
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/rounds/photos.csv', async (req, reply) => {
    const { c, base } = await photoEvent(req as Req, reply);
    const n = Math.max(1, Number.parseInt(String(req.query.round), 10) || 1);
    return csv(reply, `round-${n}-photos.csv`, ['file', 'photographer', 'status', 'score', 'award', 'wentOn'], await R.entriesOf(c.contest, base, n));
  });
}
