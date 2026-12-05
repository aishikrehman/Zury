const prisma = require('../config/prisma');
const audit = require('./auditService');
const { parseEntry } = require('../wiki/wikiUrls');
const { fetchEntryMetadata } = require('../wiki/entryMetadata');
const { WikiApiError } = require('../wiki/wikiApi');
const { checkEntry, pageKeyFor, submissionWindow } = require('./submissionRules');
const { effectiveFor } = require('../events/effective');
const improvement = require('../wiki/improvement');

const MAX_BATCH = 50;
const STATUSES = ['pending', 'validated', 'invalid', 'under_review', 'approved', 'rejected', 'disqualified', 'withdrawn', 'appealed'];
// Submissions in these states don't block a resubmission or count toward limits.
const INACTIVE = ['withdrawn', 'invalid'];
const WITHDRAWABLE = ['pending', 'validated', 'invalid', 'under_review'];

class SubmissionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function splitLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i], i);
      }
    }),
  );
  return out;
}

// The keys already entered in the event; keys: only check these (big events have many entries).
async function activeKeys(contestId, client = prisma, keys = null) {
  if (keys && !keys.length) return new Set();
  const rows = await client.submission.findMany({ where: { contestId, status: { notIn: INACTIVE }, ...(keys && { pageKey: { in: keys } }) }, select: { pageKey: true } });
  return new Set(rows.map((r) => r.pageKey));
}

function activeCount(contestId, participantId, client = prisma) {
  return client.submission.count({ where: { contestId, participantId, status: { notIn: INACTIVE } } });
}

/**
 * Parses, looks up and checks each line. Saves nothing.
 * Every item gets ok=true/false, the reasons, and the status it would be saved with.
 */
/**
 * Parses, looks up and checks each line. Saves nothing.
 * Each entry is checked with the settings of its own wiki (event defaults plus
 * that wiki's overrides) and that wiki's submission window.
 * eventWikis: the event's active wikis; defaultWiki: used for plain titles.
 */
async function prepare({ contest, settings, participantId, participantName = null, text, eventWikis, defaultWiki, lateAllowed = false, bypassRules = false }) {
  const lines = splitLines(text);
  if (!lines.length) throw new SubmissionError('Enter at least one URL or title.');
  if (lines.length > MAX_BATCH) throw new SubmissionError('At most 50 entries at a time.');

  const wikis = eventWikis && eventWikis.length ? eventWikis : [{ wiki: contest.primaryWiki, overrides: '{}', status: 'active' }];
  const byWiki = new Map(wikis.map((w) => [w.wiki, w]));
  const count = await activeCount(contest.id, participantId);
  // Whose edits count when an existing article is improved.
  const username = participantName || (participantId ? (await prisma.user.findUnique({ where: { id: participantId }, select: { username: true } }))?.username : null);

  const looked = await mapLimit(lines, 4, async (input) => {
    const ref = parseEntry(input, defaultWiki || contest.primaryWiki);
    if (ref.error) return { input, error: ref.error };
    try {
      const meta = await fetchEntryMetadata(ref, { language: contest.language, wordCountMethod: settings?.wordCountMethod });
      // New or improved; for an improvement, what was there when the event began and what was added since.
      const ew = meta.exists && byWiki.get(meta.wiki);
      if (ew) await improvement.annotate(meta, { contest: effectiveFor(contest, settings, ew).contest, username });
      return { input, meta };
    } catch (err) {
      if (err instanceof WikiApiError) return { input, error: `Could not check this entry: ${err.message}` };
      throw err;
    }
  });

  const existing = await activeKeys(contest.id, prisma, [...new Set(looked.filter((i) => i.meta).map((i) => pageKeyFor(i.meta)))]);
  const seen = new Set(existing);
  // Photos: the same file under another name, already in the event or earlier in this batch.
  const shaSeen = await sha1Taken(contest.id, looked.map((i) => i.meta && i.meta.file && i.meta.file.sha1).filter(Boolean));
  const team = await teamNames(contest);
  let accepted = count;
  return looked.map((item) => {
    if (item.error) return { ...item, ok: false, reasons: [item.error], warnings: [] };
    const eventWiki = byWiki.get(item.meta.wiki);
    if (!eventWiki) {
      return { ...item, ok: false, reasons: [`${item.meta.wiki} is not part of this event.`], warnings: [] };
    }
    const eff = effectiveFor(contest, settings, eventWiki);
    const window = submissionWindow(eff.contest);
    const result = checkEntry({
      meta: item.meta,
      contest: eff.contest,
      settings: eff.settings,
      typeConfig: eff.typeConfig,
      existingKeys: seen,
      entriesByParticipant: accepted,
      allowedWikis: [eventWiki.wiki],
      existingSha1: shaSeen,
      teamNames: team,
    });
    if (!window.open && !lateAllowed && !bypassRules) result.hard.unshift(`${eventWiki.code}: ${window.reason}`);
    const auto = eff.settings.autoValidationEnabled;
    // The event's required rules always block. A superuser may pass anything except a missing or repeated page.
    const MUST = /does not exist|Already submitted/;
    const blocking = bypassRules ? result.hard.filter((m) => MUST.test(m)) : [...result.hard, ...result.rules];
    const warnings = bypassRules ? [...result.hard.filter((m) => !MUST.test(m)), ...result.rules, ...result.warnings] : result.warnings;
    const ok = blocking.length === 0;
    if (ok) {
      if (item.meta.file && item.meta.file.sha1) shaSeen.add(item.meta.file.sha1);
      seen.add(pageKeyFor(item.meta));
      accepted += 1;
    }
    return { ...item, ok, reasons: blocking, warnings, status: auto ? 'validated' : 'pending' };
  });
}

