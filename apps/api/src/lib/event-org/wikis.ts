// The wikis taking part in an event: adding, requesting, approving, pausing, removing.
import { prisma } from '@zury/db';
import { audit } from '@zury/core';
import type { Loose } from '@zury/core';
import { uniqueCode, MergeError } from './merge';

export class EventWikiError extends Error {}

const LANGUAGE_FAMILIES = ['wiki', 'wiktionary', 'wikibooks', 'wikinews', 'wikiquote', 'wikisource', 'wikiversity', 'wikivoyage'];

/** An existing, open wiki of the catalogue (format only while the catalogue is still empty). */
export async function checkWiki(wiki: string): Promise<void> {
  if (!/^[a-z][a-z0-9_]*$/.test(wiki)) throw new EventWikiError('Choose an existing wiki.');
  const known = await prisma.wikiSite.count();
  if (!known) return;
  const site = await prisma.wikiSite.findUnique({ where: { dbname: wiki }, select: { closed: true, private: true } });
  if (!site || site.private) throw new EventWikiError('Choose an existing wiki.');
  if (site.closed) throw new EventWikiError('This wiki is closed.');
}

async function languageOf(dbname: string, tx: Loose): Promise<string | null> {
  const w = await tx.wikiSite.findUnique({ where: { dbname }, select: { family: true, lang: true } });
  if (!w) return null;
  return LANGUAGE_FAMILIES.includes(w.family) && w.lang ? w.lang : 'special';
}

/** Adds a wiki to the event (or asks for it: status pending, decided by the event's organizers). */
export async function addWiki({ actorId, contest, wiki, status = 'active', requestedById = null, client = prisma }: { actorId: number | null; contest: Loose; wiki: string; status?: string; requestedById?: number | null; client?: Loose }): Promise<Loose> {
  const run = async (tx: Loose) => {
    // An edition's event is one wiki's (/wam/2026/bn); another wiki is another event of the edition.
    if (contest.editionId && (await tx.contestWiki.count({ where: { contestId: contest.id } }))) {
      throw new EventWikiError('An event in an edition has one wiki. Add another wiki as a new event of the edition.');
    }
    if (await tx.contestWiki.findUnique({ where: { contestId_wiki: { contestId: contest.id, wiki } } })) {
      throw new EventWikiError(`${wiki} is already part of this event.`);
    }
    // An edition made without a wiki: the first one to join becomes its main wiki.
    if (contest.primaryWiki === 'metawiki' && !(await tx.contestWiki.count({ where: { contestId: contest.id } }))) {
      const lang = await languageOf(wiki, tx);
      await tx.contest.update({ where: { id: contest.id }, data: { primaryWiki: wiki, ...(lang && lang !== 'special' && { language: lang }) } });
    }
    let code: string;
    try { code = await uniqueCode(tx, contest.id, wiki); } catch (e) { if (e instanceof MergeError) throw new EventWikiError(e.message); throw e; }
    const row = await tx.contestWiki.create({ data: { contestId: contest.id, wiki, code, status, requestedById } });
    await audit.record({ actorId, contestId: contest.id, action: status === 'pending' ? 'eventWiki.requested' : 'eventWiki.added', entityType: 'ContestWiki', entityId: row.id, details: { wiki, code: row.code } }, tx as never);
    return row;
  };
  return client === prisma ? prisma.$transaction(run) : run(client);
}

export const MAX_AT_ONCE = 30;
export interface AddResult { wiki: string; ok: boolean; code?: string; error?: string }
class Rollback extends Error {}

/** The wikis asked for in one go ("a, b c" or a list): cleaned, each once, at most MAX_AT_ONCE. */
export function wikiList(raw: unknown): string[] {
  const parts = ([] as unknown[]).concat(raw ?? []).flatMap((x) => String(x).split(/[\s,;|]+/)).map((x) => x.trim().toLowerCase()).filter(Boolean);
  return [...new Set(parts)].slice(0, MAX_AT_ONCE);
}

/**
 * Adds several wikis, each on its own (one failing does not stop the others). With dry, nothing is kept:
 * the same steps run in a transaction that is then rolled back, so the codes shown are the ones that would be made.
 */
export async function addWikis({ actorId, contest, wikis, dry = false }: { actorId: number; contest: Loose; wikis: string[]; dry?: boolean }): Promise<AddResult[]> {
  const one = async (wiki: string, c: Loose = contest, client?: Loose): Promise<AddResult> => {
    try {
      await checkWiki(wiki);
      const row = await addWiki({ actorId, contest: c, wiki, ...(client && { client }) });
      return { wiki, ok: true, code: row.code };
    } catch (err) {
      if (err instanceof EventWikiError) return { wiki, ok: false, error: err.message };
      throw err;
    }
  };
  if (!dry) {
    const out: AddResult[] = [];
    for (const w of wikis) out.push(await one(w));
    return out;
  }
  const out: AddResult[] = [];
  try {
    await prisma.$transaction(async (tx) => {
      const c = { ...contest };
      for (const w of wikis) out.push(await one(w, c, tx));
      throw new Rollback();
    }, { timeout: 30000 });
  } catch (err) {
    if (!(err instanceof Rollback)) throw err;
  }
  return out;
}

