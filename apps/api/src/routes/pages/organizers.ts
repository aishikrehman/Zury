// Organizers' pages: every group that runs events, and one group's page in three tabs, like a series:
// overview (profile, people, events), statistics and settings. The profile is changed by Zury's
// administrators or by organizers of its events; the team by Zury's administrators and the group's own.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { organizers as O } from '@zury/core';
import type { Loose } from '@zury/core';
import { i18n } from '@zury/shared';
import { HttpError, requireAuth } from '../../auth';
import { dictionary, languageFor, viewerZone } from '../shell';
import { CONTEST_STATUSES, CONTEST_TYPES, PROJECTS, eventProject, wikiLocalFor } from '../../eventLook';
import { CARD_SELECT, STATUS_GROUPS, cardsFor, evSync, evSrcBadge } from '../../lib/home/cards';
import * as org from '../../lib/organizers/service';

type P = { Params: { slug: string; id?: string }; Querystring: Loose; Body: Loose };
const say = (text: string, params: Loose = {}) => ({ text, params });
const isAdmin = (req: FastifyRequest) => ['superuser', 'platform-admin'].some((r) => req.subject?.platformRoles?.has(r));
const href = (slug: string) => `/organizers/${encodeURIComponent(slug)}`;
const helpers = (req: FastifyRequest) => { const code = languageFor(req); return i18n.helpers(code, dictionary(code), viewerZone(req)); };
const notFound = () => new HttpError(404, 'Not Found');

// The organizer, or where it is now (an old or local-name address).
async function load(req: FastifyRequest<P>) {
  const found = await org.find(String(req.params.slug).toLowerCase());
  if (!found) throw notFound();
  if (found.moved) return { moved: href(found.moved) };
  const [editable, teamEditable] = await Promise.all([org.canEdit(req.user, found, isAdmin(req)), org.canManageTeam(req.user, found, isAdmin(req))]);
  return { found, editable, teamEditable, base: href(found.slug) };
}
// What the page's header shows (organizers/head.ejs).
const headOf = (found: Loose) => ({ slug: found.slug, name: found.name, profile: found.profile, events: found.ids.length, places: found.places, roles: found.roles });

const USER_OUT = (u: Loose) => ({ id: u.id, username: u.username, avatarUrl: u.avatarUrl, lastLoginAt: u.lastLoginAt, homeWiki: u.homeWiki });