async function save({ actor, contest, settings, participant, items, ensureParticipant, award = '' }) {
  const created = await saveEntries({ actor, contest, settings, participant, items, ensureParticipant, award });
  // Shared out to reviewers at once when the event does that automatically.
  await require('./reviewService').autoAssign({ contest, settings, ids: created.map((c) => c.id) }).catch((err) => console.error('Automatic assignment failed:', err.message));
  return created;
}

async function saveEntries({ actor, contest, settings, participant, items, ensureParticipant, award = '' }) {
  // Photo events: the category the participant chose, else the one its Commons categories give.
  const awardSvc = require('./awardService');
  const awards = awardSvc.list(require('../events/eventTypes').readTypeConfig(contest.type, settings && settings.typeConfig));
  const chosen = awardSvc.pick(award, awards);
  const valid = items.filter((i) => i.ok);
  if (!valid.length) throw new SubmissionError('None of these entries can be submitted.');
  return prisma.$transaction(async (tx) => {
    // One save per event at a time: the event's row stays locked until this commits, so a second
    // click (or two people at once) waits and then sees the first one's entries.
    await tx.$queryRaw`SELECT id FROM Contest WHERE id = ${contest.id} FOR UPDATE`;
    if (ensureParticipant) await ensureParticipant(tx);
    // Re-check inside the transaction in case someone else submitted meanwhile.
    const keys = await activeKeys(contest.id, tx, valid.map((i) => pageKeyFor(i.meta)));
    const created = [];
    for (const item of valid) {
      const pageKey = pageKeyFor(item.meta);
      if (keys.has(pageKey)) continue;
      keys.add(pageKey);
      const submission = await tx.submission.create({
        data: {
          contestId: contest.id,
          participantId: participant.id,
          submittedById: actor.id,
          wiki: item.meta.wiki,
          title: item.meta.title,
          url: item.meta.url,
          pageKey,
          entryType: item.meta.entryType,
          status: item.status,
          metadata: JSON.stringify(item.meta),
          kind: item.meta?.kind === 'improved' ? 'improved' : 'new',
          wordCount: improvement.countedWords(item.meta),
          revId: item.meta?.revId ?? null,
          award: chosen || awardSvc.auto(item.meta, awards),
          validation: JSON.stringify({ errors: [], warnings: item.warnings }),
          checkedAt: new Date(),
          history: {
            create: {
              actorId: actor.id,
              action: 'submitted',
              newValue: item.status,
              note: actor.id !== participant.id ? `Submitted on behalf of ${participant.username}` : null,
            },
          },
        },
      });
      created.push(submission);
    }
    if (created.length) {
      await audit.record(
        {
          actorId: actor.id,
          contestId: contest.id,
          action: 'submissions.created',
          entityType: 'User',
          entityId: participant.id,
          details: { count: created.length, participant: participant.username, onBehalf: actor.id !== participant.id },
        },
        tx,
      );
    }
    return created;
  }, { timeout: 60000, maxWait: 10000 }); // an import can save hundreds of entries; ToolsDB is remote
}

