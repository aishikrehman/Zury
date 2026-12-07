const prisma = require('../config/prisma');
const reviewService = require('../services/reviewService');
const { eventPath } = require('../utils/format');
const { dbnameToHost } = require('../wiki/wikiUrls');

// The page itself, rendered by its wiki, for articles and other text pages.
// Files and Wikidata items have their own previews.
function pagePreview(entry, base) {
  if (!entry || ['file', 'item', 'property', 'lexeme'].includes(entry.entryType)) return null;
  return dbnameToHost(entry.wiki) ? `${base}/review/${entry.id}/preview` : null;
}

const { ReviewError } = reviewService;
const REVIEW_PERMISSION = 'reviewAssignedEntry';

// Wikis this person may judge in this event; null means every wiki.
function judgedWikis(req) {
  if (req.wikiScope) return req.permissions.has(REVIEW_PERMISSION) ? [req.wikiScope.wiki] : [];
  if (req.eventWikis.length <= 1 || req.scope.global.has(REVIEW_PERMISSION)) return req.permissions.has(REVIEW_PERMISSION) ? null : [];
  return req.scope.wikisWith(REVIEW_PERMISSION);
}

const canJudge = (req, submission) => {
  const wikis = judgedWikis(req);
  return wikis === null || wikis.includes(submission.wiki);
};

// The review window's filters, from the address (and kept through each verdict).
function reviewFilters(req) {
  const src = { ...req.query, ...(req.method === 'POST' ? Object.fromEntries(new URLSearchParams(req.body.filters || '')) : {}) };
  return {
    mode: ['open', 'mine'].includes(src.mode) ? src.mode : '',
    held: src.held === '1',
    participantId: Number.parseInt(src.participant, 10) || null,
    q: typeof src.q === 'string' ? src.q.trim().slice(0, 100) : '',
    minWords: Math.max(0, Number.parseInt(src.minWords, 10) || 0) || null,
    wiki: typeof src.wiki === 'string' && /^[a-z0-9_]+$/.test(src.wiki) ? src.wiki : '',
    sort: Object.keys(reviewService.QUEUE_SORTS).includes(src.sort) && src.sort !== 'oldest' ? src.sort : '',
    maxWords: Math.max(0, Number.parseInt(src.maxWords, 10) || 0) || null,
    status: ['pending', 'validated', 'under_review', 'approved', 'rejected', 'appealed'].includes(src.status) ? src.status : '',
    reviews: ['none', 'some'].includes(src.reviews) ? src.reviews : '',
    checks: src.checks === 'warnings' ? 'warnings' : '',
    // Entries from the team: organizers', reviewers' (either or both).
    by: [].concat(src.by || []).filter((v) => ['organizer', 'jury'].includes(v)).sort(),
    from: /^\d{4}-\d{2}-\d{2}$/.test(src.from || '') ? new Date(`${src.from}T00:00:00Z`) : null,
    to: /^\d{4}-\d{2}-\d{2}$/.test(src.to || '') ? new Date(`${src.to}T23:59:59Z`) : null,
  };
}

function filterQuery(f, extra = {}) {
  const p = new URLSearchParams();
  if (f.mode) p.set('mode', f.mode);
  if (f.held) p.set('held', '1');
  if (f.participantId) p.set('participant', f.participantId);
  if (f.q) p.set('q', f.q);
  if (f.minWords) p.set('minWords', f.minWords);
  if (f.wiki) p.set('wiki', f.wiki);
  if (f.sort) p.set('sort', f.sort);
  if (f.maxWords) p.set('maxWords', f.maxWords);
  if (f.status) p.set('status', f.status);
  if (f.reviews) p.set('reviews', f.reviews);
  if (f.checks) p.set('checks', f.checks);
  for (const b of f.by || []) p.append('by', b);
  if (f.from) p.set('from', f.from.toISOString().slice(0, 10));
  if (f.to) p.set('to', f.to.toISOString().slice(0, 10));
  for (const [k, v] of Object.entries(extra)) p.set(k, v);
  return p.toString();
}

// Entries for the picker on the review page: the queue in its order, searched by title, a page at a time.
const pickerQueues = new Map();
const lastRevs = new Map();
async function entries(req, res, next) {
  try {
    const wikis = judgedWikis(req);
    if (wikis && !wikis.length) return res.status(403).json({ items: [] });
    const filters = reviewFilters(req);
    // The queue for the picker is kept 30 seconds per person and filter (searching and scrolling ask often).
    const qKey = [req.contest.id, req.user.id, JSON.stringify(filters), (wikis || []).join(',')].join('|');
    const hit = pickerQueues.get(qKey);
    const q = hit && Date.now() - hit.at < 30000 ? hit.q : await reviewService.queue({ contestId: req.contest.id, settings: req.eventSettings, jurorId: req.user.id, wikis, filters });
    if (!hit || hit.q !== q) { if (pickerQueues.size > 500) pickerQueues.clear(); pickerQueues.set(qKey, { at: Date.now(), q }); }
    const page = require('../utils/text').pageParam(req);
    // Nothing left to review: the picker lists every entry this person may judge, to look back at.
    let ids = q.ids;
    if (!ids.length) {
      const all = await prisma.submission.findMany({ where: { contestId: req.contest.id, ...(wikis ? { wiki: { in: wikis } } : {}) }, select: { id: true }, orderBy: { id: 'asc' } });
      ids = all.map((r) => r.id);
    }
    const result = await reviewService.queuePage({ ids, q: typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '', page });
    const locks = await reviewService.locksAmong(result.items.map((r) => r.id), req.user.id);
    const blind = reviewService.blindFor(req);
    res.json({
      ...result,
      items: result.items.map((r) => ({ value: String(r.id), text: r.title, position: r.position, participant: blind ? null : r.participant.username, words: r.wordCount, status: r.status, lockedBy: locks.get(r.id) || null })),
      next: result.more ? page + 1 : null,
    });
  } catch (err) {
    next(err);
  }
}

