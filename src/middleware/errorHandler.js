const TITLES = { 400: 'Bad Request', 403: 'Access Denied', 404: 'Not Found' };

function notFound(req, res) {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'Not Found' });
  res.status(404).render('pages/404', { title: 'Page Not Found' });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // A record gone meanwhile (deleted in another tab) is "not found"; a clash with an existing one, a conflict.
  const status = err.status || (err.code === 'P2025' ? 404 : err.code === 'P2002' ? 409 : 500);
  if (status >= 500) console.error(err);
  // The answer already went out (e.g. a session that failed to save after a redirect): nothing more to send.
  if (res.headersSent) return next(err);
  const message = status >= 500 ? 'An unexpected error occurred.' : err.code === 'P2025' ? 'Not Found' : err.code === 'P2002' ? 'This already exists.' : err.message;
  // The API and pages' own fetches get JSON, not a page.
  if (req.path.startsWith('/api/') || (req.xhr && req.accepts(['html', 'json']) === 'json')) return res.status(status).json({ error: req.t ? req.t(message) : message });
  res.status(status).render('pages/error', { title: TITLES[status] || (status === 409 ? 'Conflict' : 'Something Went Wrong'), message });
}

module.exports = { notFound, errorHandler };
