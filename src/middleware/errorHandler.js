const TITLES = { 400: 'Bad Request', 403: 'Access Denied', 404: 'Not Found' };

function notFound(req, res) {
  res.status(404).render('pages/404', { title: 'Page Not Found' });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  // The answer already went out (e.g. a session that failed to save after a redirect): nothing more to send.
  if (res.headersSent) return next(err);
  res.status(status).render('pages/error', {
    title: TITLES[status] || 'Something Went Wrong',
    message: status >= 500 ? 'An unexpected error occurred.' : err.message,
  });
}

module.exports = { notFound, errorHandler };
