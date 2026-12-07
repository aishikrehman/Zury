// The chat page (/inbox): always the whole window, search inside the open chat, mute a chat on
// this device, drafts and mutes marked in the list, and keys (Ctrl+K find, Alt+↑/↓ next chat, Esc back).
(function () {
  const root = document.querySelector('.z-msg2');
  if (!root) return;
  const store = {
    get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* full or blocked */ } },
  };
  const zt = (s, v) => (window.zt ? window.zt(s, v) : s.replace(/\{(\w+)\}/g, (m, k) => (v && k in v ? v[k] : m)));

  // Leaving: back to the page the chat was opened from (kept for this tab while moving between chats),
  // else the dashboard.
  const FROM = 'zury.chatFrom';
  try {
    const ref = document.referrer ? new URL(document.referrer) : null;
    if (ref && ref.origin === location.origin && !/^\/(inbox|notifications|chat)\b/.test(ref.pathname)) sessionStorage.setItem(FROM, ref.pathname + ref.search + ref.hash);
  } catch (e) { /* no referrer */ }
  const leave = () => {
    // Opened in its own tab (load.js): closing it shows the page it came from, as it was.
    const own = window.name === 'zury-chat' || !!window.opener;
    if (own) { try { window.close(); } catch (e) { /* not ours to close */ } }
    setTimeout(goBack, own ? 250 : 0);
  };
  const goBack = () => {
    let to = null; try { to = sessionStorage.getItem(FROM); sessionStorage.removeItem(FROM); } catch (e) { to = null; }
    location.href = to && to.startsWith('/') && !to.startsWith('//') ? to : (root.querySelector('[data-msg-leave]') || {}).href || '/';
  };

  // The filters (all, unread, people, events): the list changes in place.
  let filter = 'all';
  const applyFilter = () => {
    root.querySelectorAll('[data-msg-filter]').forEach((b) => b.classList.toggle('is-on', b.dataset.msgFilter === filter));
    root.querySelectorAll('.z-msg-row').forEach((row) => {
      // Old chats (events long over) only under Archive; the rest everywhere else.
      const old = row.hasAttribute('data-old');
      const keep = row.classList.contains('is-here') || (filter === 'archive' ? old : !old && (filter === 'all' || (filter === 'unread' ? row.hasAttribute('data-unread') : row.dataset.kind === filter)));
      row.classList.toggle('is-filtered', !keep);
    });
  };

  // Muted chats (this device): no toasts, a quiet mark in the list.
  const muted = () => store.get('zury.mute', []);
  const chatBox = root.querySelector('[data-chat]');
  const channel = chatBox && (chatBox.querySelector('input[name="c"]') || {}).value;
  const marks = () => {
    const m = muted();
    root.querySelectorAll('.z-msg-row[data-channels]').forEach((row) => {
      const chs = row.dataset.channels.split(' ');
      row.classList.toggle('is-muted', chs.some((c) => m.includes(c)));
      // A draft waiting in this chat: shown instead of the last message.
      const draft = chs.map((c) => localStorage.getItem('zury.draft.' + c)).find(Boolean);
      const prev = row.querySelector('.z-msg-prev');
      let d = row.querySelector('.z-msg-draft');
      if (draft && !row.classList.contains('is-here')) {
        if (!d) { d = document.createElement('span'); d.className = 'z-msg-prev z-msg-draft text-truncate'; prev.after(d); }
        d.innerHTML = '<b></b> ';
        d.firstChild.textContent = zt('Draft') + ':';
        d.append(draft.replace(/\s+/g, ' '));
        prev.hidden = true;
      } else if (d) { d.remove(); prev.hidden = false; }
    });
    const mb = root.querySelector('[data-msg-mute]');
    if (mb && channel) {
      const on = m.includes(channel);
      mb.querySelector('.ti').className = 'ti ti-' + (on ? 'bell-off' : 'bell');
      mb.title = mb.ariaLabel = on ? zt('Unmute') : zt('Mute on this device');
      mb.classList.toggle('is-on', on);
    }
  };
  marks();

  // Search inside the open chat: the messages that match stay, the count shows.
  const bar = root.querySelector('[data-msg-find-bar]');
  const findIn = (q) => {
    const list = chatBox && chatBox.querySelector('[data-chat-list]');
    if (!list) return;
    q = q.trim().toLowerCase();
    let n = 0;
    list.querySelectorAll('.z-chat-msg').forEach((m) => {
      const hit = !q || m.textContent.toLowerCase().includes(q);
      m.classList.toggle('is-miss', !hit);
      m.classList.toggle('is-hit', !!q && hit);
      if (q && hit) n++;
    });
    const out = bar.querySelector('[data-msg-find-n]');
    out.textContent = q ? zt('{n} found', { n: n.toLocaleString(document.documentElement.lang || undefined) }) : '';
    const first = list.querySelector('.z-chat-msg.is-hit');
    if (first) first.scrollIntoView({ block: 'center' });
  };
  const openFind = (on) => {
    if (!bar) return;
    bar.hidden = !on;
    const inp = bar.querySelector('input');
    if (on) inp.focus();
    else { inp.value = ''; findIn(''); }
  };

  applyFilter();
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-msg-leave], [data-msg-filter], [data-msg-mute], [data-msg-find], [data-msg-find-close]');
    if (!t) return;
    e.preventDefault();
    if (t.matches('[data-msg-leave]')) leave();
    else if (t.matches('[data-msg-filter]')) { filter = t.dataset.msgFilter; applyFilter(); }
    else if (t.matches('[data-msg-mute]')) {
      const m = muted();
      store.set('zury.mute', m.includes(channel) ? m.filter((c) => c !== channel) : [...m, channel]);
      marks();
    } else if (t.matches('[data-msg-find]')) openFind(bar.hidden);
    else openFind(false);
  });
  if (bar) bar.querySelector('input').addEventListener('input', (e) => findIn(e.target.value));
  // Drafts change as one types (chat.js keeps them): the list follows.
  document.addEventListener('zury:draft', marks);

  // Keys.
  document.addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName || '') || (e.target && e.target.isContentEditable);
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      const s = root.querySelector('[data-msg-search]');
      if (s) { s.focus(); s.select(); }
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && chatBox && bar) {
      e.preventDefault();
      openFind(true);
    } else if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const rows = [...root.querySelectorAll('.z-msg-row')].filter((r) => !r.hidden);
      if (!rows.length) return;
      e.preventDefault();
      const i = rows.findIndex((r) => r.classList.contains('is-here'));
      const next = rows[(i < 0 ? (e.key === 'ArrowDown' ? -1 : 0) : i) + (e.key === 'ArrowDown' ? 1 : -1)];
      if (next) next.click();
    } else if (e.key === 'Escape') {
      if (bar && !bar.hidden) { openFind(false); return; }
      if (typing) { e.target.blur(); return; }
      const back = root.querySelector('.z-msg-back');
      if (back && getComputedStyle(back).display !== 'none') back.click();
    }
  });
})();
