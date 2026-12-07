// Feather (feather.toolforge.org) contests: import one as a Zury event, put every contest of an
// umbrella into an existing edition, or let a wiki of an event follow one. Feather's jury does the
// judging; its articles become entries here with their reviews, so the results sit in Zury.
const prisma = require('../config/prisma');
const env = require('../config/env');
const { pageUrl } = require('../wiki/wikiUrls');
const users = require('./userDirectoryService');
const eventService = require('./eventService');
const eventWikiService = require('./eventWikiService');
const audit = require('./auditService');
const lifecycle = require('./lifecycleService');
const fountain = require('./fountainService');

const API = 'https://feather.toolforge.org/api/contests';
const PAGE = 50; // Feather gives at most 50 articles a request

class FeatherError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

// Accepts a code or any Feather address: https://feather.toolforge.org/contests/<code>[/…].
function parseCode(input) {
  const s = String(input || '').trim();
  const m = s.match(/contests\/([^/?#\s]+)/);
  const code = decodeURIComponent(m ? m[1] : s);
  return /^[A-Za-z0-9_-]{2,40}$/.test(code) ? code : '';
}
const contestUrl = (code) => `https://feather.toolforge.org/contests/${encodeURIComponent(code)}`;

async function get(path) {
  let res;
  try {
    res = await fetch(`${API}/${path}`, { headers: { 'User-Agent': env.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
  } catch {
    throw new FeatherError('Could not reach Feather. Try again in a moment.');
  }
  if (res.status === 404) throw new FeatherError('No Feather contest has this code.');
  if (!res.ok) throw new FeatherError(`Feather returned HTTP ${res.status}.`);
  return res.json();
}

async function fetchContest(code) {
  const data = await get(encodeURIComponent(code));
  if (!data || !data.code) throw new FeatherError('No Feather contest has this code.');
  return data;
}

// Every article of a contest, newest first, a page at a time (Feather pages by the last id seen).
async function fetchArticles(code, onPage) {
  const all = [];
  let before = null;
  for (let guard = 0; guard < 5000; guard += 1) {
    const q = new URLSearchParams({ limit: String(PAGE), ...(before && { before_id: String(before) }) });
    const data = await get(`${encodeURIComponent(code)}/articles?${q}`);
    const items = (data && data.items) || [];
    all.push(...items);
    if (onPage) onPage(all.length);
    if (!data.has_more || !items.length) break;
    const next = data.next_cursor || items[items.length - 1].id;
    if (next === before) break;
    before = next;
  }
  return all;
}

// A real date, or null (Feather writes year 1 for "the umbrella's dates").
const dateOf = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) && d.getUTCFullYear() > 1900 ? d : null; };

const STATUS = { accepted: 'approved', rejected: 'rejected' };
const statusOf = (a) => STATUS[a.status] || 'pending';

// Feather's rules, as far as Zury has them (creator, redirect and disambiguation rules stay with
// Feather, which checks them when the article is submitted there).
function rulesOf(c) {
  return {
    minBytes: Number(c.min_bytes) || 0,
    minWordCount: Number(c.min_words) || 0,
    createdDuringEventOnly: !!c.rule_created_in_window,
    maxEntriesPerParticipant: Number(c.max_submissions_per_user) || 0,
    feather: { mustBeCreator: !!c.rule_must_be_creator, noRedirect: !!c.rule_no_redirect, noDisambig: !!c.rule_no_disambig, minRefs: Number(c.min_refs) || 0, talkTemplate: c.add_talk_template ? String(c.talk_template_name || '') : '' },
  };
}

async function applyRules(contestId, c) {
  const s = await prisma.contestSettings.findUnique({ where: { contestId }, select: { typeConfig: true } });
  let tc = {};
  try { tc = JSON.parse((s && s.typeConfig) || '{}') || {}; } catch { tc = {}; }
  const rules = rulesOf(c);
  await prisma.contestSettings.update({
    where: { contestId },
    data: {
      typeConfig: JSON.stringify({ ...tc, ...rules }),
      ...(c.rule_mainspace_only && { eligibleNamespaces: '[0]' }),
      wordCountEnabled: true,
      rankBy: c.rank_by_words ? 'words' : 'articles',
    },
  });
}

// Feather's jury and organizers as the event's (on this wiki).
async function ensurePeople(contestId, wiki, c, person, actorId) {
  for (const name of c.juries || []) { const u = await person(name); if (u) await fountain.ensureMember(contestId, u.id, 'jury', wiki, actorId); }
  for (const name of c.organizers || []) { const u = await person(name); if (u) await fountain.ensureMember(contestId, u.id, 'organizer', '', actorId); }
}

async function syncReviews(contestId, submissionId, a, person, ensureJury) {
  if (!(a.reviews || []).length) return;
  const had = new Map((await prisma.review.findMany({ where: { submissionId }, select: { jurorId: true, decision: true, comment: true, source: true } })).map((x) => [x.jurorId, x]));
  for (const r of a.reviews || []) {
    if (!r || !r.reviewer_username || !['accepted', 'rejected'].includes(r.status)) continue;
    const juror = await person(r.reviewer_username);
    if (!juror) continue;
    await ensureJury(juror.id);
    const decision = r.status === 'accepted' ? 'accept' : 'reject';
    const comment = String(r.comment || '').slice(0, 2000);
    const old = had.get(juror.id);
    if (old && old.decision === decision && (old.comment || '') === comment && old.source === 'feather') continue;
    await prisma.review.upsert({
      where: { submissionId_jurorId: { submissionId, jurorId: juror.id } },
      update: { decision, points: decision === 'accept' ? 1 : 0, comment, source: 'feather' },
      create: { contestId, submissionId, jurorId: juror.id, decision, points: decision === 'accept' ? 1 : 0, comment, source: 'feather', ...(dateOf(r.timestamp) && { createdAt: dateOf(r.timestamp) }) },
    });
  }
}

const running = new Map(); // eventWiki.id -> { code, done, total }
function progressOf(code) {
  for (const [, p] of running) if (p.code === code) return { done: p.done, total: p.total };
  return null;
}

async function sync(eventWiki, opts = {}) {
  if (eventWiki.featherTrackOnly) return null;
  if (running.has(eventWiki.id)) throw new FeatherError('This Feather contest is being brought in already. Wait for it to finish.');
  running.set(eventWiki.id, { code: eventWiki.featherCode, done: 0, total: 0 });
  try {
    return await syncOnce(eventWiki, opts);
  } finally {
    running.delete(eventWiki.id);
  }
}

async function syncOnce(eventWiki, { actorId = null } = {}) {
  const code = eventWiki.featherCode;
  const c = await fetchContest(code);
  const { contestId, wiki } = eventWiki;
  const people = new Map();
  const person = async (name) => {
    if (!people.has(name)) people.set(name, await users.findOrImport(name).catch(() => null));
    return people.get(name);
  };
  await ensurePeople(contestId, wiki, c, person, actorId);

  const prog = running.get(eventWiki.id);
  if (prog) prog.total = Number(c.total_articles) || 0;
  // An umbrella's own list holds every wiki's articles: only this wiki's are this event's.
  const articles = (await fetchArticles(code, (n) => { if (prog) prog.done = Math.round(n / 2); }))
    .filter((a) => !a.wiki_dbname || a.wiki_dbname === wiki);
  if (prog) prog.total = articles.length * 2;

  await fountain.mergeRepeats(contestId, wiki);
  const ids = await fountain.pageIds(wiki, [...new Set(articles.map((a) => a.title).filter(Boolean))]);
  const existing = await prisma.submission.findMany({ where: { contestId, wiki }, select: { id: true, pageKey: true, status: true, wordCount: true, metadata: true } });
  const byKey = new Map(existing.map((s) => [s.pageKey, s]));
  const juryDone = new Set();
  const ensureJury = async (id) => { if (!juryDone.has(id)) { juryDone.add(id); await fountain.ensureMember(contestId, id, 'jury', wiki, actorId); } };
  let added = 0;
  let updated = 0;

  for (const a of articles) {
    if (prog) prog.done = articles.length + added + updated;
    const pageid = ids.get(a.title);
    const u = a.submitter_username && (await person(a.submitter_username));
    if (!pageid || !u) continue;
    const pageKey = `${wiki}:${pageid}`;
    let status = statusOf(a);
    const wordCount = Number(a.word_count) > 0 ? Number(a.word_count) : null;
    const have = byKey.get(pageKey);
    if (have) {
      // Still waiting on Feather: a decision already here stands.
      if (status === 'pending') status = have.status === 'withdrawn' ? 'withdrawn' : have.status;
      // Once Zury reads the article itself, its own count (the ztools rule, kept up to date by the
      // event's word-count setting) stands; Feather's number is only a first guess.
      let m = {}; try { m = JSON.parse(have.metadata || '{}') || {}; } catch { m = {}; }
      const own = m.updatedFromWikiAt || m.pinnedAtEnd ? (m.ownWords ?? require('../wiki/improvement').countedWords(m)) : null;
      const words = own ?? wordCount ?? have.wordCount;
      if (have.status !== status || have.wordCount !== words) {
        await prisma.submission.update({ where: { id: have.id }, data: { status, wordCount: words } });
        updated++;
      }
      await syncReviews(contestId, have.id, a, person, ensureJury);
      continue;
    }
    await fountain.ensureMember(contestId, u.id, 'participant', '', actorId);
    const row = await prisma.submission.create({
      data: {
        contestId, wiki, pageKey, status, wordCount,
        participantId: u.id,
        submittedById: u.id,
        title: a.title,
        url: pageUrl(wiki, a.title),
        entryType: 'article',
        submittedAt: dateOf(a.submitted_at) || new Date(),
        metadata: JSON.stringify({ source: 'feather', featherId: a.id, ...(a.wiki_creator && { creator: a.wiki_creator }), ...(dateOf(a.wiki_creation_date) && { createdAt: a.wiki_creation_date }), ...(Number(a.byte_count) > 0 && { sizeBytes: Number(a.byte_count) }), ...(wordCount != null && { wordCount }) }),
      },
    });
    byKey.set(pageKey, row);
    await syncReviews(contestId, row.id, a, person, ensureJury);
    added++;
  }

  await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { featherSyncedAt: new Date() } });
  return { added, updated, total: articles.length };
}

// A Zury event for one Feather contest (not an umbrella), following it from then on.
// series: optional { slug, edition, title } to put the event in a series or edition.
const importing = new Set();
async function importOne(code, { actorId, type = 'writing', series = null, trackOnly = false, parent = null }) {
  const linked = await prisma.contestWiki.findFirst({ where: { featherCode: code, contest: { deletedAt: null } }, include: { contest: true } });
  if (linked) return { contest: linked.contest, existed: true };
  if (importing.has(code)) throw new FeatherError('This Feather contest is being brought in already. Wait for it to finish.');
  importing.add(code);
  try {
    const c = await fetchContest(code);
    const up = parent || (c.parent_contest_code && !dateOf(c.start_date) ? await fetchContest(c.parent_contest_code).catch(() => null) : null);
    const start = dateOf(c.start_date) || (up && dateOf(up.start_date));
    const finish = dateOf(c.end_date) || (up && dateOf(up.end_date));
    const wiki = c.wiki_dbname;
    if (!wiki) throw new FeatherError('This Feather contest has no wiki.');
    const contest = await eventService.create({
      actorId,
      type,
      autoSlug: true,
      parsed: {
        contest: {
          slug: (`feather-${code}`).toLowerCase().replace(/[^a-z0-9-]+/g, '-').slice(0, 80),
          title: String(c.name || code).trim().slice(0, 1000),
          description: String(c.description || '').trim(),
          primaryWiki: wiki,
          startDate: start,
          endDate: finish,
          submissionOpensAt: start,
          submissionDeadline: finish,
        },
        // Feather's jury decides the entries, so Zury's own review stays off.
        settings: { juryReviewEnabled: false },
        series,
      },
    });
    if (start && finish) {
      const status = lifecycle.computeAutoStatus({ startDate: start, endDate: finish, submissionDeadline: finish }, { juryReviewEnabled: false });
      await prisma.contest.update({ where: { id: contest.id }, data: { status, statusMode: 'auto' } });
    }
    await applyRules(contest.id, c);
    const eventWiki = await prisma.contestWiki.findFirst({ where: { contestId: contest.id, wiki } });
    await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { featherCode: code, featherTrackOnly: !!trackOnly } });
    await audit.record({ actorId, contestId: contest.id, action: trackOnly ? 'feather.tracked' : 'feather.imported', entityType: 'Contest', entityId: contest.id, details: { code } });
    // People come along even when only tracked; entries only when imported (in the background:
    // a big contest takes minutes).
    const people = new Map();
    await ensurePeople(contest.id, wiki, c, async (n) => { if (!people.has(n)) people.set(n, await users.findOrImport(n).catch(() => null)); return people.get(n); }, actorId);
    if (!trackOnly) sync({ ...eventWiki, featherCode: code }, { actorId }).catch((err) => console.warn(`Feather import ${code}: ${err.message}`));
    return { contest, existed: false };
  } finally {
    importing.delete(code);
  }
}

