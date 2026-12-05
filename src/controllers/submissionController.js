const submissionService = require('../services/submissionService');
const membershipService = require('../services/membershipService');
const userDirectory = require('../services/userDirectoryService');
const { submissionWindow } = require('../services/submissionRules');
const { WikiApiError } = require('../wiki/wikiApi');
const { readTypeConfig, EVENT_TYPES } = require('../events/eventTypes');
const { effectiveFor } = require('../events/effective');
const { wikimediaBans } = require('../wiki/banCheck');
const reviewService = require('../services/reviewService');
const prisma = require('../config/prisma');

// Blocked from the event, or banned on Wikimedia (globally or on their wiki)?
async function assertAllowed(req, person) {
  if (await membershipService.isBlocked(req.contest.id, person.id)) {
    throw new SubmissionError(person.id === req.user.id ? "You've been blocked from this event." : `${person.username} is blocked from this event.`);
  }
  const m = await prisma.contestMembership.findFirst({ where: { contestId: req.contest.id, userId: person.id, role: 'participant', status: 'active' } });
  const bans = await wikimediaBans(person, m?.wiki || req.contextWiki?.wiki || req.contest.primaryWiki);
  if (bans.length) throw new SubmissionError(bans.join(' '));
}

const { SubmissionError } = submissionService;
const can = (req) => (p) => req.permissions.has(p);

// A multi-wiki event takes entries while any of its wikis does; each entry is then checked against its own wiki.
function eventWindow(req) {
  if (req.contextWiki || req.eventWikis.length < 2) return submissionWindow(req.effective.contest);
  const windows = req.eventWikis.map((w) => submissionWindow(effectiveFor(req.contest, req.eventSettings, w).contest));
  return windows.find((w) => w.open) || windows[0];
}

// Who may submit for someone else, by the event's "on behalf" setting: no one (site admins still can),
// the event's staff (organizers, jury), or anyone signed in. The form, the check and "my articles" all ask this.
function canSubmitOthers(req) {
  if (!req.user) return false;
  const rule = require('../services/participationService').read(req.settings).rules.onBehalf;
  const staff = req.permissions.has('submitOthersEntry') || req.permissions.has('manageEvent') || (req.scope.eventRoles || []).includes('jury');
  return rule === 'anyone' ? true : rule === 'staff' ? staff : req.permissions.has('deleteAnything');
}

// Decides whose entries these are and whether they may be submitted now.
async function resolveSubmitter(req) {
  const { contest, settings, user } = req;
  const canOthers = canSubmitOthers(req);
  const window = eventWindow(req);
  if (!window.open && !canOthers) throw new SubmissionError(window.reason);

  const onBehalfName = typeof req.body.participant === 'string' ? req.body.participant.trim() : '';
  if (onBehalfName && canOthers) {
    const participant = await userDirectory.findOrImport(onBehalfName);
    if (!participant) throw new SubmissionError(`No Wikimedia user named “${onBehalfName}” was found.`);
    const roles = await membershipService.activeRoles(contest.id, participant.id);
    if (!roles.includes('participant')) throw new SubmissionError(`${participant.username} is not a participant in this event. Add them first.`);
    await assertAllowed(req, participant);
    return { participant, ensureParticipant: null };
  }

  await assertAllowed(req, user);
  const roles = await membershipService.activeRoles(contest.id, user.id);
  if (roles.includes('participant')) {
    if (!req.permissions.has('submitEntry')) throw new SubmissionError("You can't submit entries to this event.", 403);
    return { participant: user, ensureParticipant: null };
  }
  if (settings.registrationRequired) throw new SubmissionError('Join this event before submitting.');
  const eligibility = membershipService.checkEligibility({
    user,
    contest,
    settings,
    roles,
    participants: await membershipService.participantCount(contest.id),
  });
  if (!eligibility.eligible) throw new SubmissionError(eligibility.reasons.join(' '));
  return { participant: user, ensureParticipant: (tx) => membershipService.joinInTx(tx, { user, contest, wiki: req.contextWiki?.wiki || '' }), joinsNow: true };
}


