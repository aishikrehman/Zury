// Photo events grouped in an edition (or a series' current edition): the best photos across all of
// them (global) and in each event (each community's own). Until an event's results are published only
// the team sees its photos here: people with a role in the series or edition, or in one of its events.
const prisma = require('../config/prisma');

const PHOTO = ['photo', 'photowalk'];

async function isTeam(req, { seriesId, editionId, eventIds }) {
  if (!req.user) return false;
  if (req.permissions && req.permissions.has('manageAnyEvent')) return true;
  const or = [{ seriesId }];
  if (editionId) or.push({ editionId });
  if (await prisma.scopeRole.findFirst({ where: { userId: req.user.id, OR: or } })) return true;
  return !!(await prisma.contestMembership.findFirst({ where: { userId: req.user.id, contestId: { in: eventIds }, status: 'active', role: { not: 'participant' } } }));
}

// The community that runs an event (its country, in a Wiki Loves edition).
const community0 = (e) => { const o = require('./organizerService').entriesOf(e.organizingCommunity).filter((x) => x.role === 'organizer'); return o.length ? (o[0].name || o[0].title || o[0].label || '') : ''; };

// { global: [...] | null, events: [{ id, title, community, path, published, items }], hidden: n, team }
async function board(req, { seriesId, editionId, eventIds, top = 10 }) {
  if (!eventIds.length) return null;
  const events = await prisma.contest.findMany({
    where: { id: { in: eventIds }, type: { in: PHOTO }, deletedAt: null, status: { not: 'draft' } },
    select: { id: true, title: true, path: true, organizingCommunity: true, resultsPublishedAt: true, settings: { select: { currentRound: true, rounds: true, anonymousParticipants: true } } },
  });
  if (!events.length) return null;
  const team = await isTeam(req, { seriesId, editionId, eventIds: events.map((e) => e.id) });
  const shown = events.filter((e) => team || e.resultsPublishedAt);
  const countries = events.map((e) => ({ id: e.id, title: e.title, community: community0(e), path: e.path || '/contest/' + e.id })).sort((a, b) => (a.community || a.title).localeCompare(b.community || b.title));
  if (!shown.length) return { global: null, events: [], hidden: events.length, team, countries };
  const roundOf = (e) => { let r = []; try { r = JSON.parse((e.settings && e.settings.rounds) || '[]'); } catch { r = []; } return r.length ? (e.settings.currentRound || 1) : null; };
  const subs = await prisma.submission.findMany({
    where: { status: 'approved', OR: shown.map((e) => ({ contestId: e.id, ...(roundOf(e) && { round: roundOf(e) }) })) },
    select: { id: true, contestId: true, title: true, score: true, metadata: true, participant: { select: { username: true } } },
    orderBy: [{ score: 'desc' }, { id: 'asc' }],
    take: 3000,
  });
  const ev = Object.fromEntries(shown.map((e) => [e.id, e]));
  const item = (s) => {
    let f = {}; try { f = JSON.parse(s.metadata || '{}').file || {}; } catch { f = {}; }
    const e = ev[s.contestId];
    // Names wait for the results, unless the person is on the team.
    const named = team || (e.resultsPublishedAt && !(e.settings && e.settings.anonymousParticipants));
    return {
      id: s.id, contestId: s.contestId, href: `${e.path || '/contest/' + e.id}/submissions/${s.id}`,
      title: s.title.replace(/^[^:]+:/, '').replace(/\.[a-z0-9]+$/i, ''),
      by: named && s.participant ? s.participant.username : '', score: s.score, event: e.title,
      th: f.thumbUrl ? f.thumbUrl.replace(/\/\d+px-/, '/330px-') : '',
      big: f.thumbUrl ? (f.width >= 1920 ? f.thumbUrl.replace(/\/\d+px-/, '/1920px-') : (f.url || f.thumbUrl)) : '',
    };
  };
  const ranked = (list) => { const out = []; let rank = 0; let last; list.forEach((s, i) => { if (s.score == null || s.score !== last) { rank = i + 1; last = s.score; } if (rank <= top && out.length < top) out.push({ ...item(s), rank }); }); return out; };
  const community = (e) => { const o = require('./organizerService').entriesOf(e.organizingCommunity).filter((x) => x.role === 'organizer'); return o.length ? (o[0].name || o[0].title || o[0].label || '') : ''; };
  // The global list mixes events only when every one of them may be shown.
  const all = shown.length === events.length;
  return {
    countries,
    global: all && shown.length > 1 ? ranked(subs) : null,
    events: shown.map((e) => ({ id: e.id, title: e.title, community: community(e), path: e.path || '/contest/' + e.id, published: !!e.resultsPublishedAt, items: ranked(subs.filter((s) => s.contestId === e.id)) })).filter((x) => x.items.length),
    hidden: events.length - shown.length,
    team,
  };
}

