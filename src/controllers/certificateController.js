// Recognition: one's own certificates (participant, reviewer, organizer, sessions), the certificate
// and wiki-medal designs an event, an edition or a series keeps, publishing certificates and
// posting the medals.
const prisma = require('../config/prisma');
const cert = require('../services/certificateService');
const scopeRoles = require('../services/scopeRoleService');

const KIND_OF = { reviewer: 'j', organizer: 'o', sessions: 's' };
const AS_OF = { j: 'reviewer', o: 'organizer', s: 'sessions' };
const forbidden = (next) => {
  const err = new Error("You don't have permission to do that.");
  err.status = 403;
  return next(err);
};

function notYet(req, res, kind) {
  req.flash('warning', req.settings && req.settings.certificatesAt ? req.t('You have no certificate in this event.') : req.t('The organizers have not published the certificates yet.'));
  return res.redirect(kind === 's' ? `${req.base}/sessions` : req.base || '/');
}

// A certificate opens only for its owner, superusers and Zury administrators (they add ?user=Name).
const staff = (req) => ((req.subject && req.subject.user && req.subject.user.globalRoles) || []).some((r) => ['superuser', 'platform-admin'].includes(r.role));
async function whose(req) {
  const name = String(req.query.user || '').trim();
  if (!name || name === req.user.username) return req.user;
  if (!staff(req)) return null;
  return prisma.user.findUnique({ where: { username: name }, select: { id: true, username: true } });
}
const query = (kind, person, req) => {
  const q = new URLSearchParams();
  if (AS_OF[kind]) q.set('as', AS_OF[kind]);
  if (person.id !== req.user.id) q.set('user', person.username);
  const s = q.toString();
  return s ? `?${s}` : '';
};

// GET <event>/certificate (?as=reviewer|organizer, ?user= for staff) and <event>/sessions/certificate.
async function show(req, res, next, forced) {
  try {
    const kind = forced || KIND_OF[req.query.as] || 'p';
    const person = await whose(req);
    if (person === null) return forbidden(next);
    if (!person) return next();
    const r = await cert.issued(req.contest.id, person.id, kind);
    if (!r) return notYet(req, res, kind);
    const certId = cert.idFor(kind, req.contest.id, person.id);
    const verify = cert.verifyUrl(req, certId);
    const others = (await prisma.certificateIssue.findMany({ where: { contestId: req.contest.id, userId: person.id, kind: { not: kind } }, select: { kind: true } })).map((x) => x.kind);
    res.render('pages/contest/certificate', {
      title: `Certificate — ${req.contest.title}`,
      layout: false,
      person,
      forUser: person.id !== req.user.id ? person.username : '',
      kind,
      facts: r.facts,
      issuedAt: r.issuedAt,
      attended: r.facts.sessions || null,
      progress: kind === 'p' ? { accepted: r.facts.accepted, words: r.facts.words, rank: r.facts.rank } : null,
      certId,
      verify,
      qr: await cert.qrSvg(verify),
      src: `${req.base}/certificate.svg${query(kind, person, req)}`,
      others,
    });
  } catch (err) {
    next(err);
  }
}