// From the import page. An umbrella's contests each become an event in the chosen edition (an
// edition that may hold the organizers' own events too); an umbrella needs one.
// kind: 'single' (one contest) or 'umbrella' (all its contests, and new ones on each sync until turned off).
async function importEvent({ actorId, input, type = 'writing', series = null, trackOnly = false, kind = '' }) {
  const code = parseCode(input);
  if (!code) throw new FeatherError('Enter a Feather contest code or address.');
  const c = await fetchContest(code);
  if (kind === 'single' && c.is_umbrella) throw new FeatherError('This is an umbrella contest: choose “Umbrella event”.');
  if (kind === 'umbrella' && !c.is_umbrella) throw new FeatherError('This is a single contest, not an umbrella: choose “Single event”.');
  if (!c.is_umbrella) return importOne(code, { actorId, type, series, trackOnly });
  if (!series || !series.edition) throw new FeatherError('An umbrella contest goes into an edition: choose one under “Part of”.');
  const edition = await prisma.edition.findFirst({ where: { slug: series.edition, series: { slug: series.slug }, deletedAt: null } });
  if (!edition) throw new FeatherError('An umbrella contest goes into an edition: choose one under “Part of”.');
  const other = await prisma.edition.findFirst({ where: { featherCode: code, deletedAt: null, id: { not: edition.id } } });
  if (other) throw new FeatherError('This umbrella contest is followed by another edition already.');
  await prisma.edition.update({ where: { id: edition.id }, data: { featherCode: code, featherAuto: true } });
  await audit.record({ actorId, action: 'feather.umbrella', entityType: 'Edition', entityId: edition.id, details: { code } });
  const r = await syncUmbrella(edition.id, { actorId, type, contest: c });
  return { umbrella: r.total, added: r.added };
}

