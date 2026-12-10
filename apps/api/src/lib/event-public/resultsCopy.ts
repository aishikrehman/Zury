// The published results, kept: when an organizer publishes an event's results (by hand: the event's "results" rule is
// not "always"), what the results page showed at that moment is saved as a numbered copy, for the whole event and for
// each of its wikis. The public then sees that copy, not the live ranking, so a later review or word recount does not
// quietly change what was announced. Organizers (and reviewers) keep seeing the live ranking, with what changed since.
//
// Kept in SiteSetting, no table of its own:
//   results:c<id>          → { versions: [{ v, at, publishedAt, by, byName, rows, chunks }] }   (the list; written last)
//   results:c<id>:v<n>:<i> → the copy's JSON, in pieces of 60,000 ASCII characters (a TEXT column holds 65,535 bytes)
// A copy counts only while its publishedAt is the event's resultsPublishedAt: an event published before copies were
// kept, or published again without a copy, shows live results (nothing is frozen that was not actually announced).
// Hiding the results again keeps every copy. Copies never change once written.
import { prisma } from '@zury/db';
import { eventContext } from '@zury/core';
import type { Subject } from '@zury/core';
import { byId, type EventContext } from '../../event';
import { resultsModel } from './results';
import type { Board, Row } from './leaderboard';
import { json, type Loose } from './common';

const PIECE = 60000;
const listKey = (contestId: number) => `results:c${contestId}`;
const pieceKey = (contestId: number, v: number, i: number) => `results:c${contestId}:v${v}:${i}`;

export interface CopyInfo { v: number; at: string; publishedAt: string; by: number; byName: string; rows: number; chunks: number }

/** The event's saved copies, oldest first. */
export async function versions(contestId: number): Promise<CopyInfo[]> {
  const row = await prisma.siteSetting.findUnique({ where: { key: listKey(contestId) } }).catch(() => null);
  const list = json(row && row.value).versions;
  return Array.isArray(list) ? (list as CopyInfo[]) : [];
}

const sameTime = (a: unknown, b: unknown) => !!a && !!b && new Date(a as string).getTime() === new Date(b as string).getTime();
/** The copy of the publishing in force (the event's resultsPublishedAt), if one was saved. */
export function currentOf(list: CopyInfo[], publishedAt: unknown): CopyInfo | null {
  if (!publishedAt) return null;
  for (let i = list.length - 1; i >= 0; i--) if (sameTime(list[i].publishedAt, publishedAt)) return list[i];
  return null;
}

// Copies don't change: the last few read are kept in memory.
const cache = new Map<string, Loose>();
export async function load(contestId: number, v: number): Promise<Loose | null> {
  const k = `${contestId}:${v}`;
  if (cache.has(k)) return cache.get(k)!;
  const info = (await versions(contestId)).find((x) => x.v === v);
  if (!info) return null;
  const keys = Array.from({ length: info.chunks }, (_, i) => pieceKey(contestId, v, i));
  const rows = await prisma.siteSetting.findMany({ where: { key: { in: keys } } });
  if (rows.length !== keys.length) return null;
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  let data: Loose | null = null;
  try { data = JSON.parse(keys.map((key) => byKey.get(key) || '').join('')); } catch { data = null; }
  if (!data) return null;
  cache.set(k, data);
  if (cache.size > 30) cache.delete(cache.keys().next().value as string);
  return data;
}

// What one results page (the event's, or one wiki's) showed: the ranking and the winning photos, nothing set by hand.
function pickScope(m: Loose, wiki: string | null): Loose {
  const clean = (w: Loose) => { const { hand, ...rest } = w; void hand; return rest; };
  return {
    wiki,
    byWords: !!m.byWords,
    withWordsBy: !!m.withWordsBy,
    rows: (m.rows as Loose[]).map((r) => ({ rank: r.rank, username: r.username, submitted: r.submitted, entries: r.entries, points: r.points, words: r.words, wordsBy: r.wordsBy || null })),
    winners: m.winners ? { round: m.winners.round ?? null, overall: (m.winners.overall as Loose[]).map(clean), awards: (m.winners.awards as Loose[]).map((a) => ({ name: a.name, items: (a.items as Loose[]).map(clean) })) } : null,
  };
}

/**
 * Saves what the results pages show now as the next copy (called just after the results are published). Built on
 * the results page's own model, seen by the person publishing, so it is exactly what the page shows. null when the
 * event has no publishing by hand, or nothing to show.
 */
export async function save({ subject, contestId, actorId }: { subject: Subject; contestId: number; actorId: number }): Promise<CopyInfo | null> {
  const built = await build({ subject, contestId });
  if (!built) return null;
  const { c, scopes } = built;
  const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { username: true } });
  const list = await versions(contestId);
  const v = (list.length ? Math.max(...list.map((x) => x.v)) : 0) + 1;
  const at = new Date().toISOString();
  const publishedAt = new Date(c.contest.resultsPublishedAt).toISOString();
  const data = { v, at, publishedAt, by: actorId, byName: actor ? actor.username : '', title: c.contest.title, mode: eventContext.resultsMode(c.settings), prizes: json(c.settings.extras).prizes || [], scopes };
  const pieces = encode(data);
  for (let i = 0; i < pieces.length; i++) {
    const key = pieceKey(contestId, v, i);
    await prisma.siteSetting.upsert({ where: { key }, update: { value: pieces[i] }, create: { key, value: pieces[i] } });
  }
  const info: CopyInfo = { v, at, publishedAt, by: actorId, byName: data.byName, rows: scopes[''].rows.length, chunks: pieces.length };
  const value = JSON.stringify({ versions: [...list, info] });
  await prisma.siteSetting.upsert({ where: { key: listKey(contestId) }, update: { value }, create: { key: listKey(contestId), value } });
  return info;
}

