const env = require('../config/env');
const { dbnameToHost } = require('./wikiUrls');

const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX = 500;
const cache = new Map();

class WikiApiError extends Error {}

function apiUrl(wiki) {
  if (env.wikimedia.apiUrlTemplate) return env.wikimedia.apiUrlTemplate.replace('{wiki}', wiki);
  const host = dbnameToHost(wiki);
  if (!host) throw new WikiApiError(`Unknown wiki "${wiki}".`);
  return `https://${host}/w/api.php`;
}

// GET against the MediaWiki Action API. Responses are cached briefly so a
// preview followed by a confirm doesn't hit the wiki twice. The cache is capped by entries and by
// size (big page texts would otherwise pile up in memory). When the wiki is busy (maxlag, 429,
// 503) the request waits as the wiki asks, at most 10 s, and tries again, twice at most.
const CACHE_BYTES = 20 * 1024 * 1024;
let cacheBytes = 0;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function remember(key, data, bytes) {
  if (bytes > CACHE_BYTES / 10) return; // one huge answer is not worth keeping
  while (cache.size && (cache.size >= CACHE_MAX || cacheBytes + bytes > CACHE_BYTES)) {
    const [oldKey, old] = cache.entries().next().value;
    cache.delete(oldKey);
    cacheBytes -= old.bytes;
  }
  cache.set(key, { data, bytes, expires: Date.now() + CACHE_TTL_MS });
  cacheBytes += bytes;
}

async function get(wiki, params) {
  const url = new URL(apiUrl(wiki));
  url.search = new URLSearchParams({ format: 'json', formatversion: '2', maxlag: '5', ...params }).toString();
  const key = url.toString();
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.data;
  if (hit) { cache.delete(key); cacheBytes -= hit.bytes; }

  for (let attempt = 0; ; attempt += 1) {
    let response;
    try {
      response = await fetch(url, { headers: { 'User-Agent': env.userAgent }, signal: AbortSignal.timeout(15000) });
    } catch (err) {
      throw new WikiApiError(`Could not reach ${wiki}: ${err.message}`);
    }
    const busyHttp = response.status === 429 || response.status === 503;
    const text = busyHttp ? '' : await response.text();
    let data = null;
    if (!busyHttp && response.ok) {
      try { data = JSON.parse(text); } catch { throw new WikiApiError(`${wiki} sent an answer that could not be read.`); }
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

module.exports = { WikiApiError, get, apiUrl };