// Whose entry it can be: a plain list of the event's participants (no wiki-wide username search).
async function othersList(req) {
  if (!canSubmitOthers(req)) return [];
  try {
    const rows = await prisma.contestMembership.findMany({ where: { contestId: req.contest.id, role: 'participant', status: 'active', userId: { not: req.user.id } }, select: { user: { select: { username: true } } }, take: 3000 });
    return [...new Set(rows.map((r) => r.user && r.user.username).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  } catch (e) {
    return [];
  }
}

async function renderForm(req, res, { text = '', participant = '', items = null, error = null, status = 200 }) {
  const others = await othersList(req);
  res.status(status).render('pages/contest/submit', {
    title: `Submit — ${req.contest.title}`,
    text,
    participant,
    items,
    error,
    canOthers: canSubmitOthers(req),
    others,
    window: eventWindow(req),
    typeDef: EVENT_TYPES[req.contest.type],
    typeConfig: readTypeConfig(req.contest.type, req.settings.typeConfig),
    awards: require('../services/awardService').list(readTypeConfig(req.contest.type, req.settings.typeConfig)),
    maxBatch: submissionService.MAX_BATCH,
    eligibleList: !!require('../services/participationService').eligibleSet(req.settings),
  });
}

function submitForm(req, res, next) {
  // "Submit another" keeps the person an organizer was submitting for.
  const participant = typeof req.query.participant === 'string' ? req.query.participant.slice(0, 255) : '';
  // From the dashboard's Ready to submit: the title comes filled in and is checked at once.
  const entry = typeof req.query.entry === 'string' ? req.query.entry.slice(0, 1000) : '';
  res.locals.autoCheck = !!entry;
  renderForm(req, res, { participant, text: entry }).catch(next);
}

async function handleSubmit(req, res, next, { confirm }) {
  // Titles written by hand and articles ticked in the list found automatically.
  const picks = [].concat(req.body.pick || []).filter((p) => typeof p === 'string');
  const text = [typeof req.body.entries === 'string' ? req.body.entries : '', ...picks].filter((x) => x.trim()).join('\n');
  const participantName = typeof req.body.participant === 'string' ? req.body.participant : '';
  res.locals.bypassOn = req.body.bypass === 'on';
  // Photo events: the award category the participant chose (else one from the photo's Commons categories).
  const award = typeof req.body.award === 'string' ? req.body.award.slice(0, 80) : '';
  res.locals.awardChosen = award;
  try {
    // Someone who can't take part (a reviewer, say) may still submit another person's article: it goes to its author.
    let who;
    let selfBlocked = null;
    try {
      who = await resolveSubmitter(req);
    } catch (e) {
      if (!(e instanceof SubmissionError) || participantName.trim()) throw e;
      selfBlocked = e.message;
      who = { participant: req.user, ensureParticipant: null };
    }
    const items = await submissionService.prepare({
      contest: req.contest,
      settings: req.eventSettings,
      participantId: who.participant.id,
      participantName: who.participant.username,
      text,
      eventWikis: req.eventWikis,
      defaultWiki: req.contextWiki?.wiki,
      lateAllowed: req.permissions.has('submitOthersEntry'),
      // Superusers always; organizers when they tick it and the entry is someone else's (an article the checker can't read).
      bypassRules: req.permissions.has('maintainSite') || (req.body.bypass === 'on' && req.permissions.has('manageEvent') && who.participant.id !== req.user.id),
    });
    const mineName = who.participant.username;
    // An improvement belongs to the person who improved it; a new article someone else created goes to its creator unless claimed.
    const byOther = (i) => i.ok && i.meta && i.meta.entryType === 'article' && i.meta.kind !== 'improved' && i.meta.creator && i.meta.creator !== mineName && req.body[`as:${i.input}`] !== 'expansion';
    // Not allowed to take part: only articles written by someone else can go in (credited to them).
    if (selfBlocked) {
      for (const i of items) {
        const others = i.ok && i.meta && i.meta.entryType === 'article' && i.meta.creator && i.meta.creator !== mineName;
        if (!others && i.ok) { i.ok = false; i.reasons = [selfBlocked]; }
        if (others) i.forAuthor = true;
      }
      if (confirm) items.forEach((i) => { if (i.forAuthor) req.body[`as:${i.input}`] = 'author'; });
    }
    if (!confirm) return renderForm(req, res, { text, participant: participantName, items });
    const ownItems = selfBlocked ? [] : items.filter((i) => !byOther(i));
    const created = ownItems.some((i) => i.ok) ? await submissionService.save({
      actor: req.user,
      contest: req.contest,
      settings: req.settings,
      participant: who.participant,
      items: ownItems,
      ensureParticipant: who.ensureParticipant,
      award,
    }) : [];
    // Credited to the article's author (they join the event if they aren't in it yet).
    const authors = new Map();
    for (const i of items.filter(byOther)) authors.set(i.meta.creator, [...(authors.get(i.meta.creator) || []), i]);
    for (const [name, list] of authors) {
      const author = await userDirectory.findOrImport(name).catch(() => null);
      const roles = author ? await membershipService.activeRoles(req.contest.id, author.id) : [];
      // If the author can't be credited (unknown, or the save fails), the entry stays with the submitter.
      const asSubmitter = () => submissionService.save({ actor: req.user, contest: req.contest, settings: req.settings, participant: who.participant, items: list, ensureParticipant: null, award });
      if (!author) { created.push(...(await asSubmitter())); continue; }
      created.push(...(await submissionService.save({
        actor: req.user,
        contest: req.contest,
        settings: req.settings,
        participant: author,
        items: list,
        award,
        ensureParticipant: roles.includes('participant') ? null : (tx) => membershipService.joinInTx(tx, { user: author, contest: req.contest, wiki: req.contextWiki?.wiki || '' }),
      }).catch((e) => { console.warn('credit author:', e.message); return asSubmitter(); })));
    }
    // The event's texts on the talk page and the article, with the submitter's login (in the background).
    const tcx = readTypeConfig(req.contest.type, req.settings.typeConfig);
    const talkText = tcx.talkText || (tcx.entryTemplateOnTalk !== false ? tcx.entryTemplate : '');
    const articleText = tcx.articleText || (tcx.entryTemplateOnTalk === false ? tcx.entryTemplate : '');
    if ((talkText || articleText) && req.session.wikimediaToken && who.participant.id === req.user.id) {
      const ets = require('../services/eventTextService');
      const summary = ets.summaryFor({ settings: req.settings, contest: req.contest, url: `${req.protocol}://${req.get('host')}${req.base}` });
      const token = req.session.wikimediaToken;
      setImmediate(async () => { for (const sub of created) await ets.addTexts({ token, submission: sub, talkText, articleText, summary }).catch((e) => console.warn('event texts:', e.message)); });
    }
    const skipped = items.length - created.length;
    req.flash(
      'success',
      `${created.length} entr${created.length === 1 ? 'y' : 'ies'} submitted${skipped ? `; ${skipped} skipped` : ''}${who.joinsNow ? '. You are now a participant' : ''}.`,
    );
    res.redirect(`${req.base}/submissions${who.participant.id === req.user.id ? '?mine=1' : ''}`);
  } catch (err) {
    if (err instanceof SubmissionError || err instanceof WikiApiError) {
      return renderForm(req, res, { text, participant: participantName, error: req.t(err.message), status: err.status === 403 ? 403 : 422 });
    }
    next(err);
  }
}

const preview = (req, res, next) => handleSubmit(req, res, next, { confirm: false });
const submit = (req, res, next) => handleSubmit(req, res, next, { confirm: true });

async function index(req, res, next) {
  try {
    const filters = {
      status: submissionService.STATUSES.includes(req.query.status) ? req.query.status : '',
      q: typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '',
      mine: req.query.mine === '1' || req.query.participant === 'me',
      others: !!req.user && req.query.participant === 'others',
      sort: Object.keys(submissionService.SORTS).includes(req.query.sort) && (req.query.sort !== 'words' || req.settings.wordCountEnabled) ? req.query.sort : 'submitted',
      dir: req.query.dir === 'asc' ? 'asc' : 'desc',
      participant: Number.parseInt(req.query.participant, 10) || null,
      kind: ['new', 'improved'].includes(req.query.kind) ? req.query.kind : '',
      reviewed: req.user && ['none', 'mine', 'notmine'].includes(req.query.reviewed) ? req.query.reviewed : '',
      view: '',
    };
    // Photo events: the award categories, to filter by one.
    const awards = require('../services/awardService').list(readTypeConfig(req.contest.type, req.settings.typeConfig));
    filters.award = typeof req.query.award === 'string' && (req.query.award === '-' || awards.some((a) => a.name === req.query.award)) ? req.query.award : '';
    // How the list is shown (plain, by participant, by reviewer): the last choice is remembered on this device.
    // Photo events also have a gallery, and open with it; their choice is remembered apart.
    const photos = ['photo', 'photowalk'].includes(req.contest.type);
    const VIEWS = photos ? ['gallery', 'map', 'reviewers', 'people'] : ['reviewers', 'people'];
    const viewCookie = photos ? 'zury_subs_view_photo' : 'zury_subs_view';
    const savedView = (String(req.headers.cookie || '').match(photos ? /(?:^|;\s*)zury_subs_view_photo=(\w+)/ : /(?:^|;\s*)zury_subs_view=(\w+)/) || [])[1];
    if (typeof req.query.view === 'string') res.cookie(viewCookie, VIEWS.includes(req.query.view) ? req.query.view : 'list', { maxAge: 365 * 24 * 3600 * 1000, sameSite: 'lax', httpOnly: true });
    const wantView = typeof req.query.view === 'string' ? req.query.view : savedView;
    // Nothing chosen yet: photos as a gallery; others by participant, each person folded (their entries open from their row).
    filters.view = VIEWS.includes(wantView) ? wantView : wantView ? '' : photos ? 'gallery' : 'people';
    // <event>/user/<name>: the same page for one person.
    const personPage = res.locals.personPage || null;
    if (personPage) { filters.participant = personPage.id; filters.mine = false; if (filters.view === 'people' || (filters.view === 'reviewers' && req.query.view !== 'reviewers')) filters.view = photos ? 'gallery' : ''; }
    const page = require('../utils/text').pageParam(req);
    // Entries on a page: chosen under the list and remembered on this device.
    const PER = [25, 50, 100, 200];
    const wantPer = Number.parseInt(req.query.per, 10);
    if (PER.includes(wantPer)) res.cookie('zury_per', String(wantPer), { maxAge: 365 * 24 * 3600 * 1000, sameSite: 'lax', httpOnly: true });
    const savedPer = Number.parseInt((String(req.headers.cookie || '').match(/(?:^|;\s*)zury_per=(\d+)/) || [])[1], 10);
    const perPage = PER.includes(wantPer) ? wantPer : PER.includes(savedPer) ? savedPer : 25;
    res.locals.perChoices = PER;
    // Anonymous events don't let visitors pick out one person's entries.
    const showNames = (!req.settings.anonymousParticipants || req.permissions.has('viewAllSubmissions')) && !require('../services/reviewService').blindFor(req);
    if (!showNames && !personPage) filters.participant = null;
    // By participant, the page holds only the people; their entries come when a person is opened
    // (this address with rows=<person> or rows=all), so a big event does not send every entry at once.
    const rowsFor = filters.view === 'people' && !personPage && typeof req.query.rows === 'string' ? (req.query.rows === 'all' ? 'all' : Number.parseInt(req.query.rows, 10) || null) : null;
    if (typeof rowsFor === 'number') filters.participant = rowsFor;
    const hidden = require('../services/reviewService').hiddenFor(req);
    const result = await submissionService.list({ hidden, contestId: req.contest.id, user: req.user, can: can(req), wiki: req.wikiScope?.wiki, page, perPage, ...filters, skipOwn: !req.settings.selfReview, searchNames: showNames, ...(filters.view === 'people' && { sort: 'participant', dir: 'asc', perPage: 3000 }), ...(filters.view === 'gallery' && { perPage: 48 }), ...(filters.view === 'map' && { perPage: 3000 }), ...(filters.view === 'reviewers' && { perPage: 300 }) });
    const tc = readTypeConfig(req.contest.type, req.settings.typeConfig);
    const staffView = req.permissions.has('manageEvent') || (req.scope.eventRoles || []).includes('jury');
    // Reviewers see each other's comments too (unless the event keeps reviews secret until decided).
    res.locals.hiddenNow = hidden;
    res.locals.reviewerSees = !hidden && (req.scope.eventRoles || []).includes('jury') || !!(req.scope.wikisWith && req.scope.wikisWith('reviewAssignedEntry').length);
    res.locals.secretReviews = !!req.eventSettings.secretBallot;
    res.locals.showReviewers = staffView || require('../services/participationService').read(req.settings).rules.reviewerNames === 'yes';
    const templateLink = (s) => (tc.entryTemplate ? require('../wiki/wikiUrls').templateEditUrl({ wiki: s.wiki, title: s.title, namespace: s.entryType === 'article' ? 0 : -1 }, tc.entryTemplate, tc.entryTemplateOnTalk !== false) : null);
    const reviewService = require('../services/reviewService');
    const ps = require('../services/participationService');
    const pp = ps.read(req.settings);
    const joinedNow = req.user ? (await membershipService.activeRoles(req.contest.id, req.user.id)).includes('participant') : false;
    const showSignUp = req.user && pp.page && (pp.mode === 'onwiki' ? !joinedNow : joinedNow);
    if (result.items && result.items.length) submissionService.fillMissingDetails(result.items, req.contest);
    res.render('pages/contest/submissions', {
      rowsMode: !!rowsFor,
      lazyRows: filters.view === 'people' && !rowsFor,
      keyStats: personPage || rowsFor || hidden ? null : (req.settings.publicStatisticsEnabled || req.permissions.has('viewStatistics')) ? await require('../services/statsService').keyStats(req.contest, { wiki: req.wikiScope?.wiki }).catch(() => null) : null,
      intro: personPage || rowsFor ? undefined : {
        myEntries: req.user ? await submissionService.myEntries(req.user.id, req.contest.id).then((m) => (hidden && m ? submissionService.maskMine(m) : m)) : null,
        signUp: showSignUp ? { url: ps.signUpUrl(req.contest, req.settings, req.user.username), onwiki: pp.mode === 'onwiki' } : null,
      },
      templateLink,
      canWithdraw: (s) => req.user?.id === s.participantId && submissionService.WITHDRAWABLE.includes(s.status) && ['participant', 'both'].includes(require('../services/participationService').read(req.settings).rules.withdraw),
      canAppealRow: (s) => reviewService.canAppeal({ submission: s, contest: req.effective.contest, settings: req.settings, user: req.user }),
      title: personPage ? `${personPage.username} — ${req.contest.title}` : `Submissions — ${req.contest.title}`,
      result,
      filters,
      awards,
      showNames,
      statuses: submissionService.STATUSES,
      // The wiki under each title only helps when entries come from several wikis.
      showWiki: !req.wikiScope && (req.eventWikis || []).length > 1,
      reviewWikis: reviewWikis(req),
      marks: require('../services/reviewService').markScheme(req.eventSettings),
      juryOn: !!req.settings.juryReviewEnabled,
      withdrawable: submissionService.WITHDRAWABLE,
      back: req.originalUrl,
    });
  } catch (err) {
    next(err);
  }
}

// Wikis whose entries this person may review here: null means all, [] none.
function reviewWikis(req) {
  try {
    return require('./reviewController').judgedWikis(req);
  } catch {
    return [];
  }
}

// After an action from the list, go back to the same list page (only within this event).
function backTo(req, fallback) {
  const back = typeof req.body.back === 'string' ? req.body.back : '';
  return back.startsWith(`${req.base}/`) && require('../utils/safePath').isLocalPath(back) ? back : fallback;
}

async function load(req) {
  const id = Number(req.params.submissionId);
  return submissionService.findVisible({ contestId: req.contest.id, id, user: req.user, can: can(req), wiki: req.wikiScope?.wiki });
}

async function open(req, res, next) {
  try {
    const submission = await load(req);
    if (!submission) return res.status(404).render('pages/404', { title: 'Submission Not Found' });
    if (req.permissions.has('reviewEvent') || req.permissions.has('reviewAssignedEntry')) return res.redirect(`${req.base}/review?entry=${submission.id}`);
    // Others: the article on its wiki (only a Wikimedia address), else the entries list.
    const wikiUrl = /^https:\/\/[a-z0-9.-]+\.(wikipedia|wikimedia|wikisource|wiktionary|wikiquote|wikibooks|wikinews|wikivoyage|wikiversity|wikidata|mediawiki)\.org\//.test(submission.url || '');
    res.redirect(wikiUrl ? submission.url : `${req.base}/submissions`);
  } catch (err) {
    next(err);
  }
}

async function show(req, res, next) {
  try {
    const submission = await load(req);
    if (!submission) return res.status(404).render('pages/404', { title: 'Submission Not Found' });
    const isOwner = req.user?.id === submission.participantId;
    // Hidden until results: only one's own entries and those one reviewed, without their fate or others' reviews.
    const hidden = reviewService.hiddenFor(req);
    if (hidden) {
      const reviewedIt = req.user && (await prisma.review.count({ where: { submissionId: submission.id, jurorId: req.user.id } })) > 0;
      if (!isOwner && !reviewedIt) return res.status(404).render('pages/404', { title: 'Submission Not Found' });
      submission.status = submissionService.maskStatus(submission.status);
      submission.history = [];
    }
    const tc2 = readTypeConfig(req.contest.type, req.settings.typeConfig);
    res.render('pages/contest/submission', {
      templateLink: tc2.entryTemplate ? require('../wiki/wikiUrls').templateEditUrl({ wiki: submission.wiki, title: submission.title, namespace: submission.entryType === 'article' ? 0 : -1 }, tc2.entryTemplate, tc2.entryTemplateOnTalk !== false) : null,
      templateOnTalk: tc2.entryTemplateOnTalk !== false,
      follow: submission.entryType === 'article' ? [['talk', tc2.talkText || (tc2.entryTemplateOnTalk !== false ? tc2.entryTemplate : '')], ['article', tc2.articleText || (tc2.entryTemplateOnTalk === false ? tc2.entryTemplate : '')]].filter((x) => x[1]).map(([where, text]) => ({ where, text, url: require('../wiki/wikiUrls').followEditUrl(submission, where) })) : [],
      title: `${submission.title} — ${req.contest.title}`,
      submission,
      meta: JSON.parse(submission.metadata),
      validation: JSON.parse(submission.validation),
      isOwner,
      canWithdraw: isOwner && submissionService.WITHDRAWABLE.includes(submission.status),
      canAppeal: !hidden && reviewService.canAppeal({ submission, contest: req.effective.contest, settings: req.settings, user: req.user }),
      // Jury verdicts: for the jury and organizers, and for the participant once results are out.
      reviews: hidden ? (req.user ? await prisma.review.findMany({ where: { submissionId: submission.id, jurorId: req.user.id }, include: { juror: { select: { username: true } } } }) : []) :
        // Organizers; reviewers of this wiki (unless reviews are secret while the entry waits); the author once results are open.
        req.permissions.has('reviewEvent') || (isOwner && reviewService.resultsOpen(req.contest, req.settings)) ||
        (((req.scope.eventRoles || []).includes('jury') || (req.scope.wikisWith && req.scope.wikisWith('reviewAssignedEntry').includes(submission.wiki))) &&
          (!req.eventSettings.secretBallot || !['pending', 'validated', 'under_review'].includes(submission.status)))
          ? await prisma.review.findMany({ where: { submissionId: submission.id }, include: { juror: { select: { username: true } } }, orderBy: { createdAt: 'asc' } })
          : [],
      showName: isOwner || !req.settings.anonymousParticipants || req.permissions.has('viewAllSubmissions'),
      statuses: submissionService.STATUSES,
    });
  } catch (err) {
    next(err);
  }
}

function action(fn, successMessage) {
  return async (req, res, next) => {
    try {
      const submission = await load(req);
      if (!submission) return res.status(404).render('pages/404', { title: 'Submission Not Found' });
      await fn(req, submission);
      req.flash('success', successMessage);
    } catch (err) {
      if (!(err instanceof SubmissionError || err instanceof WikiApiError)) return next(err);
      if (err.status === 403) return next(err);
      req.flash('danger', err.message);
    }
    res.redirect(backTo(req, `${req.base}/submissions`));
  };
}

const withdraw = action(async (req, s) => {
  const rule = require('../services/participationService').read(req.settings).rules.withdraw;
  const own = s.participantId === req.user.id;
  const staff = req.permissions.has('manageEvent') || (req.scope.eventRoles || []).includes('jury');
  const ok = (own && ['participant', 'both'].includes(rule)) || (staff && ['reviewers', 'both'].includes(rule)) || req.permissions.has('deleteAnything');
  if (!ok) throw new SubmissionError('Entries cannot be removed in this event.', 403);
  return own ? submissionService.withdraw({ actor: req.user, submission: s, contestId: req.contest.id }) : submissionService.changeStatus({ actor: req.user, submission: s, contestId: req.contest.id, status: 'withdrawn', note: 'Removed by a reviewer' });
}, 'Entry withdrawn.');
const setStatus = action(
  (req, s) => submissionService.changeStatus({ actor: req.user, submission: s, contestId: req.contest.id, status: req.body.status, note: req.body.note }),
  'Status updated.',
);
const revalidate = action(
  (req, s) => submissionService.revalidate({ actor: req.user, submission: s, contest: req.contest, settings: req.eventSettings, eventWikis: req.eventWikis }),
  'Entry checked again.',
);


module.exports = {
  open, submitForm, preview, submit, index, show, withdraw, setStatus, revalidate };

// Superusers: delete one entry for good (its reviews, assignments and history go with it).
async function destroy(req, res, next) {
  try {
    const s = await prisma.submission.findFirst({ where: { id: Number(req.params.submissionId), contestId: req.contest.id } });
    if (!s) return res.redirect(`${req.base}/submissions`);
    await prisma.submission.delete({ where: { id: s.id } });
    await require('../services/auditService').record({ actorId: req.user.id, contestId: req.contest.id, action: 'submission.deleted', entityType: 'Submission', entityId: s.id, details: { title: s.title, wiki: s.wiki, participantId: s.participantId } });
    req.flash('success', req.t('Entry deleted.'));
    res.redirect(`${req.base}/submissions`);
  } catch (err) {
    next(err);
  }
}

// Superusers: delete one review; the entry is decided again from the reviews left.
async function destroyReview(req, res, next) {
  try {
    const review = require('../services/reviewService');
    if (review.archivedFor(req.effective ? req.effective.contest : req.contest, req.permissions)) { req.flash('danger', req.t('This event is archived.')); return res.redirect(`${req.base}/review?entry=${req.params.submissionId}`); }
    const r = await prisma.review.findFirst({ where: { id: Number(req.params.reviewId), submissionId: Number(req.params.submissionId), contestId: req.contest.id }, include: { juror: { select: { username: true } } } });
    if (r) {
      await prisma.review.delete({ where: { id: r.id } });
      const s = await prisma.submission.findUnique({ where: { id: r.submissionId } });
      const left = await prisma.review.findMany({ where: { submissionId: r.submissionId }, orderBy: { createdAt: 'asc' } });
      const next = left.length ? review.decide(left, req.eventSettings) : { status: 'pending', score: null };
      if (['pending', 'validated', 'under_review', 'approved', 'rejected'].includes(s.status)) await prisma.submission.update({ where: { id: s.id }, data: { status: next.status, score: next.score } });
      await require('../services/auditService').record({ actorId: req.user.id, contestId: req.contest.id, action: 'review.deleted', entityType: 'Submission', entityId: s.id, details: { title: s.title, juror: r.juror.username, decision: r.decision } });
      req.flash('success', req.t('Review deleted; the entry was decided again.'));
    }
    res.redirect(`${req.base}/review?entry=${req.params.submissionId}`);
  } catch (err) {
    next(err);
  }
}
module.exports.destroy = destroy;
module.exports.destroyReview = destroyReview;

// Review tools: the entry becomes the page as it is now (revision and word count).
async function useLatest(req, res, next) {
  try {
    const s = await prisma.submission.findFirst({ where: { id: Number(req.params.submissionId), contestId: req.contest.id } });
    if (!s) return next();
    const staff = req.permissions.has('manageEvent') || (req.scope.eventRoles || []).includes('jury');
    if (!staff) { const e = new Error("You don't have permission to do that."); e.status = 403; return next(e); }
    // Published results don't move: hide them first to change an entry's revision.
    if (require('../services/reviewService').resultsFinal(req.effective.contest, req.settings)) { req.flash('warning', req.t('Results are locked, so the words and revision can no longer change.')); return res.redirect(backTo(req, `${req.base}/review?entry=${req.params.submissionId}`)); }
    await submissionService.repin(s);
    if (req.get('X-Requested-With') === 'fetch') return res.json({ ok: true });
    req.flash('success', req.t('The entry is now the latest revision.'));
  } catch (err) {
    return next(err);
  }
  res.redirect(backTo(req, `${req.base}/review?entry=${req.params.submissionId}`));
}

// One button: every entry checked again (in the background), and Fountain wikis brought up to date.
async function revalidateAll(req, res, next) {
  try {
    const list = await prisma.submission.findMany({ where: { contestId: req.contest.id, status: { in: ['pending', 'validated', 'invalid'] } }, take: 2000 });
    const fountain = req.eventWikis.filter((w) => w.fountainCode);
    const followed = new Set(fountain.map((w) => w.wiki));
    const everything = await prisma.submission.findMany({ where: { contestId: req.contest.id, status: { not: 'withdrawn' }, metadata: { contains: '"source":"fountain"' } } });
    const orphans = everything.filter((s) => !followed.has(s.wiki));
    for (const s of orphans) await submissionService.changeStatus({ actor: req.user, submission: s, contestId: req.contest.id, status: 'withdrawn', note: 'Fountain no longer followed' });
    const orphanIds = new Set(orphans.map((s) => s.id));
    for (let i = list.length - 1; i >= 0; i--) if (orphanIds.has(list[i].id)) list.splice(i, 1);
    const actor = req.user; const contest = req.contest; const settings = req.eventSettings; const eventWikis = req.eventWikis;
    setImmediate(async () => {
      for (const w of fountain) await require('../services/fountainService').sync(w, { actorId: actor.id }).catch(() => null);
      for (const s of list) await submissionService.revalidate({ actor, submission: s, contest, settings, eventWikis }).catch(() => null);
    });
    req.flash('success', req.t('Checking {n} entries again; reload in a minute to see them.', { n: list.length }));
  } catch (err) {
    return next(err);
  }
  res.redirect(backTo(req, `${req.base}/submissions`));
}

// Several entries removed from the event at once (ticked in the list).
async function removeMany(req, res, next) {
  try {
    const ids = [].concat(req.body.ids || []).map(Number).filter(Number.isInteger).slice(0, 500);
    const rows = await prisma.submission.findMany({ where: { contestId: req.contest.id, id: { in: ids }, status: { not: 'withdrawn' } } });
    for (const s of rows) await submissionService.changeStatus({ actor: req.user, submission: s, contestId: req.contest.id, status: 'withdrawn', note: 'Removed by an organizer' });
    if (req.get('X-Requested-With') === 'fetch') return res.json({ ok: true, n: rows.length });
    req.flash('success', req.t('{n} entries removed.', { n: rows.length }));
  } catch (err) {
    return next(err);
  }
  res.redirect(backTo(req, `${req.base}/submissions`));
}
module.exports.useLatest = useLatest;
module.exports.revalidateAll = revalidateAll;
module.exports.removeMany = removeMany;

async function bulkDeleteReviews(req, res, next) {
  try {
    const review = require('../services/reviewService');
    const ids = [].concat(req.body.ids || []).map(Number).filter(Number.isInteger).slice(0, 500);
    const higher = req.permissions.has('manageEvent') || req.permissions.has('deleteAnything');
    const where = { contestId: req.contest.id, submissionId: { in: ids }, ...(higher ? {} : { jurorId: req.user.id }) };
    const gone = await prisma.review.findMany({ where, select: { submissionId: true } });
    await prisma.review.deleteMany({ where });
    for (const id of new Set(gone.map((g) => g.submissionId))) {
      const s = await prisma.submission.findUnique({ where: { id } });
      const left = await prisma.review.findMany({ where: { submissionId: id }, orderBy: { createdAt: 'asc' } });
      const next = left.length ? review.decide(left, req.eventSettings) : { status: 'pending', score: null };
      if (['pending', 'validated', 'under_review', 'approved', 'rejected'].includes(s.status)) await prisma.submission.update({ where: { id }, data: { status: next.status, score: next.score } });
    }
    req.flash('success', req.t('{n} reviews deleted.', { n: gone.length }));
  } catch (err) {
    return next(err);
  }
  res.redirect(backTo(req, `${req.base}/submissions`));
}
module.exports.bulkDeleteReviews = bulkDeleteReviews;

// Review tools: judge the entry at a given revision (number or a link with oldid=).
async function useRevision(req, res, next) {
  try {
    const s = await prisma.submission.findFirst({ where: { id: Number(req.params.submissionId), contestId: req.contest.id } });
    if (!s) return next();
    const staff = req.permissions.has('manageEvent') || (req.scope.eventRoles || []).includes('jury') || req.permissions.has('reviewAssignedEntry');
    if (!staff) return res.status(403).render('pages/403', { title: 'Forbidden' });
    // Published results don't move: hide them first to change an entry's revision.
    if (require('../services/reviewService').resultsFinal(req.effective.contest, req.settings)) { req.flash('warning', req.t('Results are locked, so the words and revision can no longer change.')); return res.redirect(backTo(req, `${req.base}/review?entry=${req.params.submissionId}`)); }
    const raw = String(req.body.rev || '').trim();
    const revId = Number((raw.match(/oldid=(\d+)/) || raw.match(/^(\d+)$/) || [])[1]);
    const done = revId ? await submissionService.pinRevision(s, revId) : null;
    req.flash(done ? 'success' : 'danger', req.t(done ? 'The entry is now judged at revision {n}.' : 'That revision was not found for this page.', { n: revId }));
  } catch (err) {
    return next(err);
  }
  res.redirect(`${req.base}/review?entry=${req.params.submissionId}`);
}
module.exports.useRevision = useRevision;

// "My articles": the pages a person created on the event's wikis during the event and, when the event
// takes improvements, the existing articles they added to; each with what is already entered here, so the
// submit page can list them apart. Organizers may ask for someone else (?user=).
async function mine(req, res, next) {
  try {
    const wikiApi = require('../wiki/wikiApi');
    const c = req.effective.contest;
    const tc = readTypeConfig(req.contest.type, req.settings.typeConfig);
    const takesImproved = req.contest.type === 'editathon' || !!tc.allowExpansions;
    const asked = typeof req.query.user === 'string' ? req.query.user.trim().slice(0, 255) : '';
    const staff = canSubmitOthers(req);
    let person = req.user;
    if (asked && asked.replace(/_/g, ' ').toLowerCase() !== String(req.user.username).toLowerCase()) {
      if (!staff) return res.status(403).json({ error: req.t("You can't submit for someone else in this event.") });
      person = await userDirectory.findOrImport(asked).catch(() => null);
      if (!person) return res.status(404).json({ error: req.t('No Wikimedia user named “{name}” was found.', { name: asked }) });
    }
    const wikis = req.wikiScope ? [req.wikiScope.wiki] : (req.eventWikis.length ? req.eventWikis.map((w) => w.wiki) : [c.primaryWiki]).slice(0, 5);
    const start = c.startDate ? new Date(c.startDate) : null;
    const end = c.endDate ? new Date(Math.min(new Date(c.endDate).getTime(), Date.now())) : new Date();
    const entered = await prisma.submission.findMany({ where: { contestId: req.contest.id, status: { not: 'withdrawn' } }, select: { wiki: true, title: true, participantId: true, status: true } });
    const have = new Map(entered.map((s) => [s.wiki + '|' + s.title, s]));
    const items = [];
    for (const wiki of wikis) {
      const created = new Set();
      const touched = new Map();
      let cont = {};
      for (let round = 0; round < 4; round += 1) {
        const d = await wikiApi.get(wiki, { action: 'query', list: 'usercontribs', ucuser: person.username, ucnamespace: '0', uclimit: '500', ucprop: 'title|timestamp|sizediff|flags', ucstart: end.toISOString(), ...(start && { ucend: start.toISOString() }), ...(takesImproved ? {} : { ucshow: 'new' }), ...cont }).catch(() => null);
        for (const x of (d && d.query && d.query.usercontribs) || []) {
          if (x.new === true || x.new === '') { created.add(x.title); touched.set(x.title, { first: x.timestamp, bytes: (touched.get(x.title) || {}).bytes || 0, edits: 0 }); }
          const t = touched.get(x.title) || { first: x.timestamp, bytes: 0, edits: 0 };
          t.bytes += x.sizediff > 0 ? x.sizediff : 0; t.edits += 1;
          if (x.timestamp < t.first) t.first = x.timestamp;
          touched.set(x.title, t);
        }
        if (!d || !d.continue) break;
        cont = d.continue;
      }
      for (const [title, t] of touched) {
        const kind = created.has(title) ? 'new' : 'improved';
        // Improvements of a few bytes are not worth listing.
        if (kind === 'improved' && t.bytes < 200) continue;
        const h = have.get(wiki + '|' + title);
        items.push({ wiki, title, kind, created: t.first, bytes: t.bytes, edits: t.edits, entered: h ? { status: h.status, mine: h.participantId === person.id } : null });
      }
    }
    items.sort((a, b) => String(b.created).localeCompare(String(a.created)));
    // The dashboard asks without ?all: only what can still be submitted.
    const out = req.query.all ? items : items.filter((i) => !i.entered);
    res.json({ user: person.username, takesImproved, from: start, to: end, items: out.slice(0, 500) });
  } catch (err) {
    next(err);
  }
}
module.exports.mine = mine;