// The review window: one entry at a time.
async function window(req, res, next) {
  try {
    // A ranking round has its own board.
    if (req.settings.reviewMethod === 'rank') return require('./roundController').rankPage(req, res, next);
    const wikis = judgedWikis(req);
    if (wikis && !wikis.length) {
      const err = new Error("You don't have permission to do that.");
      err.status = 403;
      return next(err);
    }
    const after = Number(req.query.after) || 0;
    const filters = reviewFilters(req);
    // "Go to": an entry by its number or title, among the ones this person may judge.
    if (typeof req.query.go === 'string' && req.query.go.trim()) {
      const go = req.query.go.trim().replace(/^#/, '');
      const found = await prisma.submission.findFirst({
        where: { contestId: req.contest.id, ...(wikis && { wiki: { in: wikis } }), OR: [...(/^\d+$/.test(go) ? [{ id: Number(go) }] : []), { title: { contains: go } }] },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      if (!found) req.flash('warning', req.t('No entry matches “{q}”.', { q: go.slice(0, 80) }));
      return res.redirect(`${req.base}/review?${filterQuery(filters, found ? { entry: found.id } : {})}`);
    }
    // Organizers may look at the queue as one reviewer sees it (read-only).
    const asId = Number(req.query.as) || 0;
    const canViewAs = req.permissions.has('manageEvent') || req.permissions.has('assignJury');
    const viewer = asId && canViewAs ? await prisma.user.findUnique({ where: { id: asId }, select: { id: true, username: true } }) : null;
    res.locals.viewingAs = viewer;
    res.locals.viewAsChoices = false && canViewAs ? (await prisma.contestMembership.findMany({ where: { contestId: req.contest.id, role: 'jury', status: 'active' }, distinct: ['userId'], select: { user: { select: { id: true, username: true } } } })).map((m) => m.user) : [];
    await reviewService.releaseStaleHolds(req.contest.id).catch(() => null);
    const q = await reviewService.queue({ contestId: req.contest.id, settings: req.eventSettings, jurorId: viewer ? viewer.id : req.user.id, wikis: viewer ? null : wikis, after, filters });
    const id = Number(req.query.entry) || q.nextId;
    const nextIds = id ? (() => { const at = q.ids.indexOf(id); return at >= 0 ? q.ids.slice(at + 1, at + 3) : q.ids.filter((x) => x !== id).slice(0, 2); })() : [];
    // The articles of this entry and the next few are built ahead, so moving on shows them at once.
    if (id) { const at = q.ids.indexOf(id); warmPreviews(req.contest.id, [id, ...(at >= 0 ? q.ids.slice(at + 1, at + 6) : q.ids.slice(0, 5)), ...(at > 0 ? [q.ids[at - 1]] : [])], req.settings); }
    res.locals.nextPreviews = nextIds.map((n) => `${req.base}/review/${n}/preview`);
    let entry = id ? await reviewService.entryForReview(req.contest.id, id) : null;
    if (entry && !canJudge(req, entry)) return res.status(404).render('pages/404', { title: 'Submission Not Found' });
    // While the event runs, the entry's words are counted afresh when it is opened (at most every
    // two minutes, and never holding the page more than three seconds).
    const watchSvc = require('../services/articleWatchService');
    const fx = req.effective.contest;
    if (entry && entry.entryType === 'article' && watchSvc.running(fx) && !reviewService.resultsFinal(fx, req.settings)) {
      const checked = (JSON.parse(entry.metadata || '{}').watch || {}).checkedAt;
      // Counted afresh at most every 10 minutes, in the background: the page never waits for the wiki.
      if (!checked || Date.now() - new Date(checked).getTime() > 600000) watchSvc.checkEvent(req.contest, req.eventSettings, { ids: [entry.id] }).catch(() => null);
    }
    // Entries brought in with little data (e.g. from Fountain): the page's details are fetched once and kept.
    if (entry && entry.entryType === 'article') {
      let m = {}; try { m = JSON.parse(entry.metadata || '{}'); } catch { m = {}; }
      if (!m.createdAt || m.sizeBytes == null) {
        // Fetched in the background (kept for the next look), so the page does not wait for it.
        const eid = entry.id; const m0 = m;
        require('../wiki/entryMetadata').fetchEntryMetadata({ wiki: entry.wiki, title: entry.title }, { language: req.contest.language }).then((fresh) => {
          if (!fresh || !fresh.exists) return null;
          const merged = { ...fresh, ...m0, createdAt: fresh.createdAt, creator: fresh.creator, sizeBytes: m0.sizeBytes ?? fresh.sizeBytes, currentRevId: fresh.revId };
          return require('../config/prisma').submission.update({ where: { id: eid }, data: { metadata: JSON.stringify(merged) } });
        }).catch(() => null);
      }
    }
    const revMode = 'pinned';
    // Has the page changed on the wiki since its revision? Asked alongside the rest (kept a minute, 2 s at most).
    const revCheck = (async () => {
      // Only asked once the event is over (before that the revision follows the article by itself).
      const over = req.contest.endDate && new Date(req.contest.endDate) < new Date();
      if (!(over && entry && entry.revId && !reviewService.resultsFinal(req.effective.contest, req.settings))) return false;
      const key = entry.wiki + '|' + entry.title;
      const hit = lastRevs.get(key);
      let last = hit && Date.now() - hit.at < 60000 ? hit.last : null;
      if (last == null) {
        const host = require('../wiki/wikiUrls').dbnameToHost(entry.wiki);
        const q = new URLSearchParams({ action: 'query', prop: 'info', titles: entry.title, format: 'json', formatversion: '2' });
        const info = host ? await fetch(`https://${host}/w/api.php?${q}`, { headers: { 'User-Agent': require('../config/env').userAgent }, signal: AbortSignal.timeout(2000) }).then((r) => r.json()).catch(() => null) : null;
        last = (info && info.query && info.query.pages && info.query.pages[0] && info.query.pages[0].lastrevid) || 0;
        if (lastRevs.size > 2000) lastRevs.clear();
        lastRevs.set(key, { at: Date.now(), last });
      }
      return !!(last && last !== entry.revId);
    })();
    // The review lock: this entry is held for this reviewer for 15 minutes (unless someone else has it).
    // The entry dropdown: a plain list of the queue's first 300 (this entry kept in).
    {
      const ids = q.ids.slice(0, 300);
      // Kept in only while nothing is filtered: a filter shows just what matches it.
      const filtered = !!(filters.held || filters.participantId || filters.q || filters.minWords || filters.maxWords || filters.wiki || filters.status || filters.reviews || filters.checks || (filters.by || []).length || filters.from || filters.to);
      if (entry && !filtered && !ids.includes(entry.id)) ids.unshift(entry.id);
      const rows = ids.length ? await prisma.submission.findMany({ where: { id: { in: ids } }, select: { id: true, title: true, wiki: true, wordCount: true, submittedAt: true, status: true, metadata: true, participant: { select: { username: true } }, _count: { select: { reviews: true } } } }) : [];
      const byId = new Map(rows.map((r) => [r.id, r]));
      res.locals.pickList = ids.map((id) => byId.get(id)).filter(Boolean);
      // Entries a reviewer is considering leave the queue, but stay in sight at its foot, marked (with who has them).
      if (!filtered) {
        const heldRows = await prisma.submission.findMany({ where: { contestId: req.contest.id, status: { in: ['pending', 'validated', 'under_review'] }, metadata: { contains: '"hold":{' }, id: { notIn: res.locals.pickList.map((r) => r.id) } }, select: { id: true, title: true, wiki: true, wordCount: true, submittedAt: true, status: true, metadata: true, participant: { select: { username: true } }, _count: { select: { reviews: true } } }, orderBy: { id: 'asc' }, take: 100 }).catch(() => []);
        res.locals.pickList.push(...heldRows.filter((r) => reviewService.holdOf(r)));
      }
      // Entries someone else has open now get a lock mark in the list.
      res.locals.pickLocks = await reviewService.locksAmong(ids, req.user.id).catch(() => new Map());
      res.locals.pickMore = Math.max(0, q.ids.length - 300);
      res.locals.holdLimit = reviewService.holdRules(req.eventSettings);
      // Open appeals this person can settle: a tab of the list, and a panel on the entry that has one.
      {
        const openAp = req.settings.appealsEnabled || (await prisma.appeal.count({ where: { contestId: req.contest.id, status: 'open' } }).catch(() => 0)) ? (await reviewService.appeals(req.contest.id).catch(() => [])).filter((a) => a.status === 'open') : [];
        const mine = [];
        for (const a of openAp) {
          const r = await reviewService.appealRights({ actor: req.user, permissions: req.permissions, appeal: a }).catch(() => ({}));
          if (r && (r.accept || r.uphold || r.dismiss)) mine.push({ a, r });
        }
        res.locals.appealList = mine.map(({ a }) => ({ id: a.id, sid: a.submission.id, title: a.submission.title, by: a.user ? a.user.username : '', reason: a.reason }));
        const here = entry ? mine.find(({ a }) => a.submission.id === entry.id) : null;
        res.locals.entryAppeal = here ? { ...here.a, rights: here.r } : null;
      }
      // My reviews, newest first, for the list's second tab (opened in this same window).
      res.locals.myList = await prisma.review.findMany({ where: { contestId: req.contest.id, jurorId: req.user.id }, orderBy: { updatedAt: 'desc' }, take: 300, select: { decision: true, points: true, comment: true, submission: { select: { id: true, title: true, metadata: true, status: true, participant: { select: { username: true } } } } } }).catch(() => []);
      // Entries given to this reviewer (by automatic assignment or by hand), still waiting for their review.
      const meId = viewer ? viewer.id : req.user.id;
      const [asg, myDec] = await Promise.all([
        prisma.reviewAssignment.findMany({ where: { contestId: req.contest.id, jurorId: meId, submission: { status: { notIn: ['withdrawn'] } } }, orderBy: { createdAt: 'asc' }, take: 500, select: { submission: { select: { id: true, title: true, status: true, wiki: true, metadata: true, participant: { select: { username: true } }, reviews: { where: { jurorId: meId }, select: { decision: true } } } } } }).catch(() => []),
        prisma.review.groupBy({ by: ['decision'], where: { contestId: req.contest.id, jurorId: meId }, _count: { _all: true } }).catch(() => []),
      ]);
      const asgLeft = asg.map((a) => a.submission).filter((s) => !s.reviews.length && ['pending', 'validated', 'under_review'].includes(s.status));
      res.locals.assignedList = asgLeft;
      res.locals.assignedIds = new Set(asgLeft.map((s) => s.id));
      const nDec = (d) => (myDec.find((x) => x.decision === d) || { _count: { _all: 0 } })._count._all;
      res.locals.myStats = { accepted: nDec('accept'), rejected: nDec('reject'), assigned: asg.length, assignedLeft: asgLeft.length };
    }
    { const lr = req.session.lastReview; res.locals.undoable = lr && lr.contestId === req.contest.id && Date.now() - lr.at < 30000 ? lr : null; }
    res.locals.lockedBy = entry && !viewer && ['pending', 'validated', 'under_review'].includes(entry.status) ? await reviewService.takeLock(req.contest.id, entry.id, req.user.id).catch(() => null) : null;
    const [revChanged, handTo, blocked] = await Promise.all([
      revCheck,
      entry ? reviewService.handOverChoices({ contest: req.contest, settings: req.eventSettings, entry, me: req.user.id }).catch(() => []) : [],
      entry ? (viewer ? Promise.resolve('You are looking at another reviewer’s queue (read-only).') : reviewService.reviewBlock(req.eventSettings, entry, req.user.id, { contest: req.effective.contest, permissions: req.permissions })) : null,
    ]);
    res.locals.revMode = revMode;
    res.locals.revChanged = revChanged;
    let minWords = 0;
    try { minWords = Number(require('../events/eventTypes').readTypeConfig(req.contest.type, (req.eventSettings || {}).typeConfig).minWordCount) || 0; } catch { minWords = 0; }
    const blind = reviewService.blindFor(req, req.contest, req.eventSettings);
    res.locals.hideNames = blind && ['photo', 'photowalk'].includes(req.contest.type);
    if (['photo', 'photowalk'].includes(req.contest.type)) {
      const fv = await prisma.fave.findMany({ where: { contestId: req.contest.id, userId: req.user.id }, orderBy: { createdAt: 'desc' }, take: 300, select: { submissionId: true } });
      res.locals.myFaves = new Set(fv.map((f) => f.submissionId));
      res.locals.faveList = fv.length ? await prisma.submission.findMany({ where: { id: { in: fv.map((f) => f.submissionId) } }, select: { id: true, title: true, metadata: true } }) : [];
    }
    if (blind) {
      const strip = (s) => { if (s && typeof s === 'object') { if ('participant' in s) s.participant = null; if ('submittedBy' in s) s.submittedBy = null; } };
      strip(entry);
      ['pickList', 'assignedList'].forEach((k) => (res.locals[k] || []).forEach(strip));
      (res.locals.myList || []).forEach((r) => strip(r.submission));
      (res.locals.appealList || []).forEach((a) => { a.by = ''; });
    }
    res.render('pages/contest/review', {
      title: `Review — ${req.contest.title}`,
      blind,
      reviewChecklist: require('../services/participationService').read(req.eventSettings || {}).checklist,
      awards: require('../services/awardService').list(require('../events/eventTypes').readTypeConfig(req.contest.type, (req.eventSettings || {}).typeConfig)),
      minWords,
      // Hidden until results: participants are not told of decisions, so no "tell the participant" choice.
      hiddenEvent: reviewService.hiddenMode(req.eventSettings) && !req.contest.resultsPublishedAt,
      handTo,
      blocked,
      entry,
      meta: entry ? JSON.parse(entry.metadata || '{}') : null,
      preview: pagePreview(entry, req.base),
      validation: entry ? JSON.parse(entry.validation || '{}') : null,
      mine: entry ? entry.reviews.find((r) => r.jurorId === req.user.id) || null : null,
      // Secret ballot: other reviews stay hidden from reviewers until the entry is decided.
      others: entry && !reviewService.hiddenFor(req, req.contest, req.eventSettings) && !(req.eventSettings.secretBallot && ['pending', 'validated', 'under_review'].includes(entry.status) && !req.scope.permissions.has('manageEvent')) ? entry.reviews.filter((r) => r.jurorId !== req.user.id) : [],
      scheme: reviewService.markScheme(req.eventSettings),
      required: Math.max(1, req.eventSettings.requiredReviews || 1),
      queue: q,
      progress: await reviewService.progress(req.contest.id, { wiki: req.wikiScope?.wiki }),
      // Reviewer statistics: for everyone when the event shows them, else for its organizers.
      activity: !reviewService.hiddenFor(req, req.contest, req.eventSettings) && (() => { const r = require('../services/participationService').read(req.eventSettings).rules.stats; const org = req.scope.permissions.has('manageEvent'); return org ? r !== 'off' || true : r === 'anyone' || r === 'reviewers'; })() ? await reviewService.juryActivity(req.contest.id, { wiki: req.wikiScope?.wiki }) : [],
      position: id ? q.ids.indexOf(id) + 1 : 0,
      filters,
      filterQuery,
      // People with entries here, for the participant filter (the busiest 200).
      writers: blind ? [] : await prisma.submission.groupBy({ by: ['participantId'], where: { contestId: req.contest.id, ...(wikis && { wiki: { in: wikis } }) }, _count: { _all: true }, orderBy: { _count: { participantId: 'desc' } }, take: 200 })
        .then(async (rows) => {
          const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.participantId) } }, select: { id: true, username: true } });
          return users.sort((x, y) => x.username.localeCompare(y.username));
        }),
      reviewWikiList: wikis || req.eventWikis.map((w) => w.wiki),
    });
  } catch (err) {
    next(err);
  }
}