// Wiki Loves' daily chart: the edition's photos by the day they were uploaded to Commons, within the events' dates.
async function uploadsByDay(eventIds) {
  if (!eventIds.length) return null;
  const events = await prisma.contest.findMany({ where: { id: { in: eventIds }, type: { in: PHOTO }, deletedAt: null, status: { not: 'draft' } }, select: { id: true, startDate: true, endDate: true } });
  if (!events.length) return null;
  const subs = await prisma.submission.findMany({ where: { contestId: { in: events.map((e) => e.id) }, entryType: 'file', status: { notIn: ['withdrawn', 'removed'] } }, select: { metadata: true, submittedAt: true }, take: 50000 });
  if (!subs.length) return null;
  const dates = subs.map((s) => { let at = null; try { at = (JSON.parse(s.metadata || '{}').file || {}).uploadedAt; } catch { at = null; } const d = at ? new Date(at) : null; return d && !Number.isNaN(d.getTime()) ? d : s.submittedAt; });
  const t = (d) => new Date(d).getTime();
  const starts = events.map((e) => e.startDate).filter(Boolean).map(t);
  const ends = events.map((e) => e.endDate).filter(Boolean).map(t);
  const from = new Date(starts.length ? Math.min(...starts) : Math.min(...dates.map(t)));
  const to = new Date(Math.min(Date.now(), ends.length ? Math.max(...ends) : Math.max(...dates.map(t))));
  if (to < from) return null;
  return { ...require('./statsService').dailySeries(dates, from, to), total: subs.length };
}

// Wiki Loves' front page for one series: each edition's photo events (a year row) and, each
// country, the editions it took part in. The numbers come in after the page loads (reach.js).
async function seriesGrid(series, editions) {
  const list = [...editions].filter((e) => (e.events || []).some((ev) => PHOTO.includes(ev.type) && ev.status !== 'draft'));
  if (!list.length) return null;
  list.sort((a, b) => (a.year || 0) - (b.year || 0) || String(a.slug).localeCompare(String(b.slug)));
  const ids = list.flatMap((e) => e.events.filter((ev) => PHOTO.includes(ev.type) && ev.status !== 'draft').map((ev) => ev.id));
  const evs = await prisma.contest.findMany({ where: { id: { in: ids }, deletedAt: null }, select: { id: true, title: true, path: true, organizingCommunity: true } });
  const byId = new Map(evs.map((e) => [e.id, e]));
  const countries = new Map();
  const years = list.map((ed) => {
    const events = ed.events.map((ev) => byId.get(ev.id)).filter(Boolean).map((e) => ({ id: e.id, path: e.path || '/contest/' + e.id, country: community0(e) || e.title }));
    for (const e of events) {
      if (!countries.has(e.country)) countries.set(e.country, { name: e.country, cells: {} });
      countries.get(e.country).cells[ed.id] = e.path;
    }
    return { id: ed.id, label: ed.identifier || ed.slug, href: '/' + series.slug + '/' + ed.slug, events };
  }).filter((y) => y.events.length);
  return { years, countries: [...countries.values()].sort((a, b) => a.name.localeCompare(b.name)) };
}

module.exports = { board, isTeam, uploadsByDay, seriesGrid };
