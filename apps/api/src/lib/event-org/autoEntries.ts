// Article events (writing contests, edit-a-thons) that make their entries by themselves ("Entries by themselves" in the
// settings, typeConfig.autoEntries): an article edited with the event's hashtag in the summary, or put in one of the
// event's categories, comes in as a participant's entry, checked and saved like any submission (one entry per article).
// It works from what contribution tracking (tracking.ts) has found, after each read: every 15 minutes, on opening the
// tracking page and on "check now". Only while submissions are open.
// Whose entry: a hashtag edit is the editor's; a new article (created during the event) is always its creator's;
// an article put in a category is its creator's. Only active participants get entries (in a hashtag-only event,
// whoever used the hashtag has been made a participant by tracking first); nobody blocked from the event or barred on
// Wikimedia (as on the submit page).
// A find that may still become an entry later (its person is not a participant yet, a rule failed, the wiki could not
// be read) waits on a short list and is looked at again on later runs, until the submissions close.
import { prisma } from '@zury/db';
import { wikiApi, effective, eventTypes, participation, submission as subSvc, submissionRules, membership, rounds, audit, banCheck } from '@zury/core';
import type { Loose } from '@zury/core';

export const TYPES = ['writing', 'editathon'];
// Contributions looked at per run (the rest next time).
const PER_RUN = 300;
// Where the last run stopped: the id of the last contribution settled (SiteSetting).
const AFTER = 'autoEntries.after.';
// Finds to look at again (SiteSetting, JSON): at most RETRY_MAX kept, RETRY_PER_RUN of them looked at per run.
const RETRY = 'autoEntries.retry.';
const RETRY_MAX = 500;
const RETRY_PER_RUN = 50;

const jsonList = (v: unknown): string[] => {
  try { const l = JSON.parse(String(v || '[]')); return Array.isArray(l) ? l.map(String).filter(Boolean) : []; } catch { return []; }
};
const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** On for this event: an article event, switched on, with a hashtag or a category, whose entries are not taken from Fountain or Feather. */
export function isOn(contest: Loose, settings: Loose): boolean {
  if (!contest || !settings || !TYPES.includes(contest.type)) return false;
  if (!eventTypes.readTypeConfig(contest.type, settings.typeConfig).autoEntries) return false;
  const via = (participation.read(settings) as Loose).rules?.submitVia;
  if (via === 'fountain' || via === 'feather') return false;
  return jsonList(settings.trackHashtags).length > 0 || jsonList(settings.trackCategories).length > 0;
}

// A find: the page, whose it would be, and where it came from. at: when it was first seen (kept on the retry list).
type Cand = { wiki: string; title: string; name: string; from: 'hashtag' | 'category'; via: string; at: string };
// What became of a find: settled (an entry, already in, never possible), wait (look again later), error (the run failed on it).
type Outcome = 'done' | 'wait' | 'error';
const keyOf = (c: { wiki: string; title: string }) => `${c.wiki}|${c.title}`;

// The first author of each page (title → username); a page that could not be read is left out.
async function creators(wiki: string, titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  await subSvc.mapLimit(titles, 4, async (title: string) => {
    const d = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', titles: title, rvdir: 'newer', rvlimit: 1, rvprop: 'user' }).catch(() => null);
    const p = d?.query?.pages?.[0];
    const u = p && !p.missing && p.revisions && p.revisions[0] && p.revisions[0].user;
    if (u) out.set(title, u);
  });
  return out;
}

async function readSetting(key: string): Promise<string> {
  return (await prisma.siteSetting.findUnique({ where: { key } }))?.value || '';
}
async function writeSetting(key: string, value: string) {
  await prisma.siteSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}
function readRetry(raw: string): Cand[] {
  try { const l = JSON.parse(raw || '[]'); return Array.isArray(l) ? l.filter((c) => c && c.wiki && c.title) : []; } catch { return []; }
}