// Who can see which submissions in an event.
function visibilityWhere({ contestId, user, can }) {
  if (can('viewAllSubmissions')) return { contestId };
  if (can('viewSubmissions')) return { contestId, OR: [{ status: { not: 'withdrawn' } }, ...(user ? [{ participantId: user.id }] : [])] };
  // Like Fountain: every entry is public, reviewed or not.
  return { contestId, OR: [{ status: { not: 'withdrawn' } }, ...(user ? [{ participantId: user.id }] : [])] };
}

// wiki: limit to one wiki of a multi-wiki event.
// Columns the submissions table can be sorted by.
const SORTS = {
  title: (dir) => [{ title: dir }],
  participant: (dir) => [{ participant: { username: dir } }],
  reviewers: (dir) => [{ reviews: { _count: dir } }],
  status: (dir) => [{ status: dir }],
  submitted: (dir) => [{ submittedAt: dir }],
  words: (dir) => [{ wordCount: { sort: dir, nulls: 'last' } }],
};

// Hidden until results: how an entry fares is not shown, so these read as waiting.
const HIDDEN_AS_WAITING = ['approved', 'rejected', 'disqualified', 'under_review', 'appealed'];
const maskStatus = (st) => (HIDDEN_AS_WAITING.includes(st) ? 'pending' : st);

