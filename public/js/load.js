// Loads the heavier scripts only on pages that use them, in order.
(function () {
  const v = document.currentScript.dataset.v || '';
  const add = (src) => {
    const s = document.createElement('script');
    s.src = src + (v ? '?v=' + v : '');
    s.async = false;
    document.body.appendChild(s);
  };
  const has = (sel) => document.querySelector(sel);
  // Chat opens in its own tab (one tab for every chat), so the page one was on stays as it was;
  // on the chat page itself, moving between chats stays in that tab.
  const CHAT = /^\/inbox(\/|$)/;
  window.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || CHAT.test(location.pathname)) return;
    let u; try { u = new URL(a.href, location.href); } catch (err) { return; }
    if (u.origin !== location.origin || !CHAT.test(u.pathname)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    // A fresh tab every time: reusing one named tab left the click looking dead when that tab sat behind.
    const w = window.open(u.href, '_blank');
    if (w) w.focus(); else location.href = u.href;
  }, true);
  // A page with any of these is opened normally, never swapped in place: their scripts set up once, on load.
  window.zuryHeavy = '[data-picker], form[data-sub2], [data-chart], [data-wizard], form[data-event-form], [data-review-form], [data-notifications], [data-level-setting], [data-chat], .z-msg2, [data-lf], [data-logo-preview], [data-src-nums], [data-src-filter], [data-src-go], .z-trk-form.is-first, [data-impact-src], [data-reach-src], [data-reach-row], [data-reach-many], [data-cert-bulk], [data-track], [data-track-dash], [data-track-form], [data-track-cw], [data-copycheck], [data-copy-form], [data-copy-res], [data-map], [data-qlook], [data-qlook-item]';
  // Pickers: plain dropdowns and typed fields with suggestions (no extra library).
  add('/js/pwa.js');
  add('/js/place.js');
  if (has('[data-picker]')) add('/js/pickers.js');
  if (has('form[data-sub2]')) add('/js/submit.js');
  if (has('[data-chart]')) add('/js/charts.js');
  if (has('[data-wizard]')) add('/js/wizard.js');
  if (has('form[data-event-form]')) add('/js/eventForm.js');
  if (has('[data-review-form], [data-review-foot], .z-review-entry')) add('/js/review.js');
  if (has('[data-notifications]')) add('/js/notifications.js');
  if (has('[data-level-setting]')) add('/js/levelSettings.js');
  if (has('[data-chat]')) add('/js/chat.js');
  if (has('.z-msg2')) add('/js/inbox.js');
  if (has('[data-lf]')) add('/js/listfilter.js');
  if (has('[data-logo-preview]')) add('/js/logoPreview.js');
  if (has('[data-src-nums], [data-src-filter], [data-src-go], .z-trk-form.is-first')) add('/js/sources.js');
  if (has('[data-qlook]')) add('/js/quickLook.js');
  if (has('[data-impact-src]')) add('/js/impact.js');
  if (has('[data-reach-src], [data-reach-row], [data-reach-many]')) add('/js/reach.js');
  if (has('[data-cert-bulk]')) add('/js/certBulk.js');
  if (has('[data-track], [data-track-dash], [data-track-form], [data-track-cw]')) { add('/js/wikitext.js'); add('/js/track.js'); }
  if (has('[data-copycheck], [data-copy-form], [data-copy-res]')) add('/js/copycheck.js');
  if (has('body[data-news-check]')) add('/js/live.js');
})();
