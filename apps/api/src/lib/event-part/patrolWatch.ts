// The Patrol room's article watch: an event's entered articles (and photo files) checked against their
// wikis now — deleted, turned into a redirect, moved, much shorter or much longer since the decision — and
// their words and revisions brought up to date where the event's rule lets them follow the wiki.
import { prisma } from '@zury/db';
import { wikiApi, urls, wordCount, entryMetadata, notification, participation, eventTypes, articleWatch, eventContext } from '@zury/core';
import type { Loose } from '@zury/core';

const SHRINK = 0.2; // a fall of a fifth or more in words after the decision is worth a look
const DECIDED = ['approved', 'rejected', 'disqualified'];
const WORDS_AT = ['deadline', 'event', 'reviews', 'review', 'submit', 'always'];
const UNDECIDED = { notIn: [...DECIDED, 'withdrawn'] };

const parse = (s: unknown): Loose => { try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };
const norm = (t: unknown) => String(t || '').replace(/_/g, ' ').trim();
const pageIdOf = (s: Loose, m: Loose): number | null => m.pageId || Number(String(s.pageKey || '').split(':')[1]) || null;

function ruleOf(settings: Loose | null) {
  const r = participation.read(settings).rules as Loose;
  return { ownWords: r.ownWords === 'on', wordsAt: WORDS_AT.includes(r.wordsAt) ? r.wordsAt : 'deadline' };
}
function pinTime(contest: Loose, wordsAt: string): Date | null {
  const t = wordsAt === 'deadline' ? contest.submissionDeadline || contest.endDate : wordsAt === 'event' ? contest.endDate : null;
  return t ? new Date(t) : null;
}

/** What the Patrol room lists for an entry: its open flags. */
export function flagsOf(s: Loose): string[] {
  const w = parse(s.metadata).watch || {};
  const out: string[] = [];
  if (['deleted', 'redirect', 'moved'].includes(w.state) && !(w.seen && w.seen[w.state])) out.push(w.state);
  if (w.shrunk) out.push('shrunk');
  if (w.grew && !(w.seen && w.seen.grew)) out.push('grew');
  return out;
}

async function pageInfo(wiki: string, ids: number[]): Promise<Map<number, Loose>> {
  const out = new Map<number, Loose>();
  const data = await wikiApi.get(wiki, { action: 'query', prop: 'info', pageids: ids.join('|') });
  for (const p of data.query?.pages || []) out.set(p.pageid, p);
  return out;
}

// The page's last revision at or before a time, with its text.
async function revisionAt(wiki: string, pageId: number, when: Date) {
  const data = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', pageids: String(pageId), rvstart: new Date(when).toISOString(), rvdir: 'older', rvlimit: '1', rvprop: 'ids|size|timestamp|content', rvslots: 'main' });
  const r = data.query?.pages?.[0]?.revisions?.[0];
  if (!r) return null;
  return { revid: r.revid as number, size: r.size as number, timestamp: r.timestamp as string, text: (r.slots?.main?.content || '') as string };
}

// Words the participant added between the event's start and end, their own edits only.
async function ownWordsDuring({ wiki, pageId, contest, participantId }: { wiki: string; pageId: number; contest: Loose; participantId: number }): Promise<number | null> {
  const user = await prisma.user.findUnique({ where: { id: participantId }, select: { username: true } });
  if (!user) return null;
  const start = new Date(contest.startDate).toISOString();
  const end = (contest.endDate ? new Date(contest.endDate) : new Date()).toISOString();
  let total = 0;
  let cont: Loose = {};
  for (let round = 0; round < 10; round += 1) {
    const data = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', pageids: String(pageId), rvprop: 'ids|user', rvstart: start, rvend: end, rvdir: 'newer', rvlimit: '50', ...cont });
    const revs = data.query?.pages?.[0]?.revisions || [];
    for (const r of revs) {
      if (norm(r.user) !== norm(user.username)) continue;
      const diff = await wikiApi.get(wiki, { action: 'compare', fromrev: String(r.parentid || 0), torev: String(r.revid), prop: 'diff', difftype: 'inline' }).catch(() => null);
      const html: string = diff?.compare?.body || '';
      const added = [...html.matchAll(/<ins[^>]*>([\s\S]*?)<\/ins>/g)].map((x) => x[1]).join(' ');
      const removed = [...html.matchAll(/<del[^>]*>([\s\S]*?)<\/del>/g)].map((x) => x[1]).join(' ');
      const strip = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/\{\{[^}]*\}\}/g, ' ').replace(/<ref[\s\S]*?<\/ref>/g, ' ');
      total += entryMetadata.countWords(strip(added)) - entryMetadata.countWords(strip(removed));
    }
    if (!data.continue) break;
    cont = data.continue;
  }
  return Math.max(0, total);
}