async function save(req, res, next) {
  const id = Number(req.params.submissionId);
  try {
    const entry = await reviewService.entryForReview(req.contest.id, id);
    if (!entry || !canJudge(req, entry)) return res.status(404).render('pages/404', { title: 'Submission Not Found' });
    const marks = {};
    for (const [key, value] of Object.entries(req.body)) if (key.startsWith('mark:')) marks[key.slice(5)] = value;
    reviewService.releaseLock(id, req.user.id).catch(() => null);
    // For "Undo": what this reviewer's review of the entry was before (none, or its fields).
    const before = entry.reviews.find((r) => r.jurorId === req.user.id) || null;
    const result = await reviewService.saveReview({
      actor: req.user,
      contest: req.contest,
      settings: req.eventSettings,
      submission: entry,
      decision: req.body.decision,
      marks,
      score: req.body.score,
      comment: req.body.comment,
      notify: ['auto', 'bell', 'onwiki', 'none'].includes(req.body.notify) ? req.body.notify : 'auto',
      note: String(req.body.note || '').trim().slice(0, 2000),
      permissions: req.permissions,
      checks: Object.fromEntries(Object.entries(req.body).filter(([k]) => /^check:\d+$/.test(k)).map(([k, v]) => [Number(k.slice(6)), String(v)])),
    });
    // An on-wiki message to the participant, with the reviewer's own login.
    if (req.body.notify === 'onwiki' && req.session.wikimediaToken && result.decided && !(reviewService.hiddenMode(req.eventSettings) && !req.contest.resultsPublishedAt)) {
      const prismaDb = require('../config/prisma');
      const who = await prismaDb.user.findUnique({ where: { id: entry.participantId }, select: { id: true, username: true } }).catch(() => null);
      const text = String(req.body.note || '').trim() || req.t(result.status === 'approved' ? 'Your entry “{title}” in {event} was accepted.' : 'Your entry “{title}” in {event} was not accepted.', { title: entry.title, event: req.contest.title });
      const body = req.body.comment ? text + '\n\n' + req.body.comment : text;
      if (who) await require('../services/messageService').send({ actor: req.user, accessToken: req.session.wikimediaToken, contest: req.contest, method: 'talk', subject: entry.title, body, people: [{ ...who, wiki: entry.wiki }], fallbackWiki: entry.wiki }).catch(() => null);
    }
    if (req.get('Accept')?.includes('json')) return res.json({ ok: true, status: result.status, decision: req.body.decision });
    req.session.lastReview = { contestId: req.contest.id, id, title: entry.title, decision: req.body.decision, at: Date.now(), status: entry.status, before: before ? { decision: before.decision, marks: before.marks, points: before.points, comment: before.comment } : null };
    res.redirect(`${req.base}/review?${filterQuery(reviewFilters(req), { after: id })}`);
  } catch (err) {
    if (!(err instanceof ReviewError)) return next(err);
    if (req.get('Accept')?.includes('json')) return res.status(400).json({ ok: false, message: req.t(err.message), needReason: err.message === 'Give a reason to reject.' });
    req.flash('danger', err.message);
    res.redirect(`${req.base}/review?${filterQuery(reviewFilters(req), { entry: id })}`);
  }
}

// One verdict for many entries, chosen on the submissions table. Each entry is
// checked as if reviewed alone (the person's wikis, assignments, own entries).
async function bulkSave(req, res, next) {
  // One line's own button: that entry only.
  if (req.query.one) req.body.ids = [req.query.one];
  // A rejection from the list needs a reason; the chosen one is used, else a plain one.
  if (req.body.decision === 'reject' && !String(req.body.comment || '').trim()) req.body.comment = req.t('Not accepted in quick review.');
  const ids = [].concat(req.body.ids || []).map(Number).filter(Boolean).slice(0, 500);
  const marks = {};
  for (const [key, value] of Object.entries(req.body)) if (key.startsWith('mark:')) marks[key.slice(5)] = value;
  let saved = 0;
  const problems = new Set();
  try {
    for (const id of ids) {
      const entry = await reviewService.entryForReview(req.contest.id, id);
      if (!entry || !canJudge(req, entry)) { problems.add('Some entries are not yours to review.'); continue; }
      try {
        await reviewService.saveReview({ actor: req.user, contest: req.contest, settings: req.eventSettings, submission: entry, decision: req.body.decision, marks, comment: req.body.comment, source: req.query.one ? '' : 'bulk', permissions: req.permissions });
        saved += 1;
      } catch (err) {
        if (!(err instanceof ReviewError)) throw err;
        problems.add(err.message);
      }
    }
    const text = [saved ? req.t('{n} entries reviewed.', { n: saved }) : '', ...[...problems].map((m) => req.t(m))].filter(Boolean).join(' ');
    if (text) req.flash(problems.size ? (saved ? 'warning' : 'danger') : 'success', text);
    if (req.get('Accept')?.includes('json')) return res.json({ ok: !problems.size, saved, message: text });
    const back = typeof req.body.back === 'string' && req.body.back.startsWith(`${req.base}/`) && require('../utils/safePath').isLocalPath(req.body.back) ? req.body.back : `${req.base}/submissions`;
    res.redirect(back);
  } catch (err) {
    next(err);
  }
}

// Results and statistics: the ranking is public once published (organizers and jury
// see it before that); the statistics follow the event's statistics setting.
async function results(req, res, next) {
  try {
    // Hidden until results: everyone but the organizers waits, with a countdown to the announcement.
    const hidden = reviewService.hiddenFor(req);
    const insider = !hidden && (req.permissions.has('reviewEvent') || req.permissions.has('manageEvent'));
    const open = reviewService.resultsOpen(req.contest, req.settings);
    const showRanking = !hidden && (open || insider);
    const showStats = !hidden && (req.settings.publicStatisticsEnabled || req.permissions.has('viewStatistics'));
    if (hidden) return res.render('pages/contest/results', { title: `Results — ${req.contest.title}`, rows: [], showRanking: false, progress: null, stats: null, published: null, liveResults: false, showNames: false, waitUntil: (req.effective?.contest || req.contest).resultsAnnouncedAt || null });
    if (!showRanking && !showStats) {
      const err = new Error('The results have not been published yet.');
      err.status = 403;
      return next(err);
    }
    const wiki = req.wikiScope?.wiki;
    const rows = showRanking ? await reviewService.leaderboard({ contest: req.contest, settings: req.eventSettings, wiki }) : [];
    // Word-based events: each person's words by status, in the leaderboard itself.
    if (rows.length && req.settings.wordCountEnabled) {
      const g = await prisma.submission.groupBy({ by: ['participantId', 'status'], where: { contestId: req.contest.id, ...(wiki && { wiki }), status: { not: 'withdrawn' } }, _sum: { wordCount: true } });
      const users = await prisma.user.findMany({ where: { id: { in: [...new Set(g.map((x) => x.participantId))] } }, select: { id: true, username: true } });
      const nameOf = Object.fromEntries(users.map((u) => [u.id, u.username]));
      const by = {};
      for (const x of g) { const k = x.status === 'approved' ? 'approved' : ['rejected', 'disqualified'].includes(x.status) ? 'rejected' : 'pending'; const w = (by[nameOf[x.participantId]] ||= { approved: 0, pending: 0, rejected: 0 }); w[k] += x._sum.wordCount || 0; }
      for (const r of rows) r.wordsBy = by[r.username] || { approved: 0, pending: 0, rejected: 0 };
      rows.withWordsBy = true;
    }
    // Photo events: the best photos of the last round reached, overall and in each award category.
    let winners = null;
    if (showRanking && ['photo', 'photowalk'].includes(req.contest.type)) winners = await photoWinners(req, wiki);
    res.render('pages/contest/results', {
      title: `Results — ${req.contest.title}`,
      rows,
      winners,
      // Events without word counts are ranked by points, with no word column.
      showRanking,
      progress: insider || req.eventSettings.juryStatsEnabled !== false ? await reviewService.progress(req.contest.id, { wiki }) : null,
      stats: showStats ? await require('../services/statsService').eventStats(req.contest, { wiki }) : null,
      published: open ? (req.contest.resultsPublishedAt || true) : null,
      liveResults: reviewService.resultsMode(req.settings) === 'always',
      showNames: !req.settings.anonymousParticipants || insider || open,
    });
  } catch (err) {
    next(err);
  }
}

// The best accepted photos (by score, then earliest), with ranks shared on equal scores:
// { overall: [..10], awards: [{ name, items: [..3] }] }. Each item: id, title, by, score, rank, th, big.
async function photoWinners(req, wiki) {
  const round = req.settings.roundsOn ? req.settings.currentRound : null;
  const subs = await prisma.submission.findMany({
    where: { contestId: req.contest.id, status: 'approved', ...(round && { round }), ...(wiki && { wiki }) },
    select: { id: true, title: true, score: true, award: true, metadata: true, participant: { select: { username: true } } },
    orderBy: [{ score: 'desc' }, { id: 'asc' }],
    take: 1000,
  });
  const item = (s) => {
    let f = {}; try { f = JSON.parse(s.metadata || '{}').file || {}; } catch { f = {}; }
    const th = f.thumbUrl ? f.thumbUrl.replace(/\/\d+px-/, '/500px-') : '';
    return { id: s.id, file: 'File:' + s.title.replace(/^[^:]+:/, ''), title: s.title.replace(/^[^:]+:/, '').replace(/\.[a-z0-9]+$/i, ''), by: s.participant ? s.participant.username : '', score: s.score, award: s.award, th, big: f.thumbUrl ? (f.width >= 1920 ? f.thumbUrl.replace(/\/\d+px-/, '/1920px-') : (f.url || f.thumbUrl)) : '' };
  };
  const ranked = (list, n) => { const out = []; let rank = 0; let last; list.forEach((s, i) => { if (s.score == null || s.score !== last) { rank = i + 1; last = s.score; } if (rank <= n && out.length < n) out.push({ ...item(s), rank }); }); return out; };
  let tc = {}; try { tc = JSON.parse(req.settings.typeConfig || '{}'); } catch { tc = {}; }
  const awards = require('../services/awardService').list(tc).map((a) => ({ name: a.name, items: ranked(subs.filter((s) => s.award === a.name), 3) })).filter((a) => a.items.length);
  return { overall: ranked(subs, 10), awards, round };
}

async function publish(req, res, next) {
  try {
    const published = req.body.published === '1';
    await reviewService.setResultsPublished({ actor: req.user, contest: req.contest, published });
    req.flash('success', published ? 'Results published.' : 'Results hidden again.');
    const ref = req.get('Referer') || '';
    res.redirect(ref.includes(req.base) ? ref : `${req.base}/results`);
  } catch (err) {
    next(err);
  }
}

