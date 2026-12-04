// Chat pages: /chat (everyone, and two-person conversations) and <event>/chat (the event's room,
// and its reviewers' room). Pages are made on the server; new messages arrive as server-sent events.
const prisma = require('../config/prisma');
const chat = require('../services/chatService');

// Only superusers clear a whole chat (or all chats).
const isSuperuser = (req) => ((req.subject && req.subject.user && req.subject.user.globalRoles) || []).some((r) => r.role === 'superuser');
const forbidden = (next) => { const e = new Error("You don't have permission to do that."); e.status = 403; next(e); };
// Deleting is for superusers only.
const moderatorOf = (req) => isSuperuser(req);

// The event rooms this person may use, as the event's settings allow.
function eventRooms(req) {
  const staff = req.permissions.has('reviewAppeal') || req.permissions.has('manageAppeals') || req.permissions.has('manageEvent') || (req.scope.eventRoles || []).includes('jury');
  const x = require('../services/extrasService').read(req.eventSettings || req.settings);
  // An archived (or deleted) event has no chat any more.
  if (req.contest.status === 'archived' || req.contest.deletedAt) return { event: null, jury: null };
  // Nor one linked to Feather or Fountain: it is run there. Unlinked, the chat comes back.
  if (req.linkedFrom) return { event: null, jury: null };
  // Only the event's own people (participants, reviewers, organizers) see and write in its chat.
  const member = (req.scope.eventRoles || []).length > 0 || staff || isSuperuser(req);
  if (!member) return { event: null, jury: null };
  const f = require('../services/featureService').now();
  return { event: f.chat && x.chat ? `e${req.contest.id}` : null, jury: f.juryChat && staff && x.juryChat ? `j${req.contest.id}` : null };
}

// A chat's addresses: an event's rooms live under the event; series and edition rooms under /chat.
function chatUrls(channel, path) {
  if (/^[ej]\d+$/.test(channel)) {
    const q = channel[0] === 'j' ? '?room=jury' : '';
    return { send: `${path}/chat/send${q}`, stream: `${path}/chat/stream${q}`, hide: (id) => `${path}/chat/${id}/hide${q}`, clear: `${path}/chat/clear${q}`, download: `${path}/chat/download${q}` };
  }
  return { send: `/chat/send?c=${channel}`, stream: `/chat/stream?c=${channel}`, hide: (id) => `/chat/${id}/hide?c=${channel}`, clear: `/chat/clear?c=${channel}`, download: `/chat/download?c=${channel}` };
}
const hideUrlFor = (req, channel) => chatUrls(channel, req.base).hide;
// The event roles (organizer, jury) of these people, for the badges beside their names.
async function rolesOf(contestId, userIds) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!contestId || !ids.length) return {};
  const ms = await prisma.contestMembership.findMany({ where: { contestId, userId: { in: ids }, role: { in: ['organizer', 'jury'] }, status: 'active' }, select: { userId: true, role: true } });
  const out = {};
  for (const m of ms) { out[m.userId] = out[m.userId] || []; if (!out[m.userId].includes(m.role)) out[m.userId].push(m.role); }
  for (const k of Object.keys(out)) out[k].sort((a, b) => (a === 'organizer' ? -1 : 1) - (b === 'organizer' ? -1 : 1));
  return out;
}

// One message as HTML, for the page or the live stream.
function renderer(req, res, kind, channel) {
  return async (m) => {
    const roleOf = /^[ej]\d+$/.test(channel) && req.contest ? await rolesOf(req.contest.id, [m.userId]) : {};
    return new Promise((resolve, reject) => {
      req.app.render('partials/chatMessage', { ...res.locals, m, me: req.user, roleOf, canHide: moderatorOf(req, kind), hideUrl: hideUrlFor(req, channel, kind)(m.id) }, (err, html) => (err ? reject(err) : resolve(html)));
    });
  };
}

// A chat's latest messages and addresses, for its box. path: the event's address (event rooms).
async function box(req, res, channel, kind, path = req.base) {
  const before = Number(req.query.before) || null;
  const messages = await chat.list(channel, { before });
  const lastId = messages.length ? messages[messages.length - 1].id : 0;
  if (req.user && !before) await chat.markRead(req.user.id, channel, lastId);
  const u = chatUrls(channel, path);
  return { live: require('../services/featureService').now().liveChat, downloadUrl: u.download, channel, kind, messages, lastId, sendUrl: u.send, streamUrl: u.stream, before, canHide: moderatorOf(req, kind), hideUrl: u.hide, clearUrl: isSuperuser(req) ? u.clear : null };
}

