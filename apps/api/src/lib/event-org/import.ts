// Organizers bring entries into an event from elsewhere: a list
// on a wiki page, a CSV or plain list, a Fountain editathon (with its statuses and reviews), a Commons
// category or a Montage round (photo events). Every import is checked first (the preview); nothing is
// saved until the organizer confirms. The importer is the submitter; the participant is the one named in
// the source, otherwise the article's creator on the wiki. A status given by the source is kept as given,
// and the event's own checks still run and are shown next to it. Reviews from elsewhere are real reviews,
// marked with where they were made.
import { prisma } from '@zury/db';
import { wikiApi, submission as subSvc, membership, userDirectory, review, audit } from '@zury/core';
import type { Loose } from '@zury/core';
import * as fountain from '../tools/tracking';

// One import brings at most MAX_ROWS entries; the preview checks the first PREVIEW_ROWS of them (the import,
// in the background, checks every one again: importJob.ts).
export const MAX_ROWS = 20000;
export const PREVIEW_ROWS = 500;
export class ImportError extends Error {}
export const MONTAGE_KINDS = ['auto', 'yesno', 'rating', 'ranking'];

export type Row = { article: string; participant?: string; status?: string; reviewer?: string; note?: string; reviews?: Loose[]; wiki?: string; source?: string; montageKind?: string };

// ── Reading the sources ─────────────────────────────────────────────────────

// "accepted", "গৃহীত", "yes", "1" … → approved; "rejected", "অগৃহীত", "no", "0" … → rejected.
export function statusOf(raw: unknown): string | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  if (/^(accepted|approved|accept|yes|y|1|ok|pass|গৃহীত|গ্রহণ|হ্যাঁ)$/.test(s)) return 'approved';
  if (/^(rejected|not accepted|reject|no|n|0|fail|অগৃহীত|বাতিল|প্রত্যাখ্যাত|না)$/.test(s)) return 'rejected';
  if (/^(pending|waiting|অপেক্ষমাণ)$/.test(s)) return '';
  return null; // something unrecognised: shown as a problem in the preview
}