async function appeal(req, res, next) {
  const id = Number(req.params.submissionId);
  try {
    const submission = await prisma.submission.findFirst({ where: { id, contestId: req.contest.id } });
    if (!submission) return res.status(404).render('pages/404', { title: 'Submission Not Found' });
    await reviewService.createAppeal({ user: req.user, contest: req.effective.contest, settings: req.settings, submission, reason: req.body.reason });
    req.flash('success', 'Appeal sent to the organizers.');
  } catch (err) {
    if (!(err instanceof ReviewError)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(`${req.base}/submissions`);
}

const patrolStaff = (req) => req.permissions.has('reviewAppeal') || req.permissions.has('manageAppeals') || req.permissions.has('manageEvent') || (req.scope.eventRoles || []).includes('jury');
// Review statistics: a tab of the team's (reviewers, organizers, those who assign).
async function reviewStats(req, res, next) {
  try {
    const team = !reviewService.hiddenFor(req) && ['reviewEvent', 'reviewAssignedEntry', 'manageEvent', 'manageJury', 'assignJury'].some((p) => req.permissions.has(p)) || (req.scope.wikisWith && req.scope.wikisWith('reviewAssignedEntry').length > 0);
    const hub = team ? await require('./contestController').juryHubData(req).catch(() => null) : null;
    if (!team) return res.status(404).render('pages/404', { title: 'Not Found' });
    res.render('pages/contest/reviewStats', { title: `${req.t('Review statistics')} — ${req.contest.title}`, jury: hub ? hub.jury : null, roleOf: hub ? hub.roleOf : {}, canRebalance: hub ? hub.canRebalance : false, canReviewHere: hub ? hub.canReviewHere : false });
  } catch (err) {
    next(err);
  }
}

async function appealsList(req, res, next) {
  try {
    // Hidden until results: the Patrol room (appeals, decided entries' changes) is the organizers' alone.
    if (reviewService.hiddenFor(req)) return res.status(404).render('pages/404', { title: 'Not Found' });
    const staff = patrolStaff(req);
    const open = require('../services/participationService').read(req.settings).rules.appealsPublic !== 'no';
    if (!staff && !req.settings.appealsEnabled) return res.status(404).render('pages/404', { title: 'Not Found' });
    let list = req.settings.appealsEnabled || staff ? await reviewService.appeals(req.contest.id) : [];
    if (!staff && !open) {
      if (!req.user) return res.redirect('/login');
      list = list.filter((a) => a.userId === req.user.id);
    }
    // The Patrol room's watch list: articles deleted, redirected, moved, or much shorter since their decision.
    let flagged = [];
    if (staff) {
      const watch = require('../services/articleWatchService');
      const wikis = judgedWikis(req);
      const rows = await prisma.submission.findMany({
        where: { contestId: req.contest.id, status: { not: 'withdrawn' }, OR: ['"shrunk"', '"grew"', '"state":"deleted"', '"state":"redirect"', '"state":"moved"'].map((x) => ({ metadata: { contains: x } })), ...(wikis && { wiki: { in: wikis } }) },
        select: { id: true, title: true, wiki: true, url: true, status: true, revId: true, wordCount: true, metadata: true, participant: { select: { username: true } } },
        orderBy: { id: 'desc' }, take: 5000,
      });
      flagged = rows.map((r) => ({ ...r, flags: watch.flagsOf(r), watch: (JSON.parse(r.metadata || '{}').watch) || {} })).filter((r) => r.flags.length);
      const split = await prisma.submission.findMany({
        // Reviewers who disagree on one entry (one accepted, another didn't): still open, or already decided
        // (a gentle second look until someone marks it looked at).
        where: { contestId: req.contest.id, status: { in: ['under_review', 'approved', 'rejected'] }, AND: [{ reviews: { some: { decision: 'accept' } } }, { reviews: { some: { decision: 'reject' } } }], ...(wikis && { wiki: { in: wikis } }) },
        select: { id: true, title: true, wiki: true, url: true, status: true, revId: true, wordCount: true, metadata: true, participant: { select: { username: true } }, reviews: { where: { decision: { in: ['accept', 'reject'] } }, select: { decision: true, points: true, juror: { select: { username: true } } } } },
        orderBy: { id: 'desc' }, take: 500,
      });
      for (const r0 of split) {
        const w0 = (JSON.parse(r0.metadata || '{}').watch) || {};
        if (r0.status !== 'under_review' && w0.seen && w0.seen.split) continue;
        const r = r0;
        const have = flagged.find((x) => x.id === r.id);
        if (have) { have.flags.push('split'); have.votes = r.reviews; } else flagged.push({ ...r, flags: ['split'], watch: {}, votes: r.reviews });
      }
      // Scored events: reviewers who both accepted (or both rejected) but gave points far apart.
      if (reviewService.pointsGap(req.eventSettings || req.settings) != null) {
        const scored = await prisma.submission.findMany({
          where: { contestId: req.contest.id, status: { in: ['under_review', 'approved', 'rejected'] }, id: { notIn: split.map((x) => x.id) }, reviews: { some: {} }, ...(wikis && { wiki: { in: wikis } }) },
          select: { id: true, title: true, wiki: true, url: true, status: true, revId: true, wordCount: true, metadata: true, participant: { select: { username: true } }, reviews: { where: { decision: { in: ['accept', 'reject'] } }, select: { decision: true, points: true, juror: { select: { username: true } } } } },
          orderBy: { id: 'desc' }, take: 3000,
        });
        for (const r of scored) {
          if (r.reviews.length < 2 || reviewService.disagreement(r.reviews, req.eventSettings || req.settings) !== 'points') continue;
          const w0 = (JSON.parse(r.metadata || '{}').watch) || {};
          if (r.status !== 'under_review' && w0.seen && w0.seen.split) continue;
          const have = flagged.find((x) => x.id === r.id);
          if (have) { have.flags.push('split'); have.votes = r.reviews; have.gap = true; } else flagged.push({ ...r, flags: ['split'], watch: {}, votes: r.reviews, gap: true });
        }
      }
    }
    const show = ['all', 'deleted', 'redirect', 'moved', 'shrunk', 'grew', 'split', 'appeals', 'mine'].includes(req.query.show) ? req.query.show : 'all';
    // Who may do what on each open appeal (reviewers of the entry, organizers).
    const rights = {};
    if (req.user) for (const a of list.filter((x) => x.status === 'open')) rights[a.id] = await reviewService.appealRights({ actor: req.user, permissions: req.permissions, appeal: a });
    // The chat beside it: the room asked for (the reviewers' room for those who have it), else everyone's.
    // Which tab of the one card: a chat, the patrol list or the appeals (older links with ?show= still land right).
    const juryChat = null;
    // Reviewers' statistics: a view of the patrol room (the overview keeps the short progress).
    const hub = null;
    const jury = null;
    // More views (reviewers and organizers): my decisions, the activity log, entries missing required sections.
    const view = ['decided', 'log', 'sections', 'jury'].includes(req.query.view) && (staff || (req.query.view === 'jury' && hub)) ? req.query.view : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    let extra = null;
    if (view === 'decided') {
      const rows = await prisma.review.findMany({
        where: { contestId: req.contest.id, jurorId: req.user.id, ...(q && { submission: { OR: [{ title: { contains: q } }, { participant: { username: { contains: q } } }] } }) },
        orderBy: { updatedAt: 'desc' }, take: 600,
        select: { decision: true, comment: true, updatedAt: true, submission: { select: { id: true, title: true, status: true, participant: { select: { username: true } } } } },
      });
      extra = { accept: rows.filter((r) => r.decision === 'accept'), reject: rows.filter((r) => r.decision === 'reject'), other: rows.filter((r) => !['accept', 'reject'].includes(r.decision)) };
    } else if (view === 'log') {
      const kind = ['submission', 'review', 'appeal', 'assignment'].includes(req.query.kind) ? req.query.kind : '';
      const rows = await prisma.auditLog.findMany({
        where: { contestId: req.contest.id, ...(kind ? { action: { startsWith: kind } } : { OR: ['submission', 'review', 'appeal', 'assignment', 'conflict'].map((k) => ({ action: { startsWith: k } })) }), ...(q && { OR: [{ details: { contains: q } }, { actor: { username: { contains: q } } }] }) },
        orderBy: { createdAt: 'desc' }, take: 300,
        select: { id: true, action: true, details: true, createdAt: true, entityId: true, entityType: true, actor: { select: { username: true } } },
      });
      extra = { rows: rows.map((r) => { let d = {}; try { d = JSON.parse(r.details || '{}') || {}; } catch { d = {}; } return { ...r, d }; }), kind };
    } else if (view === 'sections') {
      const tc = require('../events/eventTypes').readTypeConfig(req.contest.type, req.eventSettings.typeConfig);
      const needed = [].concat(tc.requiredSections || []).map((x) => String(x).trim()).filter(Boolean);
      let rows = [];
      if (needed.length) {
        const waiting = await prisma.submission.findMany({ where: { contestId: req.contest.id, status: { in: ['pending', 'validated', 'under_review'] } }, select: { id: true, title: true, wiki: true, metadata: true, validation: true, participant: { select: { username: true } } }, take: 3000 });
        rows = waiting.map((s) => {
          let m = {}; try { m = JSON.parse(s.metadata || '{}') || {}; } catch { m = {}; }
          const missing = Array.isArray(m.headings) ? needed.filter((h) => !m.headings.some((x) => String(x).includes(h))) : null;
          return { ...s, missing };
        }).filter((s) => s.missing === null || s.missing.length);
      }
      extra = { needed, rows };
    }
    res.render('pages/contest/appeals', { title: `${req.t('Patrol room')} — ${req.contest.title}`, appeals: list, flagged, staff, show, jury, rights, juryChat, view, q, extra, ...(hub ? { roleOf: hub.roleOf, canRebalance: hub.canRebalance, canReviewHere: hub.canReviewHere } : {}) });
  } catch (err) {
    next(err);
  }
}

async function resolve(req, res, next) {
  try {
    await reviewService.resolveAppeal({ actor: req.user, contest: req.effective ? req.effective.contest : req.contest, appealId: Number(req.params.appealId), action: req.params.action, response: req.body.response, permissions: req.permissions, settings: req.eventSettings });
    req.flash('success', { uphold: 'Appeal upheld; the entry goes back to the reviewers.', dismiss: 'Appeal dismissed.', accept: 'Appeal accepted; the entry is accepted.' }[req.params.action]);
  } catch (err) {
    if (!(err instanceof ReviewError)) return next(err);
    req.flash('danger', err.message);
  }
  // Settled from the review window: back to that entry; else the patrol room.
  let back = `${req.base}/patrol?show=appeals`;
  try { const u = new URL(req.get('Referer') || '', 'http://x'); if (u.host === req.get('host') && u.pathname === `${req.base}/review`) back = u.pathname + u.search; } catch { /* the patrol room */ }
  res.redirect(back);
}

// /review: every event where this person is on the jury, with what's waiting.
// Every event where this person is on the jury, with what is left for them to review.
// Events one reviews, with what is left; archived or cancelled ones are over and left out.
async function juryEventsFor(userId) {
  const memberships = await prisma.contestMembership.findMany({
    where: { userId, role: 'jury', status: 'active', contest: { deletedAt: null, status: { notIn: ['completed', 'archived', 'cancelled'] } } },
    include: { contest: { include: { series: true, wikis: true, settings: true } } },
  });
  // Reviewers given at a series or edition (for the events below it) review those events too.
  const scoped = await prisma.scopeRole.findMany({ where: { userId, role: 'jury', appliesToChildren: true }, select: { seriesId: true, editionId: true } });
  if (scoped.length) {
    const seriesIds = scoped.map((s) => s.seriesId).filter(Boolean);
    const editionIds = scoped.map((s) => s.editionId).filter(Boolean);
    const below = await prisma.contest.findMany({
      where: { deletedAt: null, status: { notIn: ['completed', 'archived', 'cancelled'] }, OR: [{ editionId: { in: editionIds } }, { seriesId: { in: seriesIds } }, { editionOf: { seriesId: { in: seriesIds } } }] },
      include: { series: true, wikis: true, settings: true },
    });
    const have = new Set(memberships.map((m) => m.contestId));
    for (const c of below) if (!have.has(c.id)) memberships.push({ contestId: c.id, contest: c, wiki: '' });
  }
  const byContest = new Map();
  for (const m of memberships) {
    const entry = byContest.get(m.contestId) || { contest: m.contest, wikis: [] };
    entry.wikis.push(m.wiki);
    byContest.set(m.contestId, entry);
  }
  const events = [];
  for (const { contest, wikis } of byContest.values()) {
    const all = wikis.includes('') ? null : wikis;
    const q = await reviewService.queue({ contestId: contest.id, settings: contest.settings || {}, jurorId: userId, wikis: all });
    events.push({ contest, path: eventPath(contest), remaining: q.remaining, reviewed: q.reviewedByMe, wikis: all });
  }
  return events.sort((x, y) => y.remaining - x.remaining);
}

async function myQueue(req, res, next) {
  try {
    const userId = req.user.id;
    const events = await juryEventsFor(userId);
    const ids = events.map((e) => e.contest.id);
    const day = 86400000;
    const now = Date.now();
    const startToday = new Date(); startToday.setHours(0, 0, 0, 0);
    const since30 = new Date(startToday.getTime() - 29 * day);
    const [mine, byEvent, totals, appeals, recent] = await Promise.all([
      prisma.review.findMany({ where: { jurorId: userId, createdAt: { gte: since30 } }, select: { createdAt: true } }),
      prisma.review.groupBy({ by: ['contestId', 'decision'], where: { jurorId: userId, contestId: { in: ids } }, _count: { _all: true } }),
      prisma.submission.groupBy({ by: ['contestId', 'status'], where: { contestId: { in: ids }, status: { not: 'withdrawn' } }, _count: { _all: true } }),
      prisma.appeal.groupBy({ by: ['contestId'], where: { contestId: { in: ids }, status: 'open' }, _count: { _all: true } }),
      // The Patrol room across their events (still running, not archived): articles deleted, redirected,
      // moved, much shorter or much improved since the decision, and open appeals.
      prisma.submission.findMany({ where: { contestId: { in: events.filter((e) => !['archived', 'cancelled', 'completed'].includes(e.contest.status)).map((e) => e.contest.id) }, status: { not: 'withdrawn' }, metadata: { contains: '"watch"' } }, orderBy: { updatedAt: 'desc' }, take: 300, select: { id: true, title: true, status: true, metadata: true, contestId: true } }),
    ]);
    // My reviews per day, last 30 days.
    const perDay = Array.from({ length: 30 }, (_, i) => ({ at: new Date(since30.getTime() + i * day), n: 0 }));
    for (const r of mine) { const i = Math.floor((r.createdAt - since30) / day); if (perDay[i]) perDay[i].n += 1; }
    let streak = 0; for (let i = perDay.length - 1; i >= 0 && perDay[i].n; i -= 1) streak += 1;
    const weekAgo = new Date(startToday.getTime() - 6 * day);
    const stats = {
      waiting: events.reduce((a, e) => a + e.remaining, 0),
      today: mine.filter((r) => r.createdAt >= startToday).length,
      week: mine.filter((r) => r.createdAt >= weekAgo).length,
      accepted: byEvent.filter((g) => g.decision === 'accept').reduce((a, g) => a + g._count._all, 0),
      rejected: byEvent.filter((g) => g.decision === 'reject').reduce((a, g) => a + g._count._all, 0),
      other: byEvent.filter((g) => !['accept', 'reject'].includes(g.decision)).reduce((a, g) => a + g._count._all, 0),
      perDay, streak,
    };
    const DECIDED = ['approved', 'rejected', 'disqualified'];
    for (const e of events) {
      const id = e.contest.id;
      e.mineAccept = byEvent.filter((g) => g.contestId === id && g.decision === 'accept').reduce((a, g) => a + g._count._all, 0);
      e.mineReject = byEvent.filter((g) => g.contestId === id && g.decision === 'reject').reduce((a, g) => a + g._count._all, 0);
      const t = totals.filter((g) => g.contestId === id);
      e.total = t.reduce((a, g) => a + g._count._all, 0);
      e.decided = t.filter((g) => DECIDED.includes(g.status)).reduce((a, g) => a + g._count._all, 0);
      e.appeals = appeals.find((g) => g.contestId === id)?._count._all || 0;
      const end = e.contest.endDate ? new Date(e.contest.endDate).getTime() : null;
      e.daysLeft = end && end > now ? Math.ceil((end - now) / day) : null;
      e.finished = ['completed', 'archived', 'cancelled'].includes(e.contest.status);
    }
    const watch = require('../services/articleWatchService');
    const byId = new Map(events.map((e) => [e.contest.id, e]));
    const patrol = recent.map((s) => ({ s, flags: watch.flagsOf(s), ev: byId.get(s.contestId) })).filter((x) => x.flags.length && x.ev).slice(0, 20)
      .map((x) => ({ id: x.s.id, title: x.s.title, flags: x.flags, event: x.ev.contest, path: x.ev.path || eventPath(x.ev.contest) }));
    const appealList = events.filter((e) => e.appeals && !e.finished).map((e) => ({ event: e.contest, n: e.appeals, path: e.path || eventPath(e.contest) }));
    const reviewing = await require('../services/reviewTargetService').forUser(userId, events.filter((e) => !e.finished).map((e) => e.contest));
    res.render('pages/review/index', { title: 'Review — Zury', events, stats, patrol, appealList, reviewing });
  } catch (err) {
    next(err);
  }
}

// ── Assignments (organizers) ─────────────────────────────────────────────────

async function assignments(req, res, next) {
  try {
    res.render('pages/contest/assignments', {
      title: `Assignments — ${req.contest.title}`,
      overview: await reviewService.assignmentOverview({ contestId: req.contest.id, settings: req.eventSettings, wiki: req.wikiScope?.wiki }),
      conflicts: await reviewService.conflicts(req.contest.id),
      assignedMode: reviewService.assignedMode(req.settings),
      assignMode: req.settings.reviewAssignment || 'open',
      // Assignments still open (not reviewed) on entries waiting for the jury.
      openAssignments: await prisma.reviewAssignment.count({ where: { contestId: req.contest.id, submission: { status: { in: ['pending', 'validated', 'under_review'] } } } }),
    });
  } catch (err) {
    next(err);
  }
}

function assignmentAction(fn) {
  return async (req, res, next) => {
    try {
      req.flash('success', await fn(req));
    } catch (err) {
      if (!(err instanceof ReviewError)) return next(err);
      req.flash('danger', err.message);
    }
    const back = String((req.body && req.body.back) || '');
    res.redirect(back && back.startsWith(req.base) && !back.startsWith('//') ? back : `${req.base}/assignments`);
  };
}

// Inside one wiki's page, an organizer works on that wiki's entries only.
async function entryInScope(req, submissionId) {
  if (!Number.isSafeInteger(submissionId) || submissionId < 1) throw new ReviewError('That entry is not part of this event.');
  const entry = await prisma.submission.findFirst({ where: { id: submissionId, contestId: req.contest.id }, select: { wiki: true } });
  if (!entry || (req.wikiScope && entry.wiki !== req.wikiScope.wiki)) throw new ReviewError('That entry is not part of this wiki.');
}

const distribute = assignmentAction(async (req) => {
  // Entries handed out bind the reviewers: in "anyone of them" mode, assignment is turned on first.
  let note = '';
  if (!reviewService.assignedMode(req.settings) && !req.wikiScope) {
    await reviewService.setAssignment({ actor: req.user, contest: req.contest, mode: 'assigned' });
    req.settings.reviewAssignment = 'assigned';
    note = req.t('Assignment is on: each reviewer now sees only their own entries.') + ' ';
  }
  const { created, unfilled } = await reviewService.distribute({ actor: req.user, contest: req.contest, settings: req.eventSettings, wiki: req.wikiScope?.wiki });
  return note + (unfilled
    ? req.t('{n} assignments made; {m} entries still need more reviewers.', { n: created, m: unfilled })
    : req.t('{n} assignments made.', { n: created }));
});

// Entries of reviewers inactive for some days go to the others.
const reassignInactive = assignmentAction(async (req) => {
  const days = Math.max(1, Math.min(90, Number.parseInt(req.body.days, 10) || 7));
  const r = await reviewService.reassignInactive({ actor: req.user, contest: req.contest, settings: req.eventSettings, wiki: req.wikiScope?.wiki, days });
  if (!r.reviewers) return req.t('Every reviewer with entries has reviewed in the last {n} days.', { n: days });
  return req.t('{m} entries of {r} inactive reviewers were given to the others.', { m: r.moved, r: r.reviewers }) + (r.unfilled ? ' ' + req.t('{n} still need a reviewer.', { n: r.unfilled }) : '');
});

// Assignment on or off, right from the assignments page.
const assignmentMode = assignmentAction(async (req) => {
  if (req.wikiScope) throw new ReviewError('Only the whole event’s organizers can change this.');
  const r = await reviewService.setAssignment({ actor: req.user, contest: req.contest, mode: String(req.body.mode || '') });
  if (r.mode === 'open') return req.t('Assignment is off: any reviewer can review any entry.') + (r.cancelled ? ' ' + req.t('{n} assignments were cancelled.', { n: r.cancelled }) : '');
  return req.t('Assignment is on: each reviewer now sees only their own entries.');
});

// Rebalance: the whole waiting pool shared out again.
const rebalance = assignmentAction(async (req) => {
  const r = await reviewService.rebalance({ actor: req.user, contest: req.contest, settings: req.eventSettings, wiki: req.wikiScope?.wiki, mode: req.body.mode === 'equal' ? 'equal' : 'share' });
  return req.t('Shared out again: {m} entries changed hands.', { m: r.moved }) + (r.unfilled ? ' ' + req.t('{n} still need a reviewer.', { n: r.unfilled }) : '');
});
const addConflict = assignmentAction(async (req) => {
  const n = await reviewService.addConflict({ actor: req.user, contest: req.contest, jurorName: req.body.juror, participantName: req.body.participant });
  return req.t('Conflict of interest saved.') + (n ? ' ' + req.t('{n} assignments between them were taken back.', { n }) : '');
});
const removeConflict = assignmentAction(async (req) => {
  await reviewService.removeConflict({ actor: req.user, contest: req.contest, id: Number(req.params.conflictId) });
  return req.t('Conflict of interest removed.');
});

const addAssignment = assignmentAction(async (req) => {
  const submissionId = Number(req.body.submissionId);
  await entryInScope(req, submissionId);
  await reviewService.assign({ actor: req.user, contest: req.contest, settings: req.eventSettings, submissionId, jurorId: Number(req.body.jurorId) });
  return 'Assigned.';
});

const removeAssignment = assignmentAction(async (req) => {
  const a = await prisma.reviewAssignment.findFirst({ where: { id: Number(req.params.assignmentId), contestId: req.contest.id }, select: { submissionId: true } });
  if (a) await entryInScope(req, a.submissionId);
  await reviewService.unassign({ actor: req.user, contest: req.contest, assignmentId: Number(req.params.assignmentId) });
  return 'Assignment removed.';
});

const releaseJuror = assignmentAction(async (req) => {
  const n = await reviewService.releaseJuror({ actor: req.user, contest: req.contest, jurorId: Number(req.params.jurorId), wiki: req.wikiScope?.wiki });
  return req.t('{n} unreviewed entries taken back.', { n });
});

// Patrol room actions on one entry: looked at, back to the reviewers, out of the event, or brought up to date from the wiki.
async function patrolAction(req, res, next) {
  const back = req.body.back === 'review' ? `${req.base}/review?entry=${req.params.submissionId}` : `${req.base}/patrol${req.body.show ? `?show=${encodeURIComponent(req.body.show)}` : ''}`;
  try {
    if (!patrolStaff(req)) { const e = new Error("You don't have permission to do that."); e.status = 403; return next(e); }
    if (reviewService.archivedFor(req.effective.contest, req.permissions)) throw new ReviewError('This event is over: it can no longer change.');
    const s1 = await prisma.submission.findFirst({ where: { id: Number(req.params.submissionId), contestId: req.contest.id } });
    if (!s1) return next();
    if (!['manageEvent', 'manageAppeals', 'reviewAppeal'].some((p) => req.permissions.has(p)) && !canJudge(req, s1)) return next();
    const watch = require('../services/articleWatchService');
    const action = req.params.action;
    if (action === 'seen') {
      await watch.markSeen(s1, ['shrunk', 'grew', 'split'].includes(req.body.flag) ? req.body.flag : 'state');
      req.flash('success', req.t('Marked as looked at.'));
    } else if (action === 'refresh') {
      if (reviewService.resultsFinal(req.effective.contest, req.settings)) throw new ReviewError('Results are locked, so the words and revision can no longer change.');
      await watch.checkEvent(req.contest, req.eventSettings, { force: true, ids: [s1.id] });
      req.flash('success', req.t('Brought up to date from the wiki.'));
    } else if (action === 'reopen') {
      if (!(req.permissions.has('manageEvent') || req.permissions.has('manageAppeals'))) { const e = new Error("You don't have permission to do that."); e.status = 403; return next(e); }
      await prisma.$transaction(async (tx) => {
        await tx.review.deleteMany({ where: { submissionId: s1.id } });
        await tx.submission.update({ where: { id: s1.id }, data: { status: 'under_review', score: null, history: { create: { actorId: req.user.id, action: 'patrol_reopened', previousValue: s1.status, newValue: 'under_review' } } } });
      });
      await watch.markSeen(s1, 'shrunk').catch(() => null);
      await require('../services/auditService').record({ actorId: req.user.id, contestId: req.contest.id, action: 'patrol.reopened', entityType: 'Submission', entityId: s1.id, details: { title: s1.title } });
      req.flash('success', req.t('Sent back to the reviewers.'));
    } else if (action === 'withdraw') {
      if (!req.permissions.has('manageEvent')) { const e = new Error("You don't have permission to do that."); e.status = 403; return next(e); }
      await require('../services/submissionService').changeStatus({ actor: req.user, submission: s1, contestId: req.contest.id, status: 'withdrawn', note: 'Removed from the Patrol room' });
      req.flash('success', req.t('Removed from the event.'));
    }
  } catch (err) {
    if (!(err instanceof ReviewError)) return next(err);
    req.flash('danger', req.t(err.message));
  }
  res.redirect(back);
}

// The whole event checked against the wikis now (in the background).
async function patrolCheck(req, res, next) {
  try {
    if (!patrolStaff(req)) { const e = new Error("You don't have permission to do that."); e.status = 403; return next(e); }
    const contest = req.contest; const settings = req.eventSettings;
    setImmediate(() => require('../services/articleWatchService').checkEvent(contest, settings).catch((err) => console.error('Patrol check:', err.message)));
    req.flash('success', req.t('Checking the articles against the wikis; reload in a minute.'));
  } catch (err) {
    return next(err);
  }
  res.redirect(`${req.base}/patrol`);
}

module.exports = { assignmentMode, rebalance, addConflict, removeConflict, patrolAction, patrolCheck, juryEventsFor, entries, bulkSave, assignments, distribute, reassignInactive, addAssignment, removeAssignment, releaseJuror, window, save, results, publish, appeal, appealsList, reviewStats, resolve, myQueue, judgedWikis };

// Higher levels clear an appeal from the log.
async function deleteAppeal(req, res, next) {
  try {
    const prisma = require('../config/prisma');
    const id = Number(req.params.appealId);
    const appeal = Number.isSafeInteger(id) ? await prisma.appeal.findFirst({ where: { id, contestId: req.contest.id }, select: { id: true, status: true, submissionId: true } }) : null;
    if (appeal) {
      await prisma.$transaction(async (tx) => {
        await tx.appeal.delete({ where: { id: appeal.id } });
        // An open appeal taken away: the entry goes back to where it was before the appeal.
        if (appeal.status === 'open' && !(await tx.appeal.count({ where: { submissionId: appeal.submissionId, status: 'open' } }))) {
          const h = await tx.submissionHistory.findFirst({ where: { submissionId: appeal.submissionId, action: 'appealed' }, orderBy: { id: 'desc' }, select: { previousValue: true } });
          const back = (h && h.previousValue) || 'rejected';
          const moved = await tx.submission.updateMany({ where: { id: appeal.submissionId, status: 'appealed' }, data: { status: back } });
          if (moved.count) await tx.submissionHistory.create({ data: { submissionId: appeal.submissionId, actorId: req.user.id, action: 'appeal_deleted', previousValue: 'appealed', newValue: back } });
        }
      });
    }
    req.flash('success', req.t('Appeal deleted.'));
  } catch (err) {
    return next(err);
  }
  res.redirect(`${req.base}/patrol?show=appeals`);
}
module.exports.deleteAppeal = deleteAppeal;

async function handOver(req, res, next) {
  const id = Number(req.params.submissionId);
  try {
    const entry = await prisma.submission.findFirst({ where: { id, contestId: req.contest.id }, select: { wiki: true, participantId: true } });
    if (!entry || !canJudge(req, entry) || entry.participantId === req.user.id) return res.status(404).render('pages/404', { title: 'Submission Not Found' });
    await reviewService.handOver({ actor: req.user, contest: req.contest, settings: req.eventSettings, submissionId: id, toId: Number(req.body.to) });
    req.flash('success', req.t('Handed over; they have been told.'));
  } catch (err) {
    if (!(err instanceof ReviewError)) return next(err);
    req.flash('danger', req.t(err.message));
  }
  res.redirect(`${req.base}/review?after=${id}`);
}
module.exports.handOver = handOver;

// The entry's article as content only (no wiki header, search or menus), styled like the wiki's articles.
// The article as reviewers see it: parsed by the wiki once, then kept (a pinned revision for 6 hours,
// the latest version for 5 minutes). The review window asks for the next entries ahead of time.
const previews = new Map();
const PREVIEW_MAX = 300;
function previewKey(entry, settings) {
  const pinned = entry.revId && require('../services/participationService').read(settings).rules.revision !== 'latest';
  return { pinned, key: `${entry.wiki}|${pinned ? 'r' + entry.revId : 'p' + entry.title}` };
}
function previewHtml(entry, settings) {
  const host = dbnameToHost(entry.wiki);
  if (!host) return Promise.resolve(null);
  const { pinned, key } = previewKey(entry, settings);
  const hit = previews.get(key);
  if (hit && Date.now() - hit.at < (pinned ? 21600000 : 300000)) return hit.html;
  const html = (async () => {
    const q = new URLSearchParams({ action: 'parse', format: 'json', formatversion: '2', prop: 'text|displaytitle', disableeditsection: '1', disabletoc: '1', redirects: '1', ...(pinned ? { oldid: String(entry.revId) } : { page: entry.title }) });
    const r = await fetch(`https://${host}/w/api.php?${q}`, { headers: { 'User-Agent': require('../config/env').userAgent }, signal: AbortSignal.timeout(20000) });
    const data = await r.json();
    // Pictures past the first few load as they come into view, so the article shows before all of them are in.
    let n = 0;
    const html = (data && data.parse ? data.parse.text : '<p>—</p>').replace(/(src|srcset|href)="\/\//g, '$1="https://').replace(/, \/\//g, ', https://').replace(/<img /g, () => (++n > 3 ? '<img loading="lazy" decoding="async" ' : '<img decoding="async" '));
    const styles = `https://${host}/w/load.php?lang=${encodeURIComponent(host.split('.')[0])}&modules=${encodeURIComponent('skins.vector.styles|ext.cite.styles|ext.tmh.player.styles|mediawiki.page.gallery.styles|wikibase.client.init')}&only=styles&skin=vector`;
    return `<!doctype html><html lang="${host.split('.')[0]}"><head><meta charset="utf-8"><base href="https://${host}/wiki/" target="_blank"><link rel="stylesheet" href="${styles}"><link rel="stylesheet" href="https://${host}/w/load.php?lang=${encodeURIComponent(host.split('.')[0])}&modules=site.styles&only=styles&skin=vector"><style>body{margin:0;padding:12px 16px;font-family:sans-serif;background:#fff}.mw-parser-output{max-width:none}html,body{overflow-x:hidden}img{max-width:100%;height:auto}.mw-parser-output{overflow-x:hidden}ul.gallery{width:auto!important;max-width:100%}.mw-parser-output>table:not(.infobox),.mw-parser-output>div>table.wikitable{display:block;max-width:100%;overflow-x:auto}pre{white-space:pre-wrap;word-break:break-word}@media (max-width:700px){body{padding:10px 10px}}@media (max-width:700px){.infobox,.thumb,figure{float:none!important;max-width:100%!important;margin-left:auto!important;margin-right:auto!important}.mw-parser-output>table:not(.infobox){float:none!important;margin-left:0!important;margin-right:0!important}}.wikitable{background:#f8f9fa;color:#202122;margin:1em 0;border:1px solid #a2a9b1;border-collapse:collapse}.wikitable>*>tr>th,.wikitable>*>tr>td,.wikitable>tr>th,.wikitable>tr>td{border:1px solid #a2a9b1;padding:.2em .4em}.wikitable>*>tr>th,.wikitable>tr>th{background:#eaecf0;text-align:center;font-weight:bold}.wikitable>caption{font-weight:bold;padding:.2em .4em}h1.z-t{font-size:1.5rem;margin:0 0 .6rem;font-family:Georgia,serif;font-weight:normal;border-bottom:1px solid #eaecf0}</style></head><body class="skin-vector mediawiki"><div class="mw-body-content">${html}</div></body></html>`;
  })();
  html.catch(() => previews.delete(key));
  if (previews.size >= PREVIEW_MAX) previews.delete(previews.keys().next().value);
  previews.set(key, { at: Date.now(), html });
  return html;
}
// Starts building the previews of these entries (no waiting).
async function warmPreviews(contestId, ids, settings) {
  const list = await require('../config/prisma').submission.findMany({ where: { contestId, id: { in: ids.filter(Boolean) }, entryType: 'article' }, select: { id: true, wiki: true, title: true, revId: true } }).catch(() => []);
  for (const e of list) previewHtml(e, settings).catch(() => null);
}

async function previewPage(req, res, next) {
  try {
    const entry = await require('../config/prisma').submission.findFirst({ where: { id: Number(req.params.submissionId), contestId: req.contest.id } });
    if (!entry || !canJudge(req, entry)) return res.status(404).end();
    const host = dbnameToHost(entry.wiki);
    if (!host) return res.status(404).end();
    const html = await previewHtml(entry, req.settings);
    res.setHeader('Content-Security-Policy', `default-src 'none'; style-src https://${host} 'unsafe-inline'; img-src https: data:; media-src https:; font-src https:; frame-ancestors 'self'; base-uri https://${host}`);
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.type('html').send(html);
  } catch (err) {
    next(err);
  }
}
module.exports.previewPage = previewPage;

// On hold: a reviewer parks an entry (with a note); it leaves the waiting queue until released.
async function hold(req, res, next) {
  try {
    const id = Number(req.params.submissionId);
    const entry = await reviewService.entryForReview(req.contest.id, id);
    if (!entry || !canJudge(req, entry)) return res.status(404).render('pages/404', { title: 'Submission Not Found' });
    let m = {}; try { m = JSON.parse(entry.metadata || '{}'); } catch { m = {}; }
    // Someone else's hold that has lapsed counts as none.
    if (m.hold && !reviewService.holdOf(entry) && m.hold.byId !== req.user.id) delete m.hold;
    const release = !!m.hold;
    // Only the one who holds it (or an organizer) lets it go; holding obeys the same rules as reviewing.
    const organizer = req.permissions.has('manageEvent') || req.permissions.has('manageAppeals');
    if (release && m.hold.byId && m.hold.byId !== req.user.id && !organizer) return res.status(403).render('pages/error', { title: 'Access Denied', message: req.t("You don't have permission to do that.") });
    if (!release) {
      const scored = ['stars', 'number'].includes((req.eventSettings || {}).reviewMethod);
      const block = scored ? 'This entry cannot be kept under review.' : await reviewService.reviewBlock(req.eventSettings, entry, req.user.id, { contest: req.effective.contest, permissions: req.permissions });
      if (block) { req.flash('warning', req.t(typeof block === 'string' ? block : block.text, typeof block === 'string' ? {} : { name: block.name })); return res.redirect(`${req.base}/review?entry=${id}`); }
    }
    if (!release && Number((req.eventSettings || {}).requiredReviews || 1) > 1) { req.flash('warning', req.t('Entries need more than one review here, so they cannot be kept under review.')); return res.redirect(`${req.base}/review?entry=${id}`); }
    // The event's limits: for how many days (none: not allowed), and how many entries one reviewer keeps at once.
    const lim = reviewService.holdRules(req.eventSettings || req.settings);
    if (!release && !lim.days) { req.flash('warning', req.t('This entry cannot be kept under review.')); return res.redirect(`${req.base}/review?entry=${id}`); }
    if (!release) {
      const held = await prisma.submission.findMany({ where: { contestId: req.contest.id, metadata: { contains: '"hold":{' } }, select: { id: true, metadata: true } });
      const mine = held.filter((s) => { const h = reviewService.holdOf(s); return h && h.byId === req.user.id; }).length;
      if (mine >= lim.max) { req.flash('warning', req.t('You already keep {n} under consideration. Release one first.', { n: lim.max })); return res.redirect(`${req.base}/review?entry=${id}`); }
    }
    const now = new Date();
    if (release) delete m.hold; else m.hold = { by: req.user.username, byId: req.user.id, at: now.toISOString(), until: new Date(now.getTime() + lim.days * 864e5).toISOString(), note: String(req.body.note || req.body.comment || '').trim().slice(0, 500) };
    await prisma.submission.update({ where: { id }, data: { metadata: JSON.stringify(m) } });
    await require('../services/auditService').record({ actorId: req.user.id, contestId: req.contest.id, action: release ? 'submission.released' : 'submission.held', entityType: 'Submission', entityId: id, details: { title: entry.title, note: m.hold ? m.hold.note : undefined } });
    reviewService.releaseLock(id, req.user.id).catch(() => null);
    req.flash('success', req.t(release ? 'Released from hold.' : 'Put on hold.'));
    res.redirect(release ? `${req.base}/review?entry=${id}` : `${req.base}/review?after=${id}`);
  } catch (err) { next(err); }
}
module.exports.hold = hold;

// Photo events: a reviewer moves an entry to another award category (or back to none).
async function setAward(req, res, next) {
  try {
    const id = Number(req.params.submissionId);
    const entry = await reviewService.entryForReview(req.contest.id, id);
    if (!entry || !canJudge(req, entry)) return res.status(404).render('pages/404', { title: 'Submission Not Found' });
    if (reviewService.archivedFor(req.effective.contest, req.permissions)) return res.status(403).render('pages/error', { title: 'Access Denied', message: req.t('This event is over: it can no longer change.') });
    const awardService = require('../services/awardService');
    const awards = awardService.list(require('../events/eventTypes').readTypeConfig(req.contest.type, req.eventSettings.typeConfig));
    const award = awardService.pick(String(req.body.award || ''), awards);
    if (award !== entry.award) {
      await prisma.submission.update({ where: { id }, data: { award } });
      await require('../services/auditService').record({ actorId: req.user.id, contestId: req.contest.id, action: 'submission.award', entityType: 'Submission', entityId: id, details: { title: entry.title, from: entry.award, to: award } });
    }
    if (req.xhr || (req.get('accept') || '').includes('application/json')) return res.json({ ok: true, award });
    res.redirect(`${req.base}/review?entry=${id}`);
  } catch (err) { next(err); }
}
module.exports.setAward = setAward;

// Undo the last decision (within 30 seconds): the reviewer's earlier review comes back, or none;
// the entry is decided again from the reviews left. Opens that entry.
async function undo(req, res, next) {
  try {
    const last = req.session.lastReview;
    if (!last || last.contestId !== req.contest.id || Date.now() - last.at > 30000) {
      req.flash('warning', req.t('Too late to undo; open the entry and decide again.'));
      return res.redirect(`${req.base}/review`);
    }
    delete req.session.lastReview;
    const mine = await prisma.review.findFirst({ where: { submissionId: last.id, jurorId: req.user.id } });
    if (mine) {
      if (last.before) await prisma.review.update({ where: { id: mine.id }, data: last.before });
      else await prisma.review.delete({ where: { id: mine.id } });
    }
    const s = await prisma.submission.findUnique({ where: { id: last.id } });
    const left = await prisma.review.findMany({ where: { submissionId: last.id }, orderBy: { createdAt: 'asc' } });
    // No review left: the entry goes back to exactly how it was (e.g. validated).
    const nextState = left.length ? reviewService.decide(left, req.eventSettings) : { status: last.status || 'pending', score: null };
    if (s && ['pending', 'validated', 'under_review', 'approved', 'rejected'].includes(s.status)) await prisma.submission.update({ where: { id: s.id }, data: { status: nextState.status, score: nextState.score } });
    await require('../services/auditService').record({ actorId: req.user.id, contestId: req.contest.id, action: 'review.undone', entityType: 'Submission', entityId: last.id, details: { title: last.title } });
    req.flash('success', req.t('Undone.'));
    res.redirect(`${req.base}/review?entry=${last.id}`);
  } catch (err) { next(err); }
}
module.exports.undo = undo;

// Live: the review window asks every few seconds how things stand (counts, this entry).
async function liveStatus(req, res, next) {
  try {
    const wikis = judgedWikis(req);
    // Reviewers only: the review progress is theirs to follow.
    if (wikis && !wikis.length) return res.status(403).json({});
    const filters = reviewFilters(req);
    const [q, progress] = await Promise.all([
      reviewService.queue({ contestId: req.contest.id, settings: req.eventSettings, jurorId: req.user.id, wikis, filters }),
      reviewService.progress(req.contest.id, { wiki: req.wikiScope?.wiki }),
    ]);
    const total = progress.waiting + progress.decided;
    const out = { remaining: q.remaining, reviewedByMe: q.reviewedByMe, done: total ? Math.round((progress.decided / total) * 100) : 0 };
    const id = Number(req.query.entry);
    if (id) {
      const s = await prisma.submission.findFirst({ where: { id, contestId: req.contest.id }, select: { wiki: true, status: true, _count: { select: { reviews: true } } } });
      if (s && canJudge(req, s)) {
        out.entry = { status: s.status, reviews: s._count.reviews, decided: !['pending', 'validated', 'under_review'].includes(s.status) };
        const locks = await reviewService.locksAmong([id], req.user.id);
        out.entry.lockedBy = locks.get(id) || null;
      }
    }
    res.set('Cache-Control', 'no-store').json(out);
  } catch (err) { next(err); }
}
module.exports.liveStatus = liveStatus;

// Pick many: the queue (up to 500) as a list to select from like files; one decision and note for all.
// Organizers: what the other reviewers decided lately, read-only (filter by reviewer).
async function others(req, res, next) {
  try {
    const jurorId = Number(req.query.reviewer) || null;
    const where = { contestId: req.contest.id, ...(req.wikiScope && { submission: { wiki: req.wikiScope.wiki } }), ...(jurorId ? { jurorId } : { jurorId: { not: req.user.id } }) };
    const [reviews, people] = await Promise.all([
      prisma.review.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 300, select: { id: true, decision: true, comment: true, points: true, updatedAt: true, juror: { select: { id: true, username: true } }, submission: { select: { id: true, title: true, status: true, participant: { select: { username: true } } } } } }),
      prisma.review.groupBy({ by: ['jurorId'], where: { contestId: req.contest.id }, _count: { _all: true } }),
    ]);
    const names = new Map((await prisma.user.findMany({ where: { id: { in: people.map((p) => p.jurorId) } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
    res.render('pages/contest/reviewOthers', { title: `${req.t('Other reviewers')} — ${req.contest.title}`, reviews, reviewers: people.map((p) => ({ id: p.jurorId, username: names.get(p.jurorId) || '?', n: p._count._all })).sort((a, b) => b.n - a.n), jurorId });
  } catch (err) { next(err); }
}
module.exports.others = others;

// The page's wikitext (the review window's "Wikitext" view), as a plain page for the preview frame.
async function wikitextPage(req, res, next) {
  try {
    const entry = await require('../config/prisma').submission.findFirst({ where: { id: Number(req.params.submissionId), contestId: req.contest.id } });
    if (!entry || !canJudge(req, entry)) return res.status(404).end();
    const host = dbnameToHost(entry.wiki);
    if (!host) return res.status(404).end();
    const { pinned } = previewKey(entry, req.settings);
    const q = new URLSearchParams({ action: 'raw', ...(pinned ? { oldid: String(entry.revId) } : { title: entry.title }) });
    const r = await fetch(`https://${host}/w/index.php?${q}`, { headers: { 'User-Agent': require('../config/env').userAgent }, signal: AbortSignal.timeout(20000) });
    const text = r.ok ? await r.text() : '';
    // Section headings are marked, so the side-by-side view can line them up with the article's.
    // Each heading carries a pencil that opens the wiki's own editor at that section (in a new tab).
    const editAt = (n) => `https://${host}/w/index.php?${new URLSearchParams({ title: entry.title, action: 'edit', section: String(n) })}`.replace(/&/g, '&amp;');
    let sec = 0;
    const esc = text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .split('\n').map((l) => {
        if (/^(={2,6})[^=].*\1\s*$/.test(l)) { sec += 1; return `<b class="h"><a class="e" href="${editAt(sec)}" target="_blank" rel="noopener" title="${req.t('Edit')}">✎</a>${l}</b>`; }
        return l.trim() ? `<span class="l">${l}</span>` : l;
      }).join('\n');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'");
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.type('html').send(`<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:12px 16px;background:#fff;color:#202122}pre{margin:0;white-space:pre-wrap;word-break:break-word;font:13px/1.55 ui-monospace,Menlo,Consolas,monospace}b.h{display:block;margin:0 -16px;padding:2px 16px;background:#f3f4f6;color:#202122;border-inline-start:3px solid transparent;transition:background .2s}b.h.on{background:#e8f0fe;border-inline-start-color:#36c;color:#1f4fbf}a.e{float:right;margin-inline-start:8px;color:#36c;text-decoration:none;font-weight:400}a.e:hover{color:#1f4fbf}span.l{transition:background .3s}span.l.on{background:#fff3c4;box-shadow:0 0 0 3px #fff3c4;border-radius:2px}</style></head><body><pre>${esc}</pre></body></html>`);
  } catch (err) {
    next(err);
  }
}
module.exports.wikitextPage = wikitextPage;

// A photo's details and metadata (EXIF and the file page's information), live from Commons, as a panel.
async function photoMetadata(req, res, next) {
  try {
    const entry = await require('../config/prisma').submission.findFirst({ where: { id: Number(req.params.submissionId), contestId: req.contest.id } });
    if (!entry || !canJudge(req, entry) || entry.entryType !== 'file') return res.status(404).end();
    const data = await require('../wiki/wikiApi').get('commonswiki', { action: 'query', prop: 'imageinfo|categories', titles: entry.title, iiprop: 'size|mime|user|timestamp|extmetadata|commonmetadata', iimetadataversion: 'latest', cllimit: 'max', clshow: '!hidden' });
    const page = data.query?.pages?.[0] || {};
    const info = page.imageinfo?.[0];
    const esc = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    const plain = (v) => String(v == null ? '' : v).replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
    if (!info) return res.type('html').send(`<p class="text-secondary">${esc(req.t('Nothing found on Commons.'))}</p>`);
    const ext = info.extmetadata || {};
    const flat = (list) => Object.fromEntries((list || []).filter((m) => m && typeof m.name === 'string' && ['string', 'number'].includes(typeof m.value)).map((m) => [m.name, m.value]));
    const cm = flat(info.commonmetadata);
    const num = (v) => { if (v == null || v === '') return null; const [x, y] = String(v).split('/').map(Number); const n = y ? x / y : x; return Number.isFinite(n) ? n : null; };
    const exp = num(cm.ExposureTime);
    const fmt = (n) => res.locals.formatNumber ? res.locals.formatNumber(n) : String(n);
    const gps = cm.GPSLatitude != null && cm.GPSLongitude != null ? `${Number(cm.GPSLatitude).toFixed(5)}, ${Number(cm.GPSLongitude).toFixed(5)}` : '';
    const blindMeta = reviewService.blindFor(req, req.contest, req.eventSettings);
    const groups = [
      ['File', 'file-info', [
        ['Resolution', info.width && info.height ? `${info.width} × ${info.height} (${fmt(Math.round((info.width * info.height) / 1e5) / 10)} MP)` : ''],
        ['Size', info.size ? `${fmt(Math.round(info.size / 1024 / 102.4) / 10)} MB` : ''],
        ['Type', info.mime],
        ['Uploaded by', blindMeta ? '' : info.user],
        ['Uploaded', info.timestamp ? res.locals.formatDateTime ? res.locals.formatDateTime(info.timestamp, req.contest.timezone) : info.timestamp : ''],
      ]],
      ['Author and licence', 'license', [
        ['Author', blindMeta ? '' : plain(ext.Artist?.value)],
        ['Credit', blindMeta ? '' : plain(ext.Credit?.value)],
        ['Licence', plain(ext.LicenseShortName?.value)],
        ['Attribution required', ext.AttributionRequired?.value === 'true' ? req.t('Yes') : ext.AttributionRequired ? req.t('No') : ''],
      ]],
      ['Description', 'align-left', [['', plain(ext.ImageDescription?.value)]]],
      ['Camera', 'camera', [
        ['Taken', plain(ext.DateTimeOriginal?.value) || cm.DateTimeOriginal],
        ['Camera', [cm.Make, cm.Model].filter(Boolean).join(' ')],
        ['Lens', cm.LensModel || cm.Lens],
        ['Exposure', exp ? (exp < 1 ? `1/${Math.round(1 / exp)} s` : `${Math.round(exp * 10) / 10} s`) : ''],
        ['Aperture', num(cm.FNumber) ? `f/${Math.round(num(cm.FNumber) * 10) / 10}` : ''],
        ['ISO', cm.ISOSpeedRatings],
        ['Focal length', num(cm.FocalLength) ? `${Math.round(num(cm.FocalLength))} mm` : ''],
        ['Flash', cm.Flash != null ? (Number(cm.Flash) & 1 ? req.t('Fired') : req.t('Did not fire')) : ''],
        ['Software', cm.Software],
        ['Location', gps],
      ]],
      ['Categories', 'category', [['', (page.categories || []).map((c) => c.title.replace(/^[^:]+:/, '')).join(' · ')]]],
    ];
    const shown = new Set(['ExposureTime', 'FNumber', 'ISOSpeedRatings', 'FocalLength', 'Make', 'Model', 'LensModel', 'Lens', 'Flash', 'Software', 'GPSLatitude', 'GPSLongitude', 'DateTimeOriginal']);
    const rest = Object.entries(cm).filter(([k, v]) => !shown.has(k) && String(v).length < 300);
    let html = '';
    for (const [title, icon, rows] of groups) {
      const items = rows.filter(([, v]) => v != null && String(v).trim() !== '');
      if (!items.length) continue;
      html += `<section><h4><i class="ti ti-${icon}"></i>${esc(req.t(title))}</h4><dl>${items.map(([k, v]) => (k ? `<dt>${esc(req.t(k))}</dt>` : '') + `<dd${k ? '' : ' class="is-wide"'}>${esc(v)}</dd>`).join('')}</dl></section>`;
    }
    if (rest.length) html += `<details><summary>${esc(req.t('All metadata'))} <small>(${rest.length})</small></summary><dl>${rest.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>`;
    html += `<a class="z-pm-more" href="${esc(entry.url)}#metadata" target="_blank" rel="noopener">${esc(req.t('Metadata on Commons'))}</a>`;
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.type('html').send(html);
  } catch (err) {
    next(err);
  }
}
module.exports.photoMetadata = photoMetadata;

// The wiki's own findings about an entry's page, for the review window's problem list (any language):
// templates that don't exist (red templates), "work in progress" templates (matched through Wikidata, so
// their name in any language counts), the page's categories and the wiki's tracking categories (reference
// errors, missing files…), and its lint errors with the wiki's own wording. Kept 10 minutes per page.
const checksCache = new Map();
let wipItems = null; // Wikidata items of the "in use" / "under construction" templates
async function wikiGet(host, params) {
  const q = new URLSearchParams({ format: 'json', formatversion: '2', ...params });
  const r = await fetch(`https://${host}/w/api.php?${q}`, { headers: { 'User-Agent': require('../config/env').userAgent }, signal: AbortSignal.timeout(8000) });
  return r.ok ? r.json() : {};
}
async function wipTemplateItems() {
  if (wipItems) return wipItems;
  const titles = ['Template:In use', 'Template:Under construction', 'Template:In creation', 'Template:New unreviewed article', 'Template:In use section', 'Template:Under construction section'];
  const d = await wikiGet('www.wikidata.org', { action: 'wbgetentities', sites: 'enwiki', titles: titles.join('|'), props: 'info' }).catch(() => ({}));
  const ids = Object.keys((d && d.entities) || {}).filter((id) => /^Q\d+$/.test(id));
  if (ids.length) wipItems = new Set(ids);
  return new Set(ids);
}
const TRACKING = ['cite-tracking-category-cite-error', 'broken-file-category', 'duplicate-args-category', 'template-loop-category', 'post-expand-template-inclusion-category', 'expansion-depth-exceeded-category', 'node-count-exceeded-category'];
async function entryChecks(req, res, next) {
  try {
    const entry = await prisma.submission.findFirst({ where: { id: Number(req.params.submissionId), contestId: req.contest.id }, select: { id: true, wiki: true, title: true, participantId: true, entryType: true } });
    if (!entry || !canJudge(req, entry)) return res.status(404).json({});
    const host = dbnameToHost(entry.wiki);
    if (!host) return res.json({});
    const ck = `${entry.wiki}|${entry.title}|${req.lang || ''}`;
    const hit = checksCache.get(ck);
    if (hit && Date.now() - hit.at < 600000) return res.json(hit.data);
    const [cats, tpls, msgs, wip] = await Promise.all([
      wikiGet(host, { action: 'query', titles: entry.title, prop: 'categories|info|pageprops', ppprop: 'wikibase_item', clprop: 'hidden', cllimit: 'max', redirects: '1' }),
      wikiGet(host, { action: 'query', generator: 'templates', titles: entry.title, gtlnamespace: '10', gtllimit: 'max', prop: 'pageprops', ppprop: 'wikibase_item', redirects: '1' }),
      wikiGet(host, { action: 'query', meta: 'allmessages', ammessages: TRACKING.join('|'), amenableparser: '1' }),
      wipTemplateItems(),
    ].map((p) => p.catch(() => ({}))));
    const page = ((cats.query || {}).pages || [])[0] || {};
    const all = page.categories || [];
    const plain = (t) => String(t || '').replace(/^[^:]+:/, '');
    const tracking = new Map(((msgs.query || {}).allmessages || []).filter((m) => m.content && !m.missing).map((m) => [m.content.replace(/_/g, ' ').trim(), m.name]));
    const tpages = (tpls.query || {}).pages || [];
    const data = {
      categories: all.filter((c) => !c.hidden).length,
      wikidata: page.pageid ? Boolean(page.pageprops && page.pageprops.wikibase_item) : null,
      tracked: all.filter((c) => tracking.has(plain(c.title))).map((c) => ({ kind: tracking.get(plain(c.title)), name: plain(c.title) })),
      missingTemplates: tpages.filter((p) => p.missing).map((p) => plain(p.title)),
      wip: tpages.filter((p) => p.pageprops && wip.has(p.pageprops.wikibase_item)).map((p) => plain(p.title)),
      lint: [],
    };
    // The wiki's lint errors on this page, grouped, with the wiki's own name for each kind.
    if (page.pageid) {
      const li = await wikiGet(host, { action: 'query', list: 'linterrors', lnpageid: String(page.pageid), lnlimit: 'max' }).catch(() => ({}));
      const counts = {};
      // Only what the writer did: not errors inside templates, nor kinds that are about the wiki's own styling.
      const SKIP = ['obsolete-tag', 'night-mode-unaware-background-color', 'large-tables', 'missing-image-alt-text', 'duplicate-ids'];
      for (const e of ((li.query || {}).linterrors || [])) if (!SKIP.includes(e.category) && !(e.templateInfo && (e.templateInfo.name || e.templateInfo.multiPartTemplateBlock))) counts[e.category] = (counts[e.category] || 0) + 1;
      const kinds = Object.keys(counts);
      if (kinds.length) {
        const names = await wikiGet(host, { action: 'query', meta: 'allmessages', ammessages: kinds.map((k) => `linter-category-${k}`).join('|'), amlang: req.lang || 'en' }).catch(() => ({}));
        const label = Object.fromEntries((((names.query || {}).allmessages) || []).filter((m) => !m.missing).map((m) => [m.name.replace('linter-category-', ''), String(m.content || '').replace(/<[^>]+>|\[\[|\]\]|'''?/g, '')]));
        data.lint = kinds.map((k) => ({ kind: k, label: label[k] || k, n: counts[k] }));
      }
    }
    if (checksCache.size > 3000) checksCache.clear();
    checksCache.set(ck, { at: Date.now(), data });
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.json(data);
  } catch (err) {
    next(err);
  }
}
module.exports.entryChecks = entryChecks;
