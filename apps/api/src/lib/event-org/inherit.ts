// Settings given on a series or an edition for the events below (locked, default or optional): the parts an event's settings page uses.
import { prisma } from '@zury/db';
import { audit } from '@zury/core';
import type { Loose } from '@zury/core';
import { FEATURE_FIELDS, defaultSettings } from './form';

type Db = typeof prisma | Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export const KEYS: Record<string, Loose> = {
  registrationRequired: { label: 'Registration required', type: 'bool' },
  participationMode: { label: 'Who takes part', type: 'enum', options: ['individual', 'team', 'both'] },
  minAccountAgeDays: { label: 'Minimum account age (days)', type: 'int', min: 0, max: 36500 },
  minEditCount: { label: 'Minimum edit count', type: 'int', min: 0, max: 10000000 },
  participantLimit: { label: 'Participant limit', type: 'int', min: 1, max: 1000000, optional: true },
  allowJuryParticipation: { label: 'Reviewers may take part', type: 'bool' },
  allowOrganizerParticipation: { label: 'Organizers may take part', type: 'bool' },
  anonymousParticipants: { label: 'Anonymous participants', type: 'bool' },
  requiredReviews: { label: 'Reviews per entry', type: 'int', min: 1, max: 20 },
  decisionRule: { label: 'How reviews decide', type: 'enum', options: ['majority', 'unanimous', 'any', 'veto', 'first', 'score'] },
  passScore: { label: 'Pass mark', type: 'float', min: 0, max: 1000 },
  certificateMin: { label: 'Accepted entries for a certificate', type: 'int', min: 0, max: 10000 },
  tieBreak: { label: 'A tie', type: 'enum', options: ['reject', 'accept', 'wait'] },
  secretBallot: { label: 'Secret ballot', type: 'bool' },
  reviewAssignment: { label: 'Who reviews which entry', type: 'enum', options: ['open', 'assigned', 'equal', 'fixed'] },
  rankBy: { label: 'What the results count', type: 'enum', options: ['articles', 'words', 'points'] },
  reviewMethod: { label: 'How reviewers judge', type: 'enum', options: ['yesno', 'stars', 'number', 'marks'] },
  selfReview: { label: 'Reviewers may review their own entries', type: 'bool' },
  juryStatsEnabled: { label: 'Reviewer statistics for everyone', type: 'bool' },
  wordCountMethod: { label: 'How words are counted', type: 'enum', options: ['auto', 'ztools', 'plain'] },
  ...Object.fromEntries(FEATURE_FIELDS.map(([key, label]) => [key, { label, type: 'bool' }])),
};

export class InheritError extends Error {}

const parse = (s: unknown): Loose => {
  try { const o = JSON.parse(String(s || '{}')); return o && typeof o === 'object' && !Array.isArray(o) ? o : {}; } catch { return {}; }
};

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
  const at = (level: string) => (key: string, mode: string) => rows.find((r) => r.key === key && r.mode === mode && (level === 'series' ? r.seriesId : r.editionId));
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

const builtIn = (type: string) => defaultSettings(type);

/** Brings one event in line with the rules above it. */
export async function applyToEvent(contestId: number, { actorId = null, fresh = false, adopt = false }: { actorId?: number | null; fresh?: boolean; adopt?: boolean } = {}, client: Db = prisma): Promise<Loose[]> {
  const contest = await client.contest.findUnique({ where: { id: contestId }, include: { settings: true } });
  if (!contest || !contest.settings) return [];
  const settings = contest.settings as Loose;
  const rules = await rulesFor(contest, client);
  const followed = parse(settings.followed);
  const data: Loose = {};
  const changes: Loose[] = [];
  for (const [key, rule] of Object.entries(rules)) {
    if (rule.mode === 'optional') continue;
    const untouched = adopt && JSON.stringify(settings[key]) === JSON.stringify(builtIn(contest.type)[key]);
    if (rule.mode === 'default' && !fresh && !untouched && !(key in followed)) continue;
    followed[key] = rule.level;
    if (JSON.stringify(settings[key]) !== JSON.stringify(rule.value)) {
      data[key] = rule.value;
      changes.push({ key, from: settings[key], to: rule.value, mode: rule.mode, source: rule.name });
    }
  }
  for (const key of Object.keys(followed)) if (!rules[key] || rules[key].mode === 'optional') delete followed[key];
  data.followed = JSON.stringify(followed);
  if (data.followed !== settings.followed || changes.length) await client.contestSettings.update({ where: { contestId }, data });
  const lockedKeys = Object.keys(rules).filter((k) => rules[k].mode === 'locked');
  if (lockedKeys.length) {
    for (const w of await client.contestWiki.findMany({ where: { contestId } })) {
      const o = parse(w.overrides);
      if (!o.settings || !lockedKeys.some((k) => k in o.settings)) continue;
      for (const k of lockedKeys) delete o.settings[k];
      await client.contestWiki.update({ where: { id: w.id }, data: { overrides: JSON.stringify(o) } });
    }
  }
  if (changes.length) await audit.record({ actorId, contestId, action: 'settings.inherited', entityType: 'Contest', entityId: contestId, details: { changes } }, client as never);
  return changes;
}

/** Before an event saves its own settings: locked keys keep the locked value (reported back). */
export async function guardUpdate(contest: Loose, current: Loose, submitted: Loose): Promise<string[]> {
  const rules = await rulesFor(contest);
  const followed = parse(current.followed);
  const refused: string[] = [];
  for (const [key, rule] of Object.entries(rules)) {
    if (rule.mode !== 'locked' || !(key in submitted)) continue;
    if (JSON.stringify(submitted[key]) !== JSON.stringify(rule.value)) refused.push(key);
    submitted[key] = rule.value;
  }
  for (const key of Object.keys(followed)) {
    if (rules[key]?.mode === 'locked') continue;
    if (key in submitted && JSON.stringify(submitted[key]) !== JSON.stringify(current[key])) delete followed[key];
  }
  submitted.followed = JSON.stringify(followed);
  return refused;
}

/** Take the parent's value again for one key. */
export async function follow({ actorId, contest, key }: { actorId: number; contest: Loose; key: string }): Promise<void> {
  const rules = await rulesFor(contest);
  if (!rules[key] || rules[key].mode === 'optional') {
    if (!rules[key]) throw new InheritError('Nothing above this event sets that.');
    await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { [key]: rules[key].value } });
    await audit.record({ actorId, contestId: contest.id, action: 'settings.inherited', entityType: 'Contest', entityId: contest.id, details: { changes: [{ key, to: rules[key].value, mode: 'optional', source: rules[key].name }] } });
    return;
  }
  const s = await prisma.contestSettings.findUnique({ where: { contestId: contest.id } });
  const followed = parse(s?.followed);
  followed[key] = rules[key].level;
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { followed: JSON.stringify(followed) } });
  await applyToEvent(contest.id, { actorId });
}

/** What the settings page shows: each key with a rule, and whether the event follows it. */
export async function viewFor(contest: Loose, settings: Loose): Promise<Loose[]> {
  const rules = await rulesFor(contest);
  const followed = parse(settings.followed);
  return Object.entries(rules).map(([key, r]) => ({ key, label: KEYS[key].label, ...r, following: r.mode === 'locked' || key in followed, own: settings[key] }));
}
