// The last runs of each event wiki's Fountain/Feather sync (hourly or by hand), for its organizers: when it
// ran, who started it, what it brought and what went wrong. Kept in SiteSetting under `sync:w<wikiId>`, the
// newest first, at most KEEP runs; recording never makes a sync fail.
import { prisma } from '@zury/db';

export interface SyncRun {
  at: string; // ISO, UTC
  kind: 'fountain' | 'feather';
  by: string | null; // who started it by hand; null: the hourly run
  ok: boolean;
  added?: number;
  updated?: number;
  decided?: number;
  total?: number;
  error?: string;
  secs: number;
}

const KEEP = 20;
const keyOf = (wikiId: number) => `sync:w${wikiId}`;
const chains = new Map<string, Promise<void>>(); // one write at a time per key (this process)

function parse(value: string | null | undefined): SyncRun[] {
  try { const v = JSON.parse(value || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}

/** One run done: { added, updated, … } when it worked, the error when it did not. */
export async function record(wikiId: number, kind: SyncRun['kind'], { actorId, started, result, error }: { actorId: number | null; started: number; result?: { added: number; updated: number; decided?: number; total: number } | null; error?: unknown }): Promise<void> {
  const key = keyOf(wikiId);
  const write = async () => {
    const by = actorId ? (await prisma.user.findUnique({ where: { id: actorId }, select: { username: true } }))?.username || null : null;
    const msg = error ? String((error as Error).message || error).split('\n')[0].trim().slice(0, 300) : '';
    const run: SyncRun = { at: new Date().toISOString(), kind, by, ok: !error, secs: Math.round((Date.now() - started) / 1000), ...(result && { added: result.added, updated: result.updated, decided: result.decided || 0, total: result.total }), ...(error ? { error: msg || 'Failed' } : {}) };
    const row = await prisma.siteSetting.findUnique({ where: { key } });
    const value = JSON.stringify([run, ...parse(row && row.value)].slice(0, KEEP));
    await prisma.siteSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
  };
  const next = (chains.get(key) || Promise.resolve()).then(write).catch((err) => console.warn(`Sync log ${key}: ${(err as Error).message}`));
  chains.set(key, next);
  await next;
  if (chains.get(key) === next) chains.delete(key);
}

/** The runs of these event wikis, newest first. */
export async function forWikis(ids: number[]): Promise<Map<number, SyncRun[]>> {
  const out = new Map<number, SyncRun[]>();
  if (!ids.length) return out;
  const rows = await prisma.siteSetting.findMany({ where: { key: { in: ids.map(keyOf) } } }).catch(() => []);
  for (const r of rows) out.set(Number(r.key.slice(6)), parse(r.value));
  return out;
}