/** What tracking found since the last run (and the finds waiting from earlier runs), made into entries. */
async function runOne({ contest, settings, eventWikis }: { contest: Loose; settings: Loose; eventWikis: Loose[] }, write = true): Promise<{ created: number; planned: Loose[]; outcomes: Record<string, Outcome> }> {
  const none = { created: 0, planned: [] as Loose[], outcomes: {} as Record<string, Outcome> };
  if (!isOn(contest, settings) || contest.status !== 'active' || contest.deletedAt) return none;
  const wikis = (eventWikis || []).filter((w) => w.status === 'active');
  const parts: Loose[] = wikis.length ? wikis : [{ wiki: contest.primaryWiki, overrides: '{}', status: 'active' }];
  // Only the wikis whose submissions are open now; on each, finds from before they opened are left out.
  const open = new Map<string, { opens: Date | null; ns: number[] }>();
  for (const w of parts) {
    const eff = effective.effectiveFor(contest, settings, w) as Loose;
    if (!submissionRules.submissionWindow(eff.contest).open) continue;
    const opens = eff.contest.submissionOpensAt || eff.contest.startDate;
    const ns = jsonList(eff.settings.eligibleNamespaces).map(Number).filter((n) => Number.isInteger(n) && n >= 0);
    open.set(w.wiki, { opens: opens ? new Date(opens) : null, ns: ns.length ? ns : [0] });
  }
  const retryKey = RETRY + contest.id;
  if (!open.size) {
    // Submissions closed everywhere: nothing waits any more.
    if (write) await prisma.siteSetting.deleteMany({ where: { key: retryKey } });
    return none;
  }

  const key = AFTER + contest.id;
  const after = Number(await readSetting(key)) || 0;
  // Waiting finds: those of wikis whose submissions closed are dropped; the oldest-tried first.
  const waiting = readRetry(await readSetting(retryKey)).filter((c) => open.has(c.wiki));
  const rows = await prisma.contribution.findMany({
    where: { contestId: contest.id, id: { gt: after }, excluded: false, source: { in: ['hashtag', 'participant', 'category'] } },
    orderBy: { id: 'asc' },
    take: PER_RUN,
    select: { id: true, wiki: true, source: true, username: true, pageTitle: true, ns: true, comment: true, timestamp: true },
  });
  if (!rows.length && !waiting.length) return none;

  // The hashtag in an edit summary, as tracking reads it (a participant's tagged edit is kept as "participant").
  const tags = jsonList(settings.trackHashtags).map((h) => `#${h.replace(/^#/, '').toLowerCase()}`);
  const tagIn = (comment: string) => tags.find((t) => new RegExp(`${escRe(t)}(?![\\w-])`).test(String(comment || '').toLowerCase()));
  const now = new Date().toISOString();
  const cands = new Map<string, Cand>();
  // The rows behind each find (a row that is no find at all is settled at once).
  const rowsOf = new Map<string, number[]>();
  for (const r of rows) {
    const o = open.get(r.wiki);
    if (!o || (o.opens && r.timestamp < o.opens) || !o.ns.includes(r.ns)) continue;
    const k = keyOf({ wiki: r.wiki, title: r.pageTitle });
    let c: Cand | null = null;
    if (r.source === 'category') c = { wiki: r.wiki, title: r.pageTitle, name: '', from: 'category', via: String(r.comment || '').replace(/^Category:/i, ''), at: now };
    else {
      const tag = r.username ? tagIn(r.comment) : null;
      if (tag) c = { wiki: r.wiki, title: r.pageTitle, name: r.username, from: 'hashtag', via: tag, at: now };
    }
    if (!c) continue;
    rowsOf.set(k, [...(rowsOf.get(k) || []), r.id]);
    // A hashtag edit names its editor: it wins over a category; the first tagged edit of a page wins.
    const had = cands.get(k);
    if (!had || (had.from === 'category' && c.from === 'hashtag')) cands.set(k, c);
  }
  // Waiting finds come back (at most RETRY_PER_RUN), unless a new row has found the page again.
  const again = waiting.slice(0, RETRY_PER_RUN);
  const later = waiting.slice(RETRY_PER_RUN);
  for (const c of again) {
    const k = keyOf(c);
    const had = cands.get(k);
    if (!had) cands.set(k, { ...c });
    else had.at = c.at < had.at ? c.at : had.at;
  }
  for (const c of later) cands.delete(keyOf(c));

  const outcomes: Record<string, Outcome> = {};
  const settle = (k: string, o: Outcome) => {
    // An error outranks a wait, a wait outranks done (a page may be tried for two people in one run).
    const was = outcomes[k];
    if (!was || o === 'error' || (o === 'wait' && was === 'done')) outcomes[k] = o;
  };

  // Never a second entry of the same article, nor one taken back by its participant.
  const titles = [...new Set([...cands.values()].map((c) => c.title))];
  const taken = new Set<string>();
  for (let i = 0; i < titles.length; i += 500) {
    const subs = await prisma.submission.findMany({ where: { contestId: contest.id, title: { in: titles.slice(i, i + 500) } }, select: { wiki: true, title: true } });
    subs.forEach((s) => taken.add(keyOf(s)));
  }
  const todo: Cand[] = [];
  for (const [k, c] of cands) { if (taken.has(k)) settle(k, 'done'); else todo.push(c); }

  // Pages from a category: their creator (a page that could not be read waits).
  const byWiki = new Map<string, Cand[]>();
  for (const c of todo.filter((x) => x.from === 'category' && !x.name)) byWiki.set(c.wiki, [...(byWiki.get(c.wiki) || []), c]);
  for (const [wiki, list] of byWiki) {
    const who = await creators(wiki, list.map((c) => c.title));
    list.forEach((c) => { c.name = who.get(c.title) || ''; if (!c.name) settle(keyOf(c), 'wait'); });
  }

  const effSettings = rounds.overlay(contest, settings);
  // The person, when they may have entries: an active participant, not blocked from the event, not barred on Wikimedia.
  const allowed = new Map<string, Loose | null>();
  const participant = async (name: string, wiki: string): Promise<Loose | null> => {
    const k = `${name}\n${wiki}`;
    if (allowed.has(k)) return allowed.get(k)!;
    const user = name ? await prisma.user.findUnique({ where: { username: name } }) : null;
    let ok: Loose | null = user && (await membership.activeRoles(contest.id, user.id)).includes('participant') ? user : null;
    if (ok && (await membership.isBlocked(contest.id, ok.id))) ok = null;
    if (ok && (await banCheck.wikimediaBans(ok as { username: string }, wiki)).length) ok = null;
    allowed.set(k, ok);
    return ok;
  };

  let created = 0;
  const planned: Loose[] = [];
  const handOver: Cand[] = [];
  const pass = async (list: Cand[], second: boolean) => {
    const groups = new Map<string, Cand[]>();
    for (const c of list) { if (!c.name) continue; const g = `${c.name}\n${c.wiki}`; groups.set(g, [...(groups.get(g) || []), c]); }
    for (const [g, group] of groups) {
      const [name, wiki] = g.split('\n');
      const person = await participant(name, wiki);
      // Not (yet) a participant, or not allowed now: looked at again later.
      if (!person) { group.forEach((c) => settle(keyOf(c), 'wait')); continue; }
      for (let i = 0; i < group.length; i += subSvc.MAX_BATCH) {
        const part = group.slice(i, i + subSvc.MAX_BATCH);
        const of = new Map(part.map((c) => [c.title, c]));
        let items: Loose[];
        try {
          items = await subSvc.prepare({ contest, settings: effSettings, participantId: person.id, participantName: person.username, text: part.map((c) => c.title).join('\n'), eventWikis: parts, defaultWiki: wiki });
        } catch (e) {
          console.error(`Automatic entries "${contest.title}": ${(e as Error).message}`);
          part.forEach((c) => settle(keyOf(c), 'error'));
          continue;
        }
        const seen = new Set<string>();
        const ok: Loose[] = [];
        for (const it of items) {
          const c = of.get(it.input);
          if (!c) continue;
          seen.add(c.title);
          const k = keyOf(c);
          if (!it.ok || !it.meta) {
            const reasons: string[] = it.reasons || [];
            // Already in the event, or the page is gone: settled. A rule that failed, or a wiki that could not be read: later.
            settle(k, reasons.some((r) => /Already submitted|does not exist/.test(r)) ? 'done' : 'wait');
            continue;
          }
          // A new article belongs to whoever created it: handed over once; if they don't take part (yet), it waits for them.
          if (it.meta.entryType === 'article' && it.meta.kind !== 'improved' && it.meta.creator && it.meta.creator !== person.username) {
            if (!second) handOver.push({ ...c, name: it.meta.creator });
            else settle(k, 'wait');
            continue;
          }
          ok.push({ ...it, meta: { ...it.meta, source: 'auto', auto: { from: c.from, via: c.via } } });
        }
        part.filter((c) => !seen.has(c.title)).forEach((c) => settle(keyOf(c), 'error'));
        if (!ok.length) continue;
        planned.push(...ok.map((it) => ({ participant: person.username, wiki: it.meta.wiki, title: it.meta.title, kind: it.meta.kind || 'new', from: it.meta.auto.from, via: it.meta.auto.via, status: it.status })));
        const okKeys = ok.map((it) => keyOf(of.get(it.input)!));
        if (!write) { okKeys.forEach((k) => settle(k, 'done')); continue; }
        let saved: Loose[];
        try {
          saved = await subSvc.save({ actor: person, contest, settings: effSettings, participant: person, items: ok, ensureParticipant: null });
        } catch (e) {
          console.error(`Automatic entries "${contest.title}": ${(e as Error).message}`);
          okKeys.forEach((k) => settle(k, 'error'));
          continue;
        }
        // Saved, or someone else's entry of it came in meanwhile (save skips it): settled either way.
        okKeys.forEach((k) => settle(k, 'done'));
        // The entry's history says where it came from.
        for (const s of saved) {
          const a = ok.find((it) => it.meta.title === s.title)?.meta.auto;
          const note = a ? `Added by itself: ${a.from === 'hashtag' ? a.via : 'Category:' + a.via}` : 'Added by itself';
          await prisma.submissionHistory.updateMany({ where: { submissionId: s.id, action: 'submitted' }, data: { note } }).catch(() => null);
        }
        created += saved.length;
      }
    }
  };
  await pass(todo, false);
  if (handOver.length) await pass(handOver, true);
  // A find nothing was decided about (no person to try) waits.
  for (const k of cands.keys()) if (!outcomes[k]) settle(k, 'wait');

  if (!write) return { created, planned, outcomes };
  // The bookmark goes past every row settled or put on the waiting list; a row whose find failed stops it there.
  const failed = rows.filter((r) => { const k = keyOf({ wiki: r.wiki, title: r.pageTitle }); return rowsOf.get(k)?.includes(r.id) && outcomes[k] === 'error'; });
  const upTo = failed.length ? failed[0].id - 1 : rows.length ? rows[rows.length - 1].id : after;
  // The waiting list: finds still waiting (or failed, if their rows are behind the bookmark: retried runs), then those not
  // looked at this time; the newest are dropped when it is full.
  const keep = (c: Cand) => { const o = outcomes[keyOf(c)]; if (o === 'wait') return true; if (o !== 'error') return false; const ids = rowsOf.get(keyOf(c)); return !ids || ids.every((id) => id <= upTo); };
  const tried = [...cands.values()].filter(keep).map((c) => ({ wiki: c.wiki, title: c.title, name: c.from === 'category' ? '' : c.name, from: c.from, via: c.via, at: c.at }));
  const triedKeys = new Set(tried.map(keyOf));
  const list = [...later.filter((c) => !triedKeys.has(keyOf(c))), ...tried].slice(0, RETRY_MAX);
  if (upTo > after) await writeSetting(key, String(upTo));
  if (list.length || waiting.length) await writeSetting(retryKey, JSON.stringify(list));
  if (created) await audit.record({ actorId: null, contestId: contest.id, action: 'entries.imported', entityType: 'Contest', entityId: contest.id, details: { source: 'auto', created } }).catch(() => null);
  return { created, planned, outcomes };
}