// A design as an SVG file, served so that nothing in it can run.
function sendSvg(res, svg, filename, download) {
  res.set({
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; sandbox",
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  if (download) res.attachment(filename);
  res.send(svg);
}

// GET <event>/certificate.svg (?as=…, ?download=1)
async function svg(req, res, next) {
  try {
    const kind = KIND_OF[req.query.as] || 'p';
    const person = await whose(req);
    if (person === null) return res.status(403).end();
    if (!person) return res.status(404).end();
    const r = await cert.issued(req.contest.id, person.id, kind);
    if (!r) return res.status(404).end();
    const design = await cert.designFor(r);
    const certId = cert.idFor(kind, req.contest.id, person.id);
    const vals = cert.values(r, { id: certId, url: cert.verifyUrl(req, certId), t: req.t });
    const out = await cert.render(design ? design.body : cert.defaultSvg(r, vals, req.t), vals);
    sendSvg(res, out, `certificate-${certId}.svg`, req.query.download === '1');
  } catch (err) {
    next(err);
  }
}

// ── Designs for an event, an edition or a series ────────────────────────────

// Which thing the page is for, its address and whether this person may change its designs.
async function scope(req) {
  if (req.contest) {
    return { level: 'event', levelId: req.contest.id, title: req.contest.title, base: `${req.base}/certificates`, back: `${req.base}/config#step-prizes`, allowed: req.permissions.has('manageEvent') };
  }
  const sr = await prisma.eventSeries.findFirst({ where: { slug: req.params.series, deletedAt: null } });
  if (!sr) return null;
  if (req.params.edition) {
    const edition = await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: req.params.edition, deletedAt: null } });
    if (!edition) return null;
    return { level: 'edition', levelId: edition.id, title: edition.title, base: `/series/${sr.slug}/${edition.slug}/certificates`, back: `/series/${sr.slug}/${edition.slug}/settings`, allowed: await scopeRoles.canRunEdition(req, edition) };
  }
  return { level: 'series', levelId: sr.id, title: sr.title, base: `/series/${sr.slug}/certificates`, back: `/${sr.slug}/settings`, allowed: await scopeRoles.canRunSeries(req, sr.id) };
}

// The levels above this one, with how many designs each keeps (an event falls back to them).
async function inherited(sc) {
  if (sc.level === 'series') return [];
  const out = [];
  if (sc.level === 'event') {
    const c = await prisma.contest.findUnique({ where: { id: sc.levelId }, select: { editionId: true, seriesId: true, editionOf: { select: { seriesId: true, title: true } }, series: { select: { title: true } } } });
    if (c.editionId) out.push({ level: 'edition', levelId: c.editionId, title: c.editionOf.title });
    const sid = c.seriesId || (c.editionOf && c.editionOf.seriesId);
    if (sid) out.push({ level: 'series', levelId: sid, title: c.series ? c.series.title : (await prisma.eventSeries.findUnique({ where: { id: sid }, select: { title: true } })).title });
  } else {
    const e = await prisma.edition.findUnique({ where: { id: sc.levelId }, select: { seriesId: true, series: { select: { title: true } } } });
    out.push({ level: 'series', levelId: e.seriesId, title: e.series.title });
  }
  for (const o of out) o.count = await prisma.certificateTemplate.count({ where: { level: o.level, levelId: o.levelId } });
  return out;
}

async function page(req, res, next) {
  try {
    const sc = await scope(req);
    if (!sc) return next();
    if (!sc.allowed) return forbidden(next);
    const [templates, above] = await Promise.all([cert.list(sc.level, sc.levelId), inherited(sc)]);
    let status = null;
    if (sc.level === 'event') {
      const contest = await cert.loadContest(sc.levelId);
      const [now, given, medals, medalFails] = await Promise.all([
        cert.holders(contest),
        prisma.certificateIssue.groupBy({ by: ['kind'], where: { contestId: sc.levelId }, _count: { _all: true } }),
        prisma.certificateIssue.count({ where: { contestId: sc.levelId, medalAt: { not: null } } }),
        prisma.certificateIssue.findMany({ where: { contestId: sc.levelId, medalAt: null, medalError: { not: '' } }, select: { medalError: true, user: { select: { username: true } } }, take: 20 }),
      ]);
      const by = (k) => (given.find((g) => g.kind === k) || { _count: { _all: 0 } })._count._all;
      const have = await prisma.certificateIssue.findMany({ where: { contestId: sc.levelId }, select: { userId: true, kind: true } });
      const haveSet = new Set(have.map((h) => h.userId + ':' + h.kind));
      status = {
        publishedAt: contest.settings && contest.settings.certificatesAt,
        given: { p: by('p'), j: by('j'), o: by('o'), s: by('s'), all: have.length },
        waiting: now.filter((h) => !haveSet.has(h.user.id + ':' + h.kind)).length,
        qualify: { p: now.filter((h) => h.kind === 'p').length, j: now.filter((h) => h.kind === 'j').length, o: now.filter((h) => h.kind === 'o').length, s: now.filter((h) => h.kind === 's').length },
        medals,
        medalFails,
        certificateMin: contest.settings ? contest.settings.certificateMin : 1,
        canPost: !!req.session.wikimediaToken,
      };
    }
    res.render('pages/certificates', { title: req.t('Recognition'), sc, templates, above, status, placeholders: cert.PLACEHOLDERS, audiences: cert.AUDIENCES, methods: require('../services/messageService').METHODS });
  } catch (err) {
    next(err);
  }
}

