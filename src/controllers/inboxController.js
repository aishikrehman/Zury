// Notifications (/notifications) and chats (/inbox): two pages with one look (a mailbox), and a
// switch between them; the live line that brings toasts to every page.
const prisma = require('../config/prisma');
const chat = require('../services/chatService');
const notifications = require('../services/notificationService');
const chatController = require('./chatController');

const PER_PAGE = 25;
// Pinned at the top of everyone's chat list.
const PINNED = 'Aishik Rehman';

async function page(req, res, next) {
  try {
    const mode = req.path.startsWith('/notifications') ? 'notes' : 'chats';
    if (mode === 'chats' && !res.locals.features.inbox) return res.redirect('/notifications');
    // Every chat in one list, like a messenger: people, and the rooms of one's events, series and editions.
    const [allRooms, unreadNotes] = await Promise.all([chat.myRooms(req.user.id), notifications.unreadCount(req.user.id)]);
    const rooms = allRooms;
    // Zury's maker is always at the top of the list, for anyone to write to (their conversation, or a new one).
    if (mode === 'chats' && res.locals.features.directMessages) {
      const pin = await prisma.user.findFirst({ where: { username: PINNED, status: 'active' }, select: { id: true, username: true, avatarUrl: true, lastLoginAt: true } });
      if (pin && pin.id !== req.user.id) {
        const channel = `d${Math.min(pin.id, req.user.id)}.${Math.max(pin.id, req.user.id)}`;
        const had = rooms.find((r) => r.channel === channel);
        if (had) had.pinned = true;
        else rooms.push({ channel, room: 'direct', title: pin.username, path: `/users/${encodeURIComponent(pin.username)}`, person: pin, preview: '', lastAt: null, pinned: true });
      }
    }
    let open = null; let chatBox = null; let notes = null;
    let f = mode === 'notes' ? (req.query.f === 'unread' ? 'unread' : 'all') : (['chats', 'unread', 'direct', 'events'].includes(req.query.f) ? req.query.f : 'chats');
    if (mode === 'chats') {
      // The chat named by the address (/inbox/@name, /inbox/wam/2026/bn…), or by an old ?c= link.
      let c = String(req.query.c || '');
      if (req.params[0]) {
        const got = await chat.channelOfHref(req.params[0]);
        c = typeof got === 'number' ? (got === req.user.id ? '' : `d${Math.min(got, req.user.id)}.${Math.max(got, req.user.id)}`) : got || '';
        if (!c) return res.redirect('/inbox');
      }
      open = allRooms.find((r) => r.channel === c) || null;
      // Superusers may open any event's, series' or edition's room to moderate it (never a direct message).
      const su = ((req.subject && req.subject.user && req.subject.user.globalRoles) || []).some((r) => r.role === 'superuser');
      const pc = chat.parseChannel(c);
      if (!open && su && pc && pc.kind !== 'direct') {
        if (pc.kind === 'event' || pc.kind === 'jury') { const ev = await prisma.contest.findFirst({ where: { id: pc.id, deletedAt: null }, select: { id: true, title: true, path: true, logoUrl: true } }); if (ev) open = { channel: c, title: ev.title, path: ev.path || `/contest/${ev.id}`, room: pc.kind, logo: ev.logoUrl, moderator: true }; }
        else if (pc.kind === 'series') { const s2 = await prisma.eventSeries.findFirst({ where: { id: pc.id, deletedAt: null }, select: { title: true, slug: true } }); if (s2) open = { channel: c, title: s2.title, path: '/' + s2.slug, room: 'series', moderator: true }; }
        else if (pc.kind === 'edition') { const e2 = await prisma.edition.findFirst({ where: { id: pc.id, deletedAt: null }, select: { title: true, slug: true, series: { select: { slug: true } } } }); if (e2) open = { channel: c, title: e2.title, path: `/series/${e2.series.slug}/${e2.slug}`, room: 'edition', moderator: true }; }
      }
      const dm = chat.parseChannel(c);
      if (!open && dm && dm.kind === 'direct' && dm.users.includes(req.user.id)) {
        const o = await prisma.user.findUnique({ where: { id: dm.users.find((id) => id !== req.user.id) }, select: { id: true, username: true, avatarUrl: true, lastLoginAt: true } });
        if (o && await chat.mayWrite(req.user.id, o.id)) open = { channel: c, title: o.username, path: `/users/${encodeURIComponent(o.username)}`, room: 'direct', person: o };
      }
      if (open) {
        open.href = chat.chatHref(open);
        // An old ?c= link: on to the readable address.
        if (req.query.c) return res.redirect(301, open.href);
        chatBox = await chatController.box(req, res, open.channel, open.room, open.path); open.unread = false;
      }
      // An event's room: the event's own talk page on the wiki, too.
      if (open && /^[ej]\d+$/.test(open.channel)) {
        const ev = await prisma.contest.findUnique({ where: { id: Number(open.channel.slice(1)) }, include: { settings: true } }).catch(() => null);
        const wp = ev ? require('../utils/eventWikiPage').eventWikiPage(ev, ev.settings) : null;
        if (wp) open.wikiTalk = wp.talk;
      }
    } else {
      const n = require('../utils/text').pageParam(req);
      const where = { userId: req.user.id, ...(f === 'unread' && { readAt: null }) };
      const [items, total] = await Promise.all([prisma.notification.findMany({ where, orderBy: { id: 'desc' }, skip: (n - 1) * PER_PAGE, take: PER_PAGE }), prisma.notification.count({ where })]);
      const evIds = [...new Set(items.map((x) => x.contestId).filter(Boolean))];
      const evs = evIds.length ? await prisma.contest.findMany({ where: { id: { in: evIds } }, select: { id: true, title: true } }) : [];
      notes = { page: n, perPage: PER_PAGE, total, items: items.map((x) => ({ id: x.id, text: notifications.text(req.t, x), when: x.createdAt, unread: !x.readAt, event: (evs.find((e) => e.id === x.contestId) || {}).title || '' })) };
    }
    // Full screen is remembered in a cookie (set by the page's button), never in the address.
    const full = mode === 'chats' && /(?:^|;\s*)zury_msgfull=1/.test(req.headers.cookie || '');
    res.render('pages/account/inbox', { title: mode === 'notes' ? 'Notifications' : 'Chat', mode, rooms, open, chatBox, notes, unreadNotes, f, full });
  } catch (err) { next(err); }
}

