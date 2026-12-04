// zt('Step {n} of {total}', { n: 2, total: 5 }): text for the browser scripts in
// the page's language, from the dictionary the server put in #zury-i18n.
(function () {
  let dict = {};
  try {
    dict = JSON.parse(document.getElementById('zury-i18n')?.textContent || '{}');
  } catch {
    dict = {};
  }
  const locale = document.documentElement.dataset.locale || document.documentElement.lang || 'en-GB';
  const number = new Intl.NumberFormat(locale);
  window.zuryLocale = locale;
  // Text made safe to put inside HTML (one helper for every script).
  window.zEsc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  window.zt = (text, values) =>
    (dict[text] || text).replace(/\{(\w+)\}/g, (m, key) => {
      if (!values || !(key in values)) return m;
      return typeof values[key] === 'number' ? number.format(values[key]) : String(values[key]);
    });
})();