export default async function organizerRoutes(app: FastifyInstance) {
  app.get('/organizers', async (req) => {
    const list = await org.all();
    return { list: list.map((o) => ({ ...o, profile: o.profile && { kind: o.profile.kind, localName: o.profile.localName, logoUrl: o.profile.logoUrl } })) };
  });

  // One organizer's tab: overview (default), statistics or settings.
  app.get<P>('/organizers/:slug', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const tab = ['statistics', 'settings'].includes(String(req.query.tab)) ? String(req.query.tab) : 'overview';
    const v = await load(req);
    if ('moved' in v) return { moved: v.moved + (tab === 'overview' ? '' : '/' + tab) };
    const { found } = v;
    const base = { head: headOf(found), editable: v.editable, teamEditable: v.teamEditable, base: v.base, kinds: org.KINDS, tab };
    const h = helpers(req);

    if (tab === 'statistics') {
      const [totals, parts] = await Promise.all([org.totals(found.ids), org.breakdown(found.ids)]);
      return { ...base, totals, ...parts };
    }
    if (tab === 'settings') {
      if (!v.editable) return { redirect: v.base };
      await requireAuth(req, reply);
      const [members, people] = await Promise.all([org.team(found), org.people(found.ids)]);
      const inTeam = new Set(members.map((m) => m.user.id));
      return { ...base, members: members.map((m) => ({ id: m.id, role: m.role, createdAt: m.createdAt, user: USER_OUT(m.user) })), others: people.filter((u) => !inTeam.has(u.id)) };
    }

    // Overview: about, its numbers, who runs its events, and its events (as cards or as a table).
    const [events, totals, people, members] = await Promise.all([
      found.ids.length ? prisma.contest.findMany({ where: { id: { in: found.ids } }, select: CARD_SELECT, orderBy: [{ startDate: 'desc' }] }) as Promise<Loose[]> : Promise.resolve([] as Loose[]),
      org.totals(found.ids),
      org.people(found.ids),
      org.team(found),
    ]);
    const inTeam = new Set(members.map((m) => m.user.id));
    const team = [...members.map((m) => ({ username: m.user.username, avatarUrl: m.user.avatarUrl || null, role: m.role === 'admin' ? 'Administrator' : 'Member' })), ...people.filter((u) => !inTeam.has(u.id)).map((u) => ({ username: u.username, avatarUrl: u.avatarUrl || null, role: 'Organizer' }))];
    const entryCounts: Record<number, { entries: number; accepted: number }> = {};
    if (events.length) {
      const rows = await prisma.submission.groupBy({ by: ['contestId', 'status'], where: { contestId: { in: events.map((c) => c.id) }, status: { not: 'withdrawn' } }, _count: { _all: true } });
      for (const r of rows) { const c = entryCounts[r.contestId] || (entryCounts[r.contestId] = { entries: 0, accepted: 0 }); c.entries += r._count._all; if (r.status === 'approved') c.accepted += r._count._all; }
    }
    const wikiLocal = await wikiLocalFor(h.lang.code);
    const cards = await cardsFor(events, h, (c) => ({ roles: [], stats: entryCounts[c.id] ? { e: entryCounts[c.id].entries, a: entryCounts[c.id].accepted } : null }));
    // Each event's filter values, its table row (partials/eventsTable), and the bar's choices (lfEvFields).
    const groupsOf = (c: Loose) => [...new Set(O.withLevels(c.organizingCommunity, c.editionOf && c.editionOf.organizingCommunity, (c.editionOf && c.editionOf.series && c.editionOf.series.organizingCommunity) || (c.series && c.series.organizingCommunity)).map((e) => e.name))];
    const wikisOf = (c: Loose): string[] => { const ws = (c.wikis || []).map((w: Loose) => w.wiki).filter(Boolean); return ws.length ? ws : [c.primaryWiki]; };
    const statusGroup = (s: string) => Object.keys(STATUS_GROUPS).find((k) => STATUS_GROUPS[k].includes(s)) || s || '';
    const langOf = (db: string) => {
      const code = String(db || '').replace(/(wiki|wikisource|wiktionary|wikibooks|wikiquote|wikivoyage|wikinews|wikiversity)$/, '').replace(/_/g, '-');
      if (!code || ['commons', 'wikidata', 'meta', 'species'].includes(code)) return null;
      const nm = (l: string) => { try { return new Intl.DisplayNames([l], { type: 'language' }).of(code) || code; } catch { return code; } };
      return { code, own: nm(code), en: nm('en') };
    };
    const SRC = ['all', 'umbrella', 'feather', 'fountain', 'track', 'zury'];
    const short = (c: Loose, d: unknown) => new Date(d as string).toLocaleDateString(h.lang.locale || 'en', { day: 'numeric', month: 'short', timeZone: c.timezone || 'UTC' });
    const list = events.map((c, i) => {
      const orgs = groupsOf(c); const ws = wikisOf(c); const P = eventProject(c); const L = langOf(c.primaryWiki); const sy = evSync(c);
      const st = CONTEST_STATUSES[c.status] || { label: c.status, badge: 'secondary' };
      const text = [c.title, ...orgs, ...ws.map((w) => wikiLocal(w))].join(' ').toLowerCase();
      return {
        card: cards[i],
        roles: found.roles[c.id] || ['organizer'],
        lf: { status: statusGroup(c.status), type: c.type || '', project: P.key, wiki: '|' + ws.join('|') + '|', org: '|' + orgs.join('|') + '|', text, date: c.startDate ? new Date(c.startDate).getTime() : 0, title: String(c.title || '').toLowerCase() },
        row: {
          status: c.status, src: sy.kind, path: c.path || `/contest/${c.id}`, title: c.title,
          lang: L, langText: [L && L.own, L && L.en, L && L.code, P.label].filter(Boolean).join(' ').toLowerCase(),
          projLabel: P.label, projColor: P.color, srcOrder: String(SRC.indexOf(sy.kind)) + sy.site, srcBadge: evSrcBadge(h.t, c, true),
          start: c.startDate ? new Date(c.startDate).getTime() : 0, dates: (c.startDate ? short(c, c.startDate) : '') + (c.endDate ? ' – ' + short(c, c.endDate) : ''),
          participants: (c._count || {}).memberships || 0, entries: (entryCounts[c.id] || {}).entries || 0, approved: (entryCounts[c.id] || {}).accepted || 0,
          stLabel: st.label, stBadge: st.badge === 'dark' || st.badge === 'light' ? 'secondary' : st.badge,
        },
      };
    });
    const count = (f: (c: Loose) => string | string[]) => { const m = new Map<string, number>(); for (const c of events) for (const val of ([] as string[]).concat(f(c))) if (val) m.set(val, (m.get(val) || 0) + 1); return m; };
    const SL: Record<string, string> = { active: 'Active', upcoming: 'Upcoming', completed: 'Completed', draft: 'Draft' };
    const fields: Loose[] = [
      { key: 'status', icon: 'circle-dot', label: 'Status', all: 'All', opts: [...count((c) => statusGroup(c.status)).keys()].map((k) => [k, h.t(SL[k] || k)]) },
      { key: 'project', icon: 'apps', label: 'Project', all: 'All projects', opts: [...count((c) => eventProject(c).key).keys()].map((k) => [k, h.t((PROJECTS[k] || { label: k }).label)]) },
      { key: 'type', icon: 'filter', label: 'Type', all: 'All types', opts: [...count((c) => c.type).keys()].map((k) => [k, h.t(CONTEST_TYPES[k] || k)]) },
      { key: 'wiki', icon: 'world', label: 'Wiki', all: 'All wikis', opts: [...count(wikisOf).keys()].map((k) => [k, wikiLocal(k)]).sort((a, b) => a[1].localeCompare(b[1])) },
    ].filter((x) => x.opts.length > 1);
    return { ...base, events: list, totals, team, fields };
  });

  // Saving the profile.
  app.post<P>('/organizers/:slug', async (req, reply) => {
    await requireAuth(req, reply);
    const found = await org.find(String(req.params.slug).toLowerCase());
    if (!found || found.moved) throw notFound();
    if (!(await org.canEdit(req.user, found, isAdmin(req)))) throw new HttpError(403, "You don't have permission to do that.");
    try {
      const saved = await org.save(found, req.body || {}, req.user!.id);
      return { ok: true, success: say('Saved.'), base: href(saved.slug) };
    } catch (err) {
      if (!(err instanceof org.OrganizerError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  });

  // The team: add someone (or change their role), or take them off.
  const teamChange = async (req: FastifyRequest<P>, reply: FastifyReply) => {
    await requireAuth(req, reply);
    const found = await org.find(String(req.params.slug).toLowerCase());
    if (!found || found.moved) throw notFound();
    if (!(await org.canManageTeam(req.user, found, isAdmin(req)))) throw new HttpError(403, "You don't have permission to do that.");
    try {
      if (req.params.id) await org.removeMember(found, req.params.id);
      else await org.addMember(found, (req.body || {}).username, (req.body || {}).role);
      return { ok: true, success: say('Saved.') };
    } catch (err) {
      if (!(err instanceof org.OrganizerError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  };
  app.post<P>('/organizers/:slug/team', teamChange);
  app.post<P>('/organizers/:slug/team/:id/remove', teamChange);
}
