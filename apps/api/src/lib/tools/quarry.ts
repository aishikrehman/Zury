// Names from a Quarry query (quarry.wmcloud.org): its last run's result, one column of it.
// Zury does not run the query; whoever wrote it runs it on Quarry when it should be fresh.
import { config } from '@zury/core';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export class QuarryError extends Error {}
export interface QuarryNames { names: string[]; column: string; headers: string[]; id: number }

// "https://quarry.wmcloud.org/query/12345", "quarry.wmcloud.org/query/12345#..." or "12345".
export function queryId(input: unknown): number | null {
  const s = String(input || '').trim();
  const m = s.match(/^(?:https?:\/\/)?quarry\.wmcloud\.org\/query\/(\d+)/i) || s.match(/^(\d+)$/);
  return m ? Number(m[1]) : null;
}

async function fresh(input: unknown, column = ''): Promise<QuarryNames> {
  const id = queryId(input);
  if (!id) throw new QuarryError('Give a Quarry query link, like https://quarry.wmcloud.org/query/12345.');
  let res: Response;
  try {
    res = await fetch(`https://quarry.wmcloud.org/query/${id}/result/latest/0/json`, { headers: { 'User-Agent': config.userAgent, Accept: 'application/json' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
  } catch {
    throw new QuarryError('Quarry could not be reached.');
  }
  if (!res.ok) throw new QuarryError('This Quarry query has no result yet. Run it on Quarry first.');
  let data: Loose;
  try { data = await res.json(); } catch { throw new QuarryError('This Quarry query has no result yet. Run it on Quarry first.'); }
  const headers: string[] = (data.headers || []).map(String);
  if (!headers.length) throw new QuarryError('The Quarry result is empty.');
  // The column: the one named, else the first that looks like user names, else the first.
  let i = column ? headers.findIndex((h) => h.toLowerCase() === String(column).trim().toLowerCase()) : -1;
  if (column && i < 0) throw new QuarryError(`The result has no column "${column}". Columns: ${headers.join(', ')}.`);
  if (i < 0) i = headers.findIndex((h) => /^(user_?name|actor_name|rev_user_text|username|user|name)$/i.test(h));
  if (i < 0) i = headers.findIndex((h) => /user|actor/i.test(h));
  if (i < 0) i = 0;
  const out = new Set<string>();
  for (const row of ((data.rows || []) as unknown[][]).slice(0, 5000)) {
    const v = row[i];
    if (v == null || v === '') continue;
    out.add(String(v).replace(/^(User|User talk|ব্যবহারকারী|ব্যবহারকারী আলাপ):/i, '').replace(/_/g, ' ').trim());
  }
  return { names: [...out].filter(Boolean), column: headers[i], headers, id };
}

// Kept 30 minutes, so moving between the steps of /tools/mass does not ask again.
const kept = new Map<string, { at: number; value: QuarryNames }>();
export async function names(input: unknown, column = ''): Promise<QuarryNames> {
  const key = JSON.stringify([input, column]);
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < 1800000) return hit.value;
  const value = await fresh(input, column);
  if (kept.size > 50) kept.delete(kept.keys().next().value as string);
  kept.set(key, { at: Date.now(), value });
  return value;
}
