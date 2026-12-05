const express = require('express');
const eventsController = require('../controllers/eventsController');
const contestController = require('../controllers/contestController');
const submissionController = require('../controllers/submissionController');
const wikiController = require('../controllers/eventWikiController');
const fountainController = require('../controllers/fountainController');
const messageController = require('../controllers/messageController');
const trackingController = require('../controllers/trackingController');
const sessionController = require('../controllers/sessionController');
const reviewController = require('../controllers/reviewController');
const importController = require('../controllers/importController');
const roundController = require('../controllers/roundController');
const personController = require('../controllers/personController');
const certificateController = require('../controllers/certificateController');
const { takesEntries, EVENT_TYPES } = require('../events/eventTypes');
const { loadContest, eventAddresses, requirePermission, requireEventWide } = require('../middleware/permissions');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
// Making series is for people who may create events.
const requireCreate = (req, res, next) => {
  if (req.permissions.has('createEvent')) return next();
  const err = new Error("You don't have permission to do that.");
  err.status = 403;
  next(err);
};

// Some pages only exist for some event types.
const notFound = (res) => res.status(404).render('pages/404', { title: 'Page Not Found' });
const entriesOnly = (req, res, next) => (takesEntries(req.contest.type) ? next() : notFound(res));
const activityOnly = (req, res, next) => (EVENT_TYPES[req.contest.type].activity ? next() : notFound(res));

router.get('/events', eventsController.index);
// Organizing groups: all of them, and each one's page (profile, numbers, events).
const organizerController = require('../controllers/organizerController');
router.get('/organizers', organizerController.list);
router.get('/organizers/:slug', organizerController.show);
router.get('/organizers/:slug/statistics', organizerController.statistics);
router.get('/organizers/:slug/settings', requireAuth, organizerController.settings);
router.post('/organizers/:slug', requireAuth, organizerController.save);
router.post('/organizers/:slug/team', requireAuth, organizerController.teamChange);
router.post('/organizers/:slug/team/:id/remove', requireAuth, organizerController.teamChange);
router.get('/tools/tracking', eventsController.trackingList);
router.get('/tools/words', eventsController.wordTool);
const certTool = (req, res, next) => (res.locals.features && res.locals.features.certificateTool === false ? next('route') : next());
router.get('/tools/certificates', requireAuth, certTool, certificateController.tool);
router.post('/tools/certificates/preview', requireAuth, certTool, certificateController.toolPreview);
router.post('/tools/words', eventsController.wordTool);
router.post('/tools/tracking', eventsController.trackingAdd);
router.get('/tools/tracking/:id(\\d{1,9})', eventsController.trackingOne);
router.get('/tools/tracking/open', eventsController.trackingOpen);
// Copy check: runs in the browser (copycheck.js); the page is only the form.
router.get('/tools/copy', (req, res, next) => (res.locals.features && res.locals.features.copyCheck === false ? next() : res.render('pages/tools/copy', { title: 'Copy check' })));
router.get('/tools/tracking/dashboard/:school/:course', eventsController.trackingOne);
router.get('/tools/tracking/:kind(fountain|feather|ftn|ftr)/:code', eventsController.trackingOne);
router.get('/tools/tracking/:kind(fountain|feather|ftn|ftr)/:code/articles', eventsController.trackingArticles);
router.get('/tools/tracking/campwiz/:id/info', eventsController.campwizInfo);
router.post('/tools/tracking/:id(\\d{1,9})/remove', requireAuth, eventsController.trackingRemove);
router.get('/create/event', requirePermission('createEvent'), eventsController.createForm);
router.get('/create/import', requireAuth, fountainController.importForm);
router.get('/create/series', requirePermission('importEvents'), eventsController.seriesForm);
router.post('/events/create', requirePermission('createEvent'), eventsController.create);
// Fountain imports, series and editions: stewards, global sysops, local admins and superusers.
router.post('/events/import', requireAuth, fountainController.importEvent);
router.get('/events/:group(active|upcoming|completed)', eventsController.index);
router.get('/review', requireAuth, reviewController.myQueue);

// Event pages. The same routes serve the whole event (/wam/2026, /contest/12)
// and one wiki's part of it (/wam/2026/bn); permissions follow the context.
const contest = express.Router({ mergeParams: true });

