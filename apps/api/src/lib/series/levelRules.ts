// Settings a series or an edition gives the events below: locked, default or optional. The keys and how one event takes them are the event settings'
// (lib/event-org/inherit.ts); here a level sets or removes a rule and the events below are brought in line.
import { prisma } from '@zury/db';
import { audit, notification, time } from '@zury/core';
import { KEYS, InheritError, applyToEvent, readKey } from '../event-org/inherit';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Level = { seriesId?: number | null; editionId?: number | null };

export { KEYS, InheritError };
const MODES = ['locked', 'default', 'optional'];

/** A stored rule with its value read. */
export function ruleView(r: Loose) {
  let value: unknown = null;
  try { value = JSON.parse(r.value); } catch { value = r.value; }
  return { id: r.id, key: r.key, mode: r.mode, value };
}

const eventsBelow = (level: Level) => prisma.contest.findMany({
  where: { deletedAt: null, ...(level.editionId ? { editionId: level.editionId } : { OR: [{ seriesId: level.seriesId }, { editionOf: { seriesId: level.seriesId! } }] }) },
  select: { id: true, title: true, path: true },
  orderBy: { id: 'desc' },
});

/** The events below a level, for "take it from an event" (marks, rounds, rules). */
export async function eventsFor(level: Level) {
  return (await eventsBelow(level)).map((e) => ({ id: e.id, title: e.title }));
}

// One item of a list setting, or null when it is not one.
const ITEM: Record<string, (s: string) => unknown> = {
  ns: (s) => (/^\d{1,4}$/.test(s) ? Number(s) : null),
  tag: (s) => { const x = s.replace(/^#+/, ''); return /^[\p{L}\p{M}\p{N}_-]{2,50}$/u.test(x) ? x : null; },
  category: (s) => { const x = s.replace(/^Category:/i, '').trim(); return x && x.length <= 200 && !/[#<>[\]{}|]/.test(x) ? x : null; },
  prize: (s) => { const [place, ...rest] = s.split('|'); return rest.length ? { place: place.trim().slice(0, 60), prize: rest.join('|').trim().slice(0, 300) } : { place: '', prize: place.trim().slice(0, 300) }; },
};

async function readValue(key: string, raw: unknown, level: Level): Promise<unknown> {
  const def = KEYS[key];
  if (!def) throw new InheritError('Choose a setting.');
  const v = String(raw ?? '').trim();
  if (def.type === 'bool') return v === 'true' || v === 'on' || v === '1';
  if (def.type === 'enum') {
    if (!def.options.includes(v)) throw new InheritError('Choose one of the values offered.');
    return v;
  }
  if (def.type === 'date') {
    if (!v) return null;
    // 2026-02-30 and the like are refused (they would read as no date and clear the events').
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) || !time.zonedLocalToUtc(v.slice(0, 16), 'UTC')) throw new InheritError('Enter a valid date and time.');
    return v.slice(0, 16);
  }
  if (def.type === 'text') return v.slice(0, def.max || 1000);
  if (def.type === 'list') {
    const parts = v.split(def.item === 'prize' || def.item === 'category' ? /\r?\n/ : /[\s,]+/).map((x) => x.trim()).filter(Boolean);
    const items = parts.map(ITEM[def.item]);
    if (items.some((x) => x === null)) throw new InheritError('Some lines could not be read.');
    const list = def.item === 'prize' ? items : [...new Set(items)];
    if (list.length > (def.item === 'prize' ? 30 : 10)) throw new InheritError('Too many lines.');
    return list;
  }
  if (def.type === 'copy') {
    // The whole value (a list or a set of rules) taken from one event below.
    const id = Number(v);
    if (!(await eventsBelow(level)).some((e) => e.id === id)) throw new InheritError('Choose an event below.');
    const c = await prisma.contest.findUnique({ where: { id }, include: { settings: true } });
    if (!c || !c.settings) throw new InheritError('Choose an event below.');
    return readKey(key, { contest: c, settings: c.settings });
  }
  if (v === '' && def.optional) return null;
  const n = def.type === 'int' ? Number.parseInt(v, 10) : Number(v);
  if (!Number.isFinite(n) || n < def.min || n > def.max) throw new InheritError(`Enter a number from ${def.min} to ${def.max}.`);
  return n;
}

// The organizers of events that now have an update waiting are told once per change.
async function tellOrganizers(pending: Loose[], source: string) {
  const ids = [...new Set(pending.map((p) => p.contestId as number))];
  if (!ids.length) return;
  const [events, orgs] = await Promise.all([
    prisma.contest.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, path: true } }),
    prisma.contestMembership.findMany({ where: { contestId: { in: ids }, role: 'organizer', status: 'active' }, select: { contestId: true, userId: true } }),
  ]);
  for (const e of events) {
    const users = orgs.filter((o) => o.contestId === e.id).map((o) => o.userId);
    await notification.notify(users, { kind: 'settings.update', message: '{source} changed a setting of {event}. Take it or keep yours on the event’s settings.', params: { source, event: e.title }, link: e.path ? `${e.path}/config#inherited` : '', contestId: e.id }).catch(() => null);
  }
}

