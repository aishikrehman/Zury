import { prisma } from '@zury/db';
import { config, wikiApi, wordCount as words, urls, audit, lifecycle, userDirectory } from '@zury/core';
import type { Loose } from '@zury/core';
import { setProgress } from './progress';
import * as syncLog from './syncLog';
import { addWiki, EventWikiError } from './wikis';
import { createEvent, IMPORTED } from './events';
import type { Parsed } from './form';
import { reviewIfUnsynced } from './syncReview';

export type Placement = Parsed['series'];

const API = 'https://fountain.toolforge.org/api/editathons';
export class FountainError extends Error {}


export function parseCode(input: unknown): string {
  const s = String(input || '').trim();
  const m = s.match(/editathons\/([^/?#\s]+)/);
  let code = m ? m[1] : s;
  try { code = decodeURIComponent(code); } catch {}
  return /^[\w.-]{1,100}$/.test(code) ? code : '';
}

export async function fetchEditathon(code: string): Promise<Loose> {
  let res: Response;
  try {
    res = await fetch(`${API}/${encodeURIComponent(code)}`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new FountainError('Could not reach Fountain. Try again in a moment.');
  }
  if (res.status === 404) throw new FountainError('No Fountain editathon has this code.');
  if (!res.ok) throw new FountainError(`Fountain returned HTTP ${res.status}.`);
  const data = (await res.json()) as Loose;
  if (!data || !data.code) throw new FountainError('No Fountain editathon has this code.');
  return data;
}

const FOUNTAIN_PROJECTS: Record<string, string> = { voy: 'wikivoyage', s: 'wikisource', q: 'wikiquote', b: 'wikibooks', n: 'wikinews', v: 'wikiversity', wikt: 'wiktionary' };
export function wikiOf(editathon: Loose): string {
  const raw = String(editathon.wiki || '');
  const [prefix, lang] = raw.includes(':') ? raw.split(':') : ['', raw];
  const project = FOUNTAIN_PROJECTS[prefix] || 'wikipedia';
  return urls.hostToDbname(`${lang}.${project}.org`) || `${lang.replace(/-/g, '_')}${project === 'wikipedia' ? 'wiki' : project}`;
}

export function decision(article: Loose, marksConfig: Loose = {}): { status: string; score: number | null } {
  const marks = ((article.marks || []) as Loose[]).filter((m) => m && m.marks && Object.keys(m.marks).length);
  if (!marks.length) return { status: 'pending', score: null };
  const rejected = marks.some((m) => [1, 2].includes(Number(m.marks['0'])));
  const valueOf = (criterion: string, pos: unknown) => { const opt = marksConfig[criterion]?.values?.[Number(pos)]; return opt ? Number(opt.value) || 0 : 0; };
  const points = marks.map((m) => Object.entries(m.marks).reduce((a: number, [c, pos]) => a + valueOf(c, pos), 0));
  return { status: rejected ? 'rejected' : 'approved', score: points.reduce((a, b) => a + b, 0) / points.length };
}

export function reviewOf(mark: Loose, marksConfig: Loose = {}) {
  const valueOf = (criterion: string, pos: unknown) => Number(marksConfig[criterion]?.values?.[Number(pos)]?.value) || 0;
  const reject = [1, 2].includes(Number(mark.marks['0']));
  return { decision: reject ? 'reject' : 'accept', points: Object.entries(mark.marks).reduce((a: number, [c, pos]) => a + valueOf(c, pos), 0), comment: String(mark.comment || '').slice(0, 2000) };
}


export async function pageIds(wiki: string, titles: string[]): Promise<Map<string, number>> {
  const ids = new Map<string, number>();
  const batches: string[][] = [];
  let cur: string[] = [];
  let len = 0;
  for (const t of titles) {
    const n = encodeURIComponent(t).length + 3;
    if (cur.length && (cur.length >= 50 || len + n > 6000)) { batches.push(cur); cur = []; len = 0; }
    cur.push(t);
    len += n;
  }
  if (cur.length) batches.push(cur);
  const all: Loose[] = [];
  for (let i = 0; i < batches.length; i += 4) all.push(...(await Promise.all(batches.slice(i, i + 4).map((batch) => wikiApi.get(wiki, { action: 'query', titles: batch.join('|'), redirects: '1' }) as Promise<Loose>))));
  for (const data of all) {
    const q = data.query || {};
    const back = new Map<string, string>([...(q.normalized || []), ...(q.redirects || [])].map((r: Loose) => [r.to, r.from]));
    for (const p of (q.pages || []) as Loose[]) {
      if (p.missing || !p.pageid) continue;
      ids.set(p.title, p.pageid);
      if (back.has(p.title)) ids.set(back.get(p.title)!, p.pageid);
    }
  }
  return ids;
}

export async function wordCounts(wiki: string, pageids: number[], method?: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ztools = words.methodFor(wiki, method) === 'ztools';
  if (!ztools) {
    for (const id of pageids) {
      const n = await words.renderedWords(wiki, { pageId: id }, method).catch(() => null);
      if (n != null) out.set(String(id), n);
    }
    return out;
  }
  for (let i = 0; i < pageids.length; i += 20) {
    const batch = pageids.slice(i, i + 20).join('|');
    const data: Loose = ztools
      ? await wikiApi.get(wiki, { action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', pageids: batch })
      : await wikiApi.get(wiki, { action: 'query', prop: 'extracts', explaintext: '1', exlimit: 'max', pageids: batch });
    for (const p of (data.query?.pages || []) as Loose[]) {
      const text = ztools ? p.revisions?.[0]?.slots?.main?.content : p.extract;
      if (text != null) out.set(String(p.pageid), ztools ? words.countZtools(text, wiki) : words.countPlain(text));
    }
  }
  return out;
}

export async function finalCounts(wiki: string, pageids: number[], at: Date, method?: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const ztools = words.methodFor(wiki, method) === 'ztools';
  for (const id of pageids) {
    try {
      const data: Loose = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', rvprop: ztools ? 'content' : 'ids', rvslots: 'main', pageids: String(id), rvstart: at.toISOString(), rvdir: 'older', rvlimit: '1' });
      const rev = data.query?.pages?.[0]?.revisions?.[0];
      if (!ztools) {
        out.set(String(id), rev?.revid ? (await words.renderedWords(wiki, { revId: rev.revid }, method)) ?? 0 : 0);
        continue;
      }
      const text = rev?.slots?.main?.content;
      out.set(String(id), text == null ? 0 : ztools ? words.countZtools(text, wiki) : words.countPlain(String(text).replace(/<[^>]+>|\{\{[^}]*\}\}|\[\[|\]\]|'''?/g, ' ')));
    } catch {
    }
  }
  return out;
}

export async function ensureMember(contestId: number, userId: number, role: string, wiki: string, actorId: number | null, source = 'fountain'): Promise<void> {
  const key = { contestId, userId, role, wiki };
  if (await prisma.contestMembership.findUnique({ where: { contestId_userId_role_wiki: key }, select: { id: true } })) return;
  await prisma.contestMembership.upsert({ where: { contestId_userId_role_wiki: key }, update: {}, create: { ...key, assignedById: actorId } });
  await audit.record({ actorId, contestId, action: 'membership.added', entityType: 'User', entityId: userId, details: { role, wiki: wiki || undefined, source } }).catch(() => null);
}

export async function mergeRepeats(contestId: number, wiki: string): Promise<void> {
  const rows = await prisma.submission.groupBy({ by: ['pageKey'], where: { contestId, wiki, status: { not: 'withdrawn' } }, _count: { _all: true }, having: { pageKey: { _count: { gt: 1 } } } });
  for (const r of rows) {
    const same = await prisma.submission.findMany({ where: { contestId, wiki, pageKey: r.pageKey, status: { not: 'withdrawn' } }, orderBy: { id: 'asc' }, select: { id: true, status: true } });
    for (const extra of same.slice(1)) {
      await prisma.submission.update({ where: { id: extra.id }, data: { status: 'withdrawn', history: { create: { actorId: null, action: 'merged', previousValue: extra.status, newValue: 'withdrawn', note: 'The same page twice; the first entry stays.' } } } });
    }
  }
}

export function people() {
  const seen = new Map<string, Loose | null>();
  return async (name: string): Promise<Loose | null> => {
    if (!name) return null;
    if (!seen.has(name)) seen.set(name, await userDirectory.findOrImport(name).catch(() => null));
    return seen.get(name) || null;
  };
}

async function syncReviews(contestId: number, submissionId: number, article: Loose, marksConfig: Loose, person: (n: string) => Promise<Loose | null>, ensureJury: (id: number) => Promise<void>) {
  if (!(article.marks || []).length) return;
  const had = new Map((await prisma.review.findMany({ where: { submissionId }, select: { jurorId: true, decision: true, points: true, comment: true, source: true } })).map((r) => [r.jurorId, r]));
  for (const m of (article.marks || []) as Loose[]) {
    const name = m && (m.user || m.username || m.juror);
    if (!name || !m.marks || !Object.keys(m.marks).length) continue;
    const juror = await person(name);
    if (!juror) continue;
    await ensureJury(juror.id);
    const r = reviewOf(m, marksConfig);
    const old = had.get(juror.id);
    if (old && old.decision === r.decision && Number(old.points) === Number(r.points) && (old.comment || '') === (r.comment || '') && old.source === 'fountain') continue;
    await prisma.review.upsert({
      where: { submissionId_jurorId: { submissionId, jurorId: juror.id } },
      update: { decision: r.decision, points: r.points, comment: r.comment, source: 'fountain' },
      create: { contestId, submissionId, jurorId: juror.id, decision: r.decision, points: r.points, comment: r.comment, source: 'fountain' },
    });
  }
}


const running = new Set<number>();

export async function sync(eventWiki: Loose, { actorId = null }: { actorId?: number | null } = {}): Promise<{ added: number; updated: number; total: number } | null> {
  if (eventWiki.fountainTrackOnly) return null;
  if (running.has(eventWiki.id)) throw new FountainError('This Fountain editathon is being brought in already. Wait for it to finish.');
  running.add(eventWiki.id);
  setProgress('fountain', eventWiki.fountainCode, { done: 0, total: 0 });
  const started = Date.now();
  try {
    const result = await syncOnce(eventWiki, actorId);
    await syncLog.record(eventWiki.id, 'fountain', { actorId, started, result });
    return result;
  } catch (error) {
    await syncLog.record(eventWiki.id, 'fountain', { actorId, started, error });
    throw error;
  } finally {
    running.delete(eventWiki.id);
    setProgress('fountain', eventWiki.fountainCode, null);
  }
}

export async function syncWiki(eventWikiId: number, opts: { actorId?: number | null } = {}) {
  const row = await prisma.contestWiki.findFirst({ where: { id: eventWikiId, fountainCode: { not: '' } } });
  if (!row) throw new FountainError('This wiki does not follow a Fountain editathon.');
  return sync(row, opts);
}

async function syncOnce(eventWiki: Loose, actorId: number | null) {
  const code: string = eventWiki.fountainCode;
  const editathon = await fetchEditathon(code);
  const { contestId, wiki } = eventWiki as { contestId: number; wiki: string };
  const person = people();
  for (const name of (editathon.jury || []) as string[]) {
    const u = await person(name);
    if (u) await ensureMember(contestId, u.id, 'jury', wiki, actorId);
  }

  const articles = (editathon.articles || []) as Loose[];
  await mergeRepeats(contestId, wiki);
  const prog = { done: 0, total: articles.length };
  setProgress('fountain', code, prog);
  const ids = await pageIds(wiki, [...new Set(articles.map((a) => String(a.name || '')).filter(Boolean))]);
  const existing = await prisma.submission.findMany({ where: { contestId, wiki }, select: { id: true, pageKey: true, status: true, score: true, wordCount: true, metadata: true } });
  const settings = await prisma.contestSettings.findUnique({ where: { contestId }, select: { wordCountMethod: true } });
  const byKey = new Map<string, Loose>(existing.map((s) => [s.pageKey, s]));
  const fidOf = (s: Loose): number => { try { return Number(JSON.parse(s.metadata || '{}').fountainId) || 0; } catch { return 0; } };
  const live = new Map<number, number | undefined>(articles.filter((a) => Number(a.id)).map((a) => [Number(a.id), ids.get(a.name)]));
  const drop = async (s: Loose, note: string) => {
    await prisma.submission.update({ where: { id: s.id }, data: { status: 'withdrawn', history: { create: { actorId: null, action: 'merged', previousValue: s.status, newValue: 'withdrawn', note } } } });
    s.status = 'withdrawn';
  };
  const groups = new Map<number, Loose[]>();
  for (const s of existing) { const f = fidOf(s); if (f && s.status !== 'withdrawn') { if (!groups.has(f)) groups.set(f, []); groups.get(f)!.push(s); } }
  for (const [f, list] of groups) {
    if (list.length < 2) continue;
    const page = live.get(f);
    const keep = list.find((s) => page && s.pageKey === `${wiki}:${page}`) || [...list].sort((x, y) => x.id - y.id)[0];
    for (const s of list) if (s !== keep) await drop(s, 'The same Fountain entry twice; one stays.');
  }
  const gone = [...groups.keys()].filter((f) => !live.has(f));
  if (live.size && gone.length <= Math.max(5, Math.ceil(live.size * 0.02))) {
    for (const f of gone) for (const s of groups.get(f)!) if (s.status !== 'withdrawn') await drop(s, 'No longer on Fountain.');
  }
  const byFid = new Map<number, Loose>(existing.filter((s) => fidOf(s) && s.status !== 'withdrawn').map((s) => [fidOf(s), s]));
  const shelved = new Set(existing.filter((s) => fidOf(s) && s.status === 'withdrawn').map((s) => fidOf(s)));
  const finish = editathon.finish ? new Date(editathon.finish) : null;
  const ended = !!finish && Date.now() > finish.getTime();
  const isFinal = (s: Loose) => { try { return Boolean(JSON.parse(s.metadata || '{}').wordsAtFinish); } catch { return false; } };
  const allIds = [...new Set(ids.values())];
  const counts = ended
    ? await finalCounts(wiki, allIds.filter((id) => !byKey.has(`${wiki}:${id}`) || !isFinal(byKey.get(`${wiki}:${id}`)!)), finish!, settings?.wordCountMethod || undefined)
    : await wordCounts(wiki, allIds, settings?.wordCountMethod || undefined).catch(() => new Map<string, number>());
  let added = 0;
  let updated = 0;
  let decided = 0;
  const juryDone = new Set<number>();
  const ensureJury = async (id: number) => { if (!juryDone.has(id)) { juryDone.add(id); await ensureMember(contestId, id, 'jury', wiki, actorId); } };

  for (const a of articles) {
    prog.done += 1;
    const pageid = ids.get(a.name);
    const fid = Number(a.id) || 0;
    const idKey = String(pageid || '');
    const pageKey = `${wiki}:${pageid}`;
    const onPage = pageid ? byKey.get(pageKey) : undefined;
    const have = (fid && byFid.get(fid)) || (onPage && (!fid || !fidOf(onPage) || fidOf(onPage) === fid) ? onPage : undefined);
    if (!pageid && !have) continue;
    if (have ? have.status === 'withdrawn' : fid && shelved.has(fid)) continue;
    let { status, score } = decision(a, editathon.marks);
    const ownPage = !!have && !!pageid && have.pageKey === pageKey;
    const wordCount = ownPage && counts.has(idKey) ? counts.get(idKey)! : null;
    if (have) {
      if (status === 'pending') { status = have.status; score = have.score; }
      const newWords = wordCount ?? have.wordCount;
      const markFinal = ended && ownPage && counts.has(idKey);
      if (have.status !== status || have.score !== score || have.wordCount !== newWords || markFinal) {
        const meta = markFinal ? JSON.stringify({ ...JSON.parse(have.metadata || '{}'), wordsAtFinish: finish!.toISOString() }) : undefined;
        await prisma.submission.update({ where: { id: have.id }, data: { status, score, wordCount: newWords, ...(meta && { metadata: meta }) } });
        updated++;
        if (have.status !== status || have.score !== score) decided++;
      }
      await syncReviews(contestId, have.id, a, editathon.marks || {}, person, ensureJury);
      continue;
    }
    const u = await person(a.user);
    if (!u) continue;
    await ensureMember(contestId, u.id, 'participant', '', actorId);
    const row = await prisma.submission.create({
      data: {
        contestId, wiki, pageKey, status, score, wordCount,
        participantId: u.id,
        submittedById: u.id,
        title: a.name,
        url: urls.pageUrl(wiki, a.name) || '',
        entryType: 'article',
        submittedAt: a.dateAdded ? new Date(a.dateAdded) : new Date(),
        metadata: JSON.stringify({ source: 'fountain', fountainId: a.id, ...(ended && counts.has(idKey) && { wordsAtFinish: finish!.toISOString() }) }),
      },
    });
    byKey.set(pageKey, row);
    await syncReviews(contestId, row.id, a, editathon.marks || {}, person, ensureJury);
    added++;
  }

  await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { fountainSyncedAt: new Date() } });
  return { added, updated, decided, total: articles.length };
}

export async function link({ actorId, contestId, input, trackOnly = false }: { actorId: number; contestId: number; input: unknown; trackOnly?: boolean }) {
  const code = parseCode(input);
  if (!code) throw new FountainError('Enter a Fountain editathon code or address.');
  const contest = await prisma.contest.findUnique({ where: { id: contestId } });
  if (!contest) throw new FountainError('No such event.');
  const e = await fetchEditathon(code);
  const wiki = wikiOf(e);
  let eventWiki: Loose | null = await prisma.contestWiki.findFirst({ where: { contestId, wiki } });
  if (!eventWiki) eventWiki = await addWiki({ actorId, contest, wiki });
  eventWiki = await prisma.contestWiki.update({ where: { id: eventWiki!.id }, data: { fountainCode: code, fountainTrackOnly: !!trackOnly } });
  await audit.record({ actorId, contestId, action: trackOnly ? 'fountain.tracked' : 'fountain.linked', entityType: 'ContestWiki', entityId: eventWiki.id, details: { code, wiki } });
  if (trackOnly) return { eventWiki, result: null };
  return { eventWiki, result: await sync(eventWiki, { actorId }) };
}

export async function unlink({ actorId, contestId, wikiId }: { actorId: number; contestId: number; wikiId: number }): Promise<void> {
  const w = await prisma.contestWiki.findFirst({ where: { id: wikiId, contestId } });
  if (!w) return;
  if (w.fountainTrackOnly) await prisma.contestWiki.update({ where: { id: w.id }, data: { fountainCode: '', fountainTrackOnly: false, fountainSyncedAt: null } });
  else { await prisma.contestWiki.update({ where: { id: w.id }, data: { fountainAuto: false } }); await reviewIfUnsynced(); }
  await audit.record({ actorId, contestId, action: 'fountain.unlinked', entityType: 'ContestWiki', entityId: w.id, details: { code: w.fountainCode } });
}

export async function unlinkAll({ actorId, contestId }: { actorId: number; contestId: number }): Promise<number> {
  const rows = await prisma.contestWiki.findMany({ where: { contestId, fountainCode: { not: '' } }, select: { id: true } });
  for (const r of rows) await unlink({ actorId, contestId, wikiId: r.id });
  return rows.length;
}

export async function importTracked({ actorId, contestId, wikiId }: { actorId: number; contestId: number; wikiId: number }) {
  const w = await prisma.contestWiki.findFirst({ where: { id: wikiId, contestId } });
  if (!w || !w.fountainCode) throw new FountainError('Nothing to import.');
  await prisma.contestWiki.update({ where: { id: w.id }, data: { fountainTrackOnly: false, fountainAuto: true } });
  return sync({ ...w, fountainTrackOnly: false }, { actorId });
}

export async function setAuto({ contestId, wikiId, on }: { contestId: number; wikiId: number; on: boolean }): Promise<void> {
  await prisma.contestWiki.updateMany({ where: { id: wikiId, contestId }, data: { fountainAuto: on } });
  if (!on) await reviewIfUnsynced();
}


const importing = new Set<string>();

export async function importEvent({ actorId, input, type = 'writing', placement = null, trackOnly = false }: { actorId: number; input: unknown; type?: string; placement?: Placement | null; trackOnly?: boolean }): Promise<{ contest: Loose; existed: boolean }> {
  const code = parseCode(input);
  if (!code) throw new FountainError('Enter a Fountain editathon code or address.');
  if (importing.has(code)) throw new FountainError('This Fountain editathon is being brought in already. Wait for it to finish.');
  importing.add(code);
  try {
    const linked = await prisma.contestWiki.findFirst({ where: { fountainCode: code, contest: { deletedAt: null } }, include: { contest: true } });
    if (linked) return { contest: linked.contest, existed: true };
    const e = await fetchEditathon(code);
    const wiki = wikiOf(e);
    const start = e.start ? new Date(e.start) : null;
    const finish = e.finish ? new Date(e.finish) : null;
    const contest = await createEvent({
      actorId,
      type,
      series: placement,
      contest: {
        slug: code.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'fountain',
        title: String(e.name || code).trim().slice(0, 1000),
        description: String(e.description || '').trim(),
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
    const eventWiki = await prisma.contestWiki.findFirst({ where: { contestId: contest.id, wiki } });
    if (!eventWiki) throw new EventWikiError('The event has no wiki.');
    await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { fountainCode: code, fountainTrackOnly: !!trackOnly } });
    await audit.record({ actorId, contestId: contest.id, action: trackOnly ? 'fountain.tracked' : 'fountain.imported', entityType: 'Contest', entityId: contest.id, details: { code } });
    if (!trackOnly) await sync({ ...eventWiki, fountainCode: code }, { actorId });
    return { contest, existed: false };
  } finally {
    importing.delete(code);
  }
}

export async function syncLevel({ actorId, seriesId = null, editionId = null, wait = false }: { actorId: number | null; seriesId?: number | null; editionId?: number | null; wait?: boolean }): Promise<{ wikis: number; added: number; updated: number; failed: string[] }> {
  const where = editionId ? { editionId } : { OR: [{ seriesId: seriesId! }, { editionOf: { seriesId: seriesId! } }] };
  const rows = await prisma.contestWiki.findMany({ where: { fountainCode: { not: '' }, fountainTrackOnly: false, contest: { deletedAt: null, ...where } } });
  const run = async () => {
    let added = 0;
    let updated = 0;
    const failed: string[] = [];
    for (const row of rows) {
      try {
        const r = await sync(row, { actorId });
        if (r) { added += r.added; updated += r.updated; }
      } catch (err) { failed.push(`${row.fountainCode}: ${(err as Error).message}`); }
    }
    return { wikis: rows.length, added, updated, failed };
  };
  if (wait) return run();
  run().catch(() => null);
  return { wikis: rows.length, added: 0, updated: 0, failed: [] };
}

export async function syncAll(): Promise<number> {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const rows = await prisma.contestWiki.findMany({
    where: { fountainCode: { not: '' }, fountainAuto: true, fountainTrackOnly: false, status: 'active', contest: { deletedAt: null, OR: [{ endDate: null }, { endDate: { gte: since } }] } },
  });
  for (const row of rows) {
    try { await sync(row); } catch (err) { console.warn(`Fountain sync ${row.fountainCode}: ${(err as Error).message}`); }
  }
  return rows.length;
}
