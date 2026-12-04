// Organizers: the groups that run events (affiliates, chapters, user groups, teams). An event names
// them in organizingCommunity, one per line; each name has a page at /organizers/<slug>, with a
// profile (logo, kind, links, about) kept in Organizer once someone fills it in.
const prisma = require('../config/prisma');
const { Prisma } = require('@prisma/client');

const KINDS = ['chapter', 'usergroup', 'affiliate', 'team', 'other'];
const PUBLIC = { deletedAt: null, visibility: 'public', approval: 'approved', status: { not: 'draft' } };

// Roles a group can have in an event; a line "sponsor|Name" (no role: organizer).
const ROLES = ['organizer', 'partner', 'sponsor', 'supporter'];
const entriesOf = (text) => {
  const seen = new Set(); const out = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^(organizer|partner|sponsor|supporter)\|(.+)$/);
    const role = m ? m[1] : 'organizer'; const name = (m ? m[2] : line).trim();
    if (!name || seen.has(role + name)) continue;
    seen.add(role + name); out.push({ role, name });
  }
  return out;
};
const textOf = (byRole) => ROLES.flatMap((r) => (byRole[r] || []).map((n) => String(n).trim().slice(0, 200)).filter(Boolean).map((n) => (r === 'organizer' ? n : `${r}|${n}`))).join('\n');
const namesOf = (text) => [...new Set(entriesOf(text).map((e) => e.name))];
// The page address of a name: letters (any script) and digits, joined by dashes, lower case.
const slugOf = (name) => String(name).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 120);

// Every organizer named by a public event, with its number of events and its profile.
async function all() {
  const rows = await prisma.contest.findMany({ where: { ...PUBLIC, organizingCommunity: { not: '' } }, select: { organizingCommunity: true } });
  const by = new Map();
  for (const r of rows) {
    for (const name of namesOf(r.organizingCommunity)) {
      const slug = slugOf(name);
      if (!slug) continue;
      const x = by.get(slug) || { slug, name, events: 0 };
      x.events += 1;
      by.set(slug, x);
    }
  }
  const profiles = await prisma.organizer.findMany();
  for (const p of profiles) {
    const x = by.get(p.slug) || { slug: p.slug, name: p.name, events: 0 };
    by.set(p.slug, { ...x, name: p.name || x.name, profile: p });
  }
  return [...by.values()].sort((a, b) => b.events - a.events || a.name.localeCompare(b.name));
}

// One organizer: its name, profile and the ids of its public events (drafts and private ones are left out).
async function find(slug) {
  const profile = await prisma.organizer.findUnique({ where: { slug } });
  // Every event naming someone (a short list: names are matched by their slug here).
  const loose = await prisma.contest.findMany({ where: { deletedAt: null, organizingCommunity: { not: '' } }, select: { id: true, organizingCommunity: true, visibility: true, approval: true, status: true } });
  let name = profile ? profile.name : null;
  const ids = []; const roles = {};
  for (const r of loose) {
    const hits = entriesOf(r.organizingCommunity).filter((e) => slugOf(e.name) === slug);
    if (!hits.length) continue;
    name = name || hits[0].name;
    if (r.visibility === 'public' && r.approval === 'approved' && r.status !== 'draft') { ids.push(r.id); roles[r.id] = hits.map((e) => e.role); }
  }
  if (!name) return null;
  return { slug, name, profile, ids, roles };
}

// Who may change the profile: Zury's administrators, and anyone who organizes one of its events.
async function canEdit(user, found, isAdmin) {
  if (!user) return false;
  if (isAdmin) return true;
  if (!found.ids.length) return false;
  return Boolean(await prisma.contestMembership.findFirst({ where: { userId: user.id, role: 'organizer', status: 'active', contestId: { in: found.ids } }, select: { id: true } }));
}

const url = (v) => { const s = String(v || '').trim().slice(0, 500); return /^https:\/\/\S+$/.test(s) ? s : ''; };
async function save(found, body, actorId) {
  const data = {
    name: String(body.name || found.name).trim().slice(0, 200) || found.name,
    localName: String(body.localName || '').trim().slice(0, 200),
    kind: KINDS.includes(body.kind) ? body.kind : '',
    logoUrl: url(body.logoUrl), website: url(body.website), wikiPage: url(body.wikiPage),
    description: String(body.description || '').trim().slice(0, 5000),
    updatedById: actorId,
  };
  return prisma.organizer.upsert({ where: { slug: found.slug }, update: data, create: { slug: found.slug, ...data } });
}

// The events' numbers together (one pass).
async function totals(ids) {
  if (!ids.length) return { events: 0, participants: 0, entries: 0, approved: 0, words: 0, wikis: 0 };
  const [row] = await prisma.$queryRaw`
    SELECT COUNT(*) AS entries, SUM(status = 'approved') AS approved, COALESCE(SUM(CASE WHEN status = 'approved' THEN wordCount END), 0) AS words,
           COUNT(DISTINCT participantId) AS participants, COUNT(DISTINCT wiki) AS wikis
    FROM Submission WHERE contestId IN (${Prisma.join(ids)})`;
  const n = (v) => Number(v || 0);
  return { events: ids.length, participants: n(row.participants), entries: n(row.entries), approved: n(row.approved), words: n(row.words), wikis: n(row.wikis) };
}

module.exports = { KINDS, ROLES, entriesOf, textOf, namesOf, slugOf, all, find, canEdit, save, totals };
