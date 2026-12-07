// Live chat: new messages arrive over a server-sent event stream (made into HTML on the server);
// sending posts the form in the background. Enter sends, Shift+Enter starts a new line.
function initChat(box) {
  if (box.dataset.ready) return;
  box.dataset.ready = '1';
  const list = box.querySelector('[data-chat-list]');
  const form = box.querySelector('[data-chat-form]');
  const bottom = () => { list.scrollTop = list.scrollHeight; };
  bottom();
  // Scrolled up: a button back to the newest, with how many came meanwhile.
  const jump = box.querySelector('[data-chat-jump]');
  let missed = 0;
  const away = () => list.scrollHeight - list.scrollTop - list.clientHeight > 200;
  const showJump = () => {
    if (!jump) return;
    if (!away()) missed = 0;
    jump.hidden = !away();
    jump.querySelector('[data-chat-jump-n]').textContent = missed ? missed.toLocaleString(document.documentElement.lang || undefined) : '';
  };
  list.addEventListener('scroll', showJump, { passive: true });
  if (jump) jump.addEventListener('click', () => { missed = 0; bottom(); showJump(); });
  const streamUrl = () => box.dataset.stream + (box.dataset.stream.includes('?') ? '&' : '?') + 'after=' + (box.dataset.last || 0);
  const onMessage = (e) => {
    if (Number(e.lastEventId) > Number(box.dataset.last || 0)) box.dataset.last = e.lastEventId;
    if (list.querySelector('[data-id="' + e.lastEventId + '"]')) return;
    const near = list.scrollHeight - list.scrollTop - list.clientHeight < 80;
    const empty = list.querySelector('[data-chat-empty]');
    if (empty) empty.remove();
    const last = [...list.querySelectorAll('.z-chat-msg')].pop();
    list.insertAdjacentHTML('beforeend', JSON.parse(e.data));
    const added = list.lastElementChild;
    if (last && added && last.dataset.user === added.dataset.user && added.dataset.at - last.dataset.at < 300000) added.classList.add('is-cont');
    if (near) bottom(); else { missed++; showJump(); }
  };
  const listen = (es) => {
    es.onmessage = onMessage;
    es.addEventListener('clear', () => { list.querySelectorAll('.z-chat-msg').forEach((el) => el.remove()); });
    es.addEventListener('hide', (e) => { const el = list.querySelector('[data-id="' + e.data + '"]'); if (el) el.remove(); });
    return es;
  };
  // Live: one line stays open. Not live: new messages are fetched only when asked (refresh, or after sending).
  const live = box.dataset.live !== '0';
  const pull = () => { const es = listen(new EventSource(streamUrl())); setTimeout(() => es.close(), 1500); };
  // Live: the line reopens itself if it closes; and every 30 s (and on coming back to the tab) any missed
  // messages are fetched, so nothing waits for a refresh.
  const open = () => {
    const es = listen(new EventSource(streamUrl()));
    es.addEventListener('error', () => { if (es.readyState === 2) { setTimeout(() => { if (box.isConnected) box._es = open(); }, 3000); } });
    return es;
  };
  if (live) {
    box._es = open();
    const sweep = () => { if (box.isConnected && !document.hidden) pull(); };
    // The chat page: a quick backstop (5 s); elsewhere 30 s is enough.
    box._sweep = setInterval(sweep, location.pathname.startsWith('/inbox') ? 5000 : 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) sweep(); });
  }
  const refresh = box.querySelector('[data-chat-refresh]');
  if (refresh) refresh.addEventListener('click', pull);
  list.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-chat-hide]');
    if (!f) return;
    e.preventDefault();
    fetch(f.action, { method: 'POST', body: new URLSearchParams(new FormData(f)), headers: { Accept: 'application/json' } })
      .then(() => { const el = f.closest('.z-chat-msg'); if (el) el.remove(); });
  });
  if (!form) return;
  const text = form.querySelector('textarea');
  const sendBtn = form.querySelector('.z-chat-send');
  const count = form.querySelector('[data-chat-count]');
  const linkNote = form.querySelector('[data-chat-linknote]');
  const grow = () => {
    text.style.height = 'auto'; text.style.height = Math.min(text.scrollHeight, 160) + 'px';
    const n = text.value.length; const max = Number(text.maxLength) || 1000;
    if (sendBtn) sendBtn.disabled = !text.value.trim();
    if (count) { count.textContent = n > max * 0.8 ? (max - n).toLocaleString(document.documentElement.lang || undefined) : ''; count.classList.toggle('is-low', n > max * 0.95); }
    if (linkNote) linkNote.hidden = !/(https?:\/\/|www\.)\S/i.test(text.value);
  };
  text.addEventListener('input', grow);
  // A draft per chat, kept on this device until it is sent.
  const ch = (form.querySelector('input[name="c"]') || {}).value || location.pathname;
  const key = 'zury.draft.' + ch;
  const keep = () => { try { if (text.value.trim()) localStorage.setItem(key, text.value); else localStorage.removeItem(key); } catch (e) { /* blocked */ } document.dispatchEvent(new CustomEvent('zury:draft')); };
  try { const d = localStorage.getItem(key); if (d && !text.value) { text.value = d; grow(); } } catch (e) { /* blocked */ }
  text.addEventListener('input', keep);
  // @names: typing @ lists people to name: this chat's own writers first (newest first), then Zury
  // accounts starting with what is typed. Arrows and Enter (or Tab) pick; the name goes in with _ for spaces.
  const ml = document.createElement('div');
  ml.className = 'z-mention-list list-group'; ml.hidden = true; ml.setAttribute('role', 'listbox');
  form.appendChild(ml);
  let mAct = -1, mWho = null, mN = 0, mT;
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const writers = () => { const seen = new Set(); return [...list.querySelectorAll('.z-chat-msg:not(.is-mine) .z-chat-meta > a')].reverse().map((a) => a.textContent.trim()).filter((n) => n && !seen.has(n) && seen.add(n)); };
  const mHide = () => { ml.hidden = true; mAct = -1; mWho = null; };
  const mWord = () => { const upto = text.value.slice(0, text.selectionStart); const x = /(^|[\s(])@([^\s@,:;!?<>&"']{0,85})$/.exec(upto); return x ? { q: x[2], at: upto.length - x[2].length - 1 } : null; };
  const mShow = () => {
    clearTimeout(mT);
    const w = mWord();
    if (!w) return mHide();
    mWho = w;
    mT = setTimeout(async () => {
      const my = ++mN;
      const q = w.q.replace(/_/g, ' ').toLowerCase();
      let names = writers().filter((n) => n.toLowerCase().startsWith(q));
      if (q && names.length < 8) {
        const r = await fetch('/inbox/people.json?q=' + encodeURIComponent(w.q.replace(/_/g, ' ')), { headers: { Accept: 'application/json' } }).then((x) => (x.ok ? x.json() : {})).catch(() => ({}));
        names = [...new Set([...names, ...(r.people || [])])];
      }
      if (my !== mN || !mWho) return;
      names = names.slice(0, 8);
      ml.innerHTML = names.map((n) => '<button type="button" class="list-group-item list-group-item-action" role="option" data-name="' + esc(n) + '"><i class="ti ti-at"></i><span class="text-truncate">' + esc(n) + '</span></button>').join('');
      ml.hidden = !names.length; mAct = names.length ? 0 : -1;
      if (names.length) ml.firstElementChild.classList.add('active');
    }, w.q ? 150 : 0);
  };
  const mPick = (name) => {
    if (!mWho) return;
    const tag = '@' + name.replace(/ /g, '_') + ' ';
    const before = text.value.slice(0, mWho.at); const after = text.value.slice(text.selectionStart);
    text.value = before + tag + after;
    const pos = before.length + tag.length; text.setSelectionRange(pos, pos);
    mHide(); grow(); keep(); text.focus();
  };
  text.addEventListener('input', mShow);
  text.addEventListener('click', mShow);
  text.addEventListener('blur', () => setTimeout(mHide, 120));
  ml.addEventListener('mousedown', (e) => { const b = e.target.closest('[data-name]'); if (b) { e.preventDefault(); mPick(b.dataset.name); } });
  text.addEventListener('keydown', (e) => {
    if (ml.hidden) return;
    const els = [...ml.children];
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); mAct = (mAct + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length; els.forEach((x, i) => x.classList.toggle('active', i === mAct)); }
    else if ((e.key === 'Enter' || e.key === 'Tab') && mAct >= 0 && !e.isComposing) { e.preventDefault(); e.stopImmediatePropagation(); mPick(els[mAct].dataset.name); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); mHide(); }
  });
  // Enter sends, but not while a keyboard (Bangla phonetic, IME) is still composing a word: that Enter picks the word.
  let composing = false;
  text.addEventListener('compositionstart', () => { composing = true; });
  text.addEventListener('compositionend', () => { setTimeout(() => { composing = false; }, 0); });
  text.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !composing && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); form.requestSubmit(); } });
  let sending = false;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const sent = text.value;
    if (!sent.trim() || sending) return;
    sending = true;
    const body = new URLSearchParams(new FormData(form));
    // The box empties only once the message is in; anything typed meanwhile stays.
    const done = () => { if (text.value.startsWith(sent)) text.value = text.value.slice(sent.length).replace(/^\n+/, ''); grow(); keep(); };
    fetch(form.action, { method: 'POST', body, headers: { Accept: 'application/json' } })
      .then((r) => r.json())
      .then((r) => { if (r.error) (window.zDialog ? zDialog.alert : alert)(r.error); else { done(); if (!live) pull(); } })
      .catch(() => { /* the text stays in the box; Enter tries again */ })
      .finally(() => { sending = false; text.focus(); });
  });
}
window.zuryChat = { init: initChat };
document.querySelectorAll('[data-chat]').forEach(initChat);