// ── Series and edition rooms (/chat/…?c=s<id> or x<id>): anyone signed in, when the series or edition is open to them ──
async function levelChannel(req) {
  const c = String(req.query.c || (req.body && req.body.c) || '');
  const ch = chat.parseChannel(c);
  if (!ch) return null;
  const f = require('../services/featureService').now();
  if (ch.kind === 'direct') {
    if (!f.directMessages || !req.user || !ch.users.includes(req.user.id)) return null;
    return { c, ch, link: `/inbox?c=${c}` };
  }
  if (!['series', 'edition'].includes(ch.kind) || !f.levelChat) return null;
  if (!isSuperuser(req) && !(await chat.inLevel(req.user && req.user.id, ch.kind, ch.id))) return null;
  const row = ch.kind === 'series'
    ? await prisma.eventSeries.findFirst({ where: { id: ch.id, deletedAt: null }, select: { slug: true, status: true, visibility: true } })
    : await prisma.edition.findFirst({ where: { id: ch.id, deletedAt: null }, select: { slug: true, status: true, visibility: true, series: { select: { slug: true } } } });
  if (!row || row.visibility === 'private' || ['draft', 'archived'].includes(row.status)) return null;
  const path = ch.kind === 'series' ? `/${row.slug}` : `/series/${row.series.slug}/${row.slug}`;
  return { c, ch, path, link: chat.chatHref({ room: ch.kind, path }) };
}

async function stream(req, res, next) {
  try {
    const sel = await levelChannel(req);
    if (!sel) return forbidden(next);
    await chat.stream(req, res, sel.c, renderer(req, res, sel.ch.kind, sel.c));
  } catch (err) { next(err); }
}

async function send(req, res, next, channel, contest = null, link = '') {
  const back = req.get('Referer') || '/';
  try {
    await chat.post({ user: req.user, channel, body: req.body.body, contest, link });
    if (req.xhr || req.get('Accept')?.includes('json')) return res.json({ ok: true });
    res.redirect(back);
  } catch (err) {
    if (!(err instanceof chat.ChatError)) return next(err);
    if (req.xhr || req.get('Accept')?.includes('json')) return res.status(400).json({ error: req.t(err.message) });
    req.flash('danger', err.message);
    res.redirect(back);
  }
}

const sendGlobal = async (req, res, next) => {
  const sel = await levelChannel(req).catch(() => null);
  if (!sel) return forbidden(next);
  if (sel.ch.kind === 'direct' && !(await chat.mayWrite(...sel.ch.users).catch(() => false))) return send(req, res, next, null);
  return send(req, res, next, sel.c, null, sel.link);
};

async function hide(req, res, next, channel, kind) {
  try {
    if (!isSuperuser(req)) return forbidden(next);
    await chat.hide({ actor: req.user, id: Number(req.params.id), channel, own: false });
    if (req.xhr || req.get('Accept')?.includes('json')) return res.json({ ok: true });
  } catch (err) {
    if (!(err instanceof chat.ChatError)) return next(err);
    req.flash('danger', err.message);
  }
  res.redirect(req.get('Referer') || '/');
}
const hideGlobal = async (req, res, next) => { const sel = await levelChannel(req).catch(() => null); return sel ? hide(req, res, next, sel.c, sel.ch.kind) : forbidden(next); };

// ── <event>/chat ──
function eventRoom(req) {
  const rooms = eventRooms(req);
  const room = (req.query.room || req.body?.room) === 'jury' ? 'jury' : 'event';
  const channel = rooms[room];
  return channel ? { room, channel, rooms, kind: room } : null;
}

