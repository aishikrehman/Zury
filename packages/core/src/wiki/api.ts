// GET against the MediaWiki Action API.
//
// Responses are cached briefly so a preview followed by a confirm doesn't hit the wiki twice.
// The cache is capped by entries and by size (big page texts would otherwise pile up in memory).
// When the wiki is busy (maxlag, 429, 503) the request waits as the wiki asks, at most 10 s,
// and tries again, twice at most.
import { config } from '../config';
import { dbnameToHost } from './urls';

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 500;
const CACHE_BYTES = 20 * 1024 * 1024;

// The API's answers are loosely shaped JSON; each caller reads what it asked for.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WikiResponse = any;

interface Cached {
  data: WikiResponse;
  bytes: number;
  expires: number;
}
const cache = new Map<string, Cached>();
let cacheBytes = 0;

export class WikiApiError extends Error {}

export function apiUrl(wiki: string): string {
  // A plain wiki name only, also for the template: a name may not carry a host, a path or a fragment.
  if (typeof wiki !== 'string' || !/^[a-z0-9_]{1,64}$/.test(wiki)) throw new WikiApiError(`Unknown wiki "${String(wiki).slice(0, 64)}".`);
  if (config.apiUrlTemplate) return config.apiUrlTemplate.replace('{wiki}', wiki);
  const host = dbnameToHost(wiki);
  if (!host) throw new WikiApiError(`Unknown wiki "${wiki}".`);
  return `https://${host}/w/api.php`;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function remember(key: string, data: WikiResponse, bytes: number): void {
  if (bytes > CACHE_BYTES / 10) return; // one huge answer is not worth keeping
  while (cache.size && (cache.size >= CACHE_MAX || cacheBytes + bytes > CACHE_BYTES)) {
    const [oldKey, old] = cache.entries().next().value as [string, Cached];
    cache.delete(oldKey);
    cacheBytes -= old.bytes;
  }
  cache.set(key, { data, bytes, expires: Date.now() + CACHE_TTL_MS });
  cacheBytes += bytes;
}

export type WikiParams = Record<string, string | number | undefined>;

export async function get(wiki: string, params: WikiParams): Promise<WikiResponse> {
  const url = new URL(apiUrl(wiki));
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (v !== undefined) clean[k] = String(v);
  url.search = new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...clean }).toString();
  const key = url.toString();
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.data;
  if (hit) {
    cache.delete(key);
    cacheBytes -= hit.bytes;
  }

  for (let attempt = 0; ; attempt += 1) {
    let response: Response;
    try {
      response = await fetch(url, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(15000) });
    } catch (err) {
      throw new WikiApiError(`Could not reach ${wiki}: ${(err as Error).message}`);
    }
    const busyHttp = response.status === 429 || response.status === 503;
    const text = busyHttp ? '' : await response.text();
    let data: WikiResponse = null;
    if (!busyHttp && response.ok) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new WikiApiError(`${wiki} sent an answer that could not be read.`);
      }
    }
    const lagged = data && data.error && data.error.code === 'maxlag';
    if ((busyHttp || lagged) && attempt < 2) {
      const after = Number(response.headers.get('retry-after')) || 5;
      await wait(Math.min(10, Math.max(1, after)) * 1000);
      continue;
    }
    if (!response.ok) throw new WikiApiError(`${wiki} returned HTTP ${response.status}.`);
    if (data.error) throw new WikiApiError(`${wiki} API error: ${data.error.info || data.error.code}`);
    remember(key, data, text.length);
    return data;
  }
}
