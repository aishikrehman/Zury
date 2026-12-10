// Photo events that take their entries from a Commons category by themselves: a photo put in the
// event's category (through the Upload Wizard or any other way) comes in as its uploader's entry,
// with the event's own checks. Running events are looked at every 15 minutes (by the worker, on BullMQ).
import { prisma } from '@zury/db';
import * as wikiApi from '../wiki/api';
import { readTypeConfig } from '../events/eventTypes';
import * as users from './userDirectory';
import * as membershipService from './membership';
import * as submissionService from './submission';
import { overlay } from './rounds';
import * as audit from './audit';
import type { Db } from './audit';
import type { Loose } from '../types';

export interface IntakeStore {
  getSince(contestId: number): Promise<Date | null>;
  setSince(contestId: number, at: Date): Promise<void>;
  getRefused(contestId: number): Promise<Set<string>>;
  setRefused(contestId: number, titles: Set<string>): Promise<void>;
  forget(contestId: number): Promise<void>;
}
export interface IntakeStep {
  stage: 'category' | 'uploaders' | 'saving';
  contestId: number;
  files: number;
  created: number;
}
export interface IntakeOptions {
  store: IntakeStore;
  progress?: (step: IntakeStep) => void;
  onEvent?: (e: { done: number; total: number; contestId: number | null }) => void;
}
// "Now, please" for one event: a SiteSetting with this key and the event's id, left by the web side.
export const REQUEST_KEY = 'intake.now.';

const PHOTO = ['photo', 'photowalk'];
const PER_RUN = 200;
// Per event: where the last look stopped (files added to the category after it), and the files
// that were checked and did not pass (not tried again for 30 days): kept in the IntakeStore.

const catName = (c: unknown): string => String(c || '').trim().replace(/^https?:\/\/[^/]+\/wiki\//, '').replace(/^(Category|বিষয়শ্রেণী|বিষয়শ্রেণি)\s*:\s*/i, '').replace(/_/g, ' ').trim();

// Files added to the category from `from` on, oldest first: [{ title, at }].
async function added(category: string, from: Date | null, skip: Set<string>): Promise<{ title: string; at: string }[]> {
  const out: { title: string; at: string }[] = [];
  let cont: Loose = {};
  for (let i = 0; i < 20 && out.length < PER_RUN; i += 1) {
    const d = await wikiApi.get('commonswiki', { action: 'query', list: 'categorymembers', cmtitle: 'Category:' + category, cmtype: 'file', cmsort: 'timestamp', cmdir: 'newer', cmprop: 'title|timestamp', cmlimit: 'max', ...(from ? { cmstart: from.toISOString() } : {}), ...cont });
    for (const m of d?.query?.categorymembers || []) if (!skip.has(m.title)) out.push({ title: m.title, at: m.timestamp });
    if (!d?.continue) break;
    cont = d.continue;
  }
  return out.slice(0, PER_RUN);
}

// File title → its uploader (the first version's author).
async function uploaders(titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < titles.length; i += 50) {
    const d = await wikiApi.get('commonswiki', { action: 'query', prop: 'imageinfo', iiprop: 'user', iidir: 'newer', iilimit: 1, titles: titles.slice(i, i + 50).join('|') });
    for (const p of d?.query?.pages || []) { const u = p.imageinfo && p.imageinfo[0] && p.imageinfo[0].user; if (u) out.set(p.title, u); }
  }
  return out;
}

// Files refused during a look are kept even when it stops half way.
async function runOne(contest: Loose, settings: Loose, wikis: Loose[], opts: IntakeOptions): Promise<number> {
  const no = await opts.store.getRefused(contest.id);
  const before = new Set(no);
  try {
    return await look(contest, settings, wikis, opts, no);
  } finally {
    await opts.store.setRefused(contest.id, new Set([...no].filter((t) => !before.has(t)))).catch(() => undefined);
  }
}

