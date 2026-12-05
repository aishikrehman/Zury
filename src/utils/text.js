// Small helpers shared by the server code (one copy each).

// Text made safe inside HTML or XML (also inside attribute quotes).
const escapeHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The page number in the address (?page=3): a whole number, at least 1.
const pageParam = (req) => Math.min(1e6, Math.max(1, Number.parseInt(req.query.page, 10) || 1));

module.exports = { escapeHtml, pageParam };