const int = (v, min, max, dflt) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : dflt;
};

function fields(body) {
  const audience = cert.AUDIENCES.includes(body.audience) ? body.audience : 'participant';
  return {
    name: String(body.name || '').trim().slice(0, 200) || 'Certificate',
    audience,
    minAccepted: ['participant', 'winner'].includes(audience) ? int(body.minAccepted, 0, 100000, 0) : 0,
    maxRank: audience === 'winner' ? int(body.maxRank, 1, 1000, 3) : 0,
    minReviews: audience === 'reviewer' ? int(body.minReviews, 1, 100000, 1) : 1,
    sort: int(body.sort, -1000, 1000, 0),
  };
}

// POST …/certificates (add), …/certificates/:id/update, …/certificates/:id/delete
async function save(req, res, next) {
  try {
    const sc = await scope(req);
    if (!sc) return next();
    if (!sc.allowed) return forbidden(next);
    const audit = require('../services/auditService');
    const contestId = sc.level === 'event' ? sc.levelId : null;
    const id = req.params.templateId ? Number(req.params.templateId) : null;
    const existing = id ? await prisma.certificateTemplate.findFirst({ where: { id, level: sc.level, levelId: sc.levelId } }) : null;
    if (id && !existing) return next();
    if (req.params.action === 'delete') {
      await prisma.certificateTemplate.delete({ where: { id } });
      await audit.record({ actorId: req.user.id, contestId, action: 'recognition.design.removed', entityType: 'CertificateTemplate', entityId: id, details: { level: sc.level, levelId: sc.levelId, name: existing.name, type: existing.type } });
      req.flash('success', req.t('Design removed.'));
      return res.redirect(sc.base);
    }
    const type = existing ? existing.type : cert.TYPES.includes(req.body.type) ? req.body.type : 'certificate';
    const data = fields(req.body);
    const raw = String(req.body.body || '').trim();
    if (raw) {
      try {
        data.body = type === 'medal' ? cert.cleanWiki(raw) : cert.sanitize(raw);
      } catch (e) {
        req.flash('danger', req.t(e.message));
        return res.redirect(sc.base);
      }
    } else if (!existing) {
      req.flash('danger', req.t(type === 'medal' ? 'Write the medal text.' : 'Choose an SVG file.'));
      return res.redirect(sc.base);
    }
    let saved;
    if (existing) saved = await prisma.certificateTemplate.update({ where: { id }, data });
    else saved = await prisma.certificateTemplate.create({ data: { ...data, type, level: sc.level, levelId: sc.levelId, createdById: req.user.id } });
    await audit.record({ actorId: req.user.id, contestId, action: existing ? 'recognition.design.updated' : 'recognition.design.added', entityType: 'CertificateTemplate', entityId: saved.id, details: { level: sc.level, levelId: sc.levelId, name: data.name, type, audience: data.audience } });
    req.flash('success', req.t(existing ? 'Design saved.' : 'Design added.'));
    res.redirect(sc.base);
  } catch (err) {
    next(err);
  }
}

