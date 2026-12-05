// Fountain (fountain.toolforge.org) editathons: import one as a Zury event, or let a wiki
// of an event follow one. Its articles become entries and the Fountain jury's marks
// decide them, so all results sit in Zury next to entries judged here.
const prisma = require('../config/prisma');
const env = require('../config/env');
const wikiApi = require('../wiki/wikiApi');
const { hostToDbname } = require('../wiki/wikiUrls');
const { pageUrl } = require('../wiki/wikiUrls');
const users = require('./userDirectoryService');
const eventService = require('./eventService');
const eventWikiService = require('./eventWikiService');
const audit = require('./auditService');
const words = require('../wiki/wordCount');
const lifecycle = require('./lifecycleService');

const API = 'https://fountain.toolforge.org/api/editathons';

class FountainError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

// Accepts a code or any Fountain address: https://fountain.toolforge.org/editathons/<code>.
function parseCode(input) {
  const s = String(input || '').trim();
  const m = s.match(/editathons\/([^/?#\s]+)/);
  const code = decodeURIComponent(m ? m[1] : s);
  return /^[\w.-]{1,100}$/.test(code) ? code : '';
}

async function fetchEditathon(code) {
  let res;
  try {
    res = await fetch(`${API}/${encodeURIComponent(code)}`, { headers: { 'User-Agent': env.userAgent }, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new FountainError('Could not reach Fountain. Try again in a moment.');
  }
  if (res.status === 404) throw new FountainError('No Fountain editathon has this code.');
  if (!res.ok) throw new FountainError(`Fountain returned HTTP ${res.status}.`);
  const data = await res.json();
  if (!data || !data.code) throw new FountainError('No Fountain editathon has this code.');
  return data;
}

// Fountain names wikis by language code ("bn"); Zury by database name ("bnwiki").
const FOUNTAIN_PROJECTS = { voy: 'wikivoyage', s: 'wikisource', q: 'wikiquote', b: 'wikibooks', n: 'wikinews', v: 'wikiversity', wikt: 'wiktionary' };
function wikiOf(editathon) {
  const raw = String(editathon.wiki || '');
  const [prefix, lang] = raw.includes(':') ? raw.split(':') : ['', raw];
  const project = FOUNTAIN_PROJECTS[prefix] || 'wikipedia';
  return hostToDbname(`${lang}.${project}.org`) || `${lang.replace(/-/g, '_')}${project === 'wikipedia' ? 'wiki' : project}`;
}

// Fountain stores, per criterion, the position of the chosen option (0 = the first, "Yes").
// As in ztools: no marks yet is pending; a juror choosing option 1 or 2 of the first
// criterion ("No", or "needs work") rejects; otherwise accepted. Points are the chosen
// options' values, averaged over the jurors.
function decision(article, marksConfig = {}) {
  const marks = (article.marks || []).filter((m) => m && m.marks && Object.keys(m.marks).length);
  if (!marks.length) return { status: 'pending', score: null };
  const rejected = marks.some((m) => [1, 2].includes(Number(m.marks['0'])));
  const valueOf = (criterion, pos) => {
    const opt = marksConfig[criterion]?.values?.[Number(pos)];
    return opt ? Number(opt.value) || 0 : 0;
  };
  const points = marks.map((m) => Object.entries(m.marks).reduce((a, [c, pos]) => a + valueOf(c, pos), 0));
  return { status: rejected ? 'rejected' : 'approved', score: points.reduce((a, b) => a + b, 0) / points.length };
}

// One juror's marks on an article as a review: rejected when the first criterion is option 1 or 2.
function reviewOf(mark, marksConfig = {}) {
  const valueOf = (criterion, pos) => Number(marksConfig[criterion]?.values?.[Number(pos)]?.value) || 0;
  const reject = [1, 2].includes(Number(mark.marks['0']));
  return { decision: reject ? 'reject' : 'accept', points: Object.entries(mark.marks).reduce((a, [c, pos]) => a + valueOf(c, pos), 0), comment: String(mark.comment || '').slice(0, 2000) };
}

async function syncReviews(contestId, submissionId, article, marksConfig, person, ensureJury) {
  if (!(article.marks || []).length) return;
  const had = new Map((await prisma.review.findMany({ where: { submissionId }, select: { jurorId: true, decision: true, points: true, comment: true, source: true } })).map((r) => [r.jurorId, r]));
  for (const m of article.marks || []) {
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

async function pageIds(wiki, titles) {
  const ids = new Map();
  // At most 50 titles a request, and short enough for the address (Bangla titles grow ninefold when encoded).
  const batches = [];
  let cur = [], len = 0;
  for (const t of titles) {
    const n = encodeURIComponent(t).length + 3;
    if (cur.length && (cur.length >= 50 || len + n > 6000)) { batches.push(cur); cur = []; len = 0; }
    cur.push(t); len += n;
  }
  if (cur.length) batches.push(cur);
  const all = [];
  for (let i = 0; i < batches.length; i += 4) all.push(...await Promise.all(batches.slice(i, i + 4).map((batch) => wikiApi.get(wiki, { action: 'query', titles: batch.join('|'), redirects: '1' }))));
  for (const data of all) {
    const q = data.query || {};
    const back = new Map([...(q.normalized || []), ...(q.redirects || [])].map((r) => [r.to, r.from]));
    for (const p of q.pages || []) {
      if (p.missing || !p.pageid) continue;
      ids.set(p.title, p.pageid);
      if (back.has(p.title)) ids.set(back.get(p.title), p.pageid);
    }
  }
  return ids;
}

// Word counts by page id, from the current wikitext (ztools rule) or plain text.
async function wordCounts(wiki, pageids, method) {
  const out = new Map();
  const ztools = words.methodFor(wiki, method) === 'ztools';
  for (let i = 0; i < pageids.length; i += 20) {
    const batch = pageids.slice(i, i + 20).join('|');
    const data = ztools
      ? await wikiApi.get(wiki, { action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', pageids: batch })
      : await wikiApi.get(wiki, { action: 'query', prop: 'extracts', explaintext: '1', exlimit: 'max', pageids: batch });
    for (const p of data.query?.pages || []) {
      const text = ztools ? p.revisions?.[0]?.slots?.main?.content : p.extract;
      if (text != null) out.set(String(p.pageid), ztools ? words.countZtools(text, wiki) : words.countPlain(text));
    }
  }
  return out;
}

// Word counts of each page as it was at `at` (one request per page: the API gives an old
// revision for one page at a time). Pages that did not exist yet count 0.
async function finalCounts(wiki, pageids, at, method) {
  const out = new Map();
  const ztools = words.methodFor(wiki, method) === 'ztools';
  for (const id of pageids) {
    try {
      const data = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', pageids: String(id), rvstart: at.toISOString(), rvdir: 'older', rvlimit: '1' });
      const text = data.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content;
      out.set(String(id), text == null ? 0 : ztools ? words.countZtools(text, wiki) : words.countPlain(text.replace(/<[^>]+>|\{\{[^}]*\}\}|\[\[|\]\]|'''?/g, ' ')));
    } catch {
      // Left for the next sync.
    }
  }
  return out;
}

async function ensureMember(contestId, userId, role, wiki, actorId) {
  await prisma.contestMembership.upsert({
    where: { contestId_userId_role_wiki: { contestId, userId, role, wiki } },
    update: {},
    create: { contestId, userId, role, wiki, assignedById: actorId },
  });
}

// Brings one event wiki up to date with its Fountain editathon. Entries are matched by
// page, so running it again only adds new articles and updates decisions.
const running = new Map(); // eventWiki.id -> { done, total }
function progressOf(code) {
  for (const [, p] of running) if (p.code === code) return { done: p.done, total: p.total };
  return null;
}

async function sync(eventWiki, opts = {}) {
  if (eventWiki.fountainTrackOnly) return null;
  if (running.has(eventWiki.id)) throw new FountainError('This Fountain editathon is being brought in already. Wait for it to finish.');
  running.set(eventWiki.id, { code: eventWiki.fountainCode, done: 0, total: 0 });
  try {
    return await syncOnce(eventWiki, opts);
  } finally {
    running.delete(eventWiki.id);
  }
}

// The same page twice (two imports at once): the oldest entry stays, the others are withdrawn.
async function mergeRepeats(contestId, wiki) {
  const rows = await prisma.submission.groupBy({ by: ['pageKey'], where: { contestId, wiki, status: { not: 'withdrawn' } }, _count: { _all: true }, having: { pageKey: { _count: { gt: 1 } } } });
  for (const r of rows) {
    const same = await prisma.submission.findMany({ where: { contestId, wiki, pageKey: r.pageKey, status: { not: 'withdrawn' } }, orderBy: { id: 'asc' }, select: { id: true, status: true } });
    for (const extra of same.slice(1)) {
      await prisma.submission.update({ where: { id: extra.id }, data: { status: 'withdrawn', history: { create: { actorId: null, action: 'merged', previousValue: extra.status, newValue: 'withdrawn', note: 'The same page twice; the first entry stays.' } } } });
    }
  }
}

async function syncOnce(eventWiki, { actorId = null } = {}) {
  const editathon = await fetchEditathon(eventWiki.fountainCode);
  const { contestId, wiki } = eventWiki;
  const people = new Map();
  const person = async (name) => {
    if (!people.has(name)) people.set(name, await users.findOrImport(name).catch(() => null));
    return people.get(name);
  };

  for (const name of editathon.jury || []) {
    const u = await person(name);
    if (u) await ensureMember(contestId, u.id, 'jury', wiki, actorId);
  }

  const articles = editathon.articles || [];
  await mergeRepeats(contestId, wiki);
  const prog = running.get(eventWiki.id);
  if (prog) prog.total = articles.length;
  const ids = await pageIds(wiki, [...new Set(articles.map((a) => a.name))]);
  const existing = await prisma.submission.findMany({ where: { contestId, wiki }, select: { id: true, pageKey: true, status: true, score: true, wordCount: true, metadata: true } });
  const settings = await prisma.contestSettings.findUnique({ where: { contestId }, select: { wordCountMethod: true } });
  const byKey = new Map(existing.map((s) => [s.pageKey, s]));
  // While it runs, articles are counted as they are now. Once it has ended, as they were at
  // the finish (like ztools), once per article; that count then stays.
  const finish = editathon.finish ? new Date(editathon.finish) : null;
  const ended = finish && Date.now() > finish.getTime();
  const isFinal = (s) => { try { return Boolean(JSON.parse(s.metadata || '{}').wordsAtFinish); } catch { return false; } };
  const counts = ended
    ? await finalCounts(wiki, [...new Set(ids.values())].filter((id) => !byKey.has(`${wiki}:${id}`) || !isFinal(byKey.get(`${wiki}:${id}`))), finish, settings?.wordCountMethod)
    : await wordCounts(wiki, [...new Set(ids.values())], settings?.wordCountMethod).catch(() => new Map());
  let added = 0;
  let updated = 0;
  const juryDone = new Set();
  const ensureJury = async (id) => { if (!juryDone.has(id)) { juryDone.add(id); await ensureMember(contestId, id, 'jury', wiki, actorId); } };

  for (const a of articles) {
    if (prog) prog.done += 1;
    const pageid = ids.get(a.name);
    const u = await person(a.user);
    if (!pageid || !u) continue;
    // Word counts come by page id; the entry's key is wiki:pageid, like any entry's.
    const idKey = String(pageid);
    const pageKey = `${wiki}:${pageid}`;
    let { status, score } = decision(a, editathon.marks);
    const wordCount = counts.has(idKey) ? counts.get(idKey) : null;
    const have = byKey.get(pageKey);
    if (have) {
      // Not marked on Fountain yet: a decision made in Zury stands.
      if (status === 'pending') { status = have.status; score = have.score; }
      const newWords = wordCount ?? have.wordCount;
      const markFinal = ended && counts.has(idKey);
      if (have.status !== status || have.score !== score || have.wordCount !== newWords || markFinal) {
        const meta = markFinal ? JSON.stringify({ ...JSON.parse(have.metadata || '{}'), wordsAtFinish: finish.toISOString() }) : undefined;
        await prisma.submission.update({ where: { id: have.id }, data: { status, score, wordCount: newWords, ...(meta && { metadata: meta }) } });
        updated++;
      }
      await syncReviews(contestId, have.id, a, editathon.marks, person, ensureJury);
      continue;
    }
    await ensureMember(contestId, u.id, 'participant', '', actorId);
    const row = await prisma.submission.create({
      data: {
        contestId, wiki, pageKey, status, score, wordCount,
        participantId: u.id,
        submittedById: u.id,
        title: a.name,
        url: pageUrl(wiki, a.name),
        entryType: 'article',
        submittedAt: a.dateAdded ? new Date(a.dateAdded) : new Date(),
        metadata: JSON.stringify({ source: 'fountain', fountainId: a.id, ...(ended && counts.has(idKey) && { wordsAtFinish: finish.toISOString() }) }),
      },
    });
    byKey.set(pageKey, row);
    await syncReviews(contestId, row.id, a, editathon.marks, person, ensureJury);
    added++;
  }

  await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { fountainSyncedAt: new Date() } });
  return { added, updated, total: articles.length };
}

// A new Zury event from a Fountain editathon, following it from then on.
// series: optional { slug, edition, title } to put the event in a series or edition.
async function importEvent({ actorId, input, type = 'writing', series = null, trackOnly = false }) {
  const code = parseCode(input);
  if (!code) throw new FountainError('Enter a Fountain editathon code or address.');
  // Two tabs importing the same editathon: the second waits for the first.
  if (importing.has(code)) throw new FountainError('This Fountain editathon is being brought in already. Wait for it to finish.');
  importing.add(code);
  try {
    return await importOnce(code, { actorId, type, series, trackOnly });
  } finally {
    importing.delete(code);
  }
}

const importing = new Set();
async function importOnce(code, { actorId, type, series, trackOnly = false }) {
  const linked = await prisma.contestWiki.findFirst({ where: { fountainCode: code, contest: { deletedAt: null } }, include: { contest: true } });
  if (linked) return { contest: linked.contest, existed: true };

  const e = await fetchEditathon(code);
  const wiki = wikiOf(e);
  const start = e.start ? new Date(e.start) : null;
  const finish = e.finish ? new Date(e.finish) : null;
  const contest = await eventService.create({
    actorId,
    type,
    autoSlug: true,
    parsed: {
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
      // Fountain's jury decides the entries, so Zury's own review stays off.
      settings: { juryReviewEnabled: false },
      series,
    },
  });
  // The editathon is already running on Fountain: publish it straight away.
  if (start && finish) {
    const status = lifecycle.computeAutoStatus({ startDate: start, endDate: finish, submissionDeadline: finish }, { juryReviewEnabled: false });
    await prisma.contest.update({ where: { id: contest.id }, data: { status, statusMode: 'auto' } });
  }
  const eventWiki = await prisma.contestWiki.findFirst({ where: { contestId: contest.id, wiki } });
  await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { fountainCode: code, fountainTrackOnly: !!trackOnly } });
  await audit.record({ actorId, contestId: contest.id, action: trackOnly ? 'fountain.tracked' : 'fountain.imported', entityType: 'Contest', entityId: contest.id, details: { code } });
  if (!trackOnly) await sync({ ...eventWiki, fountainCode: code }, { actorId });
  return { contest, existed: false };
}

// Lets a wiki of an event (e.g. one edition of a series) follow a Fountain editathon;
// adds the wiki to the event when it isn't there yet.
async function link({ actorId, contest, input, trackOnly = false }) {
  const code = parseCode(input);
  if (!code) throw new FountainError('Enter a Fountain editathon code or address.');
  const e = await fetchEditathon(code);
  const wiki = wikiOf(e);
  let eventWiki = await prisma.contestWiki.findFirst({ where: { contestId: contest.id, wiki } });
  if (!eventWiki) eventWiki = await eventWikiService.addWiki({ actorId, contest, wiki });
  eventWiki = await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { fountainCode: code, fountainTrackOnly: !!trackOnly } });
  await audit.record({ actorId, contestId: contest.id, action: trackOnly ? 'fountain.tracked' : 'fountain.linked', entityType: 'ContestWiki', entityId: eventWiki.id, details: { code, wiki } });
  // Tracking only: nothing is copied; the numbers come from Fountain when they are shown.
  if (trackOnly) return { eventWiki, result: null };
  return { eventWiki, result: await sync(eventWiki, { actorId }) };
}

async function unlink({ actorId, contest, wikiId }) {
  const eventWiki = await prisma.contestWiki.findFirst({ where: { id: wikiId, contestId: contest.id } });
  if (!eventWiki) return;
  // Unlinked: no more automatic syncing. The imported entries stay (they are the event's now), and the
  // code stays so the organizers can still update by hand.
  // A wiki that only tracked: the tracking goes entirely (nothing was copied).
  if (eventWiki.fountainTrackOnly) await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { fountainCode: '', fountainTrackOnly: false, fountainSyncedAt: null } });
  else await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { fountainAuto: false } });
  await audit.record({ actorId, contestId: contest.id, action: 'fountain.unlinked', entityType: 'ContestWiki', entityId: eventWiki.id, details: { code: eventWiki.fountainCode } });
}

// Hourly: every followed editathon of an event that is running or ended in the last 30 days.
// The numbers of a tracked editathon, read from Fountain (kept 10 minutes, never stored).
const tracked = new Map();
const wordsKept = new Map();
async function trackedStats(code) {
  const hit = tracked.get(code);
  if (hit && Date.now() - hit.at < 600000) return hit.data;
  const e = await fetchEditathon(code);
  const articles = e.articles || [];
  const people = new Set(articles.map((a) => a.user));
  let accepted = 0; let rejected = 0; let waiting = 0;
  for (const a of articles) {
    const d = decision(a, e.marks || {}).status;
    if (d === 'approved') accepted += 1; else if (d === 'rejected') rejected += 1; else waiting += 1;
  }
  const byUser = new Map();
  for (const a of articles) { const r = byUser.get(a.user) || { user: a.user, articles: 0, accepted: 0 }; r.articles += 1; if (decision(a, e.marks || {}).status === 'approved') r.accepted += 1; byUser.set(a.user, r); }
  const data = {
    code: e.code, name: e.name, start: e.start, finish: e.finish, wiki: wikiOf(e), jury: (e.jury || []).length,
    articles: articles.length, participants: people.size, accepted, rejected, waiting,
    top: [...byUser.values()].sort((a, b) => b.accepted - a.accepted || b.articles - a.articles).slice(0, 10),
    users: [...people], // for combined counts across several tracked editathons (memory only)
    url: `https://fountain.toolforge.org/editathons/${encodeURIComponent(e.code)}`, readAt: new Date(),
  };
  tracked.set(code, { at: Date.now(), data });
  // Words are counted by Zury from the articles as they are now (in the background; shown once ready).
  const decided = new Map(articles.map((a) => [a.name, decision(a, e.marks || {}).status]));
  // Word counts are kept an hour (counting a big editathon takes minutes).
  const kw = wordsKept.get(code);
  if (kw && Date.now() - kw.at < 3600000) { data.words = kw.words; data.acceptedWords = kw.acceptedWords; for (const t of data.top) t.words = kw.byU.get(t.user) || 0; return data; }
  // Fountain's ids are its own; the wiki's page ids come from the titles.
  pageIds(data.wiki, articles.map((a) => a.name).filter(Boolean)).then(async (ids) => {
    const w = await wordCounts(data.wiki, [...new Set(ids.values())]);
    let all = 0; let ok = 0; const byU = new Map();
    for (const a of articles) { const pid = ids.get(a.name); const n = (pid && w.get(String(pid))) || 0; all += n; if (decided.get(a.name) === 'approved') { ok += n; byU.set(a.user, (byU.get(a.user) || 0) + n); } }
    data.words = all; data.acceptedWords = ok;
    wordsKept.set(code, { at: Date.now(), words: all, acceptedWords: ok, byU });
    for (const t of data.top) t.words = byU.get(t.user) || 0;
  }).catch(() => null);
  return data;
}

async function syncAll() {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const rows = await prisma.contestWiki.findMany({
    where: { fountainCode: { not: '' }, fountainAuto: true, fountainTrackOnly: false, status: 'active', contest: { deletedAt: null, OR: [{ endDate: null }, { endDate: { gte: since } }] } },
  });
  for (const row of rows) {
    try {
      await sync(row);
    } catch (err) {
      console.warn(`Fountain sync ${row.fountainCode}: ${err.message}`);
    }
  }
  return rows.length;
}

module.exports = { pageIds, wordCounts, finalCounts, trackedStats,
  mergeRepeats, ensureMember, progressOf, FountainError, parseCode, fetchEditathon, decision, reviewOf, wikiOf, importEvent, link, unlink, sync, syncAll };