/** A copy's JSON in pieces: non-ASCII written as \u escapes, so each piece is as many bytes as characters. */
export function encode(data: Loose): string[] {
  const text = JSON.stringify(data).replace(/[\u007f-\uffff]/g, (ch) => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
  const pieces: string[] = [];
  for (let i = 0; i < text.length; i += PIECE) pieces.push(text.slice(i, i + PIECE));
  return pieces;
}

/** What the results pages show now (the event's and each wiki's), as a copy's scopes; nothing written. */
export async function build({ subject, contestId }: { subject: Subject; contestId: number }): Promise<{ c: EventContext; scopes: Record<string, Loose> } | null> {
  const c = await byId(subject, contestId, null);
  if (!c || !c.contest.resultsPublishedAt || eventContext.resultsMode(c.settings) === 'always') return null;
  const scopes: Record<string, Loose> = {};
  const take = async (cc: EventContext, code: string) => {
    const m = await resultsModel(cc);
    if (!m.waiting && m.showRanking) scopes[code] = pickScope(m, cc.wikiScope ? cc.wikiScope.wiki : null);
  };
  await take(c, '');
  if (!scopes['']) return null;
  if (c.eventWikis.length > 1) {
    for (const w of c.eventWikis) {
      const cw = await byId(subject, contestId, w.code).catch(() => null);
      if (cw) await take(cw, w.code).catch(() => null);
    }
  }
  // Who each row is (the page itself shows only names).
  const names = [...new Set(Object.values(scopes).flatMap((s) => (s.rows as Loose[]).map((r) => r.username)).filter(Boolean))];
  const users = names.length ? await prisma.user.findMany({ where: { username: { in: names } }, select: { id: true, username: true } }) : [];
  const idOf = new Map(users.map((u) => [u.username, u.id]));
  for (const s of Object.values(scopes)) for (const r of s.rows as Loose[]) r.participantId = idOf.get(r.username) ?? null;
  return { c, scopes };
}
/** The scope of one copy for a results page: the event's ('') or a wiki's code; by wiki (dbname) for the exports. */
function scopeOf(data: Loose, by: { code?: string | null; wiki?: string | null }): Loose | null {
  const scopes: Record<string, Loose> = data.scopes || {};
  if (by.wiki) return Object.values(scopes).find((s) => s.wiki === by.wiki) || null;
  return scopes[by.code || ''] || null;
}

/** The copy in force for an event, if its results are published by hand and a copy was saved then. */
async function inForce(contest: Loose, settings: Loose | null): Promise<{ info: CopyInfo; data: Loose } | null> {
  let publishedAt = contest.resultsPublishedAt;
  if (publishedAt === undefined) publishedAt = (await prisma.contest.findUnique({ where: { id: contest.id }, select: { resultsPublishedAt: true } }))?.resultsPublishedAt;
  if (!publishedAt) return null;
  if (settings && eventContext.resultsMode(settings) === 'always') return null;
  const info = currentOf(await versions(contest.id), publishedAt);
  if (!info) return null;
  const data = await load(contest.id, info.v);
  return data ? { info, data } : null;
}

/**
 * The published ranking in the leaderboard's own shape, for the downloads, reports, certificates and one's own place:
 * null when there is no copy in force (then the live leaderboard is the results).
 */
export async function publishedBoard(contest: Loose, settings: Loose | null, wiki?: string | null): Promise<Board | null> {
  const got = await inForce(contest, settings).catch(() => null);
  const s = got && scopeOf(got.data, { wiki: wiki || null });
  if (!s) return null;
  const board = (s.rows as Loose[]).map((r): Row => ({ participantId: r.participantId ?? 0, submitted: r.submitted, entries: r.entries, points: r.points, words: r.words, username: r.username, rank: r.rank })) as Board;
  board.byWords = !!s.byWords;
  return board;
}

// What changed between the copy and the live ranking, for the organizers.
const LIMIT = 30;
export function diffOf(live: Loose, s: Loose): Loose {
  const scoreOf = (r: Loose, byWords: boolean) => (byWords ? r.words : r.points);
  const old = new Map((s.rows as Loose[]).filter((r) => r.username).map((r) => [r.username, r]));
  const now = new Map((live.rows as Loose[]).filter((r) => r.username).map((r) => [r.username, r]));
  const moved: Loose[] = []; const scores: Loose[] = []; const added: Loose[] = []; const removed: Loose[] = [];
  for (const r of live.rows as Loose[]) {
    if (!r.username) continue;
    const o = old.get(r.username);
    if (!o) { added.push({ name: r.username, rank: r.rank }); continue; }
    if (o.rank !== r.rank) moved.push({ name: r.username, from: o.rank, to: r.rank });
    const a = scoreOf(o, !!s.byWords); const b = scoreOf(r, !!live.byWords);
    if (a !== b || o.entries !== r.entries) scores.push({ name: r.username, from: a, to: b, entriesFrom: o.entries, entriesTo: r.entries });
  }
  for (const o of s.rows as Loose[]) if (o.username && !now.has(o.username)) removed.push({ name: o.username, rank: o.rank });
  // The winning photos: by entry.
  const photos: Loose[] = [];
  if (s.winners || live.winners) {
    const all = (w: Loose | null) => new Map<string, Loose>(w ?[...(w.overall as Loose[]).map((x) => ['', x] as const), ...(w.awards as Loose[]).flatMap((a) => (a.items as Loose[]).map((x) => [a.name, x] as const))].map(([g, x]) => [`${g}|${x.id}`, { ...x, group: g }]) : []);
    const before = all(s.winners); const after = all(live.winners);
    for (const [k, x] of after) { const o = before.get(k); if (!o) photos.push({ title: x.title, group: x.group, from: null, to: x.rank }); else if (o.rank !== x.rank || o.score !== x.score) photos.push({ title: x.title, group: x.group, from: o.rank, to: x.rank, scoreFrom: o.score, scoreTo: x.score }); }
    for (const [k, o] of before) if (!after.has(k)) photos.push({ title: o.title, group: o.group, from: o.rank, to: null });
  }
  const basis = !!s.byWords !== !!live.byWords;
  const count = moved.length + scores.length + added.length + removed.length + photos.length + (basis ? 1 : 0);
  return { count, basis, byWords: !!live.byWords, moved: moved.slice(0, LIMIT), scores: scores.slice(0, LIMIT), added: added.slice(0, LIMIT), removed: removed.slice(0, LIMIT), photos: photos.slice(0, LIMIT), more: Math.max(0, moved.length - LIMIT) + Math.max(0, scores.length - LIMIT) + Math.max(0, added.length - LIMIT) + Math.max(0, removed.length - LIMIT) + Math.max(0, photos.length - LIMIT) };
}

const insiderOf = (c: EventContext) => ['reviewEvent', 'manageEvent', 'publishResults'].some((p) => c.permissions.has(p));

/**
 * The results page: the live model, but once the results are published with a copy the public sees the copy;
 * organizers and reviewers see the live ranking, the copy's details and what changed since (copy).
 */
export async function resultsView(c: EventContext): Promise<Loose> {
  const live = await resultsModel(c);
  if (live.waiting || !live.showRanking || !c.contest.resultsPublishedAt || eventContext.resultsMode(c.settings) === 'always') return live;
  const list = await versions(c.contest.id);
  const info = currentOf(list, c.contest.resultsPublishedAt);
  const data = info ? await load(c.contest.id, info.v) : null;
  const s = data ? scopeOf(data, { code: c.wikiScope ? c.wikiScope.code : '' }) : null;
  if (!insiderOf(c)) {
    if (!info || !s) return live;
    const named = (x: string) => (live.showNames ? x : '');
    const winners = s.winners ? { round: s.winners.round, overall: (s.winners.overall as Loose[]).map((w) => ({ ...w, by: named(w.by) })), awards: (s.winners.awards as Loose[]).map((a) => ({ name: a.name, items: (a.items as Loose[]).map((w) => ({ ...w, by: named(w.by) })) })) } : null;
    return {
      ...live,
      rows: (s.rows as Loose[]).map((r) => ({ rank: r.rank, username: named(r.username), submitted: r.submitted, entries: r.entries, points: r.points, words: r.words, wordsBy: r.wordsBy || null, hand: 0 })),
      byWords: s.byWords,
      withWordsBy: s.withWordsBy,
      winners,
      published: info.publishedAt,
      copy: { v: info.v },
    };
  }
  return {
    ...live,
    copy: {
      v: info && s ? info.v : null,
      at: info ? info.at : null,
      byName: info ? info.byName : '',
      saved: !!(info && s),
      canPublish: c.permissions.has('publishResults') && !c.wikiScope,
      versions: list.map((x) => ({ v: x.v, at: x.at, byName: x.byName, current: !!info && x.v === info.v })).reverse(),
      diff: s ? diffOf(live, s) : null,
    },
  };
}

/** One saved copy, as its results page showed it (organizers and reviewers only). */
export async function copyFor(c: EventContext, v: number): Promise<Loose | null> {
  if (!insiderOf(c)) return null;
  const data = await load(c.contest.id, v);
  const s = data ? scopeOf(data, { code: c.wikiScope ? c.wikiScope.code : '' }) : null;
  if (!data || !s) return null;
  return { v: data.v, at: data.at, publishedAt: data.publishedAt, byName: data.byName, byWords: s.byWords, withWordsBy: s.withWordsBy, rows: (s.rows as Loose[]).map(({ participantId, ...r }) => { void participantId; return r; }), winners: s.winners };
}
