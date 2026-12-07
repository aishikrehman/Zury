// Keeps entered articles in step with their wikis.
// - Words: while the event runs, each article's words follow the wiki (latest revision). Once it
//   ends, each is pinned to the revision it had at the end time (asked of the wiki by time, so a
//   late check gives the same answer). Reviewers can still bring one up to date by hand until the
//   results are locked; after that (or once archived) words and revisions never change.
// - Always (also for some time after the end): a deleted article, one turned into a redirect, or
//   one moved to a new title is marked; a move brings the new title along.
// - A decided entry whose article shrank a lot afterwards is marked for a second look.
// The marks live in the entry's metadata ("watch") and show in the Patrol room.
const prisma = require('../config/prisma');
const wikiApi = require('../wiki/wikiApi');
const participation = require('./participationService');

const AFTER_END_DAYS = 60; // deletion/move checks continue this long after an event ends
const SHRINK = 0.2; // a fall of a fifth or more in words after the decision is worth a look
const DECIDED = ['approved', 'rejected', 'disqualified'];

const parse = (s) => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };
const norm = (t) => String(t || '').replace(/_/g, ' ').trim();
const pageIdOf = (s, m) => m.pageId || Number(String(s.pageKey || '').split(':')[1]) || null;

function ruleOf(settings) {
  const r = participation.read(settings).rules;
  return { revision: 'live', ownWords: r.ownWords === 'on', wordsAt: WORDS_AT.includes(r.wordsAt) ? r.wordsAt : 'deadline' };
}

// When an entry's words are counted (the event's setting):
// - deadline (the default): they follow the wiki until the submission deadline, then stay as the article
//   was at that moment;
// - event: the same with the event's end;
// - reviews: they follow the wiki (latest version) until every entry of the event is decided;
// - review: they follow the wiki until the entry itself is decided, then stay;
// - submit: as the article was when it was submitted;
// - always: they keep following the wiki, also after the end.
// Locked results (or an archived event) never change; a reviewer's "update" by hand always reads it again.
const WORDS_AT = ['deadline', 'event', 'reviews', 'review', 'submit', 'always'];
const UNDECIDED = { notIn: [...DECIDED, 'withdrawn'] };
// The moment words stop following the wiki for "deadline" and "event" (null: never).
function pinTime(contest, wordsAt) {
  const t = wordsAt === 'deadline' ? contest.submissionDeadline || contest.endDate : wordsAt === 'event' ? contest.endDate : null;
  return t ? new Date(t) : null;
}
function wordsFollow(contest, settings, status, { force = false, reviewsLeft = true, now = Date.now() } = {}) {
  if (require('./reviewService').resultsFinal(contest, settings)) return false;
  if (force) return true;
  const { wordsAt } = ruleOf(settings);
  if (wordsAt === 'always') return true;
  if (wordsAt === 'reviews') return reviewsLeft;
  if (wordsAt === 'review') return !DECIDED.includes(status);
  if (wordsAt === 'submit') return false;
  if (['completed', 'archived', 'cancelled'].includes(contest.status)) return false;
  const pin = pinTime(contest, wordsAt);
  return !pin || pin.getTime() >= now;
}

// Is the event still running (entries still follow the wiki)?
function running(contest, now = Date.now()) {
  if (['completed', 'archived', 'cancelled'].includes(contest.status)) return false;
  return !contest.endDate || new Date(contest.endDate).getTime() >= now;
}

// One batch of up to 50 pages of a wiki: id → { missing, redirect, title, lastrevid, length }.
async function pageInfo(wiki, ids) {
  const out = new Map();
  const data = await wikiApi.get(wiki, { action: 'query', prop: 'info', pageids: ids.join('|') });
  for (const p of data.query?.pages || []) out.set(p.pageid, p);
  return out;
}