// GET …/certificates/:id/preview(.svg|.txt): the design with sample details (the viewer's own name).
async function preview(req, res, next) {
  try {
    const sc = await scope(req);
    if (!sc) return next();
    if (!sc.allowed) return forbidden(next);
    const t = await prisma.certificateTemplate.findFirst({ where: { id: Number(req.params.templateId), level: sc.level, levelId: sc.levelId } });
    if (!t) return next();
    // An event's own details; for an edition or a series, its latest event's.
    let contestId = sc.level === 'event' ? sc.levelId : null;
    if (!contestId) {
      const where = sc.level === 'edition' ? { editionId: sc.levelId, deletedAt: null } : { deletedAt: null, OR: [{ seriesId: sc.levelId }, { editionOf: { seriesId: sc.levelId } }] };
      const latest = await prisma.contest.findFirst({ where, orderBy: { startDate: 'desc' }, select: { id: true } });
      contestId = latest ? latest.id : null;
    }
    const contest = contestId ? await cert.loadContest(contestId) : { id: 0, title: sc.title, language: req.lang, timezone: 'UTC', startDate: new Date(), endDate: new Date() };
    const r = cert.sample(contest, req.user, t.audience);
    const id = cert.idFor(r.letter, contest.id || 1, req.user.id);
    const vals = cert.values(r, { id, url: cert.verifyUrl(req, id), t: req.t });
    if (t.type === 'medal') {
      res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      return res.send(cert.renderWiki(t.body, vals));
    }
    sendSvg(res, await cert.render(t.body, vals, { keepUnknown: true }), `preview-${t.id}.svg`, req.query.download === '1');
  } catch (err) {
    next(err);
  }
}

// POST <event>/certificates/publish: give out certificates to everyone who qualifies now; they get a
// bell, and an email or a talk-page message too if the organizer chose one.
async function publish(req, res, next) {
  try {
    if (!req.permissions.has('manageEvent')) return forbidden(next);
    const contest = await cert.loadContest(req.contest.id);
    const fresh = await cert.publish({ contest, actor: req.user });
    const ids = [...new Set(fresh.map((h) => h.user.id))];
    let msg = req.t('Certificates published: {n} new.', { n: fresh.length });
    if (ids.length) {
      await require('../services/notificationService').notify(ids, { kind: 'certificate.ready', message: '{event}: your certificate is ready', params: { event: contest.title }, link: `${contest.path || '/contest/' + contest.id}/certificate`, contestId: contest.id });
      const method = ['email', 'talk'].includes(req.body.method) ? req.body.method : null;
      if (method) {
        const messages = require('../services/messageService');
        const people = [...new Map(fresh.map((h) => [h.user.id, { ...h.user, wiki: contest.primaryWiki }])).values()];
        const link = `${cert.origin(req)}${contest.path || '/contest/' + contest.id}/certificate`;
        try {
          const out = await messages.send({ actor: req.user, accessToken: req.session.wikimediaToken, contest, method, subject: req.t('Your certificate for {event}', { event: contest.title }), body: `${req.t('Your certificate is ready.')}\n${link}`, people, fallbackWiki: contest.primaryWiki });
          msg += ' ' + req.t('Sent to {n}.', { n: out.sent }) + (out.failed.length ? ' ' + req.t('Not sent: {names}', { names: out.failed.map((f) => f.username).join(', ') }) : '');
        } catch (e) {
          if (!(e instanceof messages.MessageError)) throw e;
          msg += ' ' + req.t(e.message);
        }
      }
    }
    req.flash('success', msg);
    res.redirect(`${req.base}/certificates`);
  } catch (err) {
    next(err);
  }
}