// hidden: the event is hidden until results for this person, who then sees only their own
// entries and those they reviewed, with no decisions and only their own reviews.
async function list({ hidden = false, contestId, user, can, status, q, searchNames = false, mine, others = false, participant, kind, award = '', reviewed, skipOwn = false, wiki, sort = 'submitted', dir = 'desc', page = 1, perPage = 25 }) {
  let base = visibilityWhere({ contestId, user, can });
  if (!base) return { items: [], total: 0, page, perPage, counts: {}, words: 0, participants: [] };
  if (wiki) base = { AND: [base, { wiki }] };
  if (hidden) {
    if (!user) return { items: [], total: 0, page, perPage, counts: {}, words: 0, participants: [] };
    base = { AND: [base, { OR: [{ participantId: user.id }, { reviews: { some: { jurorId: user.id } } }] }] };
    status = ''; if (sort === 'status') sort = 'submitted';
  }
  const where = { AND: [base] };
  const GROUPS = { pending: ['pending', 'validated', 'invalid', 'under_review', 'appealed'], approved: ['approved'], rejected: ['rejected', 'disqualified'], withdrawn: ['withdrawn'] };
  if (GROUPS[status]) where.AND.push({ status: { in: GROUPS[status] } });
  else where.AND.push({ status: { not: 'withdrawn' } }); // removed or withdrawn: only under their own filter
  // The search box finds titles, and people by name where names are shown.
  if (q) where.AND.push(searchNames ? { OR: [{ title: { contains: q } }, { participant: { username: { contains: q } } }, { metadata: { contains: '"uploader":' + JSON.stringify(q) } }] } : { title: { contains: q } });
  if (mine && user) where.AND.push({ participantId: user.id });
  if (others && user) where.AND.push({ participantId: { not: user.id } });
  if (participant) where.AND.push({ participantId: participant });
  if (kind) where.AND.push({ kind });
  // Photo events: one award category ('-' for entries in none).
  if (award) where.AND.push({ award: award === '-' ? '' : award });
  // Reviewed: not by anyone yet, by me, or not by me yet.
  if (reviewed === 'none') where.AND.push({ reviews: { none: {} } });
  else if (reviewed === 'mine' && user) where.AND.push({ reviews: { some: { jurorId: user.id } } });
  else if (reviewed === 'notmine' && user) where.AND.push({ reviews: { none: { jurorId: user.id } } });
  // Reviewers may not review their own entries: the to-review lists leave mine out, always.
  if (skipOwn && user && (reviewed === 'none' || reviewed === 'notmine')) where.AND.push({ participantId: { not: user.id } });
  const [items, total, grouped, sums, byPerson, personStatus] = await Promise.all([
    prisma.submission.findMany({
      where,
      orderBy: [...(SORTS[sort] || SORTS.submitted)(dir === 'asc' ? 'asc' : 'desc'), { id: 'desc' }],
      skip: (page - 1) * perPage,
      take: perPage,
      include: { participant: { select: { username: true } }, reviews: { select: { jurorId: true, decision: true, comment: true, source: true, juror: { select: { username: true } } }, orderBy: { createdAt: 'asc' } } },
    }),
    prisma.submission.count({ where }),
    prisma.submission.groupBy({ by: ['status'], where: base, _count: true }),
    prisma.submission.groupBy({ by: ['status'], where, _sum: { wordCount: true } }),
    // Everyone with entries here, for the participant filter: entries and words each.
    prisma.submission.groupBy({ by: ['participantId'], where: base, _count: { _all: true }, _sum: { wordCount: true } }),
    // Words per person by status (accepted / pending / not accepted).
    prisma.submission.groupBy({ by: ['participantId', 'status'], where: base, _sum: { wordCount: true }, _count: { _all: true } }),
  ]);
  if (hidden) {
    for (const it of items) { it.status = maskStatus(it.status); it.reviews = it.reviews.filter((r) => r.jurorId === user.id); }
    for (const g of [...grouped, ...sums, ...personStatus]) g.status = maskStatus(g.status);
  }
  const kindOf = (k) => (k === 'approved' || k === 'withdrawn' ? k : k === 'rejected' || k === 'disqualified' ? 'rejected' : 'pending');
  const wordsBy = { approved: 0, pending: 0, rejected: 0 };
  let words = 0;
  for (const g of sums) { const n = g._sum.wordCount || 0; const k = kindOf(g.status); if (k !== 'withdrawn') { wordsBy[k] += n; words += n; } }
  const personWords = {};
  const personCounts = {};
  for (const g of personStatus) { const k = kindOf(g.status); if (k === 'withdrawn') continue; const w = (personWords[g.participantId] ||= { approved: 0, pending: 0, rejected: 0 }); w[k] += g._sum.wordCount || 0; const c = (personCounts[g.participantId] ||= { approved: 0, pending: 0, rejected: 0 }); c[k] += g._count._all; }
  // Rank by accepted words, then accepted entries.
  const rankOf = {};
  Object.keys(personWords).sort((a, b) => (personWords[b].approved - personWords[a].approved) || ((personCounts[b]?.approved || 0) - (personCounts[a]?.approved || 0))).forEach((id, i) => { rankOf[id] = i + 1; });
  // Big events (Wikidata, lexemes) can have thousands of people: the filter lists the
  // busiest 300, plus whoever is picked; the rest are found through their name in the table.
  byPerson.sort((x, y) => y._count._all - x._count._all);
  const shown = byPerson.filter((g, i) => i < 300 || g.participantId === participant);
  const names = await prisma.user.findMany({ where: { id: { in: shown.map((g) => g.participantId) } }, select: { id: true, username: true } });
  const nameOf = Object.fromEntries(names.map((u) => [u.id, u.username]));
  const participants = shown
    .map((g) => ({ id: g.participantId, username: nameOf[g.participantId] || '?', entries: g._count._all, words: g._sum.wordCount || 0, wordsBy: personWords[g.participantId] || { approved: 0, pending: 0, rejected: 0 }, countsBy: personCounts[g.participantId] || { approved: 0, pending: 0, rejected: 0 }, rank: rankOf[g.participantId] || null }))
    .sort((a, b) => a.username.localeCompare(b.username));
  const raw = Object.fromEntries(grouped.map((g) => [g.status, g._count]));
  const counts = { pending: 0, approved: 0, rejected: 0, withdrawn: 0 };
  for (const [k, n] of Object.entries(raw)) counts[k === 'approved' || k === 'withdrawn' ? k : k === 'rejected' || k === 'disqualified' ? 'rejected' : 'pending'] += n;
  if (hidden) for (const p of participants) p.rank = null;
  return { items, total, page, perPage, counts, words, wordsBy, participants, people: byPerson.length };
}

