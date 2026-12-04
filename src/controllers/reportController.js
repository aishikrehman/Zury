// An event's end report: its numbers, a day-by-day chart, the winners (once results are open) and the
// wikis; as a page to print or save as PDF, as wikitext to copy, or posted to a wiki page by an organizer.
const stats = require('../services/statsService');
const reviewService = require('../services/reviewService');
const { formatDate } = require('../utils/format');

const prisma = require('../config/prisma');

// The biggest accepted entries (up to 8), each with its picture from the wiki when it has one.
async function pictures(contestIds) {
  const rows = await prisma.submission.findMany({
    where: { contestId: { in: contestIds }, status: 'approved' },
    orderBy: [{ wordCount: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    distinct: ['pageKey'], take: 8,
    select: { title: true, url: true, wiki: true, wordCount: true, participant: { select: { username: true } } },
  });
  const { dbnameToHost } = require('../wiki/wikiUrls');
  const ua = require('../config/env').userAgent;
  const byWiki = new Map();
  rows.forEach((r) => byWiki.set(r.wiki, [...(byWiki.get(r.wiki) || []), r]));
  await Promise.all([...byWiki.entries()].map(async ([wiki, list]) => {
    try {
      const q = new URLSearchParams({ action: 'query', prop: 'pageimages', piprop: 'thumbnail', pithumbsize: '360', titles: list.map((r) => r.title).join('|'), format: 'json', formatversion: '2', redirects: '1' });
      const out = await fetch(`https://${dbnameToHost(wiki)}/w/api.php?${q}`, { headers: { 'User-Agent': ua }, signal: AbortSignal.timeout(4000) }).then((x) => x.json());
      const norm = new Map([...(out.query.normalized || []), ...(out.query.redirects || [])].map((n) => [n.from, n.to]));
      const thumbs = new Map((out.query.pages || []).filter((p) => p.thumbnail).map((p) => [p.title, p.thumbnail.source]));
      list.forEach((r) => { const t = norm.get(r.title) || r.title; r.thumb = thumbs.get(norm.get(t) || t) || null; });
    } catch { /* no pictures from this wiki now */ }
  }));
  return rows.map((r) => ({ title: r.title, url: r.url, wiki: r.wiki, words: r.wordCount || 0, by: r.participant ? r.participant.username : '', thumb: r.thumb && /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(r.thumb) ? r.thumb.split('?')[0] : null }));
}

// An edition's report: the same page, over all its events.
async function editionReport({ req, res, sr, edition: ed0, ids, totals, wikiRows }) {
  // Without dates of its own, the edition runs from its first event's start to its last event's end.
  const span = await prisma.contest.aggregate({ where: { id: { in: ids } }, _min: { startDate: true }, _max: { endDate: true } });
  const edition = { ...ed0, startDate: ed0.startDate || span._min.startDate, endDate: ed0.endDate || span._max.endDate };
  const anonymous = false;
  const [people, reviewRows, subDates, picks] = await Promise.all([
    stats.topPeople(ids, 10),
    prisma.review.groupBy({ by: ['jurorId'], where: { contestId: { in: ids } }, _count: { _all: true } }),
    prisma.submission.findMany({ where: { contestId: { in: ids }, status: { not: 'withdrawn' } }, select: { submittedAt: true }, take: 200000 }),
    pictures(ids),
  ]);
  const from = edition.startDate ? new Date(edition.startDate) : subDates.reduce((m, s) => (!m || s.submittedAt < m ? s.submittedAt : m), null) || new Date();
  const to = new Date(Math.min(Date.now(), edition.endDate ? new Date(edition.endDate).getTime() : Date.now()));
  const r = {
    c: { title: edition.title, startDate: edition.startDate, endDate: edition.endDate, timezone: 'UTC', primaryWiki: '', logoUrl: edition.logoUrl || sr.logoUrl || null },
    open: true, final: true,
    winners: people.filter((p) => p.accepted).map((p, i) => ({ rank: i + 1, name: anonymous ? null : p.username, accepted: p.accepted, words: p.words })),
    wikis: wikiRows,
    nums: { participants: totals.participants, entries: totals.entries, accepted: totals.approved, words: totals.approvedWords, reviews: reviewRows.reduce((n, x) => n + x._count._all, 0), reviewers: reviewRows.length, withAccepted: people.length ? null : null, stand: totals.survival && totals.survival.checked ? Math.round((totals.survival.stand / totals.survival.checked) * 100) : null },
    series: stats.dailySeries(subDates.map((s) => s.submittedAt), from, to > from ? to : from),
    pictures: picks,
    events: ids.length,
  };
  res.render('pages/contest/report', { title: `${req.t('Report')} — ${edition.title}`, layout: false, r, base: `/series/${sr.slug}/${edition.slug}`, wiki: wikitext(r, req), canPost: false, hasToken: false, posted: '' });
}

async function gather(req) {
  const c = req.contest;
  const wiki = req.wikiScope ? req.wikiScope.wiki : null;
  const s = await stats.eventStats(c, { wiki });
  const open = reviewService.resultsOpen(c, req.settings);
  let winners = [];
  if (open) {
    const rows = await reviewService.leaderboard({ contest: c, settings: req.eventSettings, wiki });
    const anonymous = !!req.settings.anonymousParticipants;
    winners = rows.slice(0, 10).map((r, i) => ({ rank: r.rank || i + 1, name: anonymous ? null : r.username || (r.user && r.user.username) || null, accepted: r.entries ?? 0, words: r.words ?? 0, points: r.points ?? null }));
  }
  const wikis = wiki ? [] : await stats.byWiki([c.id]);
  const participants = s.roles.participant || 0;
  return {
    c,
    open,
    final: open && reviewService.resultsFinal(c, req.settings),
    winners,
    wikis: wikis.length > 1 ? wikis : [],
    nums: {
      participants,
      entries: s.active,
      accepted: s.status.approved || 0,
      words: s.approvedWords,
      reviews: s.reviewsGiven,
      reviewers: s.reviewersActive,
      withAccepted: s.peopleAccepted,
      stand: s.survival && s.survival.checked ? Math.round((s.survival.stand / s.survival.checked) * 100) : null,
    },
    series: s.series,
    kinds: s.kinds,
    pictures: await pictures([c.id]),
  };
}

// The report as wikitext (plain tables, no local templates).
function wikitext(r, req) {
  const t = req.t;
  const n = (x) => res(x);
  function res(x) { return Number(x || 0).toLocaleString('en'); }
  const site = `${req.protocol}://${req.get('host')}`;
  const lines = [];
  lines.push(`== ${t('Report')}: ${r.c.title} ==`);
  lines.push(`${r.c.startDate ? formatDate(r.c.startDate, r.c.timezone) : ''} – ${r.c.endDate ? formatDate(r.c.endDate, r.c.timezone) : ''} · [${site}${req.base || ''} Zury]`);
  lines.push('');
  lines.push('{| class="wikitable"');
  [[t('Participants'), r.nums.participants], [t('Entries'), r.nums.entries], [t('Accepted'), r.nums.accepted], [t('Accepted words'), r.nums.words], [t('Reviews'), r.nums.reviews], [t('Reviewers'), r.nums.reviewers]]
    .forEach(([k, v]) => { lines.push('|-'); lines.push(`! ${k}`); lines.push(`| ${n(v)}`); });
  if (r.nums.stand != null) { lines.push('|-'); lines.push(`! ${t('Accepted articles still standing')}`); lines.push(`| ${r.nums.stand}%`); }
  lines.push('|}');
  if (r.winners.length) {
    lines.push('');
    lines.push(`=== ${t('Results')}${r.final ? '' : ` (${t('not final')})`} ===`);
    lines.push('{| class="wikitable sortable"');
    lines.push(`! # !! ${t('Participant')} !! ${t('Accepted')} !! ${t('Words')}`);
    r.winners.forEach((w) => { lines.push('|-'); lines.push(`| ${w.rank} || ${w.name ? `[[User:${w.name}|${w.name}]]` : '—'} || ${n(w.accepted)} || ${n(w.words)}`); });
    lines.push('|}');
  }
  if (r.wikis.length) {
    lines.push('');
    lines.push(`=== ${t('Wikis')} ===`);
    lines.push('{| class="wikitable sortable"');
    lines.push(`! ${t('Wiki')} !! ${t('Participants')} !! ${t('Entries')} !! ${t('Accepted')}`);
    r.wikis.forEach((w) => { lines.push('|-'); lines.push(`| ${w.wiki} || ${n(w.participants)} || ${n(w.entries)} || ${n(w.approved)}`); });
    lines.push('|}');
  }
  return lines.join('\n');
}

// GET <event>/report
async function report(req, res, next) {
  try {
    // Same rule as the statistics page.
    if (!req.settings.publicStatisticsEnabled && !req.permissions.has('viewStatistics')) return next();
    const r = await gather(req);
    res.render('pages/contest/report', {
      title: `${req.t('Report')} — ${req.contest.title}`,
      layout: false,
      r,
      wiki: wikitext(r, req),
      canPost: req.permissions.has('manageEvent'),
      hasToken: !!req.session.wikimediaToken,
      posted: req.query.posted || '',
    });
  } catch (err) {
    next(err);
  }
}

// POST <event>/report/wiki: an organizer puts the report on a wiki page they choose (with their own login).
async function postWiki(req, res, next) {
  try {
    if (!req.permissions.has('manageEvent')) { const e = new Error("You don't have permission to do that."); e.status = 403; return next(e); }
    const title = String(req.body.page || '').trim().slice(0, 250);
    if (!title || /[#<>[\]{}|]/.test(title)) { req.flash('danger', req.t('Write a page title.')); return res.redirect(`${req.base}/report`); }
    if (!req.session.wikimediaToken) { req.flash('danger', req.t('Log in with your Wikimedia account to send messages.')); return res.redirect(`${req.base}/report`); }
    const oauth = require('../services/wikimediaOAuthService');
    const wiki = req.wikiScope ? req.wikiScope.wiki : req.contest.primaryWiki;
    const r = await gather(req);
    const text = wikitext(r, req);
    const tok = await oauth.userApi(wiki, req.session.wikimediaToken, { action: 'query', meta: 'tokens', type: 'csrf' });
    const token = tok && tok.query && tok.query.tokens && tok.query.tokens.csrftoken;
    const out = await oauth.userApi(wiki, req.session.wikimediaToken, { action: 'edit', title, text, summary: `${req.contest.title}: ${req.t('Report')} (Zury)`, token }, { post: true });
    if (!out || !out.edit || out.edit.result !== 'Success') throw Object.assign(new Error((out && out.error && out.error.info) || 'Edit failed'), { status: 502 });
    await require('../services/auditService').record({ actorId: req.user.id, contestId: req.contest.id, action: 'report.posted', entityType: 'Contest', entityId: req.contest.id, details: { wiki, title } });
    req.flash('success', req.t('Report posted on the wiki.'));
    res.redirect(`${req.base}/report?posted=${encodeURIComponent(`${wiki}:${title}`)}`);
  } catch (err) {
    if (err.status === 502) { req.flash('danger', err.message); return res.redirect(`${req.base}/report`); }
    next(err);
  }
}

module.exports = { report, postWiki, gather, editionReport };