// An edition that follows a Feather umbrella: every contest under it not yet in Zury comes in as an
// event of the edition. Run on import, hourly, and from the edition page.
async function syncUmbrella(editionId, { actorId = null, type = null, contest = null } = {}) {
  const edition = await prisma.edition.findUnique({ where: { id: editionId }, include: { series: { select: { slug: true, title: true } } } });
  if (!edition || !edition.featherCode) return { added: 0, total: 0 };
  const c = contest || (await fetchContest(edition.featherCode));
  const subs = c.sub_contests || [];
  // New events take the kind of the edition's events (writing unless they say otherwise).
  if (!type) { const one = await prisma.contest.findFirst({ where: { editionId, deletedAt: null }, select: { type: true } }); type = (one && one.type) || 'writing'; }
  const series = { slug: edition.series.slug, edition: edition.slug, title: edition.series.title };
  let added = 0;
  for (const s of subs) {
    try {
      const r = await importOne(s.code, { actorId, type, series, parent: c });
      // Brought in on its own before (a standalone event): it belongs to this edition, so it moves in
      // (and gets the series and edition in its address and breadcrumb).
      if (r.existed && !r.contest.editionId && !r.contest.seriesId) {
        try { await require('./structureService').moveEvent({ actorId, contest: r.contest, target: { editionId } }); } catch (err) { console.warn(`Feather umbrella ${edition.featherCode}: could not move ${r.contest.path} in: ${err.message}`); }
      }
      if (!r.existed) {
        added += 1;
        // While the edition or any of its events waits for approval, a newcomer waits as well.
        const waiting = edition.approval !== 'approved' || (await prisma.contest.count({ where: { editionId, approval: 'pending', deletedAt: null, id: { not: r.contest.id } } })) > 0;
        if (waiting) await prisma.contest.update({ where: { id: r.contest.id }, data: { approval: 'pending', status: 'draft', statusMode: 'manual' } });
      }
      // A contest that comes along follows its umbrella's on/off.
      else if (r.contest) await prisma.contestWiki.updateMany({ where: { contestId: r.contest.id, featherCode: s.code }, data: { featherAuto: edition.featherAuto } });
    } catch (err) { console.warn(`Feather umbrella ${edition.featherCode} → ${s.code}: ${err.message}`); }
  }
  await prisma.edition.update({ where: { id: editionId }, data: { featherSyncedAt: new Date() } });
  return { added, total: subs.length };
}

