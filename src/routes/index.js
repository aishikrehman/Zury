const express = require('express');
const homeController = require('../controllers/homeController');
const authController = require('../controllers/authController');

const router = express.Router();

// Meta-Wiki returns users to the registered callback (the site root) with these params.
// Search engines: what to skip, and every public event and series.
router.get('/robots.txt', (req, res) => {
  const origin = `${req.protocol}://${req.get('host')}`;
  res.type('text/plain').send(['User-agent: *', 'Disallow: /admin', 'Disallow: /api', 'Disallow: /user/settings', 'Disallow: /dashboard', 'Disallow: /review', 'Disallow: /login', 'Disallow: /*/export/', `Sitemap: ${origin}/sitemap.xml`, ''].join('\n'));
});

router.get('/sitemap.xml', async (req, res, next) => {
  try {
    const prisma = require('../config/prisma');
    const { eventPath } = require('../utils/format');
    const origin = `${req.protocol}://${req.get('host')}`;
    const [events, series] = await Promise.all([
      prisma.contest.findMany({ where: { deletedAt: null, visibility: 'public', status: { notIn: ['draft'] } }, select: { id: true, slug: true, path: true, updatedAt: true, series: { select: { slug: true } }, wikis: { where: { status: 'active' }, select: { code: true } } } }),
      prisma.eventSeries.findMany({ where: { deletedAt: null, visibility: 'public', status: { not: 'draft' } }, select: { slug: true, createdAt: true } }),
    ]);
    const url = (loc, at) => `<url><loc>${origin}${loc}</loc>${at ? `<lastmod>${new Date(at).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`;
    const urls = [url('/'), url('/events'), ...series.map((sr) => url(`/${sr.slug}`, sr.createdAt))];
    for (const e of events) {
      const base = eventPath(e);
      urls.push(url(base, e.updatedAt), url(`${base}/results`, e.updatedAt));
      if (e.wikis.length > 1) for (const w of e.wikis) urls.push(url(`${base}/${w.code}`, e.updatedAt));
    }
    res.type('application/xml').send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>`);
  } catch (err) {
    next(err);
  }
});

router.get('/', (req, res, next) => {
  if (req.query.oauth_verifier && req.query.oauth_token) return authController.callback(req, res, next);
  return homeController.index(req, res, next);
});
// The home page for people who are logged in (/ takes them to their dashboard).
router.get('/home', (req, res, next) => (req.user ? homeController.index(req, res, next, true) : res.redirect(301, '/')));
// One's deadlines as a calendar feed (signed address; calendar apps fetch it without a login).
router.get('/calendar/:token.ics', async (req, res, next) => {
  try {
    const ics = require('../services/icsService');
    const uid = ics.check(req.params.token);
    if (!uid) return res.status(404).type('text/plain').send('Not found');
    const user = await require('../config/prisma').user.findUnique({ where: { id: uid }, select: { preferredLanguage: true, status: true } });
    if (!user || user.status !== 'active') return res.status(404).type('text/plain').send('Not found');
    const t = require('../i18n').translator(user.preferredLanguage || 'en');
    res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, max-age=900', 'X-Robots-Tag': 'noindex' });
    res.send(await ics.feed(uid, { site: `${req.protocol}://${req.get('host')}`, t }));
  } catch (err) {
    next(err);
  }
});
// Anyone can check a certificate by its ID (the QR code on it leads here).
router.get('/verify', (req, res) => (req.query.id ? res.redirect('/verify/' + encodeURIComponent(String(req.query.id).trim())) : res.render('pages/verify', { title: req.t('Check a certificate'), result: null })));
router.get('/verify/:id', async (req, res, next) => {
  try {
    const result = await require('../services/certificateService').check(req.params.id);
    res.set('X-Robots-Tag', 'noindex');
    res.status(result.reason === 'invalid' ? 404 : 200).render('pages/verify', { title: req.t('Check a certificate'), result });
  } catch (err) { next(err); }
});
// There is no About page any more; old links go home.

module.exports = router;
