// An entry leaves the event (withdrawn by its participant, removed or deleted by an organizer or reviewer):
// the event text Zury itself put on the wiki for it (recorded on the entry as metadata "placed") comes off
// again, through the same wiki edits that put it there, with the login of whoever took the entry out.
// Only that exact text, only where it stands on its own lines, and not while any other entry on the same
// page (in any event) still needs it. The edits wait in a queue per person and go out one every few seconds,
// so a bulk removal doesn't fire hundreds of edits at once. Failures are only logged and never stop the
// removal. The event's "untemplate" rule turns it off. (The queue lives in memory: a restart drops it.)
import { prisma } from '@zury/db';
import { participation } from '@zury/core';
import type { Loose } from '@zury/core';
import { removeTexts, summaryFor } from './eventText';
import { textsOf } from '../event-org/talkJobs';

const GAP_MS = 4000;
const MAX_QUEUED = 2000;
type Job = { token: unknown; sub: Loose; summary: string; log: Loose };
const queues = new Map<string, Job[]>();

const parse = (s: unknown): Loose => { try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

// The texts of this entry that no other active entry on the page still needs: one that recorded the same
// text, or whose event puts that same text there now.
async function stillNeeded(sub: Loose, placed: { talk?: string; article?: string }): Promise<{ talk: boolean; article: boolean }> {
  const others = await prisma.submission.findMany({ where: { wiki: sub.wiki, title: sub.title, status: { not: 'withdrawn' }, NOT: { id: sub.id } }, select: { contestId: true, metadata: true }, take: 500 });
  const need = { talk: false, article: false };
  if (!others.length) return need;
  const cids = [...new Set(others.map((o) => o.contestId))];
  const [contests, settings] = await Promise.all([
    prisma.contest.findMany({ where: { id: { in: cids } }, select: { id: true, type: true } }),
    prisma.contestSettings.findMany({ where: { contestId: { in: cids } } }),
  ]);
  for (const o of others) {
    const p = parse(o.metadata).placed || {};
    const c = contests.find((x) => x.id === o.contestId);
    const st = settings.find((x) => x.contestId === o.contestId);
    const now = c && st ? textsOf(c, st) : { talkText: '', articleText: '' };
    if (placed.talk && (p.talk === placed.talk || now.talkText === placed.talk)) need.talk = true;
    if (placed.article && (p.article === placed.article || now.articleText === placed.article)) need.article = true;
  }
  return need;
}

async function runOne({ token, sub, summary }: Job): Promise<void> {
  const placed = parse(sub.metadata).placed || {};
  if (!placed.talk && !placed.article) return;
  const need = await stillNeeded(sub, placed);
  const talk = need.talk ? undefined : placed.talk;
  const article = need.article ? undefined : placed.article;
  if (!talk && !article) return;
  await removeTexts({ token, submission: sub, talk, article, summary });
}

async function drain(key: string): Promise<void> {
  const q = queues.get(key);
  while (q && q.length) {
    const job = q.shift()!;
    try {
      await runOne(job);
    } catch (e) {
      job.log?.warn(`event texts not removed from ${job.sub.wiki}:${job.sub.title}: ${(e as Error).message}`);
    }
    if (q.length) await sleep(GAP_MS);
  }
  queues.delete(key);
}

// subs: the entries as they were (with their metadata), so deleted ones can still be undone.
export function untemplateLater({ req, contest, settings, base, subs }: { req: Loose; contest: Loose; settings: Loose; base: string; subs: Loose[] }): void {
  try {
    if (participation.read(settings).rules.untemplate === 'off') return;
    const list = subs.filter((s) => s && s.entryType === 'article' && String(s.metadata || '').includes('"placed"'));
    if (!list.length) return;
    const token = req.session && req.session.wikimediaToken;
    if (!token) { req.log?.info(`event texts not removed from ${list.length} entries: no Wikimedia login`); return; }
    const summary = summaryFor({ settings, contest, url: `${req.protocol}://${req.headers.host}${base}` });
    const key = String((req.user && req.user.id) || 'anon');
    const running = queues.has(key);
    const q = queues.get(key) || [];
    for (const sub of list) if (q.length < MAX_QUEUED) q.push({ token, sub, summary, log: req.log });
    queues.set(key, q);
    if (!running) setImmediate(() => { drain(key).catch(() => queues.delete(key)); });
  } catch (e) {
    req.log?.warn(`event texts not removed: ${(e as Error).message}`);
  }
}
