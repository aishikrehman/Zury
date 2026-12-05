// Import page (organizers): pick a source, see the preview, confirm.
const importService = require('../services/importService');
const { SubmissionError } = require('../services/submissionService');
const { WikiApiError } = require('../wiki/wikiApi');
const { FountainError } = require('../services/fountainService');

const SOURCES = ['wiki', 'text', 'fountain', 'category', 'montage'];
const isPhoto = (req) => ['photo', 'photowalk'].includes(req.contest.type);

function form(req) {
  const b = req.body || {};
  const source = SOURCES.includes(b.source) ? b.source : 'wiki';
  return { source, page: String(b.page || '').trim().slice(0, 300), text: String(b.text || '').slice(0, 200000), code: String(b.code || '').trim().slice(0, 300), wiki: String(b.wiki || '').trim(), category: String(b.category || '').trim().slice(0, 300), depth: String(Math.min(Math.max(Number.parseInt(b.depth, 10) || 0, 0), 3)), montage: String(b.montage || '').slice(0, 190000), montageKind: importService.MONTAGE_KINDS.includes(b.montageKind) ? b.montageKind : 'auto' };
}

function render(req, res, data = {}, status = 200) {
  const wikis = (req.eventWikis && req.eventWikis.length ? req.eventWikis.map((w) => w.wiki) : [req.contest.primaryWiki]).filter(Boolean);
  res.status(status).render('pages/contest/import', { title: `Import — ${req.contest.title}`, wikis, photos: isPhoto(req), f: { source: isPhoto(req) ? 'category' : 'wiki', page: '', text: '', code: '', wiki: wikis[0] || '', category: '', depth: '0', montage: '', montageKind: 'auto' }, preview: null, error: null, ...data });
}

async function rowsFor(req, f) {
  const wikis = (req.eventWikis && req.eventWikis.length ? req.eventWikis.map((w) => w.wiki) : [req.contest.primaryWiki]).filter(Boolean);
  const photos = isPhoto(req);
  if (f.source === 'wiki') {
    const wiki = wikis.includes(f.wiki) ? f.wiki : wikis[0];
    // Photo events read the files a page shows; the files themselves live on Commons.
    return (await importService.fromWikiPage(wiki, f.page, { files: photos })).map((r) => ({ ...r, wiki: photos ? 'commonswiki' : wiki }));
  }
  if (f.source === 'category') {
    if (!photos) throw new importService.ImportError('Categories can be imported only into photo events.');
    return importService.fromCategory(f.category, Number(f.depth) || 0);
  }
  // Photo events: a plain name in the list is a file on Commons.
  if (f.source === 'text') return importService.fromText(f.text).map((r) => (photos ? { ...r, article: /^[^:]{1,20}:/.test(r.article) || /^https?:/.test(r.article) ? r.article : 'File:' + r.article, wiki: 'commonswiki' } : r));
  if (f.source === 'montage') {
    if (!photos) throw new importService.ImportError('Montage files can be imported only into photo events.');
    return importService.fromMontage(f.montage, f.montageKind, Number(req.eventSettings && req.eventSettings.passScore) || 3);
  }
  return importService.fromFountain(f.code, wikis);
}

const known = (err) => err instanceof importService.ImportError || err instanceof SubmissionError || err instanceof WikiApiError || err instanceof FountainError;

async function page(req, res) {
  render(req, res);
}

async function preview(req, res, next) {
  const f = form(req);
  try {
    const result = await importService.check({ req, rows: await rowsFor(req, f) });
    render(req, res, { f, preview: result });
  } catch (err) {
    if (known(err)) return render(req, res, { f, error: err.message }, 422);
    next(err);
  }
}

async function commit(req, res, next) {
  const f = form(req);
  try {
    // Checked again on confirm: the sources may have changed since the preview.
    const result = await importService.check({ req, rows: await rowsFor(req, f) });
    if (!result.summary.ready) throw new importService.ImportError('None of these entries can be imported.');
    const done = await importService.commit({ req, preview: result, source: f.source });
    req.flash('success', req.t('{n} entries imported.', { n: done.created }) + (done.reviewed ? ' ' + req.t('{n} reviews brought in.', { n: done.reviewed }) : ''));
    res.redirect(`${req.base}/submissions`);
  } catch (err) {
    if (known(err)) return render(req, res, { f, error: err.message }, 422);
    next(err);
  }
}

module.exports = { page, preview, commit };