async function look(contest: Loose, settings: Loose, wikis: Loose[], opts: IntakeOptions, no: Set<string>): Promise<number> {
  const tc = readTypeConfig(contest.type, settings.typeConfig);
  const category = catName(tc.requiredCategory);
  if (!tc.autoFromCategory || !category) return 0;
  const participating = wikis.filter((w) => w.status !== 'pending');
  if (!participating.some((w) => w.wiki === 'commonswiki')) return 0;
  const known = new Set((await prisma.submission.findMany({ where: { contestId: contest.id, wiki: 'commonswiki' }, select: { title: true } })).map((s) => s.title));
  const skip = new Set([...known, ...no]);
  const from = (await opts.store.getSince(contest.id)) || contest.submissionOpensAt || contest.startDate || null;
  opts.progress?.({ stage: 'category', contestId: contest.id, files: 0, created: 0 });
  const files = await added(category, from, skip);
  if (!files.length) return 0;
  opts.progress?.({ stage: 'uploaders', contestId: contest.id, files: files.length, created: 0 });
  const who = await uploaders(files.map((f) => f.title));
  // The event's team is the one bringing the photos in (shown as who submitted them).
  const actor = contest.createdById ? await prisma.user.findUnique({ where: { id: contest.createdById } }) : null;
  const effective = overlay(contest, settings);
  const byPerson = new Map<string, string[]>();
  for (const f of files) {
    const name = who.get(f.title);
    if (!name) { no.add(f.title); continue; }
    if (!byPerson.has(name)) byPerson.set(name, []);
    byPerson.get(name)!.push(f.title);
  }
  let created = 0;
  for (const [name, titles] of byPerson) {
    const person = await users.findOrImport(name).catch(() => null);
    if (!person) { titles.forEach((t) => no.add(t)); continue; }
    for (let i = 0; i < titles.length; i += submissionService.MAX_BATCH) {
      const part = titles.slice(i, i + submissionService.MAX_BATCH);
      const items = await submissionService.prepare({ contest, settings: effective, participantId: person.id, text: part.join('\n'), eventWikis: participating, defaultWiki: 'commonswiki' }).catch(() => []);
      items.filter((it) => !it.ok).forEach((it) => no.add(it.meta ? it.meta.title : it.input));
      const ok = items.filter((it) => it.ok).map((it) => ({ ...it, meta: { ...it.meta, importedFrom: 'commons' } }));
      if (!ok.length) continue;
      const roles = await membershipService.activeRoles(contest.id, person.id);
      const commons = participating.find((w) => w.wiki === 'commonswiki');
      const saved = await submissionService.save({
        actor: actor || person,
        contest,
        settings: effective,
        participant: person,
        items: ok,
        ensureParticipant: roles.includes('participant') ? null : (tx: Db) => membershipService.joinInTx(tx, { user: person, contest, wiki: commons ? commons.wiki : '', source: 'commons' }),
      }).catch((e) => { console.error(`Commons intake "${contest.title}": ${e.message}`); return []; });
      created += saved.length;
      opts.progress?.({ stage: 'saving', contestId: contest.id, files: files.length, created });
    }
  }
  // Next time, from the newest file looked at (a little before, in case two share the second).
  const last = files[files.length - 1].at;
  if (last) await opts.store.setSince(contest.id, new Date(new Date(last).getTime() - 1000));
  if (created) await audit.record({ actorId: actor ? actor.id : null, contestId: contest.id, action: 'entries.imported', entityType: 'Contest', entityId: contest.id, details: { source: 'commons', category, created } }).catch(() => null);
  return created;
}

async function sweep(opts: IntakeOptions): Promise<number> {
  const events = await prisma.contest.findMany({ where: { status: 'active', deletedAt: null, type: { in: PHOTO } }, include: { settings: true, wikis: true } });
  let n = 0;
  let done = 0;
  for (const { settings, wikis, ...contest } of events) {
    opts.onEvent?.({ done, total: events.length, contestId: contest.id });
    done += 1;
    if (!settings) continue;
    try { n += await runOne(contest, settings, wikis, opts); } catch (err) { console.error(`Commons intake "${contest.title}" failed: ${(err as Error).message}`); }
  }
  opts.onEvent?.({ done, total: events.length, contestId: null });
  return n;
}

// One event, now (after its settings change).
async function runNow(contestId: number, opts: IntakeOptions): Promise<number> {
  const e = await prisma.contest.findUnique({ where: { id: contestId }, include: { settings: true, wikis: true } });
  if (!e || !e.settings || e.deletedAt || e.status !== 'active' || !PHOTO.includes(e.type)) return 0;
  const { settings, wikis, ...contest } = e;
  await opts.store.forget(contest.id);
  return runOne(contest, settings, wikis, opts);
}

export { sweep, runNow };
