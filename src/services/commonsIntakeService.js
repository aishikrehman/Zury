// Photo events that take their entries from a Commons category by themselves: a photo put in the
// event's category (through the Upload Wizard or any other way) comes in as its uploader's entry,
// with the event's own checks. Running events are looked at every 15 minutes.
const prisma = require('../config/prisma');
const wikiApi = require('../wiki/wikiApi');
const { readTypeConfig } = require('../events/eventTypes');
const users = require('./userDirectoryService');
const membershipService = require('./membershipService');
const submissionService = require('./submissionService');

const PHOTO = ['photo', 'photowalk'];
const PER_RUN = 200;
// Per event: where the last look stopped (files added to the category after it), and the files
// that were checked and did not pass (not tried again until the server restarts).
const since = new Map();
const refused = new Map();

const catName = (c) => String(c || '').trim().replace(/^https?:\/\/[^/]+\/wiki\//, '').replace(/^(Category|বিষয়শ্রেণী|বিষয়শ্রেণি)\s*:\s*/i, '').replace(/_/g, ' ').trim();

// Files added to the category from `from` on, oldest first: [{ title, at }].
async function added(category, from, skip) {
  const out = [];
  let cont = {};
  for (let i = 0; i < 20 && out.length < PER_RUN; i += 1) {
    const d = await wikiApi.get('commonswiki', { action: 'query', list: 'categorymembers', cmtitle: 'Category:' + category, cmtype: 'file', cmsort: 'timestamp', cmdir: 'newer', cmprop: 'title|timestamp', cmlimit: 'max', ...(from ? { cmstart: from.toISOString() } : {}), ...cont });
    for (const m of d?.query?.categorymembers || []) if (!skip.has(m.title)) out.push({ title: m.title, at: m.timestamp });
    if (!d?.continue) break;
    cont = d.continue;
  }
  return out.slice(0, PER_RUN);
}

// File title → its uploader (the first version's author).
async function uploaders(titles) {
  const out = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const d = await wikiApi.get('commonswiki', { action: 'query', prop: 'imageinfo', iiprop: 'user', iidir: 'newer', iilimit: 1, titles: titles.slice(i, i + 50).join('|') });
    for (const p of d?.query?.pages || []) { const u = p.imageinfo && p.imageinfo[0] && p.imageinfo[0].user; if (u) out.set(p.title, u); }
  }
  return out;
}

async function runOne(contest, settings, wikis) {
  const tc = readTypeConfig(contest.type, settings.typeConfig);
  const category = catName(tc.requiredCategory);
  if (!tc.autoFromCategory || !category) return 0;
  const participating = wikis.filter((w) => w.status !== 'pending');
  if (!participating.some((w) => w.wiki === 'commonswiki')) return 0;
  const known = new Set((await prisma.submission.findMany({ where: { contestId: contest.id, wiki: 'commonswiki' }, select: { title: true } })).map((s) => s.title));
  if (!refused.has(contest.id)) refused.set(contest.id, new Set());
  const no = refused.get(contest.id);
  const skip = new Set([...known, ...no]);
  const from = since.get(contest.id) || contest.submissionOpensAt || contest.startDate || null;
  const files = await added(category, from, skip);
  if (!files.length) return 0;
  const who = await uploaders(files.map((f) => f.title));
  // The event's team is the one bringing the photos in (shown as who submitted them).
  const actor = contest.createdById ? await prisma.user.findUnique({ where: { id: contest.createdById } }) : null;
  const effective = require('./roundService').overlay(contest, settings);
  const byPerson = new Map();
  for (const f of files) {
    const name = who.get(f.title);
    if (!name) { no.add(f.title); continue; }
    if (!byPerson.has(name)) byPerson.set(name, []);
    byPerson.get(name).push(f.title);
  }
  let created = 0;
  for (const [name, titles] of byPerson) {
    const person = await users.findOrImport(name).catch(() => null);
    if (!person) { titles.forEach((t) => no.add(t)); continue; }
    for (let i = 0; i < titles.length; i += submissionService.MAX_BATCH) {
      const part = titles.slice(i, i + submissionService.MAX_BATCH);
      const items = await submissionService.prepare({ contest, settings: effective, participantId: person.id, text: part.join('\n'), eventWikis: participating, defaultWiki: 'commonswiki' }).catch(() => []);
      items.filter((it) => !it.ok).forEach((it) => no.add(it.meta ? it.meta.title : it.input));
      const ok = items.filter((it) => it.ok).map((it) => ({ ...it, meta: { ...it.meta, importedFrom: 'commons' } }));
      if (!ok.length) continue;
      const roles = await membershipService.activeRoles(contest.id, person.id);
      const commons = participating.find((w) => w.wiki === 'commonswiki');
      const saved = await submissionService.save({
        actor: actor || person,
        contest,
        settings: effective,
        participant: person,
        items: ok,
        ensureParticipant: roles.includes('participant') ? null : (tx) => membershipService.joinInTx(tx, { user: person, contest, wiki: commons ? commons.wiki : '' }),
      }).catch((e) => { console.error(`Commons intake "${contest.title}": ${e.message}`); return []; });
      created += saved.length;
    }
  }
  // Next time, from the newest file looked at (a little before, in case two share the second).
  const last = files[files.length - 1].at;
  if (last) since.set(contest.id, new Date(new Date(last).getTime() - 1000));
  if (created) await require('./auditService').record({ actorId: actor ? actor.id : null, contestId: contest.id, action: 'entries.imported', entityType: 'Contest', entityId: contest.id, details: { source: 'commons', category, created } }).catch(() => null);
  return created;
}

async function sweep() {
  const events = await prisma.contest.findMany({ where: { status: 'active', deletedAt: null, type: { in: PHOTO } }, include: { settings: true, wikis: true } });
  let n = 0;
  for (const { settings, wikis, ...contest } of events) {
    if (!settings) continue;
    try { n += await runOne(contest, settings, wikis); } catch (err) { console.error(`Commons intake "${contest.title}" failed: ${err.message}`); }
  }
  return n;
}

// One event, now (after its settings change).
async function runNow(contestId) {
  const e = await prisma.contest.findUnique({ where: { id: contestId }, include: { settings: true, wikis: true } });
  if (!e || !e.settings || e.deletedAt || e.status !== 'active' || !PHOTO.includes(e.type)) return 0;
  const { settings, wikis, ...contest } = e;
  since.delete(contest.id);
  refused.delete(contest.id);
  return runOne(contest, settings, wikis);
}

module.exports = { sweep, runNow };