async function findVisible({ contestId, id, user, can, wiki }) {
  const base = visibilityWhere({ contestId, user, can });
  if (!base) return null;
  return prisma.submission.findFirst({
    where: { AND: [base, { id }, ...(wiki ? [{ wiki }] : [])] },
    include: {
      participant: { select: { id: true, username: true } },
      submittedBy: { select: { username: true } },
      history: { orderBy: { id: 'desc' }, include: { actor: { select: { username: true } } } },
    },
  });
}

async function changeStatus({ actor, submission, contestId, status, note, action = 'status_changed' }) {
  if (!STATUSES.includes(status)) throw new SubmissionError('Unknown status.');
  if (status === submission.status) return submission;
  return prisma.$transaction(async (tx) => {
    const updated = await tx.submission.update({
      where: { id: submission.id },
      data: {
        status,
        history: { create: { actorId: actor.id, action, previousValue: submission.status, newValue: status, note: note?.slice(0, 500) || null } },
      },
    });
    await audit.record(
      { actorId: actor.id, contestId, action: `submission.${action}`, entityType: 'Submission', entityId: submission.id, details: { title: submission.title, from: submission.status, to: status } },
      tx,
    );
    return updated;
  });
}

function withdraw({ actor, submission, contestId }) {
  if (submission.participantId !== actor.id) throw new SubmissionError('Only the participant can withdraw this entry.', 403);
  if (!WITHDRAWABLE.includes(submission.status)) throw new SubmissionError('This entry can no longer be withdrawn.');
  return changeStatus({ actor, submission, contestId, status: 'withdrawn', action: 'withdrawn' });
}

// Checksums of photo files already entered in the event (withdrawn ones aside).
// Photo events: the usernames (lower case) of the event's jury and organizers.
async function teamNames(contest) {
  if (!['photo', 'photowalk'].includes(contest.type)) return new Set();
  const m = await prisma.contestMembership.findMany({ where: { contestId: contest.id, role: { in: ['organizer', 'jury'] }, status: 'active' }, select: { user: { select: { username: true } } } });
  return new Set(m.map((x) => String(x.user.username).toLowerCase()));
}

async function sha1Taken(contestId, sums, exceptId = null) {
  const out = new Set();
  for (const sum of [...new Set(sums)].slice(0, 200)) {
    const hit = await prisma.submission.findFirst({ where: { contestId, status: { not: 'withdrawn' }, metadata: { contains: `"sha1":"${sum}"` }, ...(exceptId && { NOT: { id: exceptId } }) }, select: { id: true } });
    if (hit) out.add(sum);
  }
  return out;
}