// A finished, archived or cancelled event is over: no reviewing, assigning, appealing, withdrawing, re-checking
// or adding people (a superuser may still tidy up).
const CLOSED_POST = /^\/(review|assignments|patrol|appeals)(\/|$)|^\/submissions\/(revalidate-all|\d+\/(appeal|withdraw|revalidate))$|^\/members$|^\/participants\/import/;
contest.use((req, res, next) => {
  if (req.method !== 'POST' || !CLOSED_POST.test(req.path)) return next();
  const c = req.effective?.contest || req.contest;
  if (!c || !['completed', 'archived', 'cancelled'].includes(c.status) || req.permissions?.has('deleteAnything')) return next();
  if (req.get('X-Requested-With')) return res.status(409).json({ error: req.t('This event is over: it can no longer change.') });
  req.flash('warning', req.t('This event is over: it can no longer change.'));
  return res.redirect(`${req.base}/submissions`);
});

// The public, read-only API of an event (or one wiki of it): /wam/2026/bn/api.json, entries.json, results.json.
const publicApi = require('../services/publicApiService');
function apiOut(fn) {
  return (req, res, next) => {
    res.set('Access-Control-Allow-Origin', '*');
    if (req.contest.visibility === 'private' || req.contest.status === 'draft') return res.status(404).json({ error: 'not found' });
    Promise.resolve(fn(req)).then((body) => res.json(body)).catch(next);
  };
}
contest.get('/api.json', apiOut((req) => publicApi.event(req)));
contest.get('/entries.json', apiOut((req) => publicApi.entries(req, { page: require('../utils/text').pageParam(req) })));
contest.get('/results.json', apiOut((req) => publicApi.results(req)));
// For other sites: a badge (SVG) and a small card for an iframe. Public events only; no login, no script.
async function widgetData(req) {
  const wiki = req.wikiScope ? req.wikiScope.wiki : null;
  return (await publicApi.totals([req.contest.id], wiki)).get(req.contest.id);
}
const widgetHidden = (req) => req.contest.visibility === 'private' || req.contest.status === 'draft';
contest.get('/badge.svg', async (req, res, next) => {
  try {
    if (widgetHidden(req)) return res.status(404).type('text/plain').send('Not found');
    const svg = require('../services/widgetService').badge({ totals: await widgetData(req), show: String(req.query.show || 'entries'), t: req.t, fmt: res.locals.formatNumber });
    res.set({ 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=600', 'Access-Control-Allow-Origin': '*', 'Cross-Origin-Resource-Policy': 'cross-origin', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
    res.removeHeader('X-Frame-Options');
    res.send(svg);
  } catch (err) { next(err); }
});
contest.get('/widget', async (req, res, next) => {
  try {
    if (widgetHidden(req)) return res.status(404).type('text/plain').send('Not found');
    const c = req.contest; const L = res.locals;
    const st = require('../utils/contestLabels').CONTEST_STATUSES[c.status];
    const html = require('../services/widgetService').card({
      ev: c, totals: await widgetData(req), url: `${req.protocol}://${req.get('host')}${req.base}`, t: req.t, fmt: L.formatNumber,
      dates: [c.startDate, c.endDate].filter(Boolean).map((d) => L.formatDate(d, c.timezone)).join(' – '),
      status: st ? req.t(st.label) : '', lang: (L.lang && L.lang.code) || 'en', dir: (L.lang && L.lang.dir) || 'ltr',
    });
    res.removeHeader('X-Frame-Options');
    res.set({ 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors *; base-uri 'none'", 'Cache-Control': 'public, max-age=300', 'X-Robots-Tag': 'noindex', 'Cross-Origin-Opener-Policy': 'unsafe-none' });
    res.type('html').send(html);
  } catch (err) { next(err); }
});

// An event's landing page is its About page (activity events and events without entries keep their overview).
contest.get('/', (req, res, next) => {
  const def = EVENT_TYPES[req.contest.type];
  if (def?.entries === false || def?.activity) return contestController.show(req, res, next);
  return contestController.about(req, res, next);
});
// Joining is a form button; opening /join directly goes to the event page with that button.
contest.get('/join', requireAuth, contestController.joinForm);
contest.post('/join', requireAuth, contestController.join);
contest.post('/leave', requireAuth, contestController.leave);

contest.get('/config', requirePermission('editEvent', 'manageEvent'), contestController.config);
// A new event made from this one (its settings, dates and team).
contest.get('/clone', requireAuth, requirePermission('manageEvent'), eventsController.cloneForm);
contest.post('/config', requirePermission('editEvent'), contestController.updateConfig);
contest.post('/structure/:action(move|copy)', requirePermission('manageEvent'), contestController.structure);
contest.post('/inline', requirePermission('editEvent'), contestController.inlineUpdate);
contest.post('/config/follow', requirePermission('editEvent'), contestController.followSetting);
contest.post('/status', requireEventWide('manageEvent'), contestController.changeStatus);
contest.post('/delete', requireEventWide('deleteAnything'), contestController.destroy);
contest.get('/export/:dataset([a-z]+).:format([a-z]+)', requirePermission('manageEvent', 'exportData'), contestController.exportData);
// Removing anything is for superusers and Zury administrators (deleteEvent).
contest.post('/move', requireEventWide('deleteAnything'), contestController.move);

// Wikis taking part. Requests are open to logged-in users; the rest is for global controllers.
contest.post('/wikis/request', requireAuth, wikiController.request);
contest.post('/wikis', requireEventWide('manageEvent'), wikiController.add);
contest.post('/fountain', requireEventWide('manageEvent'), fountainController.link);
contest.post('/fountain/:wikiId(\\d{1,9})/import', requireEventWide('manageEvent'), require('../controllers/fountainController').importTracked);
// Import entries from a wiki page, a CSV or plain list, or Fountain (organizers).
// One person's work in this event.
contest.get('/user/:username', personController.event);
// Once the event is over nobody adds entries, by submitting or importing.
const isOver = (c) => ['completed', 'archived', 'cancelled'].includes(c.status) || (c.endDate && new Date(c.endDate) < new Date());
const notOver = (req, res, next) => {
  if (!isOver(req.effective.contest)) return next();
  req.flash('warning', req.t('The event is over: entries can no longer be added.'));
  return res.redirect(`${req.base}/submissions`);
};
contest.get('/import', notOver, requireEventWide('manageEvent'), importController.page);
contest.post('/import/preview', notOver, requireEventWide('manageEvent'), importController.preview);
contest.post('/import', notOver, requireEventWide('manageEvent'), importController.commit);
// The event's list: what it asks people to cover (monuments, places, articles).
contest.get('/list', require('../controllers/worklistController').page);
contest.post('/list', requireEventWide('manageEvent'), require('../controllers/worklistController').save);
contest.get('/rounds', requireEventWide('manageEvent'), roundController.page);
contest.post('/rounds', requireEventWide('manageEvent'), roundController.save);
contest.post('/rounds/close', requireEventWide('manageEvent'), roundController.close);
contest.post('/rounds/reopen', requireEventWide('manageEvent'), roundController.reopen);
contest.get('/rounds/votes.csv', requireEventWide('manageEvent'), roundController.votesCsv);
contest.get('/rounds/photos.csv', requireEventWide('manageEvent'), roundController.entriesCsv);
contest.post('/rounds/pause', requireEventWide('manageEvent'), roundController.pause);
contest.post('/fountain/:wikiId(\\d{1,9})/:action(sync)', requireEventWide('manageEvent'), fountainController.sync);
contest.post('/fountain/unlink-all', requireEventWide('manageEvent'), fountainController.unlinkAll);
contest.post('/fountain/:wikiId(\\d{1,9})/:action(unlink)', requireEventWide('manageEvent'), fountainController.unlink);
contest.post('/fountain/:wikiId(\\d{1,9})/auto', requireEventWide('manageEvent'), fountainController.setAuto);
// Feather: link a wiki to a contest, update now, import a tracked one, unlink, hourly on or off.
const featherController = require('../controllers/featherController');
contest.post('/feather', requireEventWide('manageEvent'), featherController.link);
contest.post('/feather/:wikiId(\\d{1,9})/sync', requireEventWide('manageEvent'), featherController.sync);
contest.post('/feather/:wikiId(\\d{1,9})/import', requireEventWide('manageEvent'), featherController.importTracked);
contest.post('/feather/:wikiId(\\d{1,9})/unlink', requireEventWide('manageEvent'), featherController.unlink);
contest.post('/feather/:wikiId(\\d{1,9})/auto', requireEventWide('manageEvent'), featherController.setAuto);
contest.post('/wikis/:wikiId(\\d{1,9})/:action(approve|pause|resume)', requireEventWide('manageEvent'), wikiController.change);
contest.post('/wikis/:wikiId(\\d{1,9})/:action(remove)', requireEventWide('deleteAnything'), wikiController.change);

// Per-role permission checks happen in the controller/service.
contest.get('/participants/jury.csv', contestController.juryCsv);
contest.get('/participants', contestController.people);
contest.post('/participants/import', requirePermission('manageParticipants'), contestController.importParticipants);
contest.post('/members', requirePermission('manageParticipants', 'manageJury', 'manageEvent'), contestController.addMember);
contest.post('/members/:membershipId(\\d{1,9})/remove', requirePermission('manageParticipants', 'manageJury', 'manageEvent'), contestController.removeMember);
contest.get('/message', requirePermission('sendNotifications'), messageController.form);
contest.post('/message', requirePermission('sendNotifications'), messageController.send);
contest.post('/blocks',requireEventWide('manageParticipants'), contestController.blockUser);
contest.post('/blocks/:blockId(\\d{1,9})/lift', requireEventWide('manageParticipants'), contestController.unblockUser);
contest.post('/overrides', requireEventWide('manageEvent'), contestController.setOverride);
contest.post('/overrides/:overrideId(\\d{1,9})/remove', requireEventWide('manageEvent'), contestController.removeOverride);

contest.get('/statistics', contestController.statistics);
// The statistics' impact card asks for these after the page has loaded (readers, biographies, places).
contest.get('/statistics/impact', async (req, res, next) => {
  try {
    if (!req.settings.publicStatisticsEnabled && !req.permissions.has('viewStatistics')) return next();
    res.set('Cache-Control', 'private, max-age=600');
    res.json(await require('../services/impactService').forContests([req.contest.id], req.contest.startDate));
  } catch (err) { next(err); }
});
// Photo events: photos used in the wikis and newcomer photographers (from Commons, after the page loads).
contest.get('/statistics/reach', async (req, res, next) => {
  try {
    if (!['photo', 'photowalk'].includes(req.contest.type)) return next();
    if (!req.settings.publicStatisticsEnabled && !req.permissions.has('viewStatistics')) return next();
    res.set('Cache-Control', 'private, max-age=600');
    res.json(await require('../services/photoReachService').forContest(req.contest));
  } catch (err) { next(err); }
});
// The end report: print or PDF, wikitext, or posted to a wiki page by an organizer.
const reportController = require('../controllers/reportController');
contest.get('/report', reportController.report);
contest.post('/report/wiki', requireAuth, reportController.postWiki);
contest.get('/talk-jobs', entriesOnly, requirePermission('manageEvent'), contestController.talkJobsPage);
contest.post('/talk-jobs/queue', entriesOnly, requirePermission('manageEvent'), contestController.talkJobsQueue);
contest.post('/talk-jobs/run', entriesOnly, requirePermission('manageEvent'), contestController.talkJobsRun);
contest.post('/talk-jobs/retry', entriesOnly, requirePermission('manageEvent'), contestController.talkJobsRetry);
contest.post('/announce', requirePermission('editEvent'), contestController.announce);
// Recognition: one's certificates, and (organizers) designs, publishing and wiki medals.
contest.get('/certificate', requireAuth, (req, res, next) => certificateController.show(req, res, next));
contest.get('/certificate.svg', requireAuth, certificateController.svg);
contest.get('/certificates', requireAuth, certificateController.page);
contest.post('/certificates', requireAuth, certificateController.save);
contest.post('/certificates/publish', requirePermission('manageEvent'), certificateController.publish);
contest.post('/certificates/medals', requirePermission('manageEvent'), certificateController.medals);
contest.get('/certificates/issued', requirePermission('manageEvent'), certificateController.issuedList);
contest.get('/certificates/issued/:issueId(\\d{1,9}).svg', requirePermission('manageEvent'), certificateController.issuedSvg);
contest.get('/certificates/:templateId(\\d{1,9})/preview', requireAuth, certificateController.preview);
contest.post('/certificates/:templateId(\\d{1,9})/:action(update|delete)', requireAuth, certificateController.save);
// The event's dates for one's calendar app (a file to open or save).
contest.get('/calendar.ics', (req, res) => {
  const ics = require('../services/icsService');
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="${(String(req.contest.path || req.contest.slug || 'event').replace(/^\//, '').replace(/\//g, '-') || 'event').replace(/[^\w.-]/g, '_')}.ics"`, 'X-Robots-Tag': 'noindex' });
  res.send(ics.eventFile(req.contest, { site: `${req.protocol}://${req.get('host')}`, t: req.t }));
});
contest.get('/tracking', trackingController.show);
contest.post('/tracking/refresh', requirePermission('manageEvent'), trackingController.refresh);

// Jury review, results and appeals.
contest.get('/review', entriesOnly, requireAuth, notLinked, reviewController.window);
contest.get('/review/:submissionId(\\d{1,9})/preview', entriesOnly, requireAuth, reviewController.previewPage);
contest.get('/review/:submissionId(\\d{1,9})/wikitext', entriesOnly, requireAuth, reviewController.wikitextPage);
contest.get('/review/:submissionId(\\d{1,9})/metadata', entriesOnly, requireAuth, reviewController.photoMetadata);
contest.get('/review/:submissionId(\\d{1,9})/checks', entriesOnly, requireAuth, reviewController.entryChecks);
// Bulk review happens on the entries list now; the old pages lead there.
contest.get('/review/others', entriesOnly, requirePermission('manageEvent', 'assignJury'), reviewController.others);
contest.post('/review/bulk', entriesOnly, requireAuth, notLinked, reviewController.bulkSave);
contest.post('/review/rank', entriesOnly, requireAuth, notLinked, roundController.rankSave);
contest.post('/review/:submissionId(\\d{1,9})/fave', entriesOnly, requireAuth, roundController.fave);
contest.post('/review/:submissionId(\\d{1,9})/flag', entriesOnly, requireAuth, roundController.flag);
contest.post('/review/:submissionId(\\d{1,9})/handover', entriesOnly, requireAuth, notLinked, reviewController.handOver);
contest.get('/review/entries', entriesOnly, requireAuth, reviewController.entries);
contest.get('/review/live.json', entriesOnly, requireAuth, reviewController.liveStatus);
contest.post('/review/undo', entriesOnly, requireAuth, notLinked, reviewController.undo);
contest.post('/review/:submissionId(\\d{1,9})/award', entriesOnly, requireAuth, notLinked, reviewController.setAward);
contest.post('/review/:submissionId(\\d{1,9})/hold', entriesOnly, requireAuth, notLinked, reviewController.hold);
contest.post('/review/:submissionId(\\d{1,9})', entriesOnly, requireAuth, notLinked, reviewController.save);
contest.get('/assignments', entriesOnly, requirePermission('assignJury', 'manageAssignments'), reviewController.assignments);
contest.post('/assignments/mode', entriesOnly, requirePermission('assignJury', 'manageAssignments'), reviewController.assignmentMode);
contest.post('/assignments/distribute', entriesOnly, requirePermission('assignJury', 'manageAssignments'), reviewController.distribute);
contest.post('/assignments/reassign', entriesOnly, requirePermission('assignJury', 'manageAssignments'), reviewController.reassignInactive);
contest.post('/assignments/rebalance', entriesOnly, requirePermission('assignJury', 'manageAssignments'), reviewController.rebalance);
contest.post('/assignments/conflicts', entriesOnly, requirePermission('assignJury', 'manageAssignments'), reviewController.addConflict);
contest.post('/assignments/conflicts/:conflictId(\\d{1,9})/remove', entriesOnly, requirePermission('assignJury', 'manageAssignments'), reviewController.removeConflict);
contest.post('/assignments/add', entriesOnly, requirePermission('assignJury', 'manageAssignments'), reviewController.addAssignment);
contest.post('/assignments/:assignmentId(\\d{1,9})/remove', entriesOnly, requirePermission('assignJury', 'manageAssignments'), reviewController.removeAssignment);
contest.post('/assignments/release/:jurorId(\\d{1,9})', entriesOnly, requirePermission('assignJury', 'manageAssignments'), reviewController.releaseJuror);
contest.get('/results', reviewController.results);
contest.post('/results/publish', requireEventWide('publishResults'), reviewController.publish);
contest.post('/submissions/:submissionId(\\d{1,9})/appeal', entriesOnly, requireAuth, reviewController.appeal);
contest.get('/patrol', reviewController.appealsList);
contest.get('/review-stats', requireAuth, entriesOnly, reviewController.reviewStats);
contest.get('/chat', requireAuth, require('../controllers/chatController').eventPage);
contest.get('/chat/stream', requireAuth, require('../controllers/chatController').eventStream);
contest.get('/chat/panel', requireAuth, require('../controllers/chatController').eventPanel);
contest.get('/chat/download', requireAuth, require('../controllers/chatController').eventDownload);
contest.post('/chat/clear', requireAuth, require('../controllers/chatController').eventClear);
contest.post('/chat/send', requireAuth, require('../controllers/chatController').eventSend);
contest.post('/chat/:id(\\d{1,9})/hide', requireAuth, require('../controllers/chatController').eventHide);
contest.post('/patrol/check', requireAuth, entriesOnly, reviewController.patrolCheck);
contest.post('/patrol/:submissionId(\\d{1,9})/:action(seen|refresh|reopen|withdraw)', requireAuth, entriesOnly, reviewController.patrolAction);
contest.post('/appeals/:appealId(\\d{1,9})/delete', requirePermission('deleteAnything'), reviewController.deleteAppeal);
contest.post('/appeals/:appealId(\\d{1,9})/:action(uphold|dismiss|accept)', requireAuth, reviewController.resolve);

contest.get('/sessions', activityOnly, sessionController.index);
contest.post('/sessions', activityOnly, requirePermission('manageEvent'), sessionController.create);
contest.get('/sessions/certificate', activityOnly, requireAuth, (req, res, next) => certificateController.show(req, res, next, 's'));
contest.get('/sessions/:sessionId(\\d{1,9})', activityOnly, sessionController.show);
contest.post('/sessions/:sessionId(\\d{1,9})/register', activityOnly, requireAuth, sessionController.register);
contest.post('/sessions/:sessionId(\\d{1,9})/cancel', activityOnly, requireAuth, sessionController.cancel);
contest.post('/sessions/:sessionId(\\d{1,9})/attendance', activityOnly, requirePermission('manageEvent'), sessionController.attendance);
contest.post('/sessions/:sessionId(\\d{1,9})/update', activityOnly, requirePermission('manageEvent'), sessionController.update);

// While Feather or Fountain keeps the event in step, entries and reviews are made there, not here.
function notSynced(req, res, next) {
  if (!req.syncFrom) return next();
  const name = req.syncFrom === 'feather' ? 'Feather' : 'Fountain';
  const msg = req.t('This event is kept in step with {name}: submit and review there. Turn the sync off to do it here.', { name });
  if (req.accepts(['html', 'json']) === 'json' && req.method !== 'GET') return res.status(409).json({ error: msg });
  req.flash('warning', msg);
  return res.redirect(`${req.base}/submissions`);
}

// Linked to Feather or Fountain (kept in step, or only tracked): reviews are made there, not here.
function notLinked(req, res, next) {
  const from = req.syncFrom || req.linkedFrom;
  if (!from) return next();
  const name = from === 'feather' ? 'Feather' : 'Fountain';
  const msg = req.t('This event is reviewed on {name}. Turn the sync off to review here.', { name });
  if (req.accepts(['html', 'json']) === 'json' && req.method !== 'GET') return res.status(409).json({ error: msg });
  req.flash('warning', msg);
  return res.redirect(`${req.base}/submissions`);
}

// Submissions made on Fountain: the submit page sends participants there (organizers can still add here).
function viaFountain(req, res, next) {
  const rules = require('../services/participationService').read(req.settings || {}).rules;
  // Entries only the organizers import: nobody else submits.
  if (rules.submitVia === 'organizers' && !(req.permissions && req.permissions.has('manageEvent'))) {
    req.flash('info', req.t('The organizers add the entries of this event.'));
    return res.redirect(req.base);
  }
  const fw = rules.submitVia === 'fountain' && (req.eventWikis || []).find((w) => w.fountainCode);
  const fe = rules.submitVia === 'feather' && (req.eventWikis || []).find((w) => w.featherCode);
  if ((!fw && !fe) || (req.permissions && req.permissions.has('manageEvent'))) return next();
  if (fe) return res.redirect(require('../services/featherService').contestUrl(fe.featherCode));
  return res.redirect('https://fountain.toolforge.org/editathons/' + encodeURIComponent(fw.fountainCode));
}
contest.get('/submit', entriesOnly, notOver, requireAuth, notSynced, viaFountain, submissionController.submitForm);
contest.get('/submit/mine.json', entriesOnly, requireAuth, submissionController.mine);
contest.post('/submit/preview', entriesOnly, notOver, requireAuth, notSynced, viaFountain, submissionController.preview);
contest.post('/submit', entriesOnly, notOver, requireAuth, notSynced, viaFountain, submissionController.submit);
contest.get('/submissions', entriesOnly, submissionController.index);
// There is no page of its own for an entry: old links (dashboard, notifications) lead reviewers to the review window, others to the article on its wiki.
contest.get('/submissions/:submissionId(\\d{1,9})', entriesOnly, submissionController.open);
contest.post('/submissions/:submissionId(\\d{1,9})/withdraw', requireAuth, submissionController.withdraw);
// Superusers delete a single entry, or a single review (the entry is then decided again).
contest.post('/submissions/:submissionId(\\d{1,9})/delete', requireEventWide('deleteAnything'), submissionController.destroy);
contest.post('/submissions/:submissionId(\\d{1,9})/reviews/:reviewId(\\d{1,9})/delete', requirePermission('manageEvent', 'deleteAnything'), submissionController.destroyReview);
contest.post('/submissions/:submissionId(\\d{1,9})/status', requirePermission('manageEvent'), submissionController.setStatus);
contest.post('/submissions/:submissionId(\\d{1,9})/latest', requireAuth, submissionController.useLatest);
contest.post('/submissions/:submissionId(\\d{1,9})/revision', requireAuth, submissionController.useRevision);
contest.post('/submissions/revalidate-all', requirePermission('manageEvent'), submissionController.revalidateAll);
contest.post('/review/bulk-delete', requireAuth, submissionController.bulkDeleteReviews);
contest.post('/submissions/remove', requirePermission('manageEvent'), submissionController.removeMany);
contest.post('/submissions/:submissionId(\\d{1,9})/revalidate', requirePermission('manageEvent'), submissionController.revalidate);

router.use('/contest/:contestId(\\d{1,9})', loadContest, contest);

// Series addresses go last so they never shadow app pages.
// No '*' here: Express 4 turns it into a wildcard that would swallow the wiki code.
const SLUG = '[a-z0-9][a-z0-9-]{0,79}';
// Making series: stewards, global sysops, local admins and superusers. One series is run by its
// organizers (a role on the series; the controller checks it); deleting one: superusers and Zury administrators.
router.get('/series', eventsController.seriesList);
router.post(`/series/:series(${SLUG})/:action(update)`, requireAuth, eventsController.seriesAction);
router.post(`/series/:series(${SLUG})/:action(delete)`, requirePermission('deleteAnything'), eventsController.seriesAction);
// One person across a series or an edition.
router.get(`/series/:series(${SLUG})/user/:username`, personController.group);
router.get(`/series/:series(${SLUG})/:edition(${SLUG})/user/:username`, personController.group);
router.get(`/series/:series(${SLUG})/new-edition`, requireAuth, eventsController.newEditionForm);
router.post(`/series/:series(${SLUG})/new-edition`, requireAuth, eventsController.newEdition);
router.get(`/series/:series(${SLUG})`, requireAuth, eventsController.manageOneSeries);
// Certificate and wiki-medal designs for a series or an edition (before the edition page itself).
for (const at of [`/series/:series(${SLUG})/certificates`, `/series/:series(${SLUG})/:edition(${SLUG})/certificates`]) {
  router.get(at, requireAuth, certificateController.page);
  router.post(at, requireAuth, certificateController.save);
  router.get(`${at}/:templateId(\\d{1,9})/preview`, requireAuth, certificateController.preview);
  router.post(`${at}/:templateId(\\d{1,9})/:action(update|delete)`, requireAuth, certificateController.save);
}
router.get(`/series/:series(${SLUG})/:edition(${SLUG})/statistics`, eventsController.editionStatistics);
router.get(`/series/:series(${SLUG})/:edition(${SLUG})/report`, eventsController.editionReport);
// The same for a whole edition (its public events).
router.get(`/series/:series(${SLUG})/:edition(${SLUG})/statistics/impact`, async (req, res, next) => {
  try {
    const prisma = require('../config/prisma');
    const ed = await prisma.edition.findFirst({ where: { slug: req.params.edition, deletedAt: null, visibility: { not: 'private' }, series: { slug: req.params.series } }, select: { id: true, startDate: true } });
    if (!ed) return next();
    const evs = await prisma.contest.findMany({ where: { editionId: ed.id, deletedAt: null, visibility: 'public', status: { not: 'draft' } }, select: { id: true, startDate: true } });
    const since = ed.startDate || evs.map((e) => e.startDate).filter(Boolean).sort((a, b) => a - b)[0] || null;
    res.set('Cache-Control', 'private, max-age=600');
    res.json(evs.length ? await require('../services/impactService').forContests(evs.map((e) => e.id), since) : { articles: 0 });
  } catch (err) { next(err); }
});
router.get(`/series/:series(${SLUG})/:edition(${SLUG})/settings`, eventsController.editionSettings);
router.get(`/series/:series(${SLUG})/:edition(${SLUG})`, eventsController.manageEdition);
router.post('/series', requirePermission('importEvents'), eventsController.createSeries);
router.post(`/series/:series(${SLUG})/fountain-sync`, requireAuth, eventsController.syncLevelFountain);
// Tracking (Fountain, CampWiz) on a series, an edition or an event.
router.get(`/series/:series(${SLUG})/track/numbers`, requireAuth, eventsController.trackNumbers);
router.get(`/series/:series(${SLUG})/:edition(${SLUG})/track/numbers`, requireAuth, eventsController.trackNumbers);
router.post(`/series/:series(${SLUG})/track`, requireAuth, eventsController.track);
router.post(`/series/:series(${SLUG})/track/:id(\\d{1,9})/remove`, requireAuth, eventsController.track);
router.post(`/series/:series(${SLUG})/track/:id(\\d{1,9})/import`, requireAuth, eventsController.track);
router.post(`/series/:series(${SLUG})/:edition(${SLUG})/track`, requireAuth, eventsController.track);
router.post(`/series/:series(${SLUG})/:edition(${SLUG})/track/:id(\\d{1,9})/remove`, requireAuth, eventsController.track);
router.post(`/series/:series(${SLUG})/:edition(${SLUG})/track/:id(\\d{1,9})/import`, requireAuth, eventsController.track);
router.post(`/series/:series(${SLUG})/:edition(${SLUG})/fountain-sync`, requireAuth, eventsController.syncLevelFountain);
router.post(`/series/:series(${SLUG})/:edition(${SLUG})/feather/:what(sync|auto|unlink)`, requireAuth, eventsController.editionFeather);
router.post(`/series/:series(${SLUG})/detach`, requireAuth, eventsController.detachEvent);
router.post(`/series/:series(${SLUG})/order`, requireAuth, eventsController.seriesOrder);
router.post(`/series/:series(${SLUG})/first-edition`, requireAuth, eventsController.firstEdition);
router.post(`/series/:series(${SLUG})/people`, requireAuth, eventsController.grantRole);
router.post(`/series/:series(${SLUG})/people/:id(\\d{1,9})/remove`, requireAuth, eventsController.revokeRole);
router.post(`/series/:series(${SLUG})/settings`, requireAuth, eventsController.setLevelSetting);
router.post(`/series/:series(${SLUG})/settings/:id(\\d{1,9})/remove`, requireAuth, eventsController.removeLevelSetting);
// Adding events to an edition from its page: from Fountain (importers only).
router.post(`/series/:series(${SLUG})/:edition(${SLUG})/fountain`, requirePermission('importEvents'), eventsController.editionFountain);
router.post(`/series/:series(${SLUG})/:action(archive|unarchive)`, requireAuth, eventsController.levelAction);
router.post(`/series/:series(${SLUG})/:edition(${SLUG})/:action(update|copy|archive|unarchive|delete)`, requireAuth, eventsController.levelAction);
router.post(`/:series(${SLUG})/next-edition`, requireAuth, eventsController.nextEdition);
router.get(`/:series(${SLUG})/current`, eventsController.currentEdition);
router.post(`/series/:series(${SLUG})/:edition(${SLUG})/invite`, requireAuth, eventsController.inviteEarlier);
router.get(`/:series(${SLUG})`, eventsController.series);
// A series' statistics (an edition or event called "statistics" keeps its address).
router.get(`/:series(${SLUG})/statistics`, eventsController.seriesStatistics);
router.get(`/:series(${SLUG})/settings`, eventsController.seriesSettings);
// An edition's own page, when the name under the series is an edition.
router.get(`/:series(${SLUG})/:edition(${SLUG})`, eventsController.editionPage);
// Every event address (/events/<slug>, /<series>/<slug>, /<series>/<edition>/<slug>, each
// with an optional /<wiki code> and a page), looked up by the event's stored address.
router.use(eventAddresses(contest));

module.exports = router;
// The event pages' router, for Admin › Links.
module.exports.eventRouter = contest;