// The chat pop-up's contents (fetched when opened): an event's rooms as tabs, or a series' or edition's room.
function renderPanel(req, res, next, locals) {
  res.render('partials/chatPanel', { layout: false, ...locals }, (err, html) => (err ? next(err) : res.set('Cache-Control', 'no-store').send(html)));
}
async function eventPanel(req, res, next) {
  try {
    const rooms = eventRooms(req);
    const room = req.query.room === 'jury' && rooms.jury ? 'jury' : rooms.event ? 'event' : rooms.jury ? 'jury' : null;
    if (!room) return res.status(404).end();
    const tabs = [...(rooms.event ? [['event', req.t('Everyone'), `${req.base}/chat/panel`]] : []), ...(rooms.jury ? [['jury', req.t('Reviewers and organizers'), `${req.base}/chat/panel?room=jury`]] : [])];
    renderPanel(req, res, next, { title: req.contest.title, tabs, room, inboxHref: chat.chatHref({ room, path: req.contest.path || `/contest/${req.contest.id}` }), chatBox: await box(req, res, rooms[room], room) });
  } catch (err) { next(err); }
}
async function levelPanel(req, res, next) {
  try {
    const sel = await levelChannel(req);
    if (!sel) return res.status(404).end();
    // A conversation between two people: titled with the other person's name.
    const other = sel.ch.kind === 'direct' ? await prisma.user.findUnique({ where: { id: sel.ch.users.find((id) => id !== req.user.id) }, select: { username: true } }) : null;
    const inboxHref = other ? chat.chatHref({ room: 'direct', title: other.username }) : chat.chatHref({ room: sel.ch.kind, path: sel.path });
    renderPanel(req, res, next, { title: other ? other.username : '', tabs: [], room: sel.ch.kind, inboxHref, chatBox: await box(req, res, sel.c, sel.ch.kind, '') });
  } catch (err) { next(err); }
}

// The chat as a text file.
async function download(req, res, next, channel, title) {
  try {
    const text = await chat.exportText(channel, title);
    res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="zury-chat-${channel}-${new Date().toISOString().slice(0, 10)}.txt"` });
    res.send('\ufeff' + text);
  } catch (err) { next(err); }
}
const eventDownload = (req, res, next) => { const sel = eventRoom(req); return sel ? download(req, res, next, sel.channel, `${req.contest.title} — ${req.t(sel.room === 'jury' ? 'Reviewers and organizers' : 'Everyone')}`) : forbidden(next); };
const levelDownload = async (req, res, next) => { const sel = await levelChannel(req).catch(() => null); return sel ? download(req, res, next, sel.c, sel.c) : forbidden(next); };

async function eventStream(req, res, next) {
  try {
    const sel = eventRoom(req);
    if (!sel) return forbidden(next);
    await chat.stream(req, res, sel.channel, renderer(req, res, sel.kind, sel.channel));
  } catch (err) { next(err); }
}

const eventSend = (req, res, next) => { const sel = eventRoom(req); return sel ? send(req, res, next, sel.channel, req.contest) : forbidden(next); };
const eventHide = (req, res, next) => { const sel = eventRoom(req); return sel ? hide(req, res, next, sel.channel, sel.kind) : forbidden(next); };

async function clearAction(req, res, next, channel) {
  try {
    if (!isSuperuser(req)) return forbidden(next);
    const n = await chat.clear(req.body.all === '1' && !req.contest ? null : channel);
    req.flash('success', req.t('{n} messages deleted.', { n }));
    const back = String(req.body.back || '');
    res.redirect(require('../utils/safePath').localOr(back, '/'));
  } catch (err) { next(err); }
}
const clearGlobal = async (req, res, next) => { const sel = await levelChannel(req).catch(() => null); return sel || req.body.all === '1' ? clearAction(req, res, next, sel && sel.c) : forbidden(next); };
const eventClear = (req, res, next) => { const sel = eventRoom(req); return sel ? clearAction(req, res, next, sel.channel) : forbidden(next); };

// <event>/chat: the event's rooms as a tab of the event (everyone, and its reviewers and organizers).
async function eventPage(req, res, next) {
  try {
    const rooms = eventRooms(req);
    const room = req.query.room === 'jury' && rooms.jury ? 'jury' : rooms.event ? 'event' : rooms.jury ? 'jury' : null;
    if (!room) return next();
    const chatBox = await box(req, res, rooms[room], room);
    chatBox.roleOf = await rolesOf(req.contest.id, chatBox.messages.map((m) => m.userId));
    const chatTabs = [...(rooms.event ? [[req.t('Everyone'), `${req.base}/chat`, room === 'event', 'messages']] : []), ...(rooms.jury ? [[req.t('Reviewers and organizers'), `${req.base}/chat?room=jury`, room === 'jury', 'lock']] : [])];
    res.render('pages/contest/chat', { title: `${req.t('Chat')} — ${req.contest.title}`, chatBox, chatTabs });
  } catch (err) { next(err); }
}

module.exports = { eventPage, rolesOf, chatUrls, box, eventPanel, levelPanel, eventDownload, levelDownload, eventRooms, clearGlobal, eventClear, isSuperuser, stream, sendGlobal, hideGlobal, eventStream, eventSend, eventHide };