/** Checks the entries of one event (or only ids); returns how many changed. */
export async function checkEvent(contest: Loose, settings: Loose, { force = false, ids = null as number[] | null, recount = false } = {}): Promise<number> {
  const live = articleWatch.running(contest);
  const { ownWords, wordsAt } = ruleOf(settings);
  const frozen = eventContext.resultsFinal(contest, settings);
  const pinAt = pinTime(contest, wordsAt);
  const pinEnd = !!pinAt && pinAt.getTime() < Date.now() && !frozen ? pinAt : null;
  const reviewsLeft = wordsAt === 'reviews' ? (await prisma.submission.count({ where: { contestId: contest.id, status: UNDECIDED } })) > 0 : true;
  const deadline = contest.submissionDeadline || contest.endDate;
  const open = live && (!deadline || new Date(deadline).getTime() >= Date.now());
  const warnLow = open && (participation.read(settings).rules as Loose).warnLow !== 'off' && settings.participantNotificationsEnabled !== false;
  let tc: Loose = {};
  try { tc = eventTypes.readTypeConfig(contest.type, settings.typeConfig) || {}; } catch { tc = {}; }
  const minFor = (m: Loose) => (m.kind === 'improved' && tc.allowExpansions ? (Number(tc.minAddedWords) > 0 ? Number(tc.minAddedWords) : Number(tc.minWordCount) || 0) : Number(tc.minWordCount) || 0);
  const lowTold: { s: Loose; words: number; min: number }[] = [];
  let changed = 0;
  let fetched = 0;
  const MAX_FETCH = force || recount ? Infinity : 1500;
  const now = new Date().toISOString();
  let cursor = 0;
  for (;;) {
    const entries = await prisma.submission.findMany({
      where: { contestId: contest.id, entryType: { in: ['article', 'file'] }, status: { not: 'withdrawn' }, id: { gt: cursor, ...(ids && { in: ids }) } },
      select: { id: true, entryType: true, wiki: true, title: true, pageKey: true, revId: true, wordCount: true, status: true, metadata: true, participantId: true, url: true },
      orderBy: { id: 'asc' }, take: 1000,
    });
    if (!entries.length) break;
    cursor = entries[entries.length - 1].id;
    const byWiki = new Map<string, { s: Loose; m: Loose; pid: number }[]>();
    for (const s of entries) {
      const m = parse(s.metadata);
      const pid = pageIdOf(s, m);
      if (!pid) continue;
      if (!byWiki.has(s.wiki)) byWiki.set(s.wiki, []);
      byWiki.get(s.wiki)!.push({ s, m, pid });
    }
    for (const [wiki, list] of byWiki) {
      for (let i = 0; i < list.length; i += 50) {
        const chunk = list.slice(i, i + 50);
        let info: Map<number, Loose>;
        try { info = await pageInfo(wiki, chunk.map((x) => x.pid)); } catch { continue; }
        for (const { s, m, pid } of chunk) {
          const p = info.get(pid);
          if (!p) continue;
          const watch: Loose = { ...(m.watch || {}) };
          const data: Loose = {};
          let meta: Loose = { ...m };
          const before = JSON.stringify(watch);
          if (p.missing) {
            watch.state = 'deleted';
          } else if (p.redirect) {
            watch.state = 'redirect';
          } else {
            if (norm(p.title) !== norm(s.title)) {
              watch.state = 'moved';
              watch.movedFrom = s.title;
              watch.movedAt = now;
              data.title = p.title;
              data.url = urls.pageUrl(wiki, p.title) || s.url;
              meta.title = p.title;
            } else if (watch.state === 'deleted' || watch.state === 'redirect') {
              watch.state = 'restored';
            }
            meta.currentRevId = p.lastrevid;
            meta.currentSize = p.length;
            if (pinEnd && s.entryType === 'article' && !force && !m.pinnedAtEnd && fetched++ < MAX_FETCH) {
              const at = await revisionAt(wiki, pid, pinEnd).catch(() => null);
              if (at) {
                data.revId = at.revid;
                let words = wordCount.countZtools(at.text, wiki);
                const totalWords = words;
                if (m.improvement && m.improvement.baseWords != null) { meta.improvement = { ...m.improvement, addedWords: Math.max(0, words - m.improvement.baseWords), addedBytes: at.size - m.improvement.baseBytes }; words = meta.improvement.addedWords; }
                if (ownWords && contest.startDate) {
                  const own = await ownWordsDuring({ wiki, pageId: pid, contest, participantId: s.participantId }).catch(() => null);
                  if (own != null) { meta.ownWords = own; words = own; }
                }
                data.wordCount = words;
                meta = { ...meta, sizeBytes: at.size, pinnedAtEnd: at.timestamp, wordCount: meta.improvement ? totalWords : words };
              }
            }
            if (s.entryType === 'file' && m.file && !('sha1' in m.file) && fetched++ < MAX_FETCH) {
              const fresh: Loose | null = await entryMetadata.fetchEntryMetadata({ wiki, pageId: pid }, { language: contest.language }).catch(() => null);
              if (fresh && fresh.exists && fresh.file) meta = { ...meta, file: { ...m.file, ...fresh.file } };
            }
            if (!frozen && articleWatch.wordsFollow(contest, settings, s.status, { force, reviewsLeft }) && p.lastrevid && (recount || p.lastrevid !== s.revId) && fetched++ < MAX_FETCH) {
              const fresh: Loose | null = await entryMetadata.fetchEntryMetadata({ wiki, pageId: pid }, { language: contest.language, wordCountMethod: settings.wordCountMethod || 'auto' }).catch(() => null);
              if (fresh && fresh.exists) {
                data.revId = fresh.revId ?? p.lastrevid;
                let words = fresh.wordCount ?? s.wordCount;
                if (m.improvement && m.improvement.baseWords != null && fresh.wordCount != null) { meta.improvement = { ...m.improvement, addedWords: Math.max(0, fresh.wordCount - m.improvement.baseWords), addedBytes: (fresh.sizeBytes ?? 0) - m.improvement.baseBytes }; words = meta.improvement.addedWords; }
                if (ownWords && contest.startDate) {
                  const own = await ownWordsDuring({ wiki, pageId: pid, contest, participantId: s.participantId }).catch(() => null);
                  if (own != null) { meta.ownWords = own; words = own; }
                }
                data.wordCount = words;
                meta = { ...meta, ...fresh, ...(meta.ownWords != null && { ownWords: meta.ownWords }), ...(meta.improvement && { improvement: meta.improvement, kind: 'improved' }), entryType: m.entryType || fresh.entryType, createdAt: m.createdAt || fresh.createdAt, creator: m.creator || fresh.creator, currentRevId: fresh.revId, updatedFromWikiAt: now };
              }
            }
          }
          if (s.status === 'rejected' && m.sizeBytes && p.length && !p.missing) {
            if (p.length >= m.sizeBytes * 1.2 && p.length - m.sizeBytes >= 1000) watch.grew = { from: m.sizeBytes, to: p.length };
            else delete watch.grew;
          }
          if (DECIDED.includes(s.status)) {
            if (watch.decidedWords == null) watch.decidedWords = s.wordCount ?? null;
            const nowWords = data.wordCount ?? s.wordCount;
            if (watch.decidedWords && nowWords != null && nowWords < watch.decidedWords * (1 - SHRINK) && !watch.shrinkSeen) watch.shrunk = { from: watch.decidedWords, to: nowWords };
            else if (watch.shrunk && nowWords != null && nowWords >= watch.decidedWords * (1 - SHRINK)) delete watch.shrunk;
          }
          if (data.wordCount != null && data.wordCount !== s.wordCount) {
            const log = Array.isArray(m.wordsLog) ? m.wordsLog.slice(-29) : s.wordCount != null ? [[null, s.wordCount, s.revId ?? null]] : [];
            meta.wordsLog = [...log, [now, data.wordCount, data.revId ?? s.revId ?? null]].slice(-30);
          }
          const min = warnLow ? minFor(meta) : 0;
          if (min > 0 && data.wordCount != null && ['pending', 'validated', 'invalid', 'approved'].includes(s.status)) {
            if (data.wordCount < min && (s.wordCount ?? 0) >= min && !watch.lowWords) { watch.lowWords = { from: s.wordCount, to: data.wordCount, min, at: now }; lowTold.push({ s, words: data.wordCount, min }); }
            else if (data.wordCount >= min && watch.lowWords) delete watch.lowWords;
          }
          if (!live) { watch.survives = !p.missing && !p.redirect; watch.survivalAt = now; }
          watch.checkedAt = now;
          meta.watch = watch;
          if (JSON.stringify(watch) !== before) changed += 1;
          await prisma.submission.update({ where: { id: s.id }, data: { ...data, metadata: JSON.stringify(meta) } }).catch(() => null);
        }
      }
    }
    if (entries.length < 1000) break;
  }
  const base = contest.path || `/contest/${contest.id}`;
  for (const { s, words, min } of lowTold) {
    await notification.notify(s.participantId, {
      kind: 'entry.lowWords',
      message: 'Your entry “{title}” in {event} now has {n} words; at least {min} are needed. Add more before the event ends.',
      params: { title: s.title, event: contest.title, n: words, min },
      link: `${base}/submissions?mine=1`,
      contestId: contest.id,
    }).catch(() => null);
  }
  return changed;
}

