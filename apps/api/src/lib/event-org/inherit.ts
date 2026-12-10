// Settings given on a series or an edition for the events below (locked, default or optional): the parts an event's settings page uses.
// Most keys are ContestSettings columns. Some are stored elsewhere (def.store): "json" a column holding JSON (the whole
// list or object is the value), "part" one part of a JSON column (extras.prizes, participation.rules), "contest" a date
// of the event itself (the value is a wall time, "2026-03-01T00:00", read in each event's own time zone).
// A default the series changes reaches events that have not started at once; a running or finished event gets it as an
// update to take or refuse (pending: it follows the key, but its value differs).
import { prisma } from '@zury/db';
import { audit, lifecycle, time } from '@zury/core';
import type { Loose } from '@zury/core';
import { FEATURE_FIELDS, DATE_FIELDS, defaultSettings } from './form';

type Db = typeof prisma | Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

const SHARED_DATES = ['registrationOpensAt', 'registrationClosesAt', 'startDate', 'endDate', 'submissionOpensAt', 'submissionDeadline', 'reviewOpensAt', 'reviewDeadline', 'appealDeadline', 'resultsAnnouncedAt'];

export const KEYS: Record<string, Loose> = {
  ...Object.fromEntries(DATE_FIELDS.filter(([k]) => SHARED_DATES.includes(k)).map(([key, label]) => [key, { label, type: 'date', store: 'contest', fields: [key], editionOnly: true }])),
  registrationRequired: { label: 'Registration required', type: 'bool' },
  participationMode: { label: 'Who takes part', type: 'enum', options: ['individual', 'team', 'both'] },
  minAccountAgeDays: { label: 'Minimum account age (days)', type: 'int', min: 0, max: 36500 },
  minEditCount: { label: 'Minimum edit count', type: 'int', min: 0, max: 10000000 },
  participantLimit: { label: 'Participant limit', type: 'int', min: 1, max: 1000000, optional: true },
  allowJuryParticipation: { label: 'Reviewers may take part', type: 'bool' },
  allowOrganizerParticipation: { label: 'Organizers may take part', type: 'bool' },
  anonymousParticipants: { label: 'Anonymous participants', type: 'bool' },
  participationRules: { label: 'Submission and review rules', type: 'copy', store: 'part', column: 'participation', part: 'rules', empty: {} },
  entryChecklist: { label: 'Checklist for entries', type: 'copy', store: 'part', column: 'participation', part: 'checklist', empty: [], fields: ['participation_checklist'] },
  eligibleNamespaces: { label: 'Namespaces', type: 'list', item: 'ns', store: 'json', empty: [], fields: ['eligibleNamespaces'] },
  trackHashtags: { label: 'Hashtags', type: 'list', item: 'tag', store: 'json', empty: [], fields: ['trackHashtags'] },
  trackCategories: { label: 'Categories', type: 'list', item: 'category', store: 'json', empty: [], fields: ['trackCategories'] },
  editSummary: { label: 'Edit summary', type: 'text', max: 1000, fields: ['editSummary'] },
  prizes: { label: 'Prizes', type: 'list', item: 'prize', store: 'part', column: 'extras', part: 'prizes', empty: [], fields: ['extras_prizes'] },
  requiredReviews: { label: 'Reviews per entry', type: 'int', min: 1, max: 20 },
  decisionRule: { label: 'How reviews decide', type: 'enum', options: ['majority', 'unanimous', 'any', 'veto', 'first', 'score'] },
  passScore: { label: 'Pass mark', type: 'float', min: 0, max: 1000 },
  certificateMin: { label: 'Accepted entries for a certificate', type: 'int', min: 0, max: 10000 },
  tieBreak: { label: 'A tie', type: 'enum', options: ['reject', 'accept', 'wait'] },
  secretBallot: { label: 'Secret ballot', type: 'bool' },
  reviewAssignment: { label: 'Who reviews which entry', type: 'enum', options: ['open', 'assigned', 'equal', 'fixed'] },
  assignPerJuror: { label: 'Entries per reviewer', type: 'int', min: 0, max: 100000 },
  rankBy: { label: 'What the results count', type: 'enum', options: ['articles', 'words', 'points'] },
  reviewMethod: { label: 'How reviewers judge', type: 'enum', options: ['yesno', 'stars', 'number', 'marks'] },
  scoreMin: { label: 'Lowest score', type: 'float', min: -1000000, max: 1000000, optional: true },
  scoreMax: { label: 'Highest score', type: 'float', min: -1000000, max: 1000000, optional: true },
  marks: { label: 'Marks', type: 'copy', store: 'json', empty: [], fields: ['marks'] },
  rounds: { label: 'Rounds', type: 'copy', store: 'json', empty: [], fields: [] },
  selfReview: { label: 'Reviewers may review their own entries', type: 'bool' },
  bulkReviewEnabled: { label: 'Review many at once', type: 'bool' },
  juryStatsEnabled: { label: 'Reviewer statistics for everyone', type: 'bool' },
  wordCountMethod: { label: 'How words are counted', type: 'enum', options: ['auto', 'ztools', 'plain'] },
  ...Object.fromEntries(FEATURE_FIELDS.map(([key, label]) => [key, { label, type: 'bool' }])),
};

