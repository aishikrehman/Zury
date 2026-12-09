// Settings a series or an edition gives the events below: locked, default or optional. The keys and how one event takes them are the event settings'
// (lib/event-org/inherit.ts); here a level sets or removes a rule and the events below are brought in line.
import { prisma } from '@zury/db';
import { audit } from '@zury/core';
import { KEYS, InheritError, applyToEvent } from '../event-org/inherit';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export { KEYS, InheritError };
const MODES = ['locked', 'default', 'optional'];

/** A stored rule with its value read. */
export function ruleView(r: Loose) {
  let value: unknown = null;
  try { value = JSON.parse(r.value); } catch { value = r.value; }
  return { id: r.id, key: r.key, mode: r.mode, value };
}

function readValue(key: string, raw: unknown): unknown {
  const def = KEYS[key];
  if (!def) throw new InheritError('Choose a setting.');
  const v = String(raw ?? '').trim();
  if (def.type === 'bool') return v === 'true' || v === 'on' || v === '1';
  if (def.type === 'enum') {
    if (!def.options.includes(v)) throw new InheritError('Choose one of the values offered.');
    return v;
  }
  if (v === '' && def.optional) return null;
  const n = def.type === 'int' ? Number.parseInt(v, 10) : Number(v);
  if (!Number.isFinite(n) || n < def.min || n > def.max) throw new InheritError(`Enter a number from ${def.min} to ${def.max}.`);
  return n;
}

const eventsBelow = (level: { seriesId?: number | null; editionId?: number | null }) => prisma.contest.findMany({
  where: { deletedAt: null, ...(level.editionId ? { editionId: level.editionId } : { OR: [{ seriesId: level.seriesId }, { editionOf: { seriesId: level.seriesId! } }] }) },
  select: { id: true },
});

/** level: { seriesId } or { editionId }. */
export async function setRule({ actorId, level, key, value, mode }: { actorId: number; level: { seriesId?: number | null; editionId?: number | null }; key: string; value: unknown; mode: string }) {
  if (!KEYS[key]) throw new InheritError('Choose a setting.');
  if (!MODES.includes(mode)) throw new InheritError('Choose how it applies.');
  if (!!level.seriesId === !!level.editionId) throw new InheritError('Choose the series or one of its editions.');
  const v = readValue(key, value);
  const where = { key, seriesId: level.seriesId || null, editionId: level.editionId || null };
  const old = await prisma.levelSetting.findFirst({ where });
  const data = { value: JSON.stringify(v), mode, updatedById: actorId };
  if (old) await prisma.levelSetting.update({ where: { id: old.id }, data });
  else await prisma.levelSetting.create({ data: { ...where, ...data } });
  // A new or newly locked rule reaches events that had no say yet; for a changed default only events still
  // following it move. Events with their own value keep it.
  const events = await eventsBelow(level);
  let changed = 0;
  for (const { id } of events) if ((await applyToEvent(id, { actorId, adopt: !old || old.mode === 'optional' })).length) changed += 1;
  await audit.record({
    actorId, action: 'levelSetting.set', entityType: level.seriesId ? 'EventSeries' : 'Edition', entityId: (level.seriesId || level.editionId)!,
    details: { key, from: old ? { value: JSON.parse(old.value), mode: old.mode } : null, to: { value: v, mode }, eventsChanged: changed },
  });
  return { changed, events: events.length };
}

export async function removeRule({ actorId, id, seriesId, editionIds }: { actorId: number; id: number; seriesId: number; editionIds: number[] }) {
  const row = await prisma.levelSetting.findFirst({ where: { id, OR: [{ seriesId }, { editionId: { in: editionIds } }] } });
  if (!row) throw new InheritError('That setting is not on this series.');
  await prisma.levelSetting.delete({ where: { id: row.id } });
  const level = row.seriesId ? { seriesId: row.seriesId } : { editionId: row.editionId };
  for (const { id: cid } of await eventsBelow(level)) await applyToEvent(cid, { actorId });
  await audit.record({ actorId, action: 'levelSetting.removed', entityType: row.seriesId ? 'EventSeries' : 'Edition', entityId: (row.seriesId || row.editionId)!, details: { key: row.key, from: { value: JSON.parse(row.value), mode: row.mode } } });
}