// POST <event>/certificates/medals: post the wiki medal on the talk page of each certificate holder
// who hasn't had it yet (100 at a time, with the organizer's login).
async function medals(req, res, next) {
  try {
    if (!req.permissions.has('manageEvent')) return forbidden(next);
    if (!req.session.wikimediaToken) {
      req.flash('danger', req.t('Log in with your Wikimedia account to send messages.'));
      return res.redirect(`${req.base}/certificates`);
    }
    const contest = await cert.loadContest(req.contest.id);
    const out = await cert.sendMedals({ contest, actor: req.user, accessToken: req.session.wikimediaToken, site: cert.origin(req), t: req.t });
    const parts = [req.t('Medals posted: {n}.', { n: out.sent })];
    if (out.failed.length) parts.push(req.t('Not sent: {names}', { names: out.failed.map((f) => f.username).join(', ') }));
    if (out.none) parts.push(req.t('No medal design fits {n}.', { n: out.none }));
    if (out.left - out.none - out.failed.length > 0) parts.push(req.t('{n} left: send again.', { n: out.left - out.none - out.failed.length }));
    req.flash(out.failed.length ? 'warning' : 'success', parts.join(' '));
    res.redirect(`${req.base}/certificates`);
  } catch (err) {
    next(err);
  }
}

// ── Certificate tool (beta): make a design for any event, edition or series one runs ──

// Every place this person may give designs to, with the address its designs are saved at.
async function places(req) {
  const { eventPath } = require('../utils/format');
  const any = req.permissions.has('manageAnyEvent');
  const own = any ? null : (await prisma.contestMembership.findMany({ where: { userId: req.user.id, role: 'organizer', status: 'active' }, select: { contestId: true } })).map((m) => m.contestId);
  const events = await prisma.contest.findMany({
    where: { deletedAt: null, ...(own ? { id: { in: own } } : {}) },
    select: { id: true, title: true, path: true },
    orderBy: { startDate: 'desc' },
    take: 300,
  });
  const out = events.map((c) => ({ value: `event:${c.id}`, group: 'event', level: 'event', levelId: c.id, label: c.title, base: `${eventPath(c)}/certificates` }));
  const levels = await scopeRoles.placesFor(req);
  const sIds = levels.filter((l) => l.seriesId).map((l) => l.seriesId);
  const eIds = levels.filter((l) => l.editionId).map((l) => l.editionId);
  const [series, editions] = await Promise.all([
    prisma.eventSeries.findMany({ where: { id: { in: sIds } }, select: { id: true, slug: true, title: true } }),
    prisma.edition.findMany({ where: { id: { in: eIds } }, select: { id: true, slug: true, title: true, series: { select: { slug: true } } } }),
  ]);
  for (const s of series) out.push({ value: `series:${s.id}`, group: 'series', level: 'series', levelId: s.id, label: s.title, base: `/series/${s.slug}/certificates` });
  for (const e of editions) out.push({ value: `edition:${e.id}`, group: 'edition', level: 'edition', levelId: e.id, label: e.title, base: `/series/${e.series.slug}/${e.slug}/certificates` });
  const counts = out.length ? await prisma.certificateTemplate.groupBy({ by: ['level', 'levelId', 'type'], where: { OR: out.map((p) => ({ level: p.level, levelId: p.levelId })) }, _count: { _all: true } }) : [];
  for (const p of out) {
    const n = (type) => (counts.find((c) => c.level === p.level && c.levelId === p.levelId && c.type === type) || { _count: { _all: 0 } })._count._all;
    p.certificates = n('certificate');
    p.medals = n('medal');
  }
  return out;
}

// GET /tools/certificates
async function tool(req, res, next) {
  try {
    const list = await places(req);
    const pick = list.find((p) => p.value === req.query.for) || null;
    res.render('pages/certificateTool', { title: req.t('Certificate tool'), places: list, pick, placeholders: cert.PLACEHOLDERS, groups: cert.PLACEHOLDER_GROUPS, filters: cert.FILTERS, audiences: cert.AUDIENCES });
  } catch (err) {
    next(err);
  }
}

