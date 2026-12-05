// Rounds page (organizers of photo events): set the later rounds, close the round under way so
// the entries that go through move on, or undo the last close.
const rounds = require('../services/roundService');

const isPhoto = (req) => rounds.PHOTO_TYPES.includes(req.contest.type);

async function page(req, res, next) {
  try {
    if (!isPhoto(req)) return res.redirect(req.base);
    const base = req.baseSettings || req.eventSettings;
    const overview = await rounds.overview(req.contest, { ...base, currentRound: base.currentRound });
    // The event's jury, to choose each round's jurors from.
    const jury = await require('../config/prisma').contestMembership.findMany({ where: { contestId: req.contest.id, role: 'jury', status: 'active' }, select: { user: { select: { id: true, username: true } } }, distinct: ['userId'] });
    const figures = await Promise.all(overview.rounds.map((r, i) => (i + 1 <= overview.current && overview.counts[i].total ? rounds.stats(req.contest, { ...base, currentRound: base.currentRound }, i + 1).catch(() => null) : null)));
    res.render('pages/contest/rounds', { title: `${req.t('Rounds')} — ${req.contest.title}`, overview, figures, later: rounds.later(base), roundMeta: rounds.meta(base, overview.rounds.length), jury: jury.map((j) => j.user).sort((a, b) => a.username.localeCompare(b.username)) });
  } catch (err) {
    next(err);
  }
}

// The form sends parallel lists: name[], method[], requiredReviews[], advance[], top[], minScore[], scoreMin[], scoreMax[].
async function save(req, res, next) {
  try {
    if (!isPhoto(req)) return res.redirect(req.base);
    const b = req.body || {};
    const arr = (k) => (Array.isArray(b[k]) ? b[k] : b[k] == null ? [] : [b[k]]);
    const names = arr('name');
    const base = req.baseSettings || req.eventSettings;
    // remove[] holds the form positions of later rounds (0 = round 2). A round that has begun stays.
    const removed = new Set(arr('remove').map(Number).filter(Number.isInteger));
    const cur = rounds.current(req.contest, base);
    if ([...removed].some((i) => i + 2 <= cur)) {
      req.flash('danger', req.t('A round that has begun cannot be removed.'));
      return res.redirect(`${req.base}/rounds`);
    }
    const list = names.map((name, i) => ({ name, method: arr('method')[i], requiredReviews: arr('requiredReviews')[i], advance: arr('advance')[i], top: arr('top')[i], minScore: arr('minScore')[i], scoreMin: arr('scoreMin')[i], scoreMax: arr('scoreMax')[i], due: arr('due')[i] }))
      .filter((r, i) => !removed.has(i));
    // Per round (1 first), read by the form's own positions: directions, jurors (jurors_<n>), paused
    // as it was; then the removed rounds' rows go with them, so the others keep theirs.
    const old = rounds.meta(base, names.length + 1);
    const metaList = Array.from({ length: names.length + 1 }, (_, i) => ({ note: String(b['note_' + (i + 1)] || ''), jurors: arr('jurors_' + (i + 1)), paused: (old[i] || {}).paused }))
      .filter((m, i) => i === 0 || !removed.has(i - 1));
    if (b.add) {
      list.push({ name: '', method: list.length ? 'number' : 'stars', requiredReviews: 3, advance: 'top', top: 10 });
      metaList.push({ note: '', jurors: [], paused: false });
    }
    await rounds.save({ actor: req.user, contest: req.contest, list, round1Due: b.round1Due, metaList });
    req.flash('success', 'Rounds saved.');
    res.redirect(`${req.base}/rounds`);
  } catch (err) {
    next(err);
  }
}

async function close(req, res, next) {
  try {
    const r = await rounds.close({ actor: req.user, contest: req.contest, settings: req.baseSettings || req.eventSettings });
    req.flash('success', req.t('Round {n} has begun: {count} entries went through.').replace('{n}', r.round).replace('{count}', r.advanced));
  } catch (err) {
    if (!err.status) return next(err);
    req.flash('danger', req.t(err.message));
  }
  res.redirect(`${req.base}/rounds`);
}

async function reopen(req, res, next) {
  try {
    const r = await rounds.reopen({ actor: req.user, contest: req.contest, settings: req.baseSettings || req.eventSettings });
    req.flash('success', req.t('Round {n} is open again.').replace('{n}', r.round));
  } catch (err) {
    if (!err.status) return next(err);
    req.flash('danger', req.t(err.message));
  }
  res.redirect(`${req.base}/rounds`);
}