// Fetches fresh metadata and re-runs the rules. Decided outcomes
// (approved, rejected, …) are never changed automatically.
async function revalidate({ actor, submission, contest, settings, eventWikis = [] }) {
  const meta = await fetchEntryMetadata({ wiki: submission.wiki, title: submission.title }, { language: contest.language, wordCountMethod: settings?.wordCountMethod });
  const eventWiki = eventWikis.find((w) => w.wiki === submission.wiki);
  const eff = effectiveFor(contest, settings, eventWiki);
  const owner = await prisma.user.findUnique({ where: { id: submission.participantId }, select: { username: true } });
  await improvement.annotate(meta, { contest: eff.contest, username: owner?.username });
  const others = await activeKeys(contest.id, prisma, [pageKeyFor(meta)]);
  others.delete(submission.pageKey);
  const result = checkEntry({
    meta,
    contest: eff.contest,
    settings: eff.settings,
    typeConfig: eff.typeConfig,
    existingKeys: others,
    existingSha1: await sha1Taken(contest.id, meta.file && meta.file.sha1 ? [meta.file.sha1] : [], submission.id),
    teamNames: await teamNames(contest),
    entriesByParticipant: 0,
    allowedWikis: eventWikis.length ? eventWikis.map((w) => w.wiki) : undefined,
  });
  const errors = [...result.hard, ...result.rules];
  let status = submission.status;
  if (eff.settings.autoValidationEnabled && ['pending', 'validated', 'invalid'].includes(status)) status = errors.length ? 'invalid' : 'validated';

  return prisma.$transaction(async (tx) => {
    const updated = await tx.submission.update({
      where: { id: submission.id },
      data: {
        metadata: JSON.stringify(meta.exists ? { ...meta, currentRevId: meta.revId, revId: submission.revId || meta.revId } : { ...JSON.parse(submission.metadata), exists: false }),
        ...(meta.exists && (!submission.revId || (require('./articleWatchService').running(contest) && !require('./reviewService').resultsFinal(contest, eff.settings))) && { wordCount: improvement.countedWords(meta), revId: meta.revId ?? null }),
        ...(meta.exists && meta.kind && { kind: meta.kind }),
        validation: JSON.stringify({ errors, warnings: result.warnings }),
        checkedAt: new Date(),
        status,
        history: { create: { actorId: actor.id, action: 'revalidated', previousValue: submission.status, newValue: status, note: errors.length ? errors.join(' ') : 'All checks passed.' } },
      },
    });
    return updated;
  });
}

// Someone's own entries across every event, with totals, filters and an order.
const MINE_SORTS = { newest: { submittedAt: 'desc' }, oldest: { submittedAt: 'asc' }, title: { title: 'asc' }, words: { wordCount: { sort: 'desc', nulls: 'last' } } };

async function listMine(userId, { status = '', contestId = null, q = '', sort = 'newest' } = {}) {
  const base = { participantId: userId, contest: { deletedAt: null } };
  // Events hidden until results: their entries all read as waiting.
  const hiddenIds = await require('./reviewService').hiddenEventIds();
  const shownBase = hiddenIds.length ? { ...base, contestId: { notIn: hiddenIds } } : base;
  const decidedFilter = HIDDEN_AS_WAITING.includes(status) && hiddenIds.length;
  const where = { ...(decidedFilter ? shownBase : base), ...(STATUSES.includes(status) && { status }), ...(contestId && { contestId }), ...(q && { title: { contains: q } }) };
  // Without a chosen event: running events and those waiting for results in full; from finished
  // events only what wasn't accepted (still worth an appeal or a look), so the page stays light.
  if (!contestId) {
    where.OR = [
      { contest: { deletedAt: null, status: { in: ['published', 'upcoming', 'active', 'paused', 'submission_closed', 'under_review'] } } },
      { status: { in: ['rejected', 'disqualified', 'appealed'] } },
      { reviews: { some: { comment: { not: '' } } } },
    ];
  }
  const [items, byStatus, words, events] = await Promise.all([
    prisma.submission.findMany({
      where,
      orderBy: [MINE_SORTS[sort] || MINE_SORTS.newest, { id: 'desc' }],
      take: 500,
      include: { contest: { select: { id: true, title: true, status: true, slug: true, path: true, series: { select: { slug: true } }, settings: { select: { participation: true, wordCountEnabled: true, rankBy: true } } } }, reviews: { where: { comment: { not: '' } }, select: { comment: true }, orderBy: { createdAt: 'asc' } } },
    }),
    prisma.submission.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    prisma.submission.aggregate({ where: { ...shownBase, status: 'approved' }, _sum: { wordCount: true } }),
    prisma.submission.groupBy({ by: ['contestId'], where: base, _count: { _all: true } }),
  ]);
  const titles = await prisma.contest.findMany({ where: { id: { in: events.map((e) => e.contestId) } }, select: { id: true, title: true } });
  let counts = Object.fromEntries(byStatus.map((g) => [g.status, g._count._all]));
  if (hiddenIds.length) {
    const hid = new Set(hiddenIds);
    for (const it of items) if (hid.has(it.contestId)) { it.status = maskStatus(it.status); it.reviews = []; }
    const inHidden = await prisma.submission.groupBy({ by: ['status'], where: { ...base, contestId: { in: hiddenIds } }, _count: { _all: true } });
    for (const g of inHidden) { if (!HIDDEN_AS_WAITING.includes(g.status)) continue; counts[g.status] -= g._count._all; counts.pending = (counts.pending || 0) + g._count._all; }
    counts = Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
  }
  return {
    items,
    counts,
    total: Object.values(counts).reduce((a, b) => a + b, 0),
    approvedWords: words._sum.wordCount || 0,
    events: titles.map((c) => ({ ...c, count: events.find((e) => e.contestId === c.id)._count._all })).sort((a, b) => a.title.localeCompare(b.title)),
  };
}