// Checks the entries of one event; returns how many changed.
async function checkEvent(contest, settings, { force = false, ids = null, recount = false } = {}) {
  const live = running(contest);
  const { ownWords, wordsAt } = ruleOf(settings);
  const frozen = require('./reviewService').resultsFinal(contest, settings);
  // "deadline" / "event": once that moment has passed, each article is pinned to its revision at that moment (once).
  const pinAt = pinTime(contest, wordsAt);
  const pinEnd = !!pinAt && pinAt.getTime() < Date.now() && !frozen ? pinAt : null;
  const reviewsLeft = wordsAt === 'reviews' ? (await prisma.submission.count({ where: { contestId: contest.id, status: UNDECIDED } })) > 0 : true;
  // Until the submission deadline: an entry whose words fall below the minimum is told to its participant once
  // (again only after it has been back above), so it can be fixed in time. Off by the event's setting.
  const deadline = contest.submissionDeadline || contest.endDate;
  const open = live && (!deadline || new Date(deadline).getTime() >= Date.now());
  const warnLow = open && participation.read(settings).rules.warnLow !== 'off' && settings.participantNotificationsEnabled !== false;
  let tc = {};
  try { tc = require('../events/eventTypes').readTypeConfig(contest.type, settings.typeConfig) || {}; } catch { tc = {}; }
  const minFor = (m) => (m.kind === 'improved' && tc.allowExpansions ? (Number(tc.minAddedWords) > 0 ? Number(tc.minAddedWords) : Number(tc.minWordCount) || 0) : Number(tc.minWordCount) || 0);
  const lowTold = [];
  let changed = 0;
  let fetched = 0; // full page fetches this run (words); capped so big events spread over several runs
  const MAX_FETCH = force || recount ? Infinity : 1500;
  const now = new Date().toISOString();
  // In batches of 1000 entries, so a big event never sits in memory all at once.
  let cursor = 0;
  for (;;) {
  const entries = await prisma.submission.findMany({
    // Articles, and photo files (deleted, turned into a redirect or renamed on Commons).
    where: { contestId: contest.id, entryType: { in: ['article', 'file'] }, status: { not: 'withdrawn' }, id: { gt: cursor, ...(ids && { in: ids }) } },
    select: { id: true, entryType: true, wiki: true, title: true, pageKey: true, revId: true, wordCount: true, status: true, metadata: true, participantId: true, url: true },
    orderBy: { id: 'asc' }, take: 1000,
  });
  if (!entries.length) break;
  cursor = entries[entries.length - 1].id;
  const byWiki = new Map();
  for (const s of entries) {
    const m = parse(s.metadata);
    const pid = pageIdOf(s, m);
    if (!pid) continue;
    if (!byWiki.has(s.wiki)) byWiki.set(s.wiki, []);
    byWiki.get(s.wiki).push({ s, m, pid });
  }
  for (const [wiki, list] of byWiki) {
    for (let i = 0; i < list.length; i += 50) {
      const chunk = list.slice(i, i + 50);
      let info;
      try { info = await pageInfo(wiki, chunk.map((x) => x.pid)); } catch { continue; }
      for (const { s, m, pid } of chunk) {
        const p = info.get(pid);
        if (!p) continue;
        const watch = { ...(m.watch || {}) };
        const data = {};
        let meta = { ...m };
        const before = JSON.stringify(watch);
        if (p.missing) {
          watch.state = 'deleted';
        } else if (p.redirect) {
          watch.state = 'redirect';
        } else {
          if (norm(p.title) !== norm(s.title)) {
            // Moved: the entry follows its page to the new title.
            watch.state = 'moved';
            watch.movedFrom = s.title;
            watch.movedAt = now;
            data.title = p.title;
            data.url = require('../wiki/wikiUrls').pageUrl(wiki, p.title) || s.url;
            meta.title = p.title;
          } else if (watch.state === 'deleted' || watch.state === 'redirect') {
            watch.state = 'restored';
          }
          meta.currentRevId = p.lastrevid;
          meta.currentSize = p.length;
          // After the deadline (or the end): the revision as it stood at that moment, once.
          if (pinEnd && s.entryType === 'article' && !force && !m.pinnedAtEnd && fetched++ < MAX_FETCH) {
            const at = await revisionAt(wiki, pid, pinEnd).catch(() => null);
            if (at) {
              data.revId = at.revid;
              let words = require('../wiki/wordCount').countZtools(at.text, wiki);
              const totalWords = words;
              // An improved article counts the words added since the event began.
              if (m.improvement && m.improvement.baseWords != null) { meta.improvement = { ...m.improvement, addedWords: Math.max(0, words - m.improvement.baseWords), addedBytes: at.size - m.improvement.baseBytes }; words = meta.improvement.addedWords; }
              if (ownWords && contest.startDate) {
                const own = await ownWordsDuring({ wiki, pageId: pid, contest, participantId: s.participantId }).catch(() => null);
                if (own != null) { meta.ownWords = own; words = own; }
              }
              data.wordCount = words;
              meta = { ...meta, sizeBytes: at.size, pinnedAtEnd: at.timestamp, wordCount: meta.improvement ? totalWords : words };
            }
          }
          // Photo files checked before checksums and places were kept: fill them in once.
          if (s.entryType === 'file' && m.file && !('sha1' in m.file) && fetched++ < MAX_FETCH) {
            const fresh = await require('../wiki/entryMetadata').fetchEntryMetadata({ wiki, pageId: pid }, { language: contest.language }).catch(() => null);
            if (fresh && fresh.exists && fresh.file) meta = { ...meta, file: { ...m.file, ...fresh.file } };
          }
          // While running, and by hand (reviewers, organizers) until locked: the latest revision, words and all.
          if (!frozen && wordsFollow(contest, settings, s.status, { force, reviewsLeft }) && p.lastrevid && (recount || p.lastrevid !== s.revId) && fetched++ < MAX_FETCH) {
            const fresh = await require('../wiki/entryMetadata').fetchEntryMetadata({ wiki, pageId: pid }, { language: contest.language, wordCountMethod: settings.wordCountMethod || 'auto' }).catch(() => null);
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
        // A decided entry: remember its words at the decision; a big fall afterwards is marked.
        // Rejected, then much improved (a fifth more and at least 1,000 bytes): worth another look.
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
        // The word count's history (for reviewers): each change, when and at which revision; the last 30.
        if (data.wordCount != null && data.wordCount !== s.wordCount) {
          const log = Array.isArray(m.wordsLog) ? m.wordsLog.slice(-29) : s.wordCount != null ? [[null, s.wordCount, s.revId ?? null]] : [];
          meta.wordsLog = [...log, [now, data.wordCount, data.revId ?? s.revId ?? null]].slice(-30);
          if (recount && progress) progress.words += 1;
        }
        // Below the minimum now (it was enough before): the participant hears of it once.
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
  const notifications = require('./notificationService');
  const base = contest.path || `/contest/${contest.id}`;
  for (const { s, words, min } of lowTold) {
    await notifications.notify(s.participantId, {
      kind: 'entry.lowWords',
      message: 'Your entry “{title}” in {event} now has {n} words; at least {min} are needed. Add more before the event ends.',
      params: { title: s.title, event: contest.title, n: words, min },
      link: `${base}/submissions?mine=1`,
      contestId: contest.id,
    }).catch(() => null);
  }
  return changed;
}

// The page's last revision at or before a time, with its text.
async function revisionAt(wiki, pageId, when) {
  const data = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', pageids: String(pageId), rvstart: new Date(when).toISOString(), rvdir: 'older', rvlimit: '1', rvprop: 'ids|size|timestamp|content', rvslots: 'main' });
  const r = data.query?.pages?.[0]?.revisions?.[0];
  if (!r) return null;
  return { revid: r.revid, size: r.size, timestamp: r.timestamp, text: r.slots?.main?.content || '' };
}

// Words the participant added to the page between the event's start and end, their own edits
// only (what they removed is taken off; edits undone by others still count as made).
async function ownWordsDuring({ wiki, pageId, contest, participantId }) {
  const user = await prisma.user.findUnique({ where: { id: participantId }, select: { username: true } });
  if (!user) return null;
  const { countWords } = require('../wiki/entryMetadata');
  const start = new Date(contest.startDate).toISOString();
  const end = (contest.endDate ? new Date(contest.endDate) : new Date()).toISOString();
  let total = 0;
  let cont = {};
  for (let round = 0; round < 10; round += 1) {
    const data = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', pageids: String(pageId), rvprop: 'ids|user', rvstart: start, rvend: end, rvdir: 'newer', rvlimit: '50', ...cont });
    const revs = data.query?.pages?.[0]?.revisions || [];
    for (const r of revs) {
      if (norm(r.user) !== norm(user.username)) continue;
      // The plain text before and after this edit, compared by word count.
      const diff = await wikiApi.get(wiki, { action: 'compare', fromrev: String(r.parentid || 0), torev: String(r.revid), prop: 'diff', difftype: 'inline' }).catch(() => null);
      const html = diff?.compare?.body || '';
      const added = [...html.matchAll(/<ins[^>]*>([\s\S]*?)<\/ins>/g)].map((x) => x[1]).join(' ');
      const removed = [...html.matchAll(/<del[^>]*>([\s\S]*?)<\/del>/g)].map((x) => x[1]).join(' ');
      const strip = (h) => h.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/\{\{[^}]*\}\}/g, ' ').replace(/<ref[\s\S]*?<\/ref>/g, ' ');
      total += countWords(strip(added)) - countWords(strip(removed));
    }
    if (!data.continue) break;
    cont = data.continue;
  }
  return Math.max(0, total);
}

// Every half hour: running events, events that ended in the last AFTER_END_DAYS, and older ones whose
// reviews are not all done yet (not archived). recount: every article read again (the admin's "update all").
let progress = null;
async function sweep({ recount = false } = {}) {
  const since = new Date(Date.now() - AFTER_END_DAYS * 86400000);
  const events = await prisma.contest.findMany({
    where: { deletedAt: null, status: { notIn: ['draft', 'cancelled'] }, OR: [{ endDate: null }, { endDate: { gte: since } }, { status: { not: 'archived' }, submissions: { some: { status: UNDECIDED } } }] },
    include: { settings: true },
  });
  let total = 0;
  if (recount) progress = { events: events.length, done: 0, words: 0, startedAt: new Date().toISOString(), finishedAt: null };
  for (const { settings, ...contest } of events) {
    // Older than AFTER_END_DAYS: only events whose words follow the reviews, never the others' settled counts.
    const old = contest.endDate && new Date(contest.endDate) < since;
    if (settings && (!old || ['reviews', 'review', 'always'].includes(ruleOf(settings).wordsAt))) {
      try { total += await checkEvent(contest, settings, { recount }); } catch (err) { console.error(`Article watch "${contest.title}":`, err.message); }
    }
    if (recount) progress.done += 1;
  }
  if (recount) progress.finishedAt = new Date().toISOString();
  return total;
}
// The admin's "update all": started in the background; how far it is.
let running_ = null;
function recountAll() {
  if (running_) return false;
  running_ = sweep({ recount: true }).catch((err) => { console.error('Word recount failed:', err.message); }).finally(() => { running_ = null; });
  return true;
}
const recountProgress = () => (progress ? { ...progress, running: !!running_ } : null);

// Marks a flag as looked at (it stays in the entry's record).
async function markSeen(submission, kind) {
  const m = parse(submission.metadata);
  const watch = { ...(m.watch || {}) };
  if (kind === 'shrunk') { watch.shrinkSeen = true; delete watch.shrunk; } else if (kind === 'split') { watch.seen = { ...(watch.seen || {}), split: new Date().toISOString() }; } else if (kind === 'grew') { watch.seen = { ...(watch.seen || {}), grew: new Date().toISOString() }; } else { watch.seen = { ...(watch.seen || {}), [watch.state]: new Date().toISOString() }; }
  await prisma.submission.update({ where: { id: submission.id }, data: { metadata: JSON.stringify({ ...m, watch }) } });
}

// What the Patrol room lists for an event: open flags, newest first.
function flagsOf(s) {
  const w = parse(s.metadata).watch || {};
  const out = [];
  if (['deleted', 'redirect', 'moved'].includes(w.state) && !(w.seen && w.seen[w.state])) out.push(w.state);
  if (w.shrunk) out.push('shrunk');
  if (w.grew && !(w.seen && w.seen.grew)) out.push('grew');
  return out;
}

module.exports = { revisionAt, checkEvent, sweep, recountAll, recountProgress, markSeen, flagsOf, running, ruleOf, ownWordsDuring, wordsFollow, WORDS_AT };