// Turning the umbrella's sync off (or on again) does the same for the events it brought in.
async function setUmbrellaAuto({ actorId, editionId, on }) {
  const edition = await prisma.edition.update({ where: { id: editionId }, data: { featherAuto: !!on } });
  await prisma.contestWiki.updateMany({ where: { featherCode: { not: '' }, contest: { editionId, deletedAt: null } }, data: { featherAuto: !!on } });
  await audit.record({ actorId, action: on ? 'feather.umbrella.on' : 'feather.umbrella.off', entityType: 'Edition', entityId: editionId, details: { code: edition.featherCode } });
  return edition;
}

// The edition stops following its umbrella: the events it brought stay, their sync turned off.
async function unlinkUmbrella({ actorId, editionId }) {
  const before = await prisma.edition.findUnique({ where: { id: editionId }, select: { featherCode: true } });
  await prisma.contestWiki.updateMany({ where: { featherCode: { not: '' }, contest: { editionId, deletedAt: null } }, data: { featherAuto: false } });
  await prisma.edition.update({ where: { id: editionId }, data: { featherCode: '', featherAuto: true, featherSyncedAt: null } });
  await audit.record({ actorId, action: 'feather.umbrella.unlink', entityType: 'Edition', entityId: editionId, details: { code: before && before.featherCode } });
}

