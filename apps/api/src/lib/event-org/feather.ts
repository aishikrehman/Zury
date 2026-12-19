import { prisma } from '@zury/db';
import { config, urls, audit, lifecycle, improvement, time } from '@zury/core';
import type { Loose } from '@zury/core';
import { setProgress } from './progress';
import * as syncLog from './syncLog';
import { addWiki, EventWikiError } from './wikis';
import { createEvent, IMPORTED } from './events';
import { moveEvent } from './structure';
import { ensureMember, mergeRepeats, pageIds, people, wordCounts, type Placement } from './fountain';
import { reviewIfUnsynced } from './syncReview';

const API = 'https://feather.toolforge.org/api/contests';
const PAGE = 50;

export class FeatherError extends Error {}

export function parseCode(input: unknown): string {
  const s = String(input || '').trim();
  const m = s.match(/contests\/([^/?#\s]+)/);
  let code = m ? m[1] : s;
  try { code = decodeURIComponent(code); } catch {}
  return /^[A-Za-z0-9_-]{2,40}$/.test(code) ? code : '';
}
export const contestUrl = (code: string) => `https://feather.toolforge.org/contests/${encodeURIComponent(code)}`;

async function get(path: string): Promise<Loose> {
  let res: Response;
  try {
    res = await fetch(`${API}/${path}`, { headers: { 'User-Agent': config.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  } catch {
    throw new FeatherError('Could not reach Feather. Try again in a moment.');
  }
  if (res.status === 404) throw new FeatherError('No Feather contest has this code.');
  if (!res.ok) throw new FeatherError(`Feather returned HTTP ${res.status}.`);
  return (await res.json()) as Loose;
}

export async function fetchContest(code: string): Promise<Loose> {
  const data = await get(encodeURIComponent(code));
  if (!data || !data.code) throw new FeatherError('No Feather contest has this code.');
  return data;
}

export async function fetchArticles(code: string, onPage?: (n: number) => void): Promise<Loose[]> {
  const all: Loose[] = [];
  let before: unknown = null;
  for (let guard = 0; guard < 5000; guard += 1) {
    const q = new URLSearchParams({ limit: String(PAGE), ...(before ? { before_id: String(before) } : {}) });
    const data = await get(`${encodeURIComponent(code)}/articles?${q}`);
    const items = ((data && data.items) || []) as Loose[];
    all.push(...items);
    if (onPage) onPage(all.length);
    if (!data.has_more || !items.length) break;
    const next = data.next_cursor || items[items.length - 1].id;
    if (next === before) break;
    before = next;
  }
  return all;
}

export const dateOf = (v: unknown): Date | null => { const d = v ? new Date(v as string) : null; return d && !Number.isNaN(d.getTime()) && d.getUTCFullYear() > 1900 ? d : null; };

const STATUS: Record<string, string> = { accepted: 'approved', rejected: 'rejected' };
const statusOf = (a: Loose) => STATUS[a.status] || 'pending';

export function rulesOf(c: Loose, timezone = 'UTC'): Loose {
  const local = (v: unknown) => { const d = dateOf(v); return d ? time.utcToZonedLocal(d, time.isValidTimezone(timezone) ? timezone : 'UTC') || '' : ''; };
  return {
    minRefs: Number(c.min_refs) || 0,
    noDisambig: !!c.rule_no_disambig,
    rejectRedirects: !!c.rule_no_redirect,
    mustBeCreator: !!c.rule_must_be_creator,
    createdFrom: local(c.custom_creation_start_date),
    createdUntil: local(c.custom_creation_end_date),
    minBytes: Number(c.min_bytes) || 0,
    minWordCount: Number(c.min_words) || 0,
    createdDuringEventOnly: !!c.rule_created_in_window,
    maxEntriesPerParticipant: Number(c.max_submissions_per_user) || 0,
    feather: { mustBeCreator: !!c.rule_must_be_creator, noRedirect: !!c.rule_no_redirect, noDisambig: !!c.rule_no_disambig, minRefs: Number(c.min_refs) || 0, talkTemplate: c.add_talk_template ? String(c.talk_template_name || '') : '' },
  };
}

async function applyRules(contestId: number, c: Loose): Promise<void> {
  const s = await prisma.contestSettings.findUnique({ where: { contestId }, select: { typeConfig: true } });
  const ev = await prisma.contest.findUnique({ where: { id: contestId }, select: { timezone: true } });
  let tc: Loose = {};
  try { tc = JSON.parse((s && s.typeConfig) || '{}') || {}; } catch { tc = {}; }
  await prisma.contestSettings.update({
    where: { contestId },
    data: {
      typeConfig: JSON.stringify({ ...tc, ...rulesOf(c, ev?.timezone || 'UTC') }),
      ...(c.rule_mainspace_only && { eligibleNamespaces: '[0]' }),
      wordCountEnabled: true,
      rankBy: c.rank_by_words ? 'words' : 'articles',
    },
  });
}

async function ensurePeople(contestId: number, wiki: string, c: Loose, person: (n: string) => Promise<Loose | null>, actorId: number | null): Promise<void> {
  for (const name of (c.juries || []) as string[]) { const u = await person(name); if (u) await ensureMember(contestId, u.id, 'jury', wiki, actorId, 'feather'); }
  for (const name of (c.organizers || []) as string[]) { const u = await person(name); if (u) await ensureMember(contestId, u.id, 'organizer', '', actorId, 'feather'); }
}

async function syncReviews(contestId: number, submissionId: number, a: Loose, person: (n: string) => Promise<Loose | null>, ensureJury: (id: number) => Promise<void>): Promise<void> {
  if (!(a.reviews || []).length) return;
  const had = new Map((await prisma.review.findMany({ where: { submissionId }, select: { jurorId: true, decision: true, comment: true, source: true } })).map((x) => [x.jurorId, x]));
  for (const r of (a.reviews || []) as Loose[]) {
    if (!r || !r.reviewer_username || !['accepted', 'rejected'].includes(r.status)) continue;
    const juror = await person(r.reviewer_username);
    if (!juror) continue;
    await ensureJury(juror.id);
    const decision = r.status === 'accepted' ? 'accept' : 'reject';
    const comment = String(r.comment || '').slice(0, 2000);
    const old = had.get(juror.id);
    if (old && old.decision === decision && (old.comment || '') === comment && old.source === 'feather') continue;
    const at = dateOf(r.timestamp);
    await prisma.review.upsert({
      where: { submissionId_jurorId: { submissionId, jurorId: juror.id } },
      update: { decision, points: decision === 'accept' ? 1 : 0, comment, source: 'feather' },
      create: { contestId, submissionId, jurorId: juror.id, decision, points: decision === 'accept' ? 1 : 0, comment, source: 'feather', ...(at && { createdAt: at }) },
    });
  }
}


const running = new Set<number>();

export async function sync(eventWiki: Loose, { actorId = null }: { actorId?: number | null } = {}): Promise<{ added: number; updated: number; total: number } | null> {
  if (eventWiki.featherTrackOnly) return null;
  if (running.has(eventWiki.id)) throw new FeatherError('This Feather contest is being brought in already. Wait for it to finish.');
  running.add(eventWiki.id);
  setProgress('feather', eventWiki.featherCode, { done: 0, total: 0 });
  const started = Date.now();
  try {
    const result = await syncOnce(eventWiki, actorId);
    await syncLog.record(eventWiki.id, 'feather', { actorId, started, result });
    return result;
  } catch (error) {
    await syncLog.record(eventWiki.id, 'feather', { actorId, started, error });
    throw error;
  } finally {
    running.delete(eventWiki.id);
    setProgress('feather', eventWiki.featherCode, null);
  }
}

export async function syncWiki(eventWikiId: number, opts: { actorId?: number | null } = {}) {
  const row = await prisma.contestWiki.findFirst({ where: { id: eventWikiId, featherCode: { not: '' } } });
  if (!row) throw new FeatherError('This wiki does not follow a Feather contest.');
  return sync(row, opts);
}

async function syncOnce(eventWiki: Loose, actorId: number | null) {
  const code: string = eventWiki.featherCode;
  const c = await fetchContest(code);
  const { contestId, wiki } = eventWiki as { contestId: number; wiki: string };
  const person = people();
  await ensurePeople(contestId, wiki, c, person, actorId);

  const prog = { done: 0, total: Number(c.total_articles) || 0 };
  setProgress('feather', code, prog);
  const articles = (await fetchArticles(code, (n) => { prog.done = Math.round(n / 2); })).filter((a) => !a.wiki_dbname || a.wiki_dbname === wiki);
  prog.total = articles.length * 2;

  await mergeRepeats(contestId, wiki);
  const ids = await pageIds(wiki, [...new Set(articles.map((a) => String(a.title || '')).filter(Boolean))]);
  const existing = await prisma.submission.findMany({ where: { contestId, wiki }, select: { id: true, pageKey: true, status: true, wordCount: true, metadata: true } });
  const byKey = new Map<string, Loose>(existing.map((s) => [s.pageKey, s]));
  const fidOf = (s: Loose): string => { try { return String(JSON.parse(s.metadata || '{}').featherId ?? ''); } catch { return ''; } };
  const live = new Map<string, number | undefined>(articles.filter((a) => a.id != null).map((a) => [String(a.id), ids.get(a.title)]));
  const drop = async (s: Loose, note: string) => {
    await prisma.submission.update({ where: { id: s.id }, data: { status: 'withdrawn', history: { create: { actorId: null, action: 'merged', previousValue: s.status, newValue: 'withdrawn', note } } } });
    s.status = 'withdrawn';
  };
  const groups = new Map<string, Loose[]>();
  for (const s of existing) { const f = fidOf(s); if (f && s.status !== 'withdrawn') { if (!groups.has(f)) groups.set(f, []); groups.get(f)!.push(s); } }
  for (const [f, list] of groups) {
    if (list.length < 2) continue;
    const page = live.get(f);
    const keep = list.find((s) => page && s.pageKey === `${wiki}:${page}`) || [...list].sort((x, y) => x.id - y.id)[0];
    for (const s of list) if (s !== keep) await drop(s, 'The same Feather entry twice; one stays.');
  }
  const gone = [...groups.keys()].filter((f) => !live.has(f));
  if (live.size && gone.length <= Math.max(5, Math.ceil(live.size * 0.02))) {
    for (const f of gone) for (const s of groups.get(f)!) if (s.status !== 'withdrawn') await drop(s, 'No longer on Feather.');
  }
  const byFid = new Map<string, Loose>(existing.filter((s) => fidOf(s) && s.status !== 'withdrawn').map((s) => [fidOf(s), s]));
  const shelved = new Set(existing.filter((s) => fidOf(s) && s.status === 'withdrawn').map((s) => fidOf(s)));
  const fresh = [...new Set(articles.map((a) => ids.get(a.title)).filter((id): id is number => !!id && !byKey.has(`${wiki}:${id}`)))];
  const method = fresh.length ? (await prisma.contestSettings.findUnique({ where: { contestId }, select: { wordCountMethod: true } }))?.wordCountMethod || undefined : undefined;
  const counts = fresh.length ? await wordCounts(wiki, fresh, method).catch(() => new Map<string, number>()) : new Map<string, number>();
  const juryDone = new Set<number>();
  const ensureJury = async (id: number) => { if (!juryDone.has(id)) { juryDone.add(id); await ensureMember(contestId, id, 'jury', wiki, actorId, 'feather'); } };
  let added = 0;
  let updated = 0;
  let decided = 0;

  for (const a of articles) {
    prog.done = articles.length + added + updated;
    const pageid = ids.get(a.title);
    const u = a.submitter_username ? await person(a.submitter_username) : null;
    const fid = a.id != null ? String(a.id) : '';
    const pageKey = `${wiki}:${pageid}`;
    const onPage = pageid ? byKey.get(pageKey) : undefined;
    const have = (fid && byFid.get(fid)) || (onPage && (!fid || !fidOf(onPage) || fidOf(onPage) === fid) ? onPage : undefined);
    if (!u || (!pageid && !have)) continue;
    if (have ? have.status === 'withdrawn' : fid && shelved.has(fid)) continue;
    let status = statusOf(a);
    const ownPage = !!pageid && (!have || have.pageKey === pageKey);
    const wordCount = ownPage ? counts.get(String(pageid)) ?? (Number(a.word_count) > 0 ? Number(a.word_count) : null) : null;
    if (have) {
      if (status === 'pending') status = have.status;
      let m: Loose = {};
      try { m = JSON.parse(have.metadata || '{}') || {}; } catch { m = {}; }
      const own = m.updatedFromWikiAt || m.pinnedAtEnd ? (m.ownWords ?? improvement.countedWords(m as never)) : null;
      const words = own ?? wordCount ?? have.wordCount;
      if (have.status !== status || have.wordCount !== words) {
        await prisma.submission.update({ where: { id: have.id }, data: { status, wordCount: words } });
        updated++;
        if (have.status !== status) decided++;
      }
      await syncReviews(contestId, have.id, a, person, ensureJury);
      continue;
    }
    await ensureMember(contestId, u.id, 'participant', '', actorId, 'feather');
    const created = dateOf(a.wiki_creation_date);
    const row = await prisma.submission.create({
      data: {
        contestId, wiki, pageKey, status, wordCount,
        participantId: u.id,
        submittedById: u.id,
        title: a.title,
        url: urls.pageUrl(wiki, a.title) || '',
        entryType: 'article',
        submittedAt: dateOf(a.submitted_at) || new Date(),
        metadata: JSON.stringify({ source: 'feather', featherId: a.id, ...(a.wiki_creator && { creator: a.wiki_creator }), ...(created && { createdAt: a.wiki_creation_date }), ...(Number(a.byte_count) > 0 && { sizeBytes: Number(a.byte_count) }), ...(wordCount != null && { wordCount }) }),
      },
    });
    byKey.set(pageKey, row);
    await syncReviews(contestId, row.id, a, person, ensureJury);
    added++;
  }

  await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { featherSyncedAt: new Date() } });
  return { added, updated, decided, total: articles.length };
}

export async function link({ actorId, contestId, input, trackOnly = false }: { actorId: number; contestId: number; input: unknown; trackOnly?: boolean }) {
  const code = parseCode(input);
  if (!code) throw new FeatherError('Enter a Feather contest code or address.');
  const contest = await prisma.contest.findUnique({ where: { id: contestId } });
  if (!contest) throw new FeatherError('No such event.');
  const c = await fetchContest(code);
  if (c.is_umbrella) throw new FeatherError('This is an umbrella contest: link one of its contests (one wiki each).');
  const wiki = String(c.wiki_dbname || '');
  if (!wiki) throw new FeatherError('This Feather contest has no wiki.');
  let eventWiki: Loose | null = await prisma.contestWiki.findFirst({ where: { contestId, wiki } });
  if (!eventWiki) eventWiki = await addWiki({ actorId, contest, wiki });
  eventWiki = await prisma.contestWiki.update({ where: { id: eventWiki!.id }, data: { featherCode: code, featherTrackOnly: !!trackOnly, featherAuto: true } });
  await audit.record({ actorId, contestId, action: trackOnly ? 'feather.tracked' : 'feather.linked', entityType: 'ContestWiki', entityId: eventWiki.id, details: { code, wiki } });
  if (trackOnly) return { eventWiki, result: null };
  return { eventWiki, result: await sync(eventWiki, { actorId }) };
}

export async function unlink({ actorId, contestId, wikiId }: { actorId: number; contestId: number; wikiId: number }): Promise<void> {
  const w = await prisma.contestWiki.findFirst({ where: { id: wikiId, contestId } });
  if (!w || !w.featherCode) return;
  if (w.featherTrackOnly) await prisma.contestWiki.update({ where: { id: w.id }, data: { featherCode: '', featherTrackOnly: false, featherSyncedAt: null } });
  else { await prisma.contestWiki.update({ where: { id: w.id }, data: { featherAuto: false } }); await reviewIfUnsynced(); }
  await audit.record({ actorId, contestId, action: 'feather.unlinked', entityType: 'ContestWiki', entityId: w.id, details: { code: w.featherCode } });
}

export async function importTracked({ actorId, contestId, wikiId }: { actorId: number; contestId: number; wikiId: number }) {
  const w = await prisma.contestWiki.findFirst({ where: { id: wikiId, contestId, featherCode: { not: '' } } });
  if (!w) throw new FeatherError('Nothing to import.');
  await prisma.contestWiki.update({ where: { id: w.id }, data: { featherTrackOnly: false, featherAuto: true } });
  return sync({ ...w, featherTrackOnly: false }, { actorId });
}

export async function setAuto({ contestId, wikiId, on }: { contestId: number; wikiId: number; on: boolean }): Promise<void> {
  await prisma.contestWiki.updateMany({ where: { id: wikiId, contestId }, data: { featherAuto: on } });
  if (!on) await reviewIfUnsynced();
}


const importing = new Set<string>();

export async function importOne(code: string, { actorId, type = 'writing', placement = null, trackOnly = false, parent = null }: { actorId: number | null; type?: string; placement?: Placement; trackOnly?: boolean; parent?: Loose | null }): Promise<{ contest: Loose; existed: boolean }> {
  const linked = await prisma.contestWiki.findFirst({ where: { featherCode: code, contest: { deletedAt: null } }, include: { contest: true } });
  if (linked) return { contest: linked.contest, existed: true };
  if (importing.has(code)) throw new FeatherError('This Feather contest is being brought in already. Wait for it to finish.');
  importing.add(code);
  try {
    const c = await fetchContest(code);
    const up = parent || (c.parent_contest_code && !dateOf(c.start_date) ? await fetchContest(c.parent_contest_code).catch(() => null) : null);
    const start = dateOf(c.start_date) || (up && dateOf(up.start_date));
    const finish = dateOf(c.end_date) || (up && dateOf(up.end_date));
    const wiki = String(c.wiki_dbname || '');
    if (!wiki) throw new FeatherError('This Feather contest has no wiki.');
    const owner = actorId;
    if (!owner) throw new FeatherError('Nobody to make the event for.');
    const contest = await createEvent({
      actorId: owner,
      type,
      series: placement,
      contest: {
        slug: `feather-${code}`.toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 80),
        title: String(c.name || code).trim().slice(0, 1000),
        description: String(c.description || '').trim(),
        primaryWiki: wiki,
        startDate: start,
        endDate: finish,
        submissionOpensAt: start,
        submissionDeadline: finish,
      },
      settings: { ...IMPORTED },
    });
    if (start && finish) {
      const status = lifecycle.computeAutoStatus({ startDate: start, endDate: finish, submissionDeadline: finish }, { juryReviewEnabled: true });
      await prisma.contest.update({ where: { id: contest.id }, data: { status, statusMode: 'auto' } });
    }
    await applyRules(contest.id, c);
    const eventWiki = await prisma.contestWiki.findFirst({ where: { contestId: contest.id, wiki } });
    if (!eventWiki) throw new EventWikiError('The event has no wiki.');
    await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { featherCode: code, featherTrackOnly: !!trackOnly } });
    await audit.record({ actorId: owner, contestId: contest.id, action: trackOnly ? 'feather.tracked' : 'feather.imported', entityType: 'Contest', entityId: contest.id, details: { code } });
    await ensurePeople(contest.id, wiki, c, people(), owner);
    if (!trackOnly) sync({ ...eventWiki, featherCode: code }, { actorId: owner }).catch((err) => console.warn(`Feather import ${code}: ${(err as Error).message}`));
    return { contest, existed: false };
  } finally {
    importing.delete(code);
  }
}

export async function importEvent({ actorId, input, type = 'writing', placement = null, trackOnly = false, kind = '' }: { actorId: number; input: unknown; type?: string; placement?: Placement; trackOnly?: boolean; kind?: string }): Promise<{ contest?: Loose; existed?: boolean; umbrella?: number; added?: number }> {
  const code = parseCode(input);
  if (!code) throw new FeatherError('Enter a Feather contest code or address.');
  const c = await fetchContest(code);
  if (kind === 'single' && c.is_umbrella) throw new FeatherError('This is an umbrella contest: choose “Umbrella event”.');
  if (kind === 'umbrella' && !c.is_umbrella) throw new FeatherError('This is a single contest, not an umbrella: choose “Single event”.');
  if (!c.is_umbrella) return importOne(code, { actorId, type, placement, trackOnly });
  if (!placement || !placement.edition) throw new FeatherError('An umbrella contest goes into an edition: choose one under “Part of”.');
  const edition = await prisma.edition.findFirst({ where: { slug: placement.edition, series: { slug: placement.slug }, deletedAt: null } });
  if (!edition) throw new FeatherError('An umbrella contest goes into an edition: choose one under “Part of”.');
  return linkUmbrella({ actorId, editionId: edition.id, input: code, type, contest: c });
}

export async function linkUmbrella({ actorId, editionId, input, type = null, contest = null }: { actorId: number; editionId: number; input: unknown; type?: string | null; contest?: Loose | null }): Promise<{ umbrella: number; added: number }> {
  const code = parseCode(input);
  if (!code) throw new FeatherError('Enter a Feather contest code or address.');
  const c = contest || (await fetchContest(code));
  if (!c.is_umbrella) throw new FeatherError('This is a single contest, not an umbrella: choose “Single event”.');
  const other = await prisma.edition.findFirst({ where: { featherCode: code, deletedAt: null, id: { not: editionId } } });
  if (other) throw new FeatherError('This umbrella contest is followed by another edition already.');
  await prisma.edition.update({ where: { id: editionId }, data: { featherCode: code, featherAuto: true } });
  await audit.record({ actorId, action: 'feather.umbrella', entityType: 'Edition', entityId: editionId, details: { code } });
  const r = await syncUmbrella(editionId, { actorId, type, contest: c });
  return { umbrella: r.total, added: r.added };
}

export async function syncUmbrella(editionId: number, { actorId = null, type = null, contest = null }: { actorId?: number | null; type?: string | null; contest?: Loose | null } = {}): Promise<{ added: number; total: number }> {
  const edition = await prisma.edition.findUnique({ where: { id: editionId }, include: { series: { select: { slug: true, title: true } } } });
  if (!edition || !edition.featherCode) return { added: 0, total: 0 };
  const c = contest || (await fetchContest(edition.featherCode));
  const subs = (c.sub_contests || []) as Loose[];
  if (!type) { const one = await prisma.contest.findFirst({ where: { editionId, deletedAt: null }, select: { type: true } }); type = (one && one.type) || 'writing'; }
  const placement = { slug: edition.series.slug, edition: edition.slug, title: edition.series.title };
  const owner = actorId ?? (await prisma.auditLog.findFirst({ where: { action: 'feather.umbrella', entityType: 'Edition', entityId: String(editionId) }, orderBy: { id: 'desc' }, select: { actorId: true } }))?.actorId ?? edition.createdById ?? null;
  let added = 0;
  for (const s of subs) {
    try {
      const r = await importOne(s.code, { actorId: owner, type, placement, parent: c });
      if (r.existed && !r.contest.editionId && !r.contest.seriesId) {
        try { await moveEvent({ actorId: owner, contest: r.contest, target: { editionId } }); } catch (err) { console.warn(`Feather umbrella ${edition.featherCode}: could not move ${r.contest.path} in: ${(err as Error).message}`); }
      }
      if (!r.existed) {
        added += 1;
        const waiting = edition.approval !== 'approved' || (await prisma.contest.count({ where: { editionId, approval: 'pending', deletedAt: null, id: { not: r.contest.id } } })) > 0;
        if (waiting) await prisma.contest.update({ where: { id: r.contest.id }, data: { approval: 'pending', status: 'draft', statusMode: 'manual' } });
      } else if (r.contest) {
        await prisma.contestWiki.updateMany({ where: { contestId: r.contest.id, featherCode: s.code }, data: { featherAuto: edition.featherAuto } });
      }
    } catch (err) { console.warn(`Feather umbrella ${edition.featherCode} → ${s.code}: ${(err as Error).message}`); }
  }
  await prisma.edition.update({ where: { id: editionId }, data: { featherSyncedAt: new Date() } });
  return { added, total: subs.length };
}

export async function setUmbrellaAuto({ actorId, editionId, on }: { actorId: number; editionId: number; on: boolean }): Promise<Loose> {
  const edition = await prisma.edition.update({ where: { id: editionId }, data: { featherAuto: !!on } });
  await prisma.contestWiki.updateMany({ where: { featherCode: { not: '' }, contest: { editionId, deletedAt: null } }, data: { featherAuto: !!on } });
  if (!on) await reviewIfUnsynced();
  await audit.record({ actorId, action: on ? 'feather.umbrella.on' : 'feather.umbrella.off', entityType: 'Edition', entityId: editionId, details: { code: edition.featherCode } });
  return edition;
}

export async function unlinkUmbrella({ actorId, editionId }: { actorId: number; editionId: number }): Promise<void> {
  const before = await prisma.edition.findUnique({ where: { id: editionId }, select: { featherCode: true } });
  await prisma.contestWiki.updateMany({ where: { featherCode: { not: '' }, contest: { editionId, deletedAt: null } }, data: { featherAuto: false } });
  await reviewIfUnsynced();
  await prisma.edition.update({ where: { id: editionId }, data: { featherCode: '', featherAuto: true, featherSyncedAt: null } });
  await audit.record({ actorId, action: 'feather.umbrella.unlink', entityType: 'Edition', entityId: editionId, details: { code: before && before.featherCode } });
}

export async function syncUmbrellas(): Promise<number> {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const rows = await prisma.edition.findMany({ where: { featherCode: { not: '' }, featherAuto: true, deletedAt: null, OR: [{ endDate: null }, { endDate: { gte: since } }] }, select: { id: true, featherCode: true } });
  for (const row of rows) {
    try { await syncUmbrella(row.id); } catch (err) { console.warn(`Feather umbrella ${row.featherCode}: ${(err as Error).message}`); }
  }
  return rows.length;
}

export async function syncAll(): Promise<number> {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const rows = await prisma.contestWiki.findMany({
    where: { featherCode: { not: '' }, featherAuto: true, featherTrackOnly: false, status: 'active', contest: { deletedAt: null, OR: [{ endDate: null }, { endDate: { gte: since } }] } },
  });
  for (const row of rows) {
    try { await sync(row); } catch (err) { console.warn(`Feather sync ${row.featherCode}: ${(err as Error).message}`); }
  }
  return rows.length;
}