const AFTER_END_DAYS = 60; // deletion and move checks go on this long after an event ends

let progress: { events: number; done: number; words: number; startedAt: string; finishedAt: string | null } | null = null;
/**
 * Every half hour: running events, events that ended in the last AFTER_END_DAYS, and older ones whose
 * reviews are not all done yet (not archived). recount: every article read again (the admin's "update now").
 */
export async function sweep({ recount = false } = {}): Promise<number> {
  const since = new Date(Date.now() - AFTER_END_DAYS * 86400000);
  const events = await prisma.contest.findMany({
    where: { deletedAt: null, status: { notIn: ['draft', 'cancelled'] }, OR: [{ endDate: null }, { endDate: { gte: since } }, { status: { not: 'archived' }, submissions: { some: { status: UNDECIDED } } }] },
    include: { settings: true },
  });
  let total = 0;
  if (recount) progress = { events: events.length, done: 0, words: 0, startedAt: new Date().toISOString(), finishedAt: null };
  for (const { settings, ...contest } of events as Loose[]) {
    // Older than AFTER_END_DAYS: only events whose words follow the reviews, never the others' settled counts.
    const old = contest.endDate && new Date(contest.endDate) < since;
    if (settings && (!old || ['reviews', 'review', 'always'].includes(ruleOf(settings).wordsAt))) {
      try {
        const n = await checkEvent(contest, settings, { recount });
        total += n;
        if (recount && progress) progress.words += n;
      } catch (err) { console.error(`Article watch "${contest.title}": ${(err as Error).message}`); }
    }
    if (recount && progress) progress.done += 1;
  }
  if (recount && progress) progress.finishedAt = new Date().toISOString();
  return total;
}

let recounting: Promise<unknown> | null = null;
/** The admin's "update now": started in the background; false when one is already running. */
export function recountAll(): boolean {
  if (recounting) return false;
  recounting = sweep({ recount: true }).catch((err) => { console.error(`Word recount failed: ${(err as Error).message}`); }).finally(() => { recounting = null; });
  return true;
}
/** How far the admin's recount is (null: none since the server started). */
export const recountProgress = () => (progress ? { ...progress, running: !!recounting } : null);