// Hourly: umbrellas that are followed (and not over for more than 30 days).
async function syncUmbrellas() {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const rows = await prisma.edition.findMany({ where: { featherCode: { not: '' }, featherAuto: true, deletedAt: null, OR: [{ endDate: null }, { endDate: { gte: since } }] }, select: { id: true, featherCode: true } });
  for (const row of rows) {
    try { await syncUmbrella(row.id); } catch (err) { console.warn(`Feather umbrella ${row.featherCode}: ${err.message}`); }
  }
  return rows.length;
}

// Lets a wiki of an event follow a Feather contest; adds the wiki to the event when it isn't there yet.
async function link({ actorId, contest, input, trackOnly = false }) {
  const code = parseCode(input);
  if (!code) throw new FeatherError('Enter a Feather contest code or address.');
  const c = await fetchContest(code);
  if (c.is_umbrella) throw new FeatherError('This is an umbrella contest: link one of its contests (one wiki each).');
  const wiki = c.wiki_dbname;
  let eventWiki = await prisma.contestWiki.findFirst({ where: { contestId: contest.id, wiki } });
  if (!eventWiki) eventWiki = await eventWikiService.addWiki({ actorId, contest, wiki });
  eventWiki = await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { featherCode: code, featherTrackOnly: !!trackOnly, featherAuto: true } });
  await audit.record({ actorId, contestId: contest.id, action: trackOnly ? 'feather.tracked' : 'feather.linked', entityType: 'ContestWiki', entityId: eventWiki.id, details: { code, wiki } });
  if (trackOnly) return { eventWiki, result: null };
  return { eventWiki, result: await sync(eventWiki, { actorId }) };
}

async function unlink({ actorId, contest, wikiId }) {
  const eventWiki = await prisma.contestWiki.findFirst({ where: { id: wikiId, contestId: contest.id } });
  if (!eventWiki || !eventWiki.featherCode) return;
  // Entries already brought in stay; tracking only goes entirely.
  if (eventWiki.featherTrackOnly) await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { featherCode: '', featherTrackOnly: false, featherSyncedAt: null } });
  else await prisma.contestWiki.update({ where: { id: eventWiki.id }, data: { featherAuto: false } });
  await audit.record({ actorId, contestId: contest.id, action: 'feather.unlinked', entityType: 'ContestWiki', entityId: eventWiki.id, details: { code: eventWiki.featherCode } });
}

// The numbers of a tracked contest, read from Feather (kept 10 minutes, never stored).
const tracked = new Map();
async function trackedStats(code) {
  const hit = tracked.get(code);
  if (hit && Date.now() - hit.at < 600000) return hit.data;
  const c = await fetchContest(code);
  const total = Number(c.total_articles) || 0;
  const accepted = Number(c.accepted_articles) || 0;
  const waiting = Number(c.pending_articles) || 0;
  const data = {
    code: c.code, name: c.name, start: c.start_date, finish: c.end_date, wiki: c.wiki_dbname, jury: Number(c.total_juries) || (c.juries || []).length,
    articles: total, accepted, waiting, rejected: Math.max(0, total - accepted - waiting), umbrella: !!c.is_umbrella,
    url: contestUrl(c.code), readAt: new Date(),
  };
  tracked.set(code, { at: Date.now(), data });
  return data;
}

// Hourly: every followed contest of an event that is running or ended in the last 30 days.
async function syncAll() {
  const since = new Date(Date.now() - 30 * 24 * 3600 * 1000);
  const rows = await prisma.contestWiki.findMany({
    where: { featherCode: { not: '' }, featherAuto: true, featherTrackOnly: false, status: 'active', contest: { deletedAt: null, OR: [{ endDate: null }, { endDate: { gte: since } }] } },
  });
  for (const row of rows) {
    try {
      await sync(row);
    } catch (err) {
      console.warn(`Feather sync ${row.featherCode}: ${err.message}`);
    }
  }
  return rows.length;
}

module.exports = { FeatherError, parseCode, contestUrl, fetchContest, fetchArticles, importEvent, link, unlink, sync, syncAll, syncUmbrella, syncUmbrellas, setUmbrellaAuto, unlinkUmbrella, progressOf, trackedStats, rulesOf };
