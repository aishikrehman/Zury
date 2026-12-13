import { createHash } from 'node:crypto';
import { prisma } from '@zury/db';
import { proofread, wikiApi, effective, eventTypes, submissionRules, submission as subSvc, membership, banCheck, notification, eventContext, rounds, audit } from '@zury/core';
import type { Loose } from '@zury/core';

const ACTIVE = { notIn: ['withdrawn', 'invalid'] };
const CHECKED = ['withdrawn', 'invalid', 'rejected', 'disqualified'];
const CHECKS_PER_RUN = 150;
const AFTER_END_DAYS = 60;

const parse = (s: unknown): Loose => { try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };
const hash = (s: string) => createHash('md5').update(s).digest('hex').slice(0, 12);
const norm = (s: unknown) => String(s || '').replace(/_/g, ' ').trim();

async function readKey(key: string): Promise<string> {
  return (await prisma.siteSetting.findUnique({ where: { key } }))?.value || '';
}
async function writeKey(key: string, value: string) {
  await prisma.siteSetting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

export interface Held {
  key: string; title: string; book: string; n: number | null; kind: 'pr' | 'va'; entryId: number;
  a: { id: number; name: string }; b: { id: number; name: string; rev: number | null; at: string | null };
  reopenedBy: string | null; at: string;
}
const heldKey = (cid: number) => `proofHeld.${cid}`;
export async function heldList(cid: number): Promise<Held[]> {
  const l = parse(await readKey(heldKey(cid)) || '[]');
  return Array.isArray(l) ? l : [];
}
export async function addHeld(cid: number, h: Held): Promise<boolean> {
  const list = await heldList(cid);
  if (list.some((x) => x.key === h.key && x.b.id === h.b.id)) return false;
  await writeKey(heldKey(cid), JSON.stringify([...list.filter((x) => x.key !== h.key), h].slice(-500)));
  return true;
}
export async function dropHeld(cid: number, key: string) {
  const list = await heldList(cid);
  await writeKey(heldKey(cid), JSON.stringify(list.filter((x) => x.key !== key)));
}

export interface Ctx { contest: Loose; settings: Loose; eventWikis: Loose[]; wiki: string; eff: Loose; effSettings: Loose; ps: proofread.ProofSettings; keys: string[]; win: string }

export async function context(contest: Loose, settings: Loose, eventWikis: Loose[]): Promise<Ctx | null> {
  if (contest.type !== 'proofread' || !settings) return null;
  const list = (eventWikis || []).filter((w) => w.status === 'active');
  const ew = list.find((w) => String(w.wiki).endsWith('wikisource')) || list[0] || null;
  const wiki: string = ew ? ew.wiki : contest.primaryWiki;
  if (!wiki) return null;
  const eff = effective.effectiveFor(contest, settings, ew) as Loose;
  const ps = proofread.readSettings(settings);
  const tc = eff.typeConfig || eventTypes.readTypeConfig('proofread', settings.typeConfig);
  const names = await proofread.namespaces(wiki);
  const keys = ((tc.indexPages || []) as string[]).map((b) => String(b).trim()).filter(Boolean).map((b) => proofread.bookKeyOf(b, names.indexNames));
  const win = hash(JSON.stringify([eff.contest.startDate, eff.contest.endDate, Object.entries(ps.books).map(([k, b]) => [k, b.from, b.to, b.ex])]));
  return { contest, settings, eventWikis: list.length ? list : [{ wiki, overrides: '{}', status: 'active' }], wiki, eff, effSettings: rounds.overlay(contest, settings), ps, keys, win };
}

async function lastRevs(wiki: string, ids: number[]): Promise<Map<number, { rev: number; at: string }>> {
  const out = new Map<number, { rev: number; at: string }>();
  for (let i = 0; i < ids.length; i += 50) {
    const d = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', pageids: ids.slice(i, i + 50).join('|'), rvprop: 'ids|timestamp' }).catch(() => null);
    for (const p of ((d && d.query && d.query.pages) || []) as Loose[]) {
      const r = p.revisions && p.revisions[0];
      if (r) out.set(Number(p.pageid), { rev: Number(r.revid), at: String(r.timestamp) });
    }
  }
  return out;
}

const pidOf = (pageKey: string): number | null => { const m = /^[^:]+:(\d+)(:v)?$/.exec(pageKey || ''); return m ? Number(m[1]) : null; };

async function recheck(ctx: Ctx, budget: { left: number }, force: boolean): Promise<number> {
  const { contest, wiki, eff, ps, win } = ctx;
  const rows = await prisma.submission.findMany({
    where: { contestId: contest.id, wiki, status: { notIn: CHECKED } },
    select: { id: true, title: true, pageKey: true, participantId: true, status: true, metadata: true, participant: { select: { username: true } } },
    orderBy: { id: 'asc' },
  });
  if (!rows.length) return 0;
  const latest = await lastRevs(wiki, [...new Set(rows.map((r) => pidOf(r.pageKey)).filter((x): x is number => !!x))]);
  const base = contest.path || `/contest/${contest.id}`;
  const now = new Date().toISOString();
  let changed = 0;
  for (const r of rows) {
    const pid = pidOf(r.pageKey);
    const cur = pid ? latest.get(pid) : null;
    if (!cur) continue;
    const m = parse(r.metadata);
    const chk = m.proofCheck || {};
    if (!force && chk.rev === cur.rev && chk.win === win) continue;
    if (budget.left <= 0) break;
    budget.left -= 1;
    const book = (m.proofread && m.proofread.book) || (await proofread.bookOfPage(wiki, r.title)).key;
    const w = proofread.windowFor(eff.contest, ctx.ps.books[book]);
    const credit = await proofread.pageCredit(wiki, r.title, { start: w.start, end: w.end, user: r.participant ? r.participant.username : null }).catch(() => null);
    if (!credit) continue;
    const isVa = r.pageKey.endsWith(':v');
    const ok = isVa ? credit.va : credit.pr;
    m.proofCheck = { rev: cur.rev, win, at: now };
    if (ok && m.proofread) {
      m.proofread.credit = { ...(m.proofread.credit || {}), pr: credit.pr, va: credit.va, why: null, level: credit.level, proofreader: credit.proofreader, proofreadRev: credit.proofreadRev, proofreadParent: credit.proofreadParent, proofreadAt: credit.proofreadAt, validator: credit.validator, validateRev: credit.validateRev, validateParent: credit.validateParent, validatedAt: credit.validatedAt, reopenedBy: credit.reopenedBy, reopenedAt: credit.reopenedAt, claims: credit.claims.slice(-5) };
    }
    let note: string | null = null;
    if (!m.proofDecision) {
      const me = norm(r.participant && r.participant.username);
      if (!ok && !m.proofRevert) {
        const by = credit.reopenedBy && norm(credit.reopenedBy) !== me ? credit.reopenedBy : null;
        m.proofRevert = { at: now, level: credit.level, by, takenBy: credit.proofreader && norm(credit.proofreader) !== me ? credit.proofreader : null, why: credit.why };
        note = by ? `Reverted on the wiki by ${by}; no points.` : 'Reverted on the wiki; no points.';
        changed += 1;
        await notification.notify(r.participantId, {
          kind: 'entry.proofReverted',
          message: isVa ? 'Your validated page “{title}” in {event} no longer counts: it went back below validated on the wiki.' : 'Your proofread page “{title}” in {event} no longer counts: it went back below proofread on the wiki.',
          params: { title: r.title, event: contest.title },
          link: `${base}/books`,
          contestId: contest.id,
        }).catch(() => null);
      } else if (ok && m.proofRevert) {
        delete m.proofRevert;
        note = 'Counts again: the page is back at its level on the wiki.';
        changed += 1;
      }
    }
    await prisma.submission.update({
      where: { id: r.id },
      data: { metadata: JSON.stringify(m), checkedAt: new Date(), ...(note && { history: { create: { actorId: null, action: 'revalidated', previousValue: r.status, newValue: r.status, note } } }) },
    }).catch(() => null);
  }
  return changed;
}

type Outcome = 'made' | 'have' | 'held' | 'wait' | 'skip';

export async function claim(ctx: Ctx, { user, title, pageId, kind, book, n, credit, actor = null, late = false }: { user: Loose; title: string; pageId: number; kind: 'pr' | 'va'; book: string; n: number | null; credit: Loose; actor?: Loose | null; late?: boolean }): Promise<{ outcome: Outcome; reasons?: string[] }> {
  const { contest, wiki } = ctx;
  const pageKey = `${wiki}:${pageId}${kind === 'va' ? ':v' : ''}`;
  const have = await prisma.submission.findFirst({ where: { contestId: contest.id, pageKey, status: ACTIVE }, select: { id: true, participantId: true, participant: { select: { username: true } } } });
  if (have) {
    if (have.participantId === user.id) return { outcome: 'have' };
    await addHeld(contest.id, {
      key: pageKey, title, book, n, kind, entryId: have.id,
      a: { id: have.participantId, name: have.participant ? have.participant.username : '' },
      b: { id: user.id, name: user.username, rev: kind === 'va' ? credit.validateRev : credit.proofreadRev, at: kind === 'va' ? credit.validatedAt : credit.proofreadAt },
      reopenedBy: credit.reopenedBy || null, at: new Date().toISOString(),
    });
    return { outcome: 'held' };
  }
  const items = await subSvc.prepare({ contest, settings: ctx.effSettings, participantId: user.id, participantName: user.username, text: title, eventWikis: ctx.eventWikis, defaultWiki: wiki, lateAllowed: late });
  const ok = items.filter((i: Loose) => i.ok && i.meta);
  if (!ok.length) return { outcome: 'skip', reasons: items.flatMap((i: Loose) => i.reasons || []) };
  const auto = !actor;
  const saved = await subSvc.save({ actor: actor || user, contest, settings: ctx.effSettings, participant: user, items: auto ? ok.map((i: Loose) => ({ ...i, meta: { ...i.meta, source: 'auto', auto: { from: 'proof', via: book } } })) : ok, ensureParticipant: null });
  if (auto) for (const s of saved) await prisma.submissionHistory.updateMany({ where: { submissionId: s.id, action: 'submitted' }, data: { note: 'Added by itself: proofreading tracked on the wiki' } }).catch(() => null);
  return { outcome: 'made' };
}

async function track(ctx: Ctx, budget: { left: number }): Promise<number> {
  const { contest, wiki, eff, ps, win } = ctx;
  if (!ps.autoTrack || !submissionRules.submissionWindow(eff.contest).open) return 0;
  const people = new Map<string, Loose | null>();
  const person = async (name: string): Promise<Loose | null> => {
    if (people.has(name)) return people.get(name)!;
    const u = await prisma.user.findUnique({ where: { username: name } });
    let ok: Loose | null = u && (await membership.activeRoles(contest.id, u.id)).includes('participant') ? u : null;
    if (ok && (await membership.isBlocked(contest.id, ok.id))) ok = null;
    if (ok && (await banCheck.wikimediaBans(ok as { username: string }, wiki)).length) ok = null;
    people.set(name, ok);
    return ok;
  };
  let made = 0;
  for (const key of ctx.keys) {
    if (budget.left <= 0) break;
    const stKey = `proofTrack.${contest.id}.${hash(key)}`;
    const st = parse(await readKey(stKey)) as { win?: string; revs?: Record<string, number>; wait?: Record<string, string[]> };
    if (st.win !== win) { st.win = win; st.revs = {}; st.wait = {}; }
    st.revs = st.revs || {}; st.wait = st.wait || {};
    const book = await proofread.bookPages(wiki, key).catch(() => null);
    if (!book || book.missing) continue;
    const bs = ps.books[key];
    const ex = proofread.parseRanges(bs ? bs.ex : '').pages;
    const w = proofread.windowFor(eff.contest, bs);
    const cells = book.pages.filter((p) => p.pageId > 0 && !ex.has(p.n) && p.level >= 3);
    const latest = await lastRevs(wiki, cells.map((p) => p.pageId));
    const waitNames = [...new Set(Object.values(st.wait).flat())];
    const joined = new Set<string>();
    for (const nm of waitNames) if (await person(nm)) joined.add(nm);
    const todo = cells.filter((p) => {
      const l = latest.get(p.pageId);
      if (!l || (w.start && new Date(l.at) < w.start)) return false;
      return st.revs![p.pageId] !== l.rev || (st.wait![p.pageId] || []).some((nm) => joined.has(nm));
    });
    for (const p of todo) {
      if (budget.left <= 0) break;
      budget.left -= 1;
      const credit = await proofread.pageCredit(wiki, p.title, { start: w.start, end: w.end, user: null }).catch(() => null);
      if (!credit) continue;
      const claims: { name: string; kind: 'pr' | 'va' }[] = [];
      if (credit.pr && credit.proofreader) claims.push({ name: credit.proofreader, kind: 'pr' });
      if (credit.va && credit.validator) claims.push({ name: credit.validator, kind: 'va' });
      const waiting: string[] = [];
      for (const cl of claims) {
        const u = await person(cl.name);
        if (!u) { waiting.push(cl.name); continue; }
        try {
          const r = await claim(ctx, { user: u, title: p.title, pageId: p.pageId, kind: cl.kind, book: key, n: p.n, credit });
          if (r.outcome === 'made') made += 1;
        } catch (e) { console.error(`Proofreading tracking "${contest.title}": ${(e as Error).message}`); }
      }
      st.revs[p.pageId] = latest.get(p.pageId)!.rev;
      if (waiting.length) st.wait[p.pageId] = waiting; else delete st.wait[p.pageId];
    }
    await writeKey(stKey, JSON.stringify(st));
  }
  if (made) await audit.record({ actorId: null, contestId: contest.id, action: 'entries.imported', entityType: 'Contest', entityId: contest.id, details: { source: 'proofread', created: made } }).catch(() => null);
  return made;
}

const running = new Map<number, Promise<{ made: number; reverted: number }>>();
export function checkEvent(contest: Loose, settings: Loose, eventWikis: Loose[], { force = false } = {}): Promise<{ made: number; reverted: number }> {
  const on = running.get(contest.id);
  if (on) return on;
  const p = (async () => {
    if (eventContext.resultsFinal(contest, settings)) return { made: 0, reverted: 0 };
    const ctx = await context(contest, settings, eventWikis);
    if (!ctx) return { made: 0, reverted: 0 };
    const budget = { left: CHECKS_PER_RUN };
    const made = await track(ctx, budget);
    budget.left = Math.max(budget.left, 50);
    const reverted = await recheck(ctx, budget, force);
    return { made, reverted };
  })().finally(() => running.delete(contest.id));
  running.set(contest.id, p);
  return p;
}

export async function sweep(): Promise<number> {
  const since = new Date(Date.now() - AFTER_END_DAYS * 86400000);
  const events = await prisma.contest.findMany({
    where: { type: 'proofread', deletedAt: null, status: { notIn: ['draft', 'cancelled', 'archived'] }, OR: [{ endDate: null }, { endDate: { gte: since } }] },
    include: { settings: true, wikis: true },
  });
  let n = 0;
  for (const { settings, wikis, ...contest } of events as Loose[]) {
    try {
      const r = await checkEvent(contest, settings, wikis);
      n += r.made + r.reverted;
    } catch (e) { console.error(`Proofreading tracking "${contest.title}" failed: ${(e as Error).message}`); }
  }
  return n;
}