// What is new since the page last asked (for toasts and the header): a small JSON answer.
async function news(req, res, next) {
  try {
    const since = new Date(Math.max(Number(req.query.since) || 0, Date.now() - 10 * 60000));
    const [{ notes, msgs }, unreadNotes, unreadRooms] = await Promise.all([chat.newsSince(req.user.id, since), notifications.unreadCount(req.user.id), chat.unreadRooms(req.user.id)]);
    const liveChat = res.locals.features.liveChat;
    res.set('Cache-Control', 'no-store').json({
      now: Date.now(), liveChat, unreadNotes, unreadRooms,
      notes: notes.map((n) => ({ text: notifications.text(req.t, n), link: `/notifications/${n.id}` })),
      chats: (liveChat ? msgs : []).map((m) => ({ channel: m.channel, title: m.room ? m.room.title : '', who: m.user.username, text: String(m.body).slice(0, 140), link: m.room && m.room.href ? m.room.href : `/inbox?c=${m.channel}` })),
    });
  } catch (err) { next(err); }
}

// A new conversation with someone the person shares an event with.
async function start(req, res, next) {
  try {
    if (!res.locals.features.directMessages) return res.redirect('/inbox');
    const name = String(req.body.username || '').replace(/^(User|ব্যবহারকারী):/i, '').replace(/_/g, ' ').trim();
    const other = name && await prisma.user.findFirst({ where: { username: name }, select: { id: true } });
    if (!other || !(await chat.mayWrite(req.user.id, other.id))) {
      req.flash('danger', 'That person has not signed in to Zury yet.');
      return res.redirect(req.get('Referer') || '/inbox');
    }
    res.redirect('/inbox/@' + encodeURIComponent(name));
  } catch (err) { next(err); }
}

module.exports = { page, news, start };