// Every vote of a round, as CSV (organizers).
async function votesCsv(req, res, next) {
  try {
    if (!isPhoto(req)) return res.redirect(req.base);
    const base = req.baseSettings || req.eventSettings;
    const n = Math.max(1, Number.parseInt(req.query.round, 10) || 1);
    const rows = await rounds.votes(req.contest, base, n);
    const q = require('../services/eventDataService').csvCell;
    const head = ['round', 'file', 'photographer', 'juror', 'decision', 'points', 'comment', 'at'];
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="round-${n}-votes.csv"`);
    res.send('\ufeff' + [head.join(','), ...rows.map((r) => head.map((k) => q(r[k])).join(','))].join('\n'));
  } catch (err) {
    next(err);
  }
}

// A ranking round's review window: the juror's board of photos to put in order.
async function rankPage(req, res, next) {
  try {
    if (!req.permissions.has('reviewEvent')) { const e = new Error("You don't have permission to do that."); e.status = 403; throw e; }
    const board = await rounds.rankBoard(req.contest, req.settings, req.user);
    // Secret judging: no file names on the board.
    const hideNames = require('../services/reviewService').blindFor(req, req.contest, req.eventSettings);
    if (hideNames) board.entries.forEach((e) => { e.title = req.t('Photo #{n}', { n: e.id }); });
    res.render('pages/contest/rank', { title: `${req.t('Review')} — ${req.contest.title}`, board });
  } catch (err) {
    next(err);
  }
}

async function rankSave(req, res, next) {
  try {
    if (!req.permissions.has('reviewEvent') || req.settings.reviewMethod !== 'rank') { const e = new Error("You don't have permission to do that."); e.status = 403; throw e; }
    const r = await rounds.saveRanking({ actor: req.user, contest: req.contest, settings: req.settings, order: req.body.order, permissions: req.permissions });
    req.flash('success', req.t('Your order of {n} photos is saved.', { n: r.ranked }));
  } catch (err) {
    if (!err.status) return next(err);
    req.flash('danger', req.t(err.message));
  }
  res.redirect(`${req.base}/review`);
}

async function pause(req, res, next) {
  try {
    const r = await rounds.setPaused({ actor: req.user, contest: req.contest, settings: req.baseSettings || req.eventSettings, paused: req.body.paused === '1' });
    req.flash('success', req.t(r.paused ? 'Round {n} is paused.' : 'Round {n} goes on.', { n: r.round }));
  } catch (err) {
    return next(err);
  }
  res.redirect(`${req.base}/rounds`);
}

// The photos of a round and how they did, as CSV.
async function entriesCsv(req, res, next) {
  try {
    if (!isPhoto(req)) return res.redirect(req.base);
    const n = Math.max(1, Number.parseInt(req.query.round, 10) || 1);
    const rows = await rounds.entriesOf(req.contest, req.baseSettings || req.eventSettings, n);
    const q = require('../services/eventDataService').csvCell;
    const head = ['file', 'photographer', 'status', 'score', 'award', 'wentOn'];
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="round-${n}-photos.csv"`);
    res.send('\ufeff' + [head.join(','), ...rows.map((r) => head.map((k) => q(r[k])).join(','))].join('\n'));
  } catch (err) {
    next(err);
  }
}

// A juror's favourite: on or off (JSON).
async function fave(req, res, next) {
  try {
    const prisma = require('../config/prisma');
    const id = Number(req.params.submissionId);
    const s = await prisma.submission.findFirst({ where: { id, contestId: req.contest.id }, select: { id: true } });
    if (!s || !req.permissions.has('reviewEvent')) return res.status(404).json({ ok: false });
    const on = req.body.on === '1';
    if (on) await prisma.fave.createMany({ data: [{ contestId: req.contest.id, userId: req.user.id, submissionId: id }], skipDuplicates: true }); // a double click adds it once
    else await prisma.fave.deleteMany({ where: { userId: req.user.id, submissionId: id } });
    res.json({ ok: true, on });
  } catch (err) {
    next(err);
  }
}

// A juror reports a problem with a photo (copyright, not the photographer's, out of scope, …):
// it goes into the entry's history and to the organizers' bell.
async function flag(req, res, next) {
  try {
    const prisma = require('../config/prisma');
    const id = Number(req.params.submissionId);
    const why = String(req.body.reason || '').trim().slice(0, 500);
    const s = await prisma.submission.findFirst({ where: { id, contestId: req.contest.id }, select: { id: true, title: true } });
    if (!s || !req.permissions.has('reviewEvent')) return res.status(404).json({ ok: false });
    if (!why) return res.status(400).json({ ok: false, message: req.t('Say what is wrong.') });
    await prisma.submissionHistory.create({ data: { submissionId: id, actorId: req.user.id, action: 'flagged', note: why } });
    const orgs = await prisma.contestMembership.findMany({ where: { contestId: req.contest.id, role: 'organizer', status: 'active', userId: { not: req.user.id } }, select: { userId: true }, distinct: ['userId'] });
    await require('../services/notificationService').notify(orgs.map((o) => o.userId), { kind: 'entry.flagged', message: 'A juror reported a problem with “{title}” in {event}.', params: { title: s.title, event: req.contest.title }, link: `${req.base}/submissions/${id}`, contestId: req.contest.id });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

module.exports = { page, save, close, reopen, votesCsv, rankPage, rankSave, pause, entriesCsv, fave, flag };
