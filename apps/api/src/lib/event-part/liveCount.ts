import { prisma } from '@zury/db';
import { config, articleWatch } from '@zury/core';
import type { Loose } from '@zury/core';
import { checkEvent } from './patrolWatch';

const STREAM = 'https://stream.wikimedia.org/v2/stream/recentchange';
const DEBOUNCE_MS = 20_000;
const INDEX_MS = 60_000;
const FLUSH_MS = 5_000;
const IDLE_MS = 2 * 60_000;
const PER_MINUTE = 60;

const keyOf = (wiki: string, title: string) => `${wiki}\u0000${String(title).replace(/_/g, ' ').trim()}`;

let tracked = new Map<string, { contestId: number; id: number }[]>();
let wikis = new Set<string>();
const pending = new Map<string, number>();
let lastEventId = '';
let controller: AbortController | null = null;
let budget: number[] = [];

async function reindex(): Promise<void> {
  const events = await prisma.contest.findMany({
    where: { deletedAt: null, status: { notIn: ['draft', 'cancelled', 'completed', 'archived'] }, type: { in: ['writing', 'editathon'] } },
    select: { id: true, status: true, endDate: true },
  });
  const running = events.filter((e) => articleWatch.running(e)).map((e) => e.id);
  const next = new Map<string, { contestId: number; id: number }[]>();
  if (running.length) {
    const rows = await prisma.submission.findMany({
      where: { contestId: { in: running }, entryType: 'article', status: { not: 'withdrawn' } },
      select: { id: true, contestId: true, wiki: true, title: true },
    });
    for (const r of rows) {
      const k = keyOf(r.wiki, r.title);
      next.set(k, [...(next.get(k) || []), { contestId: r.contestId, id: r.id }]);
    }
  }
  tracked = next;
  wikis = new Set([...next.keys()].map((k) => k.split('\u0000')[0]));
}

function seen(change: Loose): void {
  if (!change || !wikis.has(change.wiki)) return;
  const titles = [change.title];
  if (change.type === 'log' && change.log_type === 'move' && change.log_params && change.log_params.target) titles.push(change.log_params.target);
  else if (!['edit', 'new'].includes(change.type)) return;
  for (const title of titles) {
    const k = keyOf(change.wiki, title);
    if (tracked.has(k)) pending.set(k, Date.now() + DEBOUNCE_MS);
  }
}

async function flush(): Promise<void> {
  const now = Date.now();
  budget = budget.filter((t) => now - t < 60_000);
  const due = [...pending].filter(([, at]) => at <= now).map(([k]) => k);
  const byEvent = new Map<number, number[]>();
  for (const k of due) {
    if (budget.length >= PER_MINUTE) break;
    pending.delete(k);
    for (const e of tracked.get(k) || []) {
      budget.push(now);
      byEvent.set(e.contestId, [...(byEvent.get(e.contestId) || []), e.id]);
    }
  }
  for (const [contestId, ids] of byEvent) {
    const row = await prisma.contest.findUnique({ where: { id: contestId }, include: { settings: true } });
    if (!row || !row.settings) continue;
    const { settings, ...contest } = row as Loose;
    await checkEvent(contest, settings, { ids }).catch((err: Error) => console.error(`Live recount "${contest.title}": ${err.message}`));
  }
}

async function follow(): Promise<void> {
  controller = new AbortController();
  const ctl = controller;
  let idle = setTimeout(() => ctl.abort(), IDLE_MS);
  try {
    const res = await fetch(STREAM, { headers: { 'User-Agent': config.userAgent, Accept: 'text/event-stream', ...(lastEventId && { 'Last-Event-ID': lastEventId }) }, signal: ctl.signal });
    if (!res.ok || !res.body) throw new Error(`stream answered ${res.status}`);
    const decoder = new TextDecoder();
    let buf = '';
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      clearTimeout(idle);
      idle = setTimeout(() => ctl.abort(), IDLE_MS);
      if (!wikis.size) { ctl.abort(); break; }
      buf += decoder.decode(chunk, { stream: true });
      let cut: number;
      while ((cut = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, cut);
        buf = buf.slice(cut + 2);
        let data = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('data:')) data += line.slice(5).trim();
          else if (line.startsWith('id:')) lastEventId = line.slice(3).trim();
        }
        if (!data) continue;
        try { seen(JSON.parse(data)); } catch {}
      }
      if (buf.length > 1_000_000) buf = '';
    }
  } finally {
    clearTimeout(idle);
    controller = null;
  }
}

export function startLiveCount(): void {
  let wait = 5_000;
  const loop = async () => {
    for (;;) {
      if (!wikis.size) { await new Promise((r) => setTimeout(r, INDEX_MS)); continue; }
      const started = Date.now();
      await follow().catch((err: Error) => { if (err.name !== 'AbortError') console.error(`Live recount stream: ${err.message}`); });
      wait = Date.now() - started > 5 * 60_000 ? 5_000 : Math.min(wait * 2, 5 * 60_000);
      await new Promise((r) => setTimeout(r, wait));
    }
  };
  const index = () => reindex().catch((err: Error) => console.error(`Live recount index: ${err.message}`));
  let flushing = false;
  index().then(() => { loop(); });
  setInterval(index, INDEX_MS).unref();
  setInterval(() => {
    if (flushing || !pending.size) return;
    flushing = true;
    flush().catch((err: Error) => console.error(`Live recount: ${err.message}`)).finally(() => { flushing = false; });
  }, FLUSH_MS).unref();
}
