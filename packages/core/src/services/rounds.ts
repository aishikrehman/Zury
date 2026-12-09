// Photo events judged in rounds. Round 1 uses the event's review settings; the later rounds are
// listed in settings.rounds, each with one marking type. Closing a round moves the entries that
// go through into the next one, with their reviews of the closed round kept in RoundReview.
// Writing events never have rounds: everything here is a no-op for them.
import type { Loose } from '../types';

const PHOTO_TYPES = ['photo', 'photowalk'];
// rank: each juror puts all the round's photos in order (best first); points by place (Borda).
const METHODS = ['yesno', 'stars', 'number', 'rank'];
const day = (v: unknown): string | null => { const d = v ? new Date(v as string) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null; };
const ADVANCE = ['accepted', 'top', 'score'];

const num = (v: unknown, d: number | null = null): number => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Number(v)) as number;

export interface RoundDef { name: string; method: string; requiredReviews: number; scoreMin: number | null; scoreMax: number | null; advance: string; top: number; minScore: number; due: string | null }
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function cleanRound(r: Loose, i?: number): RoundDef {
  const method = METHODS.includes(r && r.method) ? r.method : 'stars';
  const advance = ADVANCE.includes(r && r.advance) ? r.advance : 'top';
  return {
    name: String((r && r.name) || '').trim().slice(0, 80) ,
    method,
    requiredReviews: Math.max(1, Math.min(20, Math.round(num(r && r.requiredReviews, 1)))),
    scoreMin: method === 'number' ? num(r && r.scoreMin, 0) : null,
    scoreMax: method === 'number' ? num(r && r.scoreMax, 10) : null,
    advance,
    top: Math.max(1, Math.round(num(r && r.top, 10))),
    minScore: num(r && r.minScore, 0),
    due: day(r && r.due),
  };
}

// Per-round extras (round 1 first): directions for the jury, paused, and the round's own jurors.
function meta(settings: Loose | null, count?: number): { note: string; paused: boolean; jurors: number[] }[] {
  let list: Loose[] = [];
  try { list = JSON.parse((settings && settings.roundMeta) || '[]'); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  const n = count || Math.max(list.length, 1);
  return Array.from({ length: n }, (_, i) => {
    const m = list[i] || {};
    return { note: String(m.note || '').slice(0, 2000), paused: !!m.paused, jurors: Array.isArray(m.jurors) ? m.jurors.map(Number).filter(Number.isInteger) : [] };
  });
}

// The later rounds (2, 3, …) as saved.
function later(settings: Loose | null): RoundDef[] {
  try {
    const list = JSON.parse((settings && settings.rounds) || '[]');
    return Array.isArray(list) ? list.map(cleanRound) : [];
  } catch {
    return [];
  }
}

const enabled = (contest: Loose | null, settings: Loose | null): boolean => !!contest && PHOTO_TYPES.includes(contest.type) && later(settings).length > 0;

// Every round, the first one read from the event's own review settings.
function all(contest: Loose, settings: Loose) {
  const first = {
    name: '',
    method: ['stars', 'number'].includes(settings.reviewMethod) ? settings.reviewMethod : 'yesno',
    requiredReviews: Math.max(1, settings.requiredReviews || 1),
    scoreMin: settings.scoreMin,
    scoreMax: settings.scoreMax,
    due: day(settings.round1Due),
  };
  return [first, ...later(settings)];
}

function current(contest: Loose, settings: Loose): number {
  if (!enabled(contest, settings)) return 1;
  return Math.max(1, Math.min(all(contest, settings).length, settings.currentRound || 1));
}

// The settings the review works with in the round under way: the round's marking type and the
// reviews it needs. Round 1 (and every writing event) gets the settings unchanged.
function overlay(contest: Loose, settings: Loose): Loose {
  if (!enabled(contest, settings)) return settings;
  const n = current(contest, settings);
  const m = meta(settings, n)[n - 1];
  const out: Loose = { ...settings, roundsOn: true, currentRound: n, roundDue: day(settings.round1Due), roundNote: m.note, roundPaused: m.paused, roundJurors: m.jurors.length ? m.jurors : null };
  if (n === 1) return out;
  const r = later(settings)[n - 2];
  Object.assign(out, {
    reviewMethod: r.method,
    requiredReviews: r.requiredReviews,
    decisionRule: r.method === 'yesno' ? 'majority' : 'score',
    roundDue: r.due,
    passScore: 0,
    marks: '[]',
    ...(r.method === 'number' && { scoreMin: r.scoreMin, scoreMax: r.scoreMax }),
  });
  // The checklist belongs to round 1 (Yes/No screening).
  try {
    const p = JSON.parse(settings.participation || '{}');
    if (p && p.checklist) { delete p.checklist; out.participation = JSON.stringify(p); }
  } catch { /* left as it is */ }
  return out;
}

export { PHOTO_TYPES, METHODS, ADVANCE, later, all, meta, enabled, current, overlay };
