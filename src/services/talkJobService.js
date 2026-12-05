// The talk-page template queue: the event's texts (template on the talk page, text in the article)
// for entries that don't have them yet. A dry run first shows what would be posted where; queued
// jobs then run a few at a time with the organizer's login, and each ends done or failed (with why).
const prisma = require('../config/prisma');
const wikiApi = require('../wiki/wikiApi');
const ets = require('./eventTextService');
const { readTypeConfig } = require('../events/eventTypes');

function textsOf(contest, settings) {
  const tc = readTypeConfig(contest.type, settings.typeConfig);
  return {
    talkText: (tc.talkText || (tc.entryTemplateOnTalk !== false ? tc.entryTemplate : '') || '').trim(),
    articleText: (tc.articleText || (tc.entryTemplateOnTalk === false ? tc.entryTemplate : '') || '').trim(),
  };
}

// Dry run: every article entry, and whether its talk page (or article) already has the text.
async function plan(contest, settings) {
  const { talkText, articleText } = textsOf(contest, settings);
  if (!talkText && !articleText) return { talkText, articleText, rows: [] };
  const entries = await prisma.submission.findMany({ where: { contestId: contest.id, entryType: 'article', status: { not: 'withdrawn' } }, select: { id: true, wiki: true, title: true }, orderBy: { id: 'asc' }, take: 5000 });
  const jobs = new Map((await prisma.talkJob.findMany({ where: { contestId: contest.id }, select: { submissionId: true, status: true, error: true } })).map((j) => [j.submissionId, j]));
  const rows = entries.map((e) => ({ ...e, page: talkText ? `Talk:${e.title}` : e.title, job: jobs.get(e.id) || null, has: null }));
  // Read the pages 50 at a time (public API) to see which already carry the text.
  const byWiki = new Map();
  for (const r of rows) { if (!r.job || r.job.status !== 'done') { if (!byWiki.has(r.wiki)) byWiki.set(r.wiki, []); byWiki.get(r.wiki).push(r); } }
  const needle = talkText || articleText;
  for (const [wiki, list] of byWiki) {
    for (let i = 0; i < list.length && i < 1000; i += 50) {
      const part = list.slice(i, i + 50);
      const d = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: part.map((r) => r.page).join('|') }).catch(() => null);
      const pages = (d && d.query && d.query.pages) || [];
      const norm = new Map(((d && d.query && d.query.normalized) || []).map((n) => [n.to, n.from]));
      for (const p of pages) {
        const from = norm.get(p.title) || p.title;
        const r = part.find((x) => x.page === from || x.page === p.title);
        if (!r) continue;
        const text = p.revisions && p.revisions[0] && p.revisions[0].slots && p.revisions[0].slots.main ? p.revisions[0].slots.main.content || '' : '';
        r.has = text.includes(needle);
      }
    }
  }
  return { talkText, articleText, rows };
}

// Queue the entries that still need the text (from a fresh dry run).
async function queue({ actor, contest, settings }) {
  const p = await plan(contest, settings);
  const todo = p.rows.filter((r) => r.has === false && (!r.job || r.job.status !== 'done'));
  for (const r of todo) {
    await prisma.talkJob.upsert({
      where: { contestId_submissionId: { contestId: contest.id, submissionId: r.id } },
      update: { status: 'waiting', error: '' },
      create: { contestId: contest.id, submissionId: r.id, wiki: r.wiki, page: r.page, createdById: actor.id },
    });
  }
  return todo.length;
}

// Runs up to `n` waiting jobs with this person's login. Returns the counts after.

// One run per event at a time: a second click (or a second organizer) while posts are going out
// waits for nothing and posts nothing, so no one gets the same message twice.
const busy_run = new Set();
async function run(opts) {
  const key = opts.contest.id;
  if (busy_run.has(key)) return counts(opts.contest.id);
  busy_run.add(key);
  try {
    return await runNow(opts);
  } finally {
    busy_run.delete(key);
  }
}

async function runNow({ contest, settings, token, url, n = 5 }) {
  const { talkText, articleText } = textsOf(contest, settings);
  const summary = ets.summaryFor({ settings, contest, url });
  const jobs = await prisma.talkJob.findMany({ where: { contestId: contest.id, status: 'waiting' }, orderBy: { id: 'asc' }, take: n });
  for (const j of jobs) {
    const sub = await prisma.submission.findUnique({ where: { id: j.submissionId }, select: { id: true, wiki: true, title: true, entryType: true } });
    try {
      if (!sub) throw new Error('The entry no longer exists.');
      if (!token) throw new Error('Log out and in again: your Wikimedia login is needed to edit.');
      await ets.addTexts({ token, submission: sub, talkText, articleText, summary });
      await prisma.talkJob.update({ where: { id: j.id }, data: { status: 'done', error: '', doneAt: new Date() } });
    } catch (e) {
      await prisma.talkJob.update({ where: { id: j.id }, data: { status: 'failed', error: String(e.message || e).slice(0, 2000) } });
    }
  }
  return counts(contest.id);
}

async function counts(contestId) {
  const rows = await prisma.talkJob.groupBy({ by: ['status'], where: { contestId }, _count: { _all: true } });
  const out = { waiting: 0, done: 0, failed: 0 };
  for (const r of rows) out[r.status] = r._count._all;
  return out;
}

const failed = (contestId) => prisma.talkJob.findMany({ where: { contestId, status: 'failed' }, orderBy: { id: 'asc' }, take: 200 });
const retry = (contestId) => prisma.talkJob.updateMany({ where: { contestId, status: 'failed' }, data: { status: 'waiting', error: '' } });

module.exports = { textsOf, plan, queue, run, counts, failed, retry };