/** Statuses in which an event has not started: a changed default reaches it at once. */
export const NOT_STARTED = ['draft', 'published', 'upcoming'];

export class InheritError extends Error {}

const parse = (s: unknown): Loose => {
  try { const o = JSON.parse(String(s || '{}')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; }
};
const parseAny = (s: unknown, empty: unknown): unknown => {
  if (s && typeof s === 'object') return s;
  try { const o = JSON.parse(String(s ?? '')); return o ?? empty; } catch { return empty; }
};
export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const plain = (v: unknown): v is Loose => !!v && typeof v === 'object' && !Array.isArray(v);
/** Does an event's value agree with a rule's? A set of rules (an object) agrees when every rule it names has the same value. */
export const matches = (own: unknown, rule: unknown) => (plain(rule) && plain(own) ? Object.keys(rule).every((k) => same(own[k], rule[k])) : same(own, rule));

/** A copied edition's date rules move with it by whole years. */
export function shiftRuleValue(key: string, value: string, years: number): string {
  if (!years || !KEYS[key] || KEYS[key].type !== 'date') return value;
  let v: unknown = null;
  try { v = JSON.parse(value); } catch { return value; }
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return value;
  const d = new Date(`${v}:00Z`);
  d.setUTCFullYear(d.getUTCFullYear() + years);
  return JSON.stringify(d.toISOString().slice(0, 16));
}

const ENDED = ['completed', 'cancelled', 'archived'];
/** An event that is over: date rules no longer reach it. */
const isOver = (contest: Loose) => ENDED.includes(contest.status) || (!!contest.endDate && new Date(contest.endDate).getTime() < Date.now());

/** Writes the event's own part (dates), its status following them when it follows its dates. */
async function writeContest(client: Db, contest: Loose, settings: Loose, patch: Loose): Promise<void> {
  if (!Object.keys(patch).length) return;
  const data: Loose = { ...patch };
  if (!lifecycle.STICKY_STATUSES.includes(contest.status) && contest.statusMode === 'auto') {
    const status = lifecycle.computeAutoStatus({ ...contest, ...data }, settings);
    if (status !== contest.status) data.status = status;
  }
  await client.contest.update({ where: { id: contest.id }, data });
}

/** Where a key's value is: { contest, settings } (an event's rows, or a form's parsed parts). */
type Target = { contest: Loose; settings: Loose };

/** A key's value as rules hold it. */
export function readKey(key: string, t: Target): unknown {
  const d = KEYS[key];
  if (!d) return undefined;
  if (d.store === 'contest') {
    const v = t.contest?.[key];
    const tz = t.contest?.timezone || 'UTC';
    return v ? time.utcToZonedLocal(v, time.isValidTimezone(tz) ? tz : 'UTC') || null : null;
  }
  if (d.store === 'json') return parseAny(t.settings?.[key], d.empty);
  if (d.store === 'part') return parse(t.settings?.[d.column])[d.part] ?? d.empty;
  return t.settings?.[key];
}

/** Does this target (a form's parsed parts) carry the key? */
function hasKey(key: string, t: Target): boolean {
  const d = KEYS[key];
  if (d.store === 'contest') return !!t.contest && key in t.contest;
  if (d.store === 'part') return !!t.settings && d.column in t.settings;
  return !!t.settings && key in t.settings;
}

/** Writes a key's value into patch (stored form); base gives what a part or a date needs (the rest of the JSON, the time zone). */
function writeKey(key: string, value: unknown, patch: Target, base: Target): void {
  const d = KEYS[key];
  if (d.store === 'contest') {
    const tz = patch.contest.timezone || base.contest?.timezone || 'UTC';
    patch.contest[key] = value ? time.zonedLocalToUtc(String(value), time.isValidTimezone(tz) ? tz : 'UTC') : null;
  } else if (d.store === 'json') {
    patch.settings[key] = JSON.stringify(value ?? d.empty);
  } else if (d.store === 'part') {
    const whole = parse(d.column in patch.settings ? patch.settings[d.column] : base.settings?.[d.column]);
    // A set of rules lays its values over the event's others; a list replaces the whole list.
    whole[d.part] = plain(value) ? { ...(plain(whole[d.part]) ? whole[d.part] : {}), ...value } : value ?? d.empty;
    patch.settings[d.column] = JSON.stringify(whole);
  } else {
    patch.settings[key] = value;
  }
}

/** The form fields a locked key greys out on the event's settings page. */
export const fieldsOf = (key: string): string[] => (KEYS[key] && KEYS[key].fields) || [key];

async function parentsOf(contest: Loose, client: Db = prisma) {
  let edition: Loose | null = null;
  let seriesId = contest.seriesId || null;
  if (contest.editionId) {
    edition = await client.edition.findUnique({ where: { id: contest.editionId } });
    seriesId = edition?.seriesId || null;
  }
  const series = seriesId ? await client.eventSeries.findUnique({ where: { id: seriesId } }) : null;
  return { series, edition };
}

/** For each key with a rule above the event: { value, mode, level, name }. */
export async function rulesFor(contest: Loose, client: Db = prisma): Promise<Record<string, Loose>> {
  const { series, edition } = await parentsOf(contest, client);
  const levels: Loose[] = [];
  if (series) levels.push({ seriesId: series.id });
  if (edition) levels.push({ editionId: edition.id });
  if (!levels.length) return {};
  const rows = await client.levelSetting.findMany({ where: { OR: levels } });
  // Dates are an edition's only: a series-level one (none can be set now) is ignored.
  const at = (level: string) => (key: string, mode: string) => rows.find((r) => r.key === key && r.mode === mode && (level === 'series' ? r.seriesId && !KEYS[key].editionOnly : r.editionId));
  const S = at('series');
  const E = at('edition');
  const out: Record<string, Loose> = {};
  for (const key of Object.keys(KEYS)) {
    const pick = ([[S(key, 'locked'), 'series'], [E(key, 'locked'), 'edition'], [E(key, 'default'), 'edition'], [S(key, 'default'), 'series']] as const).find(([r]) => r);
    const opt = ([[E(key, 'optional'), 'edition'], [S(key, 'optional'), 'series']] as const).find(([r]) => r);
    const chosen = pick || opt;
    if (!chosen) continue;
    const [row, level] = chosen;
    out[key] = { value: JSON.parse(row!.value), mode: row!.mode, level, name: level === 'series' ? series!.title : edition!.title };
  }
  return out;
}

const builtIn = (key: string, type: string) => readKey(key, { contest: {}, settings: defaultSettings(type) });

/**
 * Brings one event in line with the rules above it. A changed default for an event already under way is not written:
 * it waits as an update (pushed to pendingOut) until the organizers take it (accept: those keys) or keep their own.
 */
export async function applyToEvent(
  contestId: number,
  // adopt: true (every key, as when an event moves) or the keys of a rule just made; noDates: a copied event keeps the
  // dates chosen for it.
  { actorId = null, fresh = false, adopt = false, accept = [], pendingOut, noDates = false }: { actorId?: number | null; fresh?: boolean; adopt?: boolean | string[]; accept?: string[]; pendingOut?: Loose[]; noDates?: boolean } = {},
  client: Db = prisma,
): Promise<Loose[]> {
  const contest = await client.contest.findUnique({ where: { id: contestId }, include: { settings: true } });
  if (!contest || !contest.settings) return [];
  const settings = contest.settings as Loose;
  const cur: Target = { contest, settings };
  const rules = await rulesFor(contest, client);
  const followed = parse(settings.followed);
  const started = !fresh && !NOT_STARTED.includes(contest.status);
  const over = isOver(contest);
  const patch: Target = { contest: {}, settings: {} };
  const changes: Loose[] = [];
  const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || (plain(v) && !Object.keys(v).length);
  for (const [key, rule] of Object.entries(rules)) {
    if (rule.mode === 'optional') continue;
    const isDate = KEYS[key].store === 'contest';
    // Dates never reach an event that is over, nor a copy whose dates were just chosen.
    if (isDate && (over || noDates)) continue;
    const own = readKey(key, cur);
    const isBuiltIn = same(own, builtIn(key, contest.type));
    const adopting = adopt === true || (Array.isArray(adopt) && adopt.includes(key));
    const untouched = adopting && isBuiltIn;
    // A new event takes a default only where its own value was left empty or as built in (a date typed in the wizard stays).
    if (rule.mode === 'default' && fresh && !empty(own) && !isBuiltIn) continue;
    if (rule.mode === 'default' && !fresh && !untouched && !(key in followed)) continue;
    followed[key] = rule.level;
    if (matches(own, rule.value)) continue;
    if (rule.mode === 'default' && started && !accept.includes(key)) {
      if (pendingOut) pendingOut.push({ contestId, key, from: own, to: rule.value, source: rule.name });
      continue;
    }
    writeKey(key, rule.value, patch, cur);
    changes.push({ key, from: own, to: rule.value, mode: rule.mode, source: rule.name });
  }
  for (const key of Object.keys(followed)) if (!rules[key] || rules[key].mode === 'optional') delete followed[key];
  patch.settings.followed = JSON.stringify(followed);
  if (patch.settings.followed !== settings.followed || Object.keys(patch.settings).length > 1) await client.contestSettings.update({ where: { contestId }, data: patch.settings });
  await writeContest(client, contest, { ...settings, ...patch.settings }, patch.contest);
  const lockedKeys = Object.keys(rules).filter((k) => rules[k].mode === 'locked');
  if (lockedKeys.length) {
    for (const w of await client.contestWiki.findMany({ where: { contestId } })) {
      const o = parse(w.overrides);
      let touched = false;
      for (const k of lockedKeys) {
        const d = KEYS[k];
        const box = d.store === 'contest' ? o.contest : o.settings;
        if (!box) continue;
        if (d.store === 'part') {
          // A wiki part keeps the whole column (participation, extras): only the locked part goes.
          if (!(d.column in box)) continue;
          const whole = plain(box[d.column]) ? box[d.column] : parse(box[d.column]);
          if (!(d.part in whole)) continue;
          delete whole[d.part];
          box[d.column] = typeof box[d.column] === 'string' ? JSON.stringify(whole) : whole;
          touched = true;
        } else if (k in box) { delete box[k]; touched = true; }
      }
      if (touched) await client.contestWiki.update({ where: { id: w.id }, data: { overrides: JSON.stringify(o) } });
    }
  }
  if (changes.length) await audit.record({ actorId, contestId, action: 'settings.inherited', entityType: 'Contest', entityId: contestId, details: { changes } }, client as never);
  return changes;
}

/**
 * Before an event saves its own settings: locked keys keep the locked value (reported back). submittedContest is the
 * form's event part (the dates).
 */
export async function guardUpdate(contest: Loose, current: Loose, submitted: Loose, submittedContest: Loose = {}): Promise<string[]> {
  const rules = await rulesFor(contest);
  const followed = parse(current.followed);
  const cur: Target = { contest, settings: current };
  const sub: Target = { contest: submittedContest, settings: submitted };
  const subRead: Target = { contest: { timezone: contest.timezone, ...submittedContest }, settings: submitted };
  const refused: string[] = [];
  for (const [key, rule] of Object.entries(rules)) {
    if (rule.mode !== 'locked' || !hasKey(key, sub)) continue;
    if (KEYS[key].store === 'contest' && isOver(contest)) continue;
    if (!matches(readKey(key, subRead), rule.value)) refused.push(key);
    writeKey(key, rule.value, sub, cur);
  }
  for (const key of Object.keys(followed)) {
    if (rules[key]?.mode === 'locked' || !KEYS[key]) continue;
    if (hasKey(key, sub) && !same(readKey(key, subRead), readKey(key, cur))) delete followed[key];
  }
  submitted.followed = JSON.stringify(followed);
  return refused;
}

/** Take the parent's value (again, or the update waiting) for one key. */
export async function follow({ actorId, contest, key }: { actorId: number; contest: Loose; key: string }): Promise<void> {
  const rules = await rulesFor(contest);
  if (!rules[key] || rules[key].mode === 'optional') {
    if (!rules[key]) throw new InheritError('Nothing above this event sets that.');
    const s = await prisma.contestSettings.findUnique({ where: { contestId: contest.id } });
    const cur: Target = { contest, settings: s || {} };
    const patch: Target = { contest: {}, settings: {} };
    writeKey(key, rules[key].value, patch, cur);
    if (Object.keys(patch.settings).length) await prisma.contestSettings.update({ where: { contestId: contest.id }, data: patch.settings });
    const row = await prisma.contest.findUnique({ where: { id: contest.id } });
    if (row) await writeContest(prisma, row, { ...(s || {}), ...patch.settings }, patch.contest);
    await audit.record({ actorId, contestId: contest.id, action: 'settings.inherited', entityType: 'Contest', entityId: contest.id, details: { changes: [{ key, from: readKey(key, cur), to: rules[key].value, mode: 'optional', source: rules[key].name }] } });
    return;
  }
  const s = await prisma.contestSettings.findUnique({ where: { contestId: contest.id } });
  const followed = parse(s?.followed);
  followed[key] = rules[key].level;
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { followed: JSON.stringify(followed) } });
  await applyToEvent(contest.id, { actorId, accept: [key] });
}