// Status groups a participant sees.
const GROUP = { approved: 'accepted', rejected: 'rejected', disqualified: 'rejected', invalid: 'rejected' };
const groupOf = (status) => GROUP[status] || 'pending';

// One participant's entries in one event, newest first, with the reviewers' comments once decided
// (without the reviewers' names).
async function myEntries(userId, contestId) {
  const rows = await prisma.submission.findMany({
    where: { participantId: userId, contestId, status: { not: 'withdrawn' } },
    orderBy: { submittedAt: 'desc' },
    take: 200,
    select: { id: true, title: true, wiki: true, status: true, wordCount: true, submittedAt: true, reviews: { where: { comment: { not: '' } }, select: { comment: true, decision: true }, orderBy: { createdAt: 'asc' } } },
  });
  const entries = rows.map((r) => ({ ...r, group: groupOf(r.status), comments: ['accepted', 'rejected'].includes(groupOf(r.status)) ? r.reviews.map((v) => v.comment) : [] }));
  const counts = { accepted: 0, pending: 0, rejected: 0 };
  for (const e of entries) counts[e.group] += 1;
  return { entries, counts };
}

// Hidden until results: the participant's own entries, all waiting, with no reviewers' words.
function maskMine(m) {
  const entries = m.entries.map((e) => ({ ...e, status: maskStatus(e.status), group: e.group === 'rejected' && e.status === 'invalid' ? 'rejected' : 'pending', comments: [], reviews: [] }));
  const counts = { accepted: 0, pending: 0, rejected: 0 };
  for (const e of entries) counts[e.group] += 1;
  return { ...m, entries, counts };
}

// Per event: how many of this participant's entries are accepted, pending and not accepted.
async function myCountsByEvent(userId) {
  const rows = await prisma.submission.groupBy({ by: ['contestId', 'status'], where: { participantId: userId, status: { not: 'withdrawn' }, contest: { deletedAt: null } }, _count: { _all: true } });
  const out = new Map();
  const hid = new Set(await require('./reviewService').hiddenEventIds());
  for (const r of rows) {
    const c = out.get(r.contestId) || { accepted: 0, pending: 0, rejected: 0 };
    c[groupOf(hid.has(r.contestId) ? maskStatus(r.status) : r.status)] += r._count._all;
    out.set(r.contestId, c);
  }
  return out;
}

// Sent for another review: the page as it is now becomes the entry (its revision and word count).
async function repin(submission) {
  const contest = await prisma.contest.findUnique({ where: { id: submission.contestId }, select: { language: true, type: true, startDate: true, endDate: true } });
  const meta = await fetchEntryMetadata({ wiki: submission.wiki, title: submission.title }, { language: contest?.language });
  if (!meta.exists) return null;
  const owner = await prisma.user.findUnique({ where: { id: submission.participantId }, select: { username: true } });
  if (contest) await improvement.annotate(meta, { contest, username: owner?.username });
  return prisma.submission.update({ where: { id: submission.id }, data: { revId: meta.revId ?? null, wordCount: improvement.countedWords(meta), ...(meta.kind && { kind: meta.kind }), metadata: JSON.stringify({ ...meta, currentRevId: meta.revId }) } });
}

