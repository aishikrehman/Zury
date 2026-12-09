// Moving an event to another parent (a series, an edition, or none: standalone), or copying it into one as a
// draft.
// Who may do it is checked by the caller; these keep the data right. Old addresses are not redirected.
import { prisma } from '@zury/db';
import { audit } from '@zury/core';
import type { Loose } from '@zury/core';
import { defaultCode, slugFree, syncPath, seriesType } from './events';
import { applyToEvent } from './inherit';
import { defaultSettings } from './form';

export class StructureError extends Error {}

type Parent = { seriesId: number | null; editionId: number | null };
export type Target = { seriesId?: number | null; editionId?: number | null };

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const rec = (entry: Loose, tx?: Loose) => audit.record(entry as never, tx as never);

/** target: { seriesId } | { editionId } | {} (no parent). */
export function parentOf(target: Target): Parent {
  if (target.editionId) return { seriesId: null, editionId: Number(target.editionId) };
  if (target.seriesId) return { seriesId: Number(target.seriesId), editionId: null };
  return { seriesId: null, editionId: null };
}

/** The settings page's "s:12" / "e:34" / "none". */
export function targetOf(value: unknown): Target | null {
  const v = String(value || '');
  if (v === 'none' || v === '') return {};
  const m = v.match(/^(s|e):(\d{1,9})$/);
  if (!m) return null;
  return m[1] === 'e' ? { editionId: Number(m[2]) } : { seriesId: Number(m[2]) };
}

async function freeName(tx: Loose, wanted: string, parent: Parent, excludeId: number | null, type: string | null = null): Promise<string> {
  // A series holds one type of event.
  const seriesId = parent.seriesId || (parent.editionId && (await tx.edition.findUnique({ where: { id: parent.editionId }, select: { seriesId: true } }))?.seriesId);
  if (seriesId && type) {
    const theirs = await seriesType(seriesId, { excludeId }, tx);
    if (theirs && theirs !== type) throw new StructureError('The events of this series are of another type.');
  }
  if (!SLUG.test(wanted)) throw new StructureError('Use lowercase letters, numbers and hyphens for the name.');
  if (await slugFree(wanted, parent, { excludeId }, tx)) return wanted;
  for (let i = 2; i < 100; i += 1) {
    const c = `${wanted.slice(0, 76)}-${i}`;
    if (await slugFree(c, parent, { excludeId }, tx)) return c;
  }
  throw new StructureError('Could not find a free name there; choose one.');
}

// An event under an edition is named by its wiki's code; one event per wiki there.
async function editionName(tx: Loose, ev: Loose, parent: Parent, excludeId: number | null): Promise<string> {
  const code = await defaultCode(ev.primaryWiki, tx);
  const got = await freeName(tx, code, parent, excludeId, ev.type);
  if (got !== code) throw new StructureError(`That edition already has an event for ${code}.`);
  return code;
}

/** Moves the event (or detaches it, with an empty target); keeps its name when free under the new parent. */
export async function moveEvent({ actorId, contest, target, slug = '' }: { actorId: number | null; contest: Loose; target: Target; slug?: string }): Promise<Loose> {
  const parent = parentOf(target);
  if (parent.seriesId === (contest.seriesId ?? null) && parent.editionId === (contest.editionId ?? null)) throw new StructureError('The event is already there.');
  return prisma.$transaction(async (tx) => {
    // Out of an edition its name was the wiki's code; elsewhere it is named from its title.
    const fromTitle = () => String(contest.title || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || contest.slug;
    const wanted = slug || (contest.editionId ? fromTitle() : contest.slug);
    const name = parent.editionId ? await editionName(tx, contest, parent, contest.id) : await freeName(tx, wanted, parent, contest.id, contest.type);
    await tx.contest.update({ where: { id: contest.id }, data: { ...parent, slug: name } });
    await syncPath(contest.id, tx);
    // Under a new parent it takes that parent's locks, and defaults where it had no value of its own.
    await applyToEvent(contest.id, { actorId, adopt: true }, tx as never);
    const moved = await tx.contest.findUnique({ where: { id: contest.id } });
    await rec({ actorId, contestId: contest.id, action: parent.seriesId || parent.editionId ? 'contest.moved' : 'contest.detached', entityType: 'Contest', entityId: contest.id, details: { from: contest.path, to: moved!.path } }, tx);
    return moved!;
  }, { timeout: 20000 });
}

/** The event copied as a draft under the target: settings, wikis, organizers and reviewers. */
export async function copyEvent({ actorId, contest, target, slug = '' }: { actorId: number; contest: Loose; target: Target; slug?: string }): Promise<Loose> {
  const ev = await prisma.contest.findUnique({ where: { id: contest.id }, include: { settings: true, wikis: true, memberships: true } });
  if (!ev) throw new StructureError('No such event.');
  const parent = parentOf(target);
  return prisma.$transaction(async (tx) => {
    /* eslint-disable @typescript-eslint/no-unused-vars */
    const { id, path, createdAt, updatedAt, status, statusMode, resultsPublishedAt, mergedIntoId, mergedWikiCode, settings, wikis, memberships, editionId, seriesId, deletedAt, deletedById, slug: oldSlug, ...rest } = ev as Loose;
    const { id: _sid, contestId: _cid, trackedAt: _t, updatedAt: _u, eligibleTitles: _e, ...copySettings } = (settings || {}) as Loose;
    /* eslint-enable @typescript-eslint/no-unused-vars */
    const name = parent.editionId ? await editionName(tx, ev, parent, null) : await freeName(tx, slug || oldSlug, parent, null, ev.type);
    const people = new Map<string, Loose>([[`${actorId}:organizer:`, { userId: actorId, role: 'organizer', wiki: '' }]]);
    for (const m of (memberships || []) as Loose[]) if (['organizer', 'jury'].includes(m.role) && m.status === 'active') people.set(`${m.userId}:${m.role}:${m.wiki}`, { userId: m.userId, role: m.role, wiki: m.wiki });
    const created = await tx.contest.create({
      data: {
        ...rest,
        ...parent,
        slug: name,
        status: 'draft',
        statusMode: 'auto',
        createdById: actorId,
        settings: { create: Object.keys(copySettings).length ? copySettings : defaultSettings(ev.type) },
        wikis: { create: ((wikis || []) as Loose[]).map((w) => ({ wiki: w.wiki, code: w.code, status: w.status === 'pending' ? 'pending' : 'active', overrides: w.overrides })) },
        memberships: { create: [...people.values()].map((m) => ({ ...m, assignedById: actorId })) },
      } as never,
    });
    await syncPath(created.id, tx);
    await applyToEvent(created.id, { actorId }, tx as never);
    await rec({ actorId, contestId: created.id, action: 'contest.created', entityType: 'Contest', entityId: created.id, details: { title: created.title, from: ev.path } }, tx);
    return (await tx.contest.findUnique({ where: { id: created.id } }))!;
  }, { timeout: 30000 });
}
