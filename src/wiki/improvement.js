// Improved (expanded) articles: what the page was like when the event began, and what was added since.
// An article created before the event's start is an improvement; one created during it is new.
const wikiApi = require('./wikiApi');
const words = require('./wordCount');

const norm = (u) => String(u || '').replace(/_/g, ' ').trim().toLowerCase();

// Created before the event's start (only when both are known).
function isImprovement(meta, start) {
  if (!meta || !meta.exists || !meta.createdAt || !start) return false;
  return new Date(meta.createdAt).getTime() < new Date(start).getTime();
}

/**
 * The page at the event's start (the baseline) and what changed since, up to the end (or now).
 * meta: the page's current metadata (wordCount, sizeBytes, pageId).
 * Returns { baseRevId, baseAt, baseWords, baseBytes, addedWords, addedBytes, ownBytes, ownShare, editors, own }.
 * ownShare: the participant's share (%) of the bytes added in the window, by their own edits.
 */
async function measure({ wiki, meta, start, end, username }) {
  const pageId = String(meta.pageId);
  const from = new Date(start).toISOString();
  const to = (end && new Date(end).getTime() < Date.now() ? new Date(end) : new Date()).toISOString();
  const baseData = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', pageids: pageId, rvstart: from, rvdir: 'older', rvlimit: '1', rvprop: 'ids|size|timestamp|content', rvslots: 'main' });
  const base = baseData.query?.pages?.[0]?.revisions?.[0];
  if (!base) return null;
  const baseWords = words.countZtools(base.slots?.main?.content || '', wiki);
  const baseBytes = base.size || 0;

  // Every edit in the window: who added how many bytes (size after minus size before).
  const byUser = new Map();
  let prev = baseBytes;
  let cont = {};
  let edits = 0;
  for (let round = 0; round < 10; round += 1) {
    const data = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', pageids: pageId, rvprop: 'ids|user|size', rvstart: from, rvend: to, rvdir: 'newer', rvlimit: '500', ...cont });
    for (const r of data.query?.pages?.[0]?.revisions || []) {
      const d = (r.size || 0) - prev;
      prev = r.size || 0;
      edits += 1;
      if (d > 0) byUser.set(r.user || '', (byUser.get(r.user || '') || 0) + d);
    }
    if (!data.continue) break;
    cont = data.continue;
  }
  // Bots (link rescuers and the like) don't count toward anyone's share.
  const grown = [...byUser.entries()].filter(([u]) => !/bot$/i.test(u) || norm(u) === norm(username)).reduce((a, [, b]) => a + b, 0);
  const ownBytes = [...byUser.entries()].filter(([u]) => norm(u) === norm(username)).reduce((a, [, b]) => a + b, 0);
  const currentWords = meta.wordCount != null ? meta.wordCount : baseWords;
  return {
    baseRevId: base.revid,
    baseAt: base.timestamp,
    baseWords,
    baseBytes,
    addedWords: Math.max(0, currentWords - baseWords),
    addedBytes: (meta.sizeBytes ?? baseBytes) - baseBytes,
    ownBytes,
    ownShare: grown ? Math.round((ownBytes / grown) * 100) : 0,
    editors: [...byUser.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([user, bytes]) => ({ user, bytes })),
    edits,
  };
}

// The words an entry counts for: words added for an improvement, else the article's words.
function countedWords(meta) {
  if (meta && meta.improvement && meta.improvement.addedWords != null) return meta.improvement.addedWords;
  return meta ? meta.wordCount ?? null : null;
}

// Fills meta.kind (new | improved) and, for an improvement, meta.improvement. Never throws.
async function annotate(meta, { contest, username }) {
  if (!meta || !meta.exists || meta.ns !== 0 || !['writing', 'editathon'].includes(contest.type)) return meta;
  if (!isImprovement(meta, contest.startDate)) { meta.kind = 'new'; return meta; }
  meta.kind = 'improved';
  if (username) {
    try {
      meta.improvement = await measure({ wiki: meta.wiki, meta, start: contest.startDate, end: contest.endDate, username });
    } catch (err) {
      console.warn('improvement:', err.message);
    }
  }
  return meta;
}

module.exports = { isImprovement, measure, countedWords, annotate };