async function pinRevision(submission, revId) {
  const host = require('../wiki/wikiUrls').dbnameToHost(submission.wiki);
  const q = new URLSearchParams({ action: 'query', prop: 'revisions', revids: String(revId), rvprop: 'ids|size|timestamp', format: 'json', formatversion: '2' });
  const r = await fetch(`https://${host}/w/api.php?${q}`, { headers: { 'User-Agent': require('../config/env').userAgent }, signal: AbortSignal.timeout(20000) }).then((x) => x.json()).catch(() => null);
  const page = r && r.query && r.query.pages && r.query.pages[0];
  const rev = page && page.revisions && page.revisions[0];
  if (!rev || (page.title && page.title.replace(/_/g, ' ') !== submission.title.replace(/_/g, ' '))) return null;
  const meta = JSON.parse(submission.metadata || '{}');
  return prisma.submission.update({ where: { id: submission.id }, data: { revId: rev.revid, metadata: JSON.stringify({ ...meta, sizeBytes: rev.size, pinnedAt: rev.timestamp }) } });
}

// Entries brought in with little data (Fountain, imports): the article's details (created, creator, size)
// are fetched from the wiki once, in the background, a few at a time, and kept.
const filling = new Set();
function fillMissingDetails(items, contest) {
  // Entries from before kinds were kept, or imported: an article created before the event is an improvement.
  const start = contest.startDate && ['writing', 'editathon'].includes(contest.type) ? new Date(contest.startDate).getTime() : null;
  if (start) {
    const late = items.filter((s) => { if (s.kind === 'improved') return false; let m = {}; try { m = JSON.parse(s.metadata || '{}'); } catch { m = {}; } return m.createdAt && new Date(m.createdAt).getTime() < start; }).map((s) => s.id);
    if (late.length) prisma.submission.updateMany({ where: { id: { in: late } }, data: { kind: 'improved' } }).catch(() => {});
  }
  const todo = items.filter((s) => {
    if (filling.has(s.id)) return false;
    let m = {}; try { m = JSON.parse(s.metadata || '{}'); } catch { m = {}; }
    return (!m.entryType || m.entryType === 'article') && !m.createdAt && m.exists !== false;
  }).slice(0, 25);
  if (!todo.length) return;
  todo.forEach((s) => filling.add(s.id));
  setImmediate(async () => {
    for (const s of todo) {
      try {
        const fresh = await fetchEntryMetadata({ wiki: s.wiki, title: s.title }, { language: contest.language });
        let m = {}; try { m = JSON.parse(s.metadata || '{}'); } catch { m = {}; }
        const merged = fresh && fresh.exists
          ? { ...fresh, ...m, entryType: m.entryType || fresh.entryType, createdAt: fresh.createdAt, creator: fresh.creator, sizeBytes: m.sizeBytes ?? fresh.sizeBytes, currentRevId: fresh.revId }
          : { ...m, exists: false };
        const improved = start && merged.createdAt && new Date(merged.createdAt).getTime() < start;
        await prisma.submission.update({ where: { id: s.id }, data: { metadata: JSON.stringify(improved ? { ...merged, kind: 'improved' } : merged), ...(improved && { kind: 'improved' }) } });
      } catch (e) {
        // tried again on a later visit
      } finally {
        filling.delete(s.id);
      }
    }
  });
}

module.exports = { maskStatus, maskMine, fillMissingDetails,
  pinRevision,
  repin,
  myEntries,
  myCountsByEvent, SORTS, MINE_SORTS,
  MAX_BATCH,
  STATUSES,
  WITHDRAWABLE,
  SubmissionError,
  splitLines,
  prepare,
  save,
  list,
  findVisible,
  changeStatus,
  withdraw,
  revalidate,
  listMine,
};