// One run per event at a time; a second ask while one runs gets the same answer.
const running = new Map<number, Promise<number>>();
export function run(args: { contest: Loose; settings: Loose; eventWikis: Loose[] }): Promise<number> {
  const id = args.contest.id;
  const on = running.get(id);
  if (on) return on;
  const p = runOne(args).then((r) => r.created).catch((e: Error) => { console.error(`Automatic entries "${args.contest.title}" failed: ${e.message}`); return 0; }).finally(() => running.delete(id));
  running.set(id, p);
  return p;
}

/** What a run would save now, saving nothing (for checks). */
export function dryRun(args: { contest: Loose; settings: Loose; eventWikis: Loose[] }) {
  return runOne(args, false);
}

/** Every running article event with it on: tracking reads what is new, then the entries are made (from jobs.ts). */
export async function sweep(): Promise<number> {
  const events = await prisma.contest.findMany({
    where: { status: 'active', deletedAt: null, type: { in: TYPES }, settings: { typeConfig: { contains: '"autoEntries":true' } } },
    include: { settings: true, wikis: true },
  });
  const tracking = await import('./tracking');
  let n = 0;
  for (const { settings, wikis, ...contest } of events) {
    if (!settings || !isOn(contest, settings)) continue;
    try {
      await tracking.refresh({ contest, settings, eventWikis: wikis, since: settings.trackedAt ? new Date(settings.trackedAt) : null });
      n += await run({ contest, settings, eventWikis: wikis });
    } catch (e) {
      console.error(`Automatic entries "${contest.title}" failed: ${(e as Error).message}`);
    }
  }
  return n;
}