const ACCEPTED = ['approved'];
const NOT_ACCEPTED = ['rejected', 'disqualified', 'invalid'];

/** What removing one wiki of the event would touch, changing nothing. */
export async function removalImpact({ contest, wikiId }: { contest: Loose; wikiId: number }): Promise<Loose> {
  const row = await prisma.contestWiki.findFirst({ where: { id: wikiId, contestId: contest.id } });
  if (!row) throw new EventWikiError('That wiki is not part of this event.');
  const others = await prisma.contestWiki.count({ where: { contestId: contest.id, status: { not: 'pending' }, id: { not: row.id } } });
  const [byStatus, subs, members] = await Promise.all([
    prisma.submission.groupBy({ by: ['status'], where: { contestId: contest.id, wiki: row.wiki, status: { not: 'withdrawn' } }, _count: { _all: true } }),
    prisma.submission.findMany({ where: { contestId: contest.id, wiki: row.wiki, status: { not: 'withdrawn' } }, select: { participantId: true }, distinct: ['participantId'] }),
    prisma.contestMembership.findMany({ where: { contestId: contest.id, wiki: row.wiki, status: { not: 'removed' } }, select: { userId: true, role: true } }),
  ]);
  const statuses: Record<string, number> = Object.fromEntries(byStatus.map((s) => [s.status, s._count._all]));
  const total = Object.values(statuses).reduce((a, b) => a + b, 0);
  const accepted = ACCEPTED.reduce((n, k) => n + (statuses[k] || 0), 0);
  const notAccepted = NOT_ACCEPTED.reduce((n, k) => n + (statuses[k] || 0), 0);
  const people = new Set<number>(subs.map((s) => s.participantId));
  const roles: Record<string, number> = {};
  for (const m of members) {
    if (m.role === 'participant') people.add(m.userId);
    else roles[m.role] = (roles[m.role] || 0) + 1;
  }
  return {
    wiki: row.wiki,
    code: row.code,
    status: row.status,
    entries: { total, accepted, pending: total - accepted - notAccepted, notAccepted, byStatus: statuses },
    participants: people.size,
    roles,
    blocked: row.status !== 'pending' && others === 0 ? 'An event needs at least one wiki.' : null,
  };
}

const DONE: Record<string, string> = { approve: 'approved', remove: 'removed', pause: 'paused', resume: 'resumed' };

/** approve (a request), pause, resume or remove one wiki of the event. */
export async function changeWiki({ actorId, contest, wikiId, action }: { actorId: number; contest: Loose; wikiId: number; action: string }): Promise<void> {
  if (!DONE[action]) throw new EventWikiError('Unknown action.');
  await prisma.$transaction(async (tx) => {
    const row = await tx.contestWiki.findFirst({ where: { id: wikiId, contestId: contest.id } });
    if (!row) throw new EventWikiError('That wiki is not part of this event.');
    if (action === 'approve') {
      if (row.status !== 'pending') throw new EventWikiError('Only requested wikis can be approved.');
      await tx.contestWiki.update({ where: { id: row.id }, data: { status: 'active' } });
      // The person who asked becomes that wiki's organizer.
      if (row.requestedById) {
        await tx.contestMembership.upsert({
          where: { contestId_userId_role_wiki: { contestId: contest.id, userId: row.requestedById, role: 'organizer', wiki: row.wiki } },
          update: { status: 'active' },
          create: { contestId: contest.id, userId: row.requestedById, role: 'organizer', wiki: row.wiki, assignedById: actorId },
        });
      }
    } else if (action === 'pause' || action === 'resume') {
      if (row.status === 'pending') throw new EventWikiError('Approve the request first.');
      await tx.contestWiki.update({ where: { id: row.id }, data: { status: action === 'pause' ? 'paused' : 'active' } });
    } else {
      const others = await tx.contestWiki.count({ where: { contestId: contest.id, status: { not: 'pending' }, id: { not: row.id } } });
      if (row.status !== 'pending' && others === 0) throw new EventWikiError('An event needs at least one wiki.');
      await tx.submission.updateMany({ where: { contestId: contest.id, wiki: row.wiki, status: { not: 'withdrawn' } }, data: { status: 'withdrawn' } });
      await tx.contestWiki.delete({ where: { id: row.id } });
      await tx.contestMembership.updateMany({ where: { contestId: contest.id, wiki: row.wiki }, data: { status: 'removed' } });
      if (contest.primaryWiki === row.wiki) {
        const next = await tx.contestWiki.findFirst({ where: { contestId: contest.id, status: { not: 'pending' } }, orderBy: { id: 'asc' } });
        if (next) await tx.contest.update({ where: { id: contest.id }, data: { primaryWiki: next.wiki } });
      }
    }
    await audit.record({ actorId, contestId: contest.id, action: `eventWiki.${DONE[action]}`, entityType: 'ContestWiki', entityId: row.id, details: { wiki: row.wiki, code: row.code } }, tx as never);
  });
}
