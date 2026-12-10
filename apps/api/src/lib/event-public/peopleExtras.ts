// For an event's People page, the team's side only (lib/event-public/people.ts):
//   how each person came into the event, read from the history (AuditLog: membership.added / membership.joined,
//   details.source and details.via; nothing new is stored on the membership), and
//   organizers' private notes on a person: SiteSetting "pnote:<event id>:<user id>" = {"t","by","at"}; no schema
//   change, never sent to anyone without the event's manageParticipants or manageEvent.
import { prisma } from '@zury/db';
import type { Loose } from '@zury/core';

// The kinds shown, in the filter's order: [label, icon, colour].
export const SOURCES: Record<string, [string, string, string]> = {
  self: ['Joined themselves', 'user-check', 'green'],
  entry: ['Joined with an entry', 'file-plus', 'teal'],
  behalf: ['Entry submitted for them', 'user-share', 'cyan'],
  organizer: ['Added by an organizer', 'user-plus', 'blue'],
  import: ['Imported from a list', 'list', 'indigo'],
  hashtag: ['Came from the hashtag', 'hash', 'purple'],
  invited: ['Invited', 'mail', 'pink'],
  fountain: ['Fountain sync', 'droplet', 'azure'],
  feather: ['Feather sync', 'feather', 'azure'],
  unknown: ['Unknown', 'help', 'secondary'],
};

const parse = (s: string | null): Loose => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };

// One history row as a kind; '' when it says nothing.
function kindOf(row: { action: string; actorId: number | null; entityId: string | null; details: string | null }, mode: string): string {
  const d = parse(row.details);
  const src = String(d.source || '');
  if (src === 'invited') return 'invited';
  if (src === 'hashtag') return 'hashtag';
  if (src === 'fountain' || src === 'feather') return src;
  if (['list', 'onwiki', 'campaign', 'import'].includes(src)) return 'import';
  if (src === 'behalf') return 'behalf';
  if (row.action === 'membership.joined') return d.via ? 'entry' : 'self';
  // membership.added before the source was kept: by someone else is an organizer; by nobody is the hashtag
  // tracking in a hashtag event, else not known.
  if (row.actorId == null) return mode === 'hashtag' ? 'hashtag' : 'unknown';
  if (String(row.actorId) === row.entityId) return 'self';
  return 'organizer';
}

/** userId -> kind, for the people given; their participant role's story first, else their latest role's. */
export async function sourcesFor(contestId: number, people: { id: number; participant: boolean }[], mode: string): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!people.length) return out;
  const rows = await prisma.auditLog.findMany({
    where: { contestId, action: { in: ['membership.added', 'membership.joined'] }, entityType: 'User', entityId: { in: people.map((p) => String(p.id)) } },
    select: { action: true, actorId: true, entityId: true, details: true },
    orderBy: { id: 'asc' },
  });
  const part = new Map<string, string>();
  const any = new Map<string, string>();
  for (const r of rows) {
    const k = kindOf(r, mode);
    if (!k || !r.entityId) continue;
    any.set(r.entityId, k);
    const role = parse(r.details).role;
    if (r.action === 'membership.joined' || role === 'participant') part.set(r.entityId, k);
  }
  for (const p of people) out.set(p.id, (p.participant && part.get(String(p.id))) || any.get(String(p.id)) || 'unknown');
  return out;
}

// ---- Organizers' notes
export const NOTE_MAX = 1000;
const noteKey = (contestId: number, userId: number) => `pnote:${contestId}:${userId}`;
export interface Note { text: string; by: string; at: string }

export async function notesFor(contestId: number): Promise<Map<number, Note>> {
  const prefix = `pnote:${contestId}:`;
  const rows = await prisma.siteSetting.findMany({ where: { key: { startsWith: prefix } } });
  const out = new Map<number, Note>();
  for (const r of rows) {
    const v = parse(r.value);
    if (v.t) out.set(Number(r.key.slice(prefix.length)), { text: String(v.t), by: String(v.by || ''), at: String(v.at || r.updatedAt.toISOString()) });
  }
  return out;
}

/** Saves (or with empty text, deletes) the note; null when deleted. */
export async function setNote(contestId: number, userId: number, text: string, by: string): Promise<Note | null> {
  const key = noteKey(contestId, userId);
  const t = String(text || '').replace(/\r\n/g, '\n').trim().slice(0, NOTE_MAX);
  if (!t) { await prisma.siteSetting.deleteMany({ where: { key } }); return null; }
  const note = { text: t, by, at: new Date().toISOString() };
  const value = JSON.stringify({ t: note.text, by: note.by, at: note.at });
  await prisma.siteSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
  return note;
}