// POST /tools/certificates/preview: an unsaved design drawn with sample details (the viewer's name).
async function toolPreview(req, res, next) {
  try {
    const type = req.body.type === 'medal' ? 'medal' : 'certificate';
    const audience = cert.AUDIENCES.includes(req.body.audience) ? req.body.audience : 'participant';
    const raw = String(req.body.body || '').trim();
    const [level, levelId] = String(req.body.for || '').split(':');
    let contest = null;
    const id = Number(levelId) || 0;
    if (level === 'event' && id) contest = await cert.loadContest(id);
    else if ((level === 'edition' || level === 'series') && id) {
      const where = level === 'edition' ? { editionId: id, deletedAt: null } : { deletedAt: null, OR: [{ seriesId: id }, { editionOf: { seriesId: id } }] };
      const latest = await prisma.contest.findFirst({ where, orderBy: { startDate: 'desc' }, select: { id: true } });
      if (latest) contest = await cert.loadContest(latest.id);
    }
    if (contest && !req.permissions.has('manageAnyEvent') && !(await prisma.contestMembership.findFirst({ where: { userId: req.user.id, contestId: contest.id, role: 'organizer', status: 'active' }, select: { id: true } }))) contest = null;
    if (!contest) contest = { id: 0, title: req.t('Example event'), language: req.lang, timezone: 'UTC', startDate: new Date(), endDate: new Date() };
    const r = cert.sample(contest, req.user, audience);
    const certId = cert.idFor(r.letter, contest.id || 1, req.user.id);
    const vals = cert.values(r, { id: certId, url: cert.verifyUrl(req, certId), t: req.t });
    if (type === 'medal') {
      res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      return res.send(raw ? cert.renderWiki(cert.cleanWiki(raw), vals) : '');
    }
    let body;
    try {
      body = raw ? cert.sanitize(raw) : null;
    } catch (e) {
      return res.status(422).type('text/plain').send(req.t(e.message));
    }
    sendSvg(res, await cert.render(body || cert.defaultSvg(r, vals, req.t), vals, { keepUnknown: true }), 'preview.svg', false);
  } catch (err) {
    next(err);
  }
}

// Every certificate given out in an event, for the organizers to download together (the page's
// script fetches the list, then each SVG, and makes one PDF or a zip of PDFs, SVGs or PNGs).
// GET <event>/certificates/issued (list) and <event>/certificates/issued/<id>.svg
async function issuedList(req, res, next) {
  try {
    const rows = await prisma.certificateIssue.findMany({ where: { contestId: req.contest.id }, select: { id: true, kind: true, user: { select: { username: true } } }, orderBy: [{ kind: 'asc' }, { id: 'asc' }] });
    res.set('Cache-Control', 'no-store').json(rows.map((r) => ({ id: r.id, kind: cert.KINDS[r.kind] || r.kind, name: r.user.username, file: `${cert.KINDS[r.kind] || r.kind}-${r.user.username}`.replace(/[^\p{L}\p{M}\p{N}]+/gu, '-') })));
  } catch (err) { next(err); }
}
async function issuedSvg(req, res, next) {
  try {
    const row = await prisma.certificateIssue.findFirst({ where: { id: Number(req.params.issueId), contestId: req.contest.id }, select: { userId: true, kind: true } });
    if (!row) return res.status(404).end();
    const r = await cert.issued(req.contest.id, row.userId, row.kind);
    if (!r) return res.status(404).end();
    const design = await cert.designFor(r);
    const certId = cert.idFor(row.kind, req.contest.id, row.userId);
    const vals = cert.values(r, { id: certId, url: cert.verifyUrl(req, certId), t: req.t });
    sendSvg(res, await cert.render(design ? design.body : cert.defaultSvg(r, vals, req.t), vals), `certificate-${certId}.svg`, false);
  } catch (err) { next(err); }
}

module.exports = { show, svg, page, save, preview, publish, medals, tool, toolPreview, issuedList, issuedSvg };
