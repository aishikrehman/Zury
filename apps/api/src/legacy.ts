// Addresses of the old site (Zury 1) whose pages now live elsewhere, and where each one goes now:
//   /contest/<id>[/<page>]               → the event's own address (an event without one stays there)
//   /inbox, /inbox?c=<channel>           → /chat, /chat/<channel>
//   /inbox/@Name                         → the direct chat with that person (signed in; else the login, then back)
//   /inbox/<event>[/reviewers]           → the event's room (e<id>) or its reviewers' room (j<id>)
//   /inbox/<series>[/<edition>]          → the series' (s<id>) or the edition's (x<id>) room
//   <event>/submissions/<id>             → reviewers: the review window on it; others: the page on its wiki
//   <event>/rounds (no rounds there)     → the event
// Used for a page's first load (spa.ts: one redirect, before any page is drawn), by the app when it moves
// to such an address itself (/api/legacy), and for old notifications' links.
import type { FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { chat, rounds, submission, eventTypes } from '@zury/core';
import { byId, resolve, type EventContext } from './event';
import { isLocalPath } from './security';

export const LEGACY = /^\/contest\/\d{1,9}(\/|$)|^\/inbox(\/|$)|\/submissions\/\d{1,9}\/?$|\/rounds\/?$/;
const WIKI_URL = /^https:\/\/[a-z0-9.-]+\.(wikipedia|wikimedia|wikisource|wiktionary|wikiquote|wikibooks|wikinews|wikivoyage|wikiversity|wikidata|mediawiki)\.org\//;

// The chat an old /inbox/… address named: a person's id (paired with the viewer's), or a channel.
async function channelOfHref(rest: string): Promise<number | string | null> {
  if (!rest) return null;
  if (rest.startsWith('@')) {
    const u = await prisma.user.findFirst({ where: { username: rest.slice(1).replace(/_/g, ' ') }, select: { id: true } });
    return u ? u.id : null;
  }
  const jury = /\/reviewers$/.test(rest);
  const p = '/' + rest.replace(/\/reviewers$/, '');
  const num = /^\/contest\/(\d{1,9})$/.exec(p);
  const ev = await prisma.contest.findFirst({ where: num ? { id: Number(num[1]), deletedAt: null } : { path: p, deletedAt: null }, select: { id: true } });
  if (ev) return (jury ? 'j' : 'e') + ev.id;
  if (jury) return null;
  const parts = rest.split('/');
  if (parts.length === 2) {
    const ed = await prisma.edition.findFirst({ where: { slug: parts[1], deletedAt: null, series: { slug: parts[0] } }, select: { id: true } });
    if (ed) return 'x' + ed.id;
  }
  if (parts.length === 1) {
    const sr = await prisma.eventSeries.findFirst({ where: { slug: parts[0], deletedAt: null }, select: { id: true } });
    if (sr) return 's' + sr.id;
  }
  return null;
}

async function inboxTarget(req: FastifyRequest, pathname: string, query: string): Promise<string> {
  let rest = pathname.replace(/^\/inbox\/?/, '').replace(/\/+$/, '');
  try { rest = decodeURIComponent(rest); } catch { /* as it is */ }
  if (!rest) {
    const c = new URLSearchParams(query.slice(1)).get('c') || '';
    return c && chat.parseChannel(c) ? `/chat/${c}` : '/chat';
  }
  // Pairing a person with the viewer needs the viewer: signed out, the login first, then back here.
  if (!req.user) {
    const back = pathname + query;
    if (isLocalPath(back) && back.length < 1000) req.session.returnTo = back;
    return '/login';
  }
  const me = (req.user as { id: number }).id;
  const got = await channelOfHref(rest.slice(0, 300));
  if (typeof got === 'number') return got === me ? '/chat' : `/chat/${chat.directChannel(got, me)}`;
  return got ? `/chat/${got}` : '/chat';
}

// An entry by its number: reviewers judge it, others read it on its wiki (a Wikimedia address only).
async function entryTarget(req: FastifyRequest, c: EventContext, id: number): Promise<string> {
  const list = `${c.base}/submissions`;
  if (!eventTypes.takesEntries(c.contest.type)) return c.base;
  const s = await submission.findVisible({ contestId: c.contest.id, id, user: req.user, can: (p: string) => c.permissions.has(p), wiki: c.wikiScope?.wiki });
  if (!s) return list;
  if (c.permissions.has('reviewEvent') || c.permissions.has('reviewAssignedEntry')) return `${c.base}/review?entry=${s.id}`;
  return WIKI_URL.test(String(s.url || '')) ? String(s.url) : list;
}

/** Where an old address goes now (a local path, or an entry's page on its wiki); null: it is a page here as it is. */
export async function legacyTarget(req: FastifyRequest, url: string, hops = 0): Promise<string | null> {
  const at = url.indexOf('?');
  const pathname = (at < 0 ? url : url.slice(0, at)).slice(0, 1000);
  const query = at < 0 ? '' : url.slice(at);
  if (!LEGACY.test(pathname)) return null;
  if (/^\/inbox(\/|$)/.test(pathname)) return inboxTarget(req, pathname, query);
  const num = /^\/contest\/(\d{1,9})(\/.*)?$/.exec(pathname);
  if (num) {
    const c = await byId(req.subject, Number(num[1]));
    if (!c) return null; // no such event (or not for this person): the page says so
    if (c.contest.path) {
      const to = c.contest.path + (num[2] || '').replace(/\/+$/, '') + query;
      // One step, even when the page there has moved too.
      return (hops < 1 && (await legacyTarget(req, to, hops + 1))) || to;
    }
  }
  const found = await resolve(req.subject, pathname);
  if (!found || !found.context) return null;
  const c = found.context;
  const entry = /^\/submissions\/(\d{1,9})\/?$/.exec(found.rest);
  if (entry) return entryTarget(req, c, Number(entry[1]));
  if (/^\/rounds\/?$/.test(found.rest) && !rounds.PHOTO_TYPES.includes(c.contest.type)) return c.base;
  return null;
}
