// Bringing events in from Fountain or Feather into Zury, on its own or into a series or an edition: the services are
// lib/event-org/fountain.ts and feather.ts; what is new waits for approval unless its maker may approve it.
import type { FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import * as fountain from '../event-org/fountain';
import * as feather from '../event-org/feather';
import * as approvals from '../event-org/approvals';
import { EventWikiError } from '../event-org/wikis';
import { EventError } from '../event-org/events';
import { canApproveWiki } from '../admin/service';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Placement = { slug: string; edition: string | null; title: string } | null;

/** The services' own mistakes (shown to the person); anything else is a fault. */
export const isImportError = (e: unknown) => e instanceof fountain.FountainError || e instanceof feather.FeatherError || e instanceof EventWikiError || e instanceof EventError;

/** Holds the new events for approval; how many were held. */
async function holdNew(req: FastifyRequest, ids: number[]) {
  let held = 0;
  for (const id of ids) if (await approvals.hold(id, (w) => canApproveWiki(req, w))) held += 1;
  return held;
}

/**
 * One link or code: a Feather contest (or umbrella, into an edition) or a Fountain editathon becomes an event.
 * Answers what to say and where the new event is: { text, params, held, path, umbrella }.
 */
export async function importLink(req: FastifyRequest, { source, input, type, placement, kind = '' }: { source: 'fountain' | 'feather'; input: string; type: string; placement: Placement; kind?: string }) {
  const actorId = (req.user as Loose).id as number;
  if (source === 'feather') {
    const since = new Date();
    const r = await feather.importEvent({ actorId, input, type, trackOnly: false, placement, kind });
    const fresh = r.contest ? (r.existed ? [] : [r.contest.id as number]) : (await prisma.contest.findMany({ where: { createdById: actorId, createdAt: { gte: since }, deletedAt: null }, select: { id: true } })).map((x) => x.id);
    const held = await holdNew(req, fresh);
    const path = r.contest ? (await prisma.contest.findUnique({ where: { id: r.contest.id }, select: { path: true } }))?.path || null : null;
    if (r.umbrella) return { text: 'Imported {n} contests from Feather into the edition; entries are coming in.', params: { n: r.umbrella }, held, path, umbrella: true };
    return { text: r.existed ? 'This contest is already in Zury.' : 'Imported from Feather; entries are coming in.', params: {}, held, path, umbrella: false };
  }
  const { contest, existed } = await fountain.importEvent({ actorId, input, type, placement, trackOnly: false });
  const held = existed ? 0 : await holdNew(req, [contest.id]);
  const path = (await prisma.contest.findUnique({ where: { id: contest.id }, select: { path: true } }))?.path || null;
  return { text: existed ? 'This editathon is already in Zury.' : 'Imported from Fountain.', params: {}, held, path, umbrella: false };
}