// Photo events: the files a page shows or links ([[File:…]], <gallery> lines, plain File: lines).
const FILE_NS = /^(file|image|চিত্র|ফাইল)\s*:\s*/i;
export function filesFromWikitext(text: string): string[] {
  const out: string[] = [];
  const add = (t: string) => { const name = String(t || '').split('|')[0].trim().replace(FILE_NS, ''); if (name && /\.[a-z0-9]{2,5}$/i.test(name)) out.push('File:' + name.replace(/_/g, ' ')); };
  for (const m of String(text).matchAll(/\[\[\s*:?\s*((?:file|image|চিত্র|ফাইল)\s*:[^\]|]+)/gi)) add(m[1]);
  for (const g of String(text).matchAll(/<gallery[^>]*>([\s\S]*?)<\/gallery>/gi)) for (const l of g[1].split(/\r?\n/)) if (l.trim()) add(l.trim());
  for (const l of String(text).split(/\r?\n/)) { const x = l.replace(/^[*#:;\s]+/, '').trim(); if (FILE_NS.test(x)) add(x); }
  return [...new Set(out)];
}

// A wiki page's list: [[links]] when the page has them, otherwise its plain lines.
export function titlesFromWikitext(text: string): string[] {
  const links: string[] = [];
  const re = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const t = m[1].trim();
    // Only articles: no files, categories, other namespaces or other wikis.
    if (!t || t.startsWith(':') || /^[^:]{1,30}:/.test(t)) continue;
    links.push(t);
  }
  if (links.length) return [...new Set(links)];
  const lines = String(text)
    .split(/\r?\n/)
    .map((l) => l.replace(/^[*#:;\s]+/, '').replace(/\{\{[^}]*\}\}/g, '').replace(/'{2,}/g, '').trim())
    .filter((l) => l && !/^(=|\{\||\|)/.test(l) && !l.startsWith('<'));
  return [...new Set(lines)];
}

export async function fromWikiPage(wiki: string, page: string, { files = false } = {}): Promise<Row[]> {
  const title = String(page || '').trim().replace(/^https?:\/\/[^/]+\/wiki\//, '').replace(/_/g, ' ');
  if (!title) throw new ImportError('Give the name of the wiki page.');
  let name = title;
  try { name = decodeURIComponent(title); } catch { /* as typed */ }
  const data: Loose = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', titles: name, rvprop: 'content', rvslots: 'main', redirects: '1' });
  const p = data?.query?.pages?.[0];
  if (!p || p.missing) throw new ImportError(`No page named “${title}” on ${wiki}.`);
  const text = p.revisions?.[0]?.slots?.main?.content || '';
  return (files ? filesFromWikitext(text) : titlesFromWikitext(text)).map((article) => ({ article }));
}

// Photo events: the files in a Commons category (and its subcategories, to the depth asked).
export async function fromCategory(input: string, depth = 0): Promise<Row[]> {
  let name = String(input || '').trim().replace(/^https?:\/\/[^/]+\/wiki\//, '').replace(/^(category|বিষয়শ্রেণী)\s*:\s*/i, '').replace(/_/g, ' ');
  if (!name) throw new ImportError('Give the name of the Commons category.');
  try { name = decodeURIComponent(name); } catch { /* as typed */ }
  const files = new Set<string>();
  const seen = new Set<string>();
  let level = [name];
  for (let d = 0; d <= depth && level.length; d += 1) {
    const next: string[] = [];
    for (const cat of level) {
      if (seen.has(cat)) continue;
      seen.add(cat);
      let cont: Loose = {};
      for (let i = 0; i < 20 && files.size <= MAX_ROWS; i += 1) {
        const data: Loose = await wikiApi.get('commonswiki', { action: 'query', list: 'categorymembers', cmtitle: 'Category:' + cat, cmtype: d < depth ? 'file|subcat' : 'file', cmlimit: 'max', ...cont });
        for (const m of data.query?.categorymembers || []) {
          if (m.ns === 6) files.add(m.title);
          else if (m.ns === 14) next.push(m.title.replace(/^[^:]+:/, ''));
        }
        if (!data.continue) break;
        cont = data.continue;
      }
    }
    level = next;
  }
  if (!files.size && seen.size === 1) {
    const info: Loose = await wikiApi.get('commonswiki', { action: 'query', titles: 'Category:' + name });
    if (info.query?.pages?.[0]?.missing) throw new ImportError(`No category named “${name}” on Commons.`);
  }
  return [...files].map((article) => ({ article, wiki: 'commonswiki' }));
}

// One CSV line into cells (quotes, doubled quotes).
function csvCells(line: string, delim = ','): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (ch === delim && !q) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

// CSV, TSV or semicolon lists; with a header row (article, participant, status, reviewer, note — in English
// or Bangla) or without one (in that order); or just one title per line.
export function fromText(text: string): Row[] {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  // A plain list of files: each line whole (file names often hold commas).
  if (lines.every((l) => /\.(jpe?g|png|gif|tiff?|svg|webp|heic|ogg|ogv|webm|mp3|wav|flac|pdf|djvu|stl)\s*$/i.test(l))) return lines.map((l) => ({ article: l.trim(), participant: '', status: '', reviewer: '', note: '' }));
  const delim = ['\t', ';', ','].find((d) => lines[0].includes(d));
  const split = (line: string) => (delim ? csvCells(line, delim) : [line.trim()]);
  const NAMES: Record<string, RegExp> = {
    article: /^(article|title|page|entry|নিবন্ধ|শিরোনাম|পাতা|জমা)$/i,
    participant: /^(participant|user|username|author|অংশগ্রহণকারী|ব্যবহারকারী|লেখক)$/i,
    status: /^(status|decision|result|অবস্থা|সিদ্ধান্ত|ফলাফল)$/i,
    reviewer: /^(reviewer|juror|jury|পর্যালোচক|বিচারক)$/i,
    note: /^(note|comment|reason|নোট|মন্তব্য|কারণ)$/i,
  };
  const head = split(lines[0]);
  const cols: Record<string, number> = {};
  head.forEach((h, i) => { for (const [k, re] of Object.entries(NAMES)) if (re.test(h.trim()) && cols[k] == null) cols[k] = i; });
  const hasHeader = cols.article != null;
  const order: Record<string, number> = hasHeader ? cols : { article: 0, participant: 1, status: 2, reviewer: 3, note: 4 };
  return (hasHeader ? lines.slice(1) : lines).map((line) => {
    const c = split(line);
    const get = (k: string) => (order[k] != null ? (c[order[k]] || '').trim() : '');
    return { article: get('article'), participant: get('participant'), status: get('status'), reviewer: get('reviewer'), note: get('note') };
  }).filter((r) => r.article);
}

// Montage (montage.toolforge.org), a round's downloads:
// - results: filename, average, then one column per juror with their vote ("tbv" = not voted yet);
// - entries: img_name, img_user_text (the uploader), … — photos only, no votes.
// A yes/no round votes 1 or 0; a rating round 0–1 (1 to 5 stars); a ranking round the rank, 0 first.
export function fromMontage(text: string, kind = 'auto', pass = 3): Row[] {
  const lines = String(text || '').replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new ImportError('Paste or load a CSV downloaded from Montage.');
  const delim = lines[0].includes('\t') ? '\t' : ',';
  const head = csvCells(lines[0], delim).map((h) => h.toLowerCase());
  const file = (n: unknown) => { const x = String(n || '').trim().replace(/_/g, ' '); return x ? (FILE_NS.test(x) ? 'File:' + x.replace(FILE_NS, '') : 'File:' + x) : ''; };
  if (head.includes('img_name')) {
    const iName = head.indexOf('img_name');
    const iUser = head.indexOf('img_user_text');
    return lines.slice(1).map((l) => { const c = csvCells(l, delim); return { article: file(c[iName]), participant: iUser >= 0 ? c[iUser] || '' : '', status: '', wiki: 'commonswiki', source: 'montage' }; }).filter((r) => r.article);
  }
  if (head[0] !== 'filename' || head[1] !== 'average') throw new ImportError('This is not a Montage results or entries file: its first columns should be filename and average, or it should have img_name.');
  const jurors = csvCells(lines[0], delim).slice(2);
  const rows = lines.slice(1).map((l) => csvCells(l, delim)).filter((c) => c[0]);
  const num = (v: unknown) => { const s = String(v == null ? '' : v).trim(); return s === '' || !/^-?\d+(\.\d+)?$/.test(s) ? null : Number(s); };
  const all = rows.flatMap((c) => c.slice(2).map(num).filter((v): v is number => v !== null));
  let k = MONTAGE_KINDS.includes(kind) ? kind : 'auto';
  if (k === 'auto') k = all.every((v) => v === 0 || v === 1) ? 'yesno' : all.every((v) => v >= 0 && v <= 1) ? 'rating' : 'ranking';
  const N = rows.length;
  return rows.map((c) => {
    const reviews: Loose[] = [];
    jurors.forEach((j, i) => {
      const v = num(c[i + 2]);
      if (v === null || !j) return;
      if (k === 'yesno') reviews.push({ reviewer: j, decision: v >= 0.5 ? 'accept' : 'reject', points: v >= 0.5 ? 1 : 0, kind: k });
      else if (k === 'rating') { const stars = Math.min(5, Math.max(1, Math.round(v * 4) + 1)); reviews.push({ reviewer: j, decision: stars >= pass ? 'accept' : 'reject', points: stars, kind: k }); } else reviews.push({ reviewer: j, decision: 'accept', points: Math.max(0, N - v), marks: { rank: v + 1 }, kind: k });
    });
    return { article: file(c[0]), participant: '', status: '', reviews, wiki: 'commonswiki', source: 'montage', montageKind: k };
  });
}

// One juror's marks on a Fountain article as a review: rejected when the first criterion is option 1 or 2.
function reviewOf(mark: Loose, marksConfig: Loose = {}) {
  const valueOf = (criterion: string, pos: unknown) => Number(marksConfig[criterion]?.values?.[Number(pos)]?.value) || 0;
  const reject = [1, 2].includes(Number(mark.marks['0']));
  return { decision: reject ? 'reject' : 'accept', points: Object.entries(mark.marks).reduce((a: number, [c, pos]) => a + valueOf(c, pos), 0), comment: String(mark.comment || '').slice(0, 2000) };
}

// A Fountain editathon: its articles, who added them, the decision and each juror's marks.
export async function fromFountain(input: string, contestWikis: string[]): Promise<Row[]> {
  const code = fountain.fountainCode(input);
  if (!code) throw new ImportError('Give the Fountain editathon code or its address.');
  const ed = await fountain.fetchEditathon(code);
  const wiki = fountain.wikiOf(ed);
  if (!contestWikis.includes(wiki)) throw new ImportError(`That editathon is on ${wiki}, which is not part of this event.`);
  return ((ed.articles || []) as Loose[]).map((a) => {
    const { status } = fountain.decision(a, ed.marks);
    const reviews = ((a.marks || []) as Loose[])
      .filter((m) => m && (m.user || m.username || m.juror) && m.marks && Object.keys(m.marks).length)
      .map((m) => ({ reviewer: m.user || m.username || m.juror, ...reviewOf(m, ed.marks) }));
    return { article: a.name, participant: a.user || '', status: status === 'pending' ? '' : status, reviews, wiki, source: 'fountain' };
  });
}

// ── Checking (the preview) ──────────────────────────────────────────────────

// Problems that stop an entry even when the source gives its status.
const HARD = /already|not part of this event|does not exist|doesn't exist|not found|could not check|no page/i;
export type Ctx = { contest: Loose; settings: Loose; eventSettings: Loose; eventWikis: Loose[]; contextWiki?: Loose | null };

// `seen` carries "listed twice" across the parts of a large import checked one after another.
export async function check({ ctx, user, rows, seen = new Set<string>() }: { ctx: Ctx; user: Loose; rows: Row[]; seen?: Set<string> }) {
  if (!rows.length) throw new ImportError('Nothing to import: no titles were found.');
  if (rows.length > MAX_ROWS) throw new ImportError('At most 20000 entries in one import.');
  const items: { row: Row; it: Loose }[] = [];
  // The event's own checks, in batches the entry checker accepts.
  for (let i = 0; i < rows.length; i += subSvc.MAX_BATCH) {
    const chunk = rows.slice(i, i + subSvc.MAX_BATCH);
    const checked = await subSvc.prepare({
      contest: ctx.contest,
      settings: ctx.eventSettings,
      participantId: user.id,
      text: chunk.map((r) => r.article).join('\n'),
      eventWikis: ctx.eventWikis,
      defaultWiki: chunk[0].wiki || ctx.contextWiki?.wiki,
      lateAllowed: true,
    });
    checked.forEach((it, j) => items.push({ row: chunk[j], it }));
  }
  const out = items.map(({ row, it }) => {
    const given = row.reviews || row.source === 'montage' ? row.status || '' : statusOf(row.status);
    const reasons: string[] = it.reasons || [];
    const hard = reasons.filter((r) => HARD.test(r) || !it.meta);
    const soft = reasons.filter((r) => !hard.includes(r));
    const key = it.meta ? `${it.meta.wiki}:${it.meta.title}` : row.article;
    const repeated = seen.has(key);
    seen.add(key);
    // An article started by a logged-out editor (an IP address) has no one to credit.
    const creator = it.meta && it.meta.creator && !/^(\d{1,3}(\.\d{1,3}){3}|[0-9a-f]*:[0-9a-f:]+)$/i.test(it.meta.creator) ? it.meta.creator : '';
    const participant = row.participant || creator;
    // Pages started by an IP address or a bot come in only as someone's expansion: the source has to name
    // the participant who expanded it. Photos: the uploader is the photographer's account, bot or not.
    const isFile = !!(it.meta && it.meta.file);
    const byAnon = !isFile && it.meta && it.meta.creator && !creator;
    const byBot = !isFile && creator && /(bot\b|bot$|^bot|বট)/i.test(creator);
    const problems = [...hard];
    if (repeated) problems.push('Listed twice in this import.');
    if (given === null) problems.push(`Unknown status “${row.status}”.`);
    if ((byAnon || byBot) && !row.participant) problems.push(byBot ? 'Created by a bot: it can come in only as an expansion, with the participant named.' : 'Created by an IP address: it can come in only as an expansion, with the participant named.');
    // With a status from the source, the event's checks are shown but don't block it.
    const ok = !problems.length && (given ? true : !!it.ok);
    const kind = !it.meta || it.meta.exists === false || hard.some((x) => /does not exist|not found|no page/i.test(x)) ? 'missing' : hard.some((r) => /already/i.test(r)) || repeated ? 'duplicate' : ok ? 'new' : 'problem';
    return {
      article: row.article,
      meta: it.meta || null,
      participant,
      participantFrom: row.participant ? 'source' : participant ? 'creator' : '',
      status: given || '',
      checkStatus: it.status,
      reviewer: row.reviewer || '',
      note: row.note || '',
      reviews: row.reviews || null,
      source: row.source || null,
      montageKind: row.montageKind || null,
      checks: given ? soft : [],
      reasons: given ? problems : [...problems, ...soft],
      warnings: (it.warnings || []) as string[],
      ok,
      kind,
    };
  });
  const count = (k: string) => out.filter((r) => r.kind === k).length;
  return {
    rows: out,
    summary: { total: out.length, ready: out.filter((r) => r.ok).length, new: count('new'), duplicate: count('duplicate'), missing: count('missing'), problem: count('problem'), noParticipant: out.filter((r) => r.ok && !r.participant).length },
  };
}
export type Preview = Awaited<ReturnType<typeof check>>;

// ── Saving ──────────────────────────────────────────────────────────────────

// `saved` gets each saved entry's wiki:title as it is saved; `people` keeps the names already looked up; `quiet`
// leaves the audit record to the caller (the background import records one for the whole run).
export async function commit({ ctx, actor, preview, source, saved: savedKeys, people = new Map<string, Loose | null>(), quiet = false }: { ctx: Ctx; actor: Loose; preview: Preview; source: string; saved?: Set<string>; people?: Map<string, Loose | null>; quiet?: boolean }) {
  const person = async (name: string) => {
    if (!name) return null;
    if (!people.has(name)) people.set(name, await userDirectory.findOrImport(name).catch(() => null));
    return people.get(name) || null;
  };
  // One save per participant (each joins the event if they aren't in it).
  const groups = new Map<number, { who: Loose; rows: Preview['rows'] }>();
  for (const r of preview.rows.filter((x) => x.ok)) {
    const who = (await person(r.participant)) || actor;
    if (!groups.has(who.id)) groups.set(who.id, { who, rows: [] });
    groups.get(who.id)!.rows.push(r);
  }
  let created = 0;
  let reviewed = 0;
  const decideLater = new Map<number, string | null>();
  for (const { who, rows } of groups.values()) {
    const roles = await membership.activeRoles(ctx.contest.id, who.id);
    const items = rows.map((r) => ({ ok: true, input: r.article, meta: { ...r.meta, importedFrom: source }, warnings: [...r.warnings, ...r.checks], status: r.status || r.checkStatus || 'pending' }));
    const saved: Loose[] = await subSvc.save({
      actor,
      contest: ctx.contest,
      settings: ctx.settings,
      participant: who,
      items,
      ensureParticipant: roles.includes('participant') ? null : (tx: Loose) => membership.joinInTx(tx as never, { user: who, contest: ctx.contest, wiki: ctx.contextWiki?.wiki || '', source: 'import' }),
    }).catch((e: Error) => { if (/None of these entries/.test(e.message)) return []; throw e; });
    created += saved.length;
    if (savedKeys) for (const sub of saved) savedKeys.add(`${sub.wiki}:${sub.title}`);
    // Reviews made elsewhere, kept as reviews and marked with where they came from.
    for (const sub of saved) {
      const r = rows.find((x) => x.meta && x.meta.title === sub.title);
      if (!r) continue;
      const from = r.source || (r.reviews ? 'fountain' : 'import');
      const list: Loose[] = r.reviews ? r.reviews : r.reviewer && r.status ? [{ reviewer: r.reviewer, decision: r.status === 'approved' ? 'accept' : 'reject', points: 0, comment: r.note }] : [];
      for (const rv of list) {
        const juror = await person(rv.reviewer);
        if (!juror) continue;
        const data = { decision: rv.decision, points: rv.points || 0, comment: String(rv.comment || '').slice(0, 2000), source: from, ...(rv.marks ? { marks: JSON.stringify(rv.marks) } : {}) };
        await prisma.review.upsert({
          where: { submissionId_jurorId: { submissionId: sub.id, jurorId: juror.id } },
          update: data,
          create: { contestId: ctx.contest.id, submissionId: sub.id, jurorId: juror.id, ...data },
        });
        if (r.source === 'montage') decideLater.set(sub.id, r.montageKind);
        reviewed += 1;
      }
    }
  }
  // Montage votes: each photo is decided as the event decides (ranks and stars by their average).
  if (decideLater.size) {
    const s = ctx.eventSettings || ctx.settings || {};
    for (const [id, k] of decideLater) {
      const reviews = await prisma.review.findMany({ where: { submissionId: id } });
      const d = review.decide(reviews, k === 'yesno' ? { ...s, reviewMethod: 'yesno', requiredReviews: 1 } : k === 'rating' ? { ...s, reviewMethod: 'stars', passScore: Number(s.passScore) || 3 } : { ...s, reviewMethod: 'number', decisionRule: 'score', passScore: 0 });
      await prisma.submission.update({ where: { id }, data: { status: d.status, score: d.score } });
    }
  }
  if (!quiet) await audit.record({ actorId: actor.id, contestId: ctx.contest.id, action: 'entries.imported', entityType: 'Contest', entityId: ctx.contest.id, details: { source, created, reviewed } }).catch(() => null);
  return { created, reviewed };
}