/** level: { seriesId } or { editionId }. */
export async function setRule({ actorId, level, key, value, mode }: { actorId: number; level: Level; key: string; value: unknown; mode: string }) {
  if (!KEYS[key]) throw new InheritError('Choose a setting.');
  if (!MODES.includes(mode)) throw new InheritError('Choose how it applies.');
  if (!!level.seriesId === !!level.editionId) throw new InheritError('Choose the series or one of its editions.');
  if (KEYS[key].editionOnly && level.seriesId) throw new InheritError('Dates can be set on an edition only.');
  const v = await readValue(key, value, level);
  const where = { key, seriesId: level.seriesId || null, editionId: level.editionId || null };
  const old = await prisma.levelSetting.findFirst({ where });
  const data = { value: JSON.stringify(v), mode, updatedById: actorId };
  if (old) await prisma.levelSetting.update({ where: { id: old.id }, data });
  else await prisma.levelSetting.create({ data: { ...where, ...data } });
  // A new or newly locked rule reaches events that had no say yet; for a changed default only events still
  // following it move, and of those only events not yet under way: the others get it as an update to take or refuse.
  // Events with their own value keep it.
  const events = await eventsBelow(level);
  let changed = 0;
  const pending: Loose[] = [];
  for (const { id } of events) if ((await applyToEvent(id, { actorId, adopt: !old || old.mode === 'optional' ? [key] : false, pendingOut: pending })).length) changed += 1;
  const fresh = pending.filter((p) => p.key === key);
  if (fresh.length && !(old && old.value === data.value && old.mode === mode)) {
    const lv = level.seriesId ? await prisma.eventSeries.findUnique({ where: { id: level.seriesId }, select: { title: true } }) : await prisma.edition.findUnique({ where: { id: level.editionId! }, select: { title: true } });
    await tellOrganizers(fresh, lv?.title || '');
  }
  await audit.record({
    actorId, action: 'levelSetting.set', entityType: level.seriesId ? 'EventSeries' : 'Edition', entityId: (level.seriesId || level.editionId)!,
    details: { key, from: old ? { value: JSON.parse(old.value), mode: old.mode } : null, to: { value: v, mode }, eventsChanged: changed, eventsOffered: fresh.length },
  });
  return { changed, events: events.length, offered: fresh.length };
}

export async function removeRule({ actorId, id, seriesId, editionIds }: { actorId: number; id: number; seriesId: number; editionIds: number[] }) {
  const row = await prisma.levelSetting.findFirst({ where: { id, OR: [{ seriesId }, { editionId: { in: editionIds } }] } });
  if (!row) throw new InheritError('That setting is not on this series.');
  await prisma.levelSetting.delete({ where: { id: row.id } });
  const level = row.seriesId ? { seriesId: row.seriesId } : { editionId: row.editionId };
  for (const { id: cid } of await eventsBelow(level)) await applyToEvent(cid, { actorId });
  await audit.record({ actorId, action: 'levelSetting.removed', entityType: row.seriesId ? 'EventSeries' : 'Edition', entityId: (row.seriesId || row.editionId)!, details: { key: row.key, from: { value: JSON.parse(row.value), mode: row.mode } } });
}