/** Refuse the update waiting for one key: the event's current value becomes its own. */
export async function keepOwn({ actorId, contest, key }: { actorId: number; contest: Loose; key: string }): Promise<void> {
  const rules = await rulesFor(contest);
  if (!rules[key]) throw new InheritError('Nothing above this event sets that.');
  if (rules[key].mode === 'locked') throw new InheritError('This setting is locked by the series or edition.');
  const s = await prisma.contestSettings.findUnique({ where: { contestId: contest.id } });
  const followed = parse(s?.followed);
  if (!(key in followed)) return;
  delete followed[key];
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { followed: JSON.stringify(followed) } });
  await audit.record({ actorId, contestId: contest.id, action: 'settings.keptOwn', entityType: 'Contest', entityId: contest.id, details: { key, kept: readKey(key, { contest, settings: s || {} }), offered: rules[key].value, source: rules[key].name } });
}

/** What the settings page shows: each key with a rule, whether the event follows it, and whether an update waits. */
export async function viewFor(contest: Loose, settings: Loose): Promise<Loose[]> {
  const rules = await rulesFor(contest);
  const followed = parse(settings.followed);
  const cur: Target = { contest, settings };
  return Object.entries(rules).map(([key, r]) => {
    const own = readKey(key, cur);
    const following = r.mode === 'locked' || key in followed;
    const reaches = !(KEYS[key].store === 'contest' && isOver(contest));
    return { key, label: KEYS[key].label, type: KEYS[key].type, fields: fieldsOf(key), ...r, following, own, pending: reaches && following && r.mode === 'default' && !matches(own, r.value) };
  });
}
