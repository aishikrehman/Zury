import { prisma } from '@zury/db';
import { audit, eventTypes } from '@zury/core';
import * as base from '../event-part/certificate';
import { attendanceSummary } from '../event-org/sessions';
import { publishedBoard } from '../event-public/resultsCopy';
import { userApi } from '../../oauth';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const b = base as Loose;
export const KINDS: Record<string, string> = b.KINDS;
export const AUDIENCES: string[] = b.AUDIENCES;
export const TYPES: string[] = b.TYPES;
export const FILTERS: string[] = b.FILTERS;
export const { idFor, verifyUrl, origin, loadContest, issued, designFor, values, render, defaultSvg, sanitize, list } = b;

export const PLACEHOLDER_GROUPS: Record<string, string[]> = {
  person: ['NAME', 'NAME_EN', 'USERNAME', 'ROLE', 'AVATAR', 'USER_PAGE_URL', 'HOME_WIKI', 'WIKI_SINCE', 'WIKI_YEARS', 'GLOBAL_EDITS'],
  event: ['EVENT', 'EDITION', 'SERIES', 'COMMUNITY', 'EVENT_DATES', 'START_DATE', 'END_DATE', 'YEAR', 'DAYS', 'WIKI', 'EVENT_LANGUAGE', 'TIMEZONE', 'EVENT_URL', 'EVENT_LOGO', 'EVENT_BANNER'],
  results: ['ACCEPTED_ARTICLES', 'ACCEPTED_WORDS', 'WORDS_PER_ARTICLE', 'ENTRIES', 'IMPROVED_ARTICLES', 'RANK', 'RANK_ORDINAL', 'TOTAL_PARTICIPANTS', 'REVIEWS', 'SESSIONS'],
  certificate: ['ISSUE_DATE', 'ISSUE_TIME', 'ISSUE_YEAR', 'CERT_ID', 'VERIFY_URL'],
};
export const PLACEHOLDERS = Object.values(PLACEHOLDER_GROUPS).flat();

export function cleanWiki(text: unknown): string {
  const s = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!s) throw new Error('Write the medal text.');
  if (s.length > 20000) throw new Error('The text is too long (at most 20,000 characters).');
  return s;
}

// A medal's section title with its placeholders filled: one plain line, as a talk-page heading takes it.
export function renderTitle(name: string, vals: Loose): string {
  return String(b.fill(String(name || ''), vals, { wrap: (v: unknown) => String(v == null ? '' : v), keepUnknown: true })).replace(/[\r\n]+/g, ' ').replace(/[[\]{}]/g, '').trim().slice(0, 250);
}

export function renderWiki(text: string, vals: Loose): string {
  const plain = (v: unknown) => {
    const x = String(v == null ? '' : v);
    return /[[\]{}|<>~'=]/.test(x) ? `<nowiki>${x.replace(/<\/?nowiki>/gi, '')}</nowiki>` : x;
  };
  return b.fill(text, vals, { wrap: plain, keepUnknown: true });
}

export function sample(contest: Loose, user: Loose | null, audience: string): Loose {
  const letter = ({ reviewer: 'j', organizer: 'o' } as Record<string, string>)[audience] || 'p';
  return {
    kind: KINDS[letter],
    letter,
    contest,
    user: user || { username: 'Example' },
    facts: { accepted: 12, words: 9400, entries: 14, improved: 3, rank: audience === 'winner' ? 1 : 7, of: 48, reviews: 85, sessions: 4, issued: new Date() },
  };
}


function details(m: Loose | undefined): Loose {
  try { return JSON.parse((m && m.details) || '{}'); } catch { return {}; }
}

const boards = new Map<number, { at: number; rows: { id: number; s: number }[] }>();
async function placeOf(contest: Loose, userId: number): Promise<number | null> {
  const pub = await publishedBoard(contest, contest.settings || null, null).catch(() => null);
  if (pub) {
    boards.set(contest.id, { at: 0, rows: pub.map((r) => ({ id: r.participantId, s: -r.rank })) });
    const mine = pub.find((r) => r.participantId === userId);
    return mine ? mine.rank : null;
  }
  let hit = boards.get(contest.id);
  if (!hit || Date.now() - hit.at > 30000) {
    const rows = await prisma.submission.groupBy({ by: ['participantId'], where: { contestId: contest.id, status: 'approved' }, _count: { _all: true }, _sum: { wordCount: true } });
    const byWords = contest.settings && ['words', 'both'].includes(contest.settings.rankBy);
    const score = (r: Loose) => (byWords ? r._sum.wordCount || 0 : r._count._all);
    hit = { at: Date.now(), rows: rows.map((r) => ({ id: r.participantId, s: score(r) })).sort((x, y) => y.s - x.s) };
    boards.set(contest.id, hit);
  }
  const me = hit.rows.find((r) => r.id === userId);
  return me ? hit.rows.filter((r) => r.s > me.s).length + 1 : null;
}
const minSessions = (contest: Loose) => Number(eventTypes.readTypeConfig(contest.type, contest.settings && contest.settings.typeConfig).minSessionsForCertificate) || 0;

export async function earned(contest: Loose, user: Loose, kind: string): Promise<Loose> {
  const out = { kind: KINDS[kind], letter: kind, contest, user };
  if (!contest || contest.deletedAt || !user) return { ...out, ok: false, reason: 'gone' };
  const member = await prisma.contestMembership.findMany({ where: { contestId: contest.id, userId: user.id, status: 'active' }, select: { role: true, details: true } });
  const d = details(member.find((m) => m.role === 'participant') || member[0]);
  const facts = { legalName: d.legalName || '', nameEn: d.nameEn || '' };

  if (kind === 's') {
    const row = (await attendanceSummary(contest.id, minSessions(contest))).find((s) => s.userId === user.id);
    if (!row || !row.certified) return { ...out, ok: false, reason: 'notEarned' };
    return { ...out, ok: true, facts: { ...facts, sessions: row.attended } };
  }
  if (kind === 'j') {
    const reviews = await prisma.review.count({ where: { contestId: contest.id, jurorId: user.id } });
    if (!reviews) return { ...out, ok: false, reason: 'notEarned' };
    return { ...out, ok: true, facts: { ...facts, reviews } };
  }
  if (kind === 'o') {
    if (!member.some((m) => m.role === 'organizer')) return { ...out, ok: false, reason: 'notEarned' };
    return { ...out, ok: true, facts };
  }
  const need = contest.settings ? contest.settings.certificateMin : 1;
  const rows = await prisma.submission.groupBy({ by: ['kind'], where: { contestId: contest.id, participantId: user.id, status: 'approved' }, _count: { _all: true }, _sum: { wordCount: true } });
  const accepted = rows.reduce((a, r) => a + r._count._all, 0);
  if (!need || accepted < need) return { ...out, ok: false, reason: 'notEarned' };
  const entries = await prisma.submission.count({ where: { contestId: contest.id, participantId: user.id, status: { notIn: ['withdrawn', 'draft'] } } });
  const rank = await placeOf(contest, user.id);
  return {
    ...out,
    ok: true,
    facts: {
      ...facts,
      accepted,
      improved: (rows.find((r) => r.kind === 'improved') || { _count: { _all: 0 } })._count._all,
      words: rows.reduce((a, r) => a + (r._sum.wordCount || 0), 0),
      entries,
      rank,
      of: (boards.get(contest.id) || { rows: [] }).rows.length,
    },
  };
}

export interface Holder { kind: string; user: { id: number; username: string; uiPrefs: string | null }; facts: Loose }
export async function holders(contest: Loose): Promise<Holder[]> {
  const out: Holder[] = [];
  const users = new Map<number, Holder['user']>();
  const add = async (kind: string, ids: number[]) => {
    const missing = ids.filter((id) => !users.has(id));
    if (missing.length) (await prisma.user.findMany({ where: { id: { in: missing } }, select: { id: true, username: true, uiPrefs: true } })).forEach((u) => users.set(u.id, u));
    for (const id of ids) {
      const u = users.get(id);
      if (!u) continue;
      const r = await earned(contest, u, kind);
      if (r.ok) out.push({ kind, user: u, facts: r.facts });
    }
  };
  const need = contest.settings ? contest.settings.certificateMin : 1;
  const rows = need ? await prisma.submission.groupBy({ by: ['participantId'], where: { contestId: contest.id, status: 'approved' }, _count: { _all: true } }) : [];
  await add('p', rows.filter((r) => r._count._all >= need).map((r) => r.participantId));
  const jurors = await prisma.review.groupBy({ by: ['jurorId'], where: { contestId: contest.id }, _count: { _all: true } });
  await add('j', jurors.map((r) => r.jurorId));
  const orgs = await prisma.contestMembership.findMany({ where: { contestId: contest.id, role: 'organizer', status: 'active' }, select: { userId: true } });
  await add('o', [...new Set(orgs.map((r) => r.userId))]);
  const min = minSessions(contest);
  if (min) {
    const att = await attendanceSummary(contest.id, min).catch(() => []);
    await add('s', att.filter((a) => a.certified).map((a) => a.userId));
  }
  return out;
}

export async function publish({ contest, actor }: { contest: Loose; actor: Loose }): Promise<Holder[]> {
  const all = await holders(contest);
  const have = new Set((await prisma.certificateIssue.findMany({ where: { contestId: contest.id }, select: { userId: true, kind: true } })).map((r) => r.userId + ':' + r.kind));
  const fresh = all.filter((h) => !have.has(h.user.id + ':' + h.kind));
  if (fresh.length) {
    await prisma.certificateIssue.createMany({ data: fresh.map((h) => ({ contestId: contest.id, userId: h.user.id, kind: h.kind, facts: JSON.stringify(h.facts), issuedById: actor.id })), skipDuplicates: true });
  }
  if (!contest.settings || !contest.settings.certificatesAt) await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { certificatesAt: new Date() } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'certificates.published', entityType: 'Contest', entityId: contest.id, details: { added: fresh.length, total: have.size + fresh.length } });
  return fresh;
}

const medalsBusy = new Set<number>();
export interface MedalsResult { sent: number; failed: { username: string; error: string }[]; none: number; left: number }
export async function sendMedals(opts: { contest: Loose; actor: Loose; accessToken: unknown; site: string; t?: (s: string, v?: Loose) => string; limit?: number }): Promise<MedalsResult> {
  const key = opts.contest.id;
  if (medalsBusy.has(key)) return { sent: 0, failed: [], none: 0, left: 0 };
  medalsBusy.add(key);
  try { return await sendMedalsNow(opts); } finally { medalsBusy.delete(key); }
}

// Medals go to everyone who qualifies now, certificates published or not; each person's figures are the published
// ones when there is a certificate, else today's. A medal posted once is not posted again.
async function sendMedalsNow({ contest, actor, accessToken, site, t = (x: string) => x, limit = 100 }: Parameters<typeof sendMedals>[0]): Promise<MedalsResult> {
  const all = await holders(contest);
  const done = new Set((await prisma.medalPost.findMany({ where: { contestId: contest.id, postedAt: { not: null } }, select: { userId: true, kind: true } })).map((m) => m.userId + ':' + m.kind));
  const todo = all.filter((h) => !done.has(h.user.id + ':' + h.kind));
  const batch = todo.slice(0, limit);
  const people = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(batch.map((h) => h.user.id))] } }, select: { id: true, username: true, avatarUrl: true, homeWiki: true, wikimediaRegisteredAt: true, globalEditCount: true } })).map((u) => [u.id, u]));
  const wiki = contest.primaryWiki;
  const token = accessToken as Parameters<typeof userApi>[1];
  let csrf: string | null = null;
  let sent = 0;
  let none = 0;
  const failed: MedalsResult['failed'] = [];
  for (const h of batch) {
    const user = people.get(h.user.id);
    if (!user) continue;
    const r = (await issued(contest.id, h.user.id, h.kind)) || { ok: true, kind: KINDS[h.kind], letter: h.kind, contest, user, facts: { ...h.facts, issued: new Date() } };
    const design = await designFor(r, 'medal');
    if (!design) { none += 1; continue; }
    const id = idFor(h.kind, contest.id, h.user.id);
    const vals = values(r, { id, url: `${site}/verify/${id}`, t });
    const text = renderWiki(design.body, vals);
    const heading = renderTitle(design.name, vals) || design.name;
    const where = { contestId_userId_kind: { contestId: contest.id, userId: h.user.id, kind: h.kind } };
    try {
      if (!csrf) {
        const d: Loose = await userApi(wiki, token, { action: 'query', meta: 'tokens', type: 'csrf' });
        csrf = d && d.query && d.query.tokens && d.query.tokens.csrftoken;
        if (!csrf) throw new Error('No edit token');
      }
      const res: Loose = await userApi(wiki, token, { action: 'edit', title: `User talk:${user.username}`, section: 'new', sectiontitle: heading, text: `${text} ~~~~`, summary: `${contest.title}: ${heading}`, token: csrf }, { post: true });
      if (res.error) throw new Error(res.error.info || res.error.code);
      await prisma.medalPost.upsert({ where, create: { contestId: contest.id, userId: h.user.id, kind: h.kind, postedAt: new Date() }, update: { postedAt: new Date(), error: '' } });
      sent += 1;
    } catch (e) {
      const msg = String((e as Error).message || e).slice(0, 500);
      await prisma.medalPost.upsert({ where, create: { contestId: contest.id, userId: h.user.id, kind: h.kind, error: msg }, update: { error: msg } });
      failed.push({ username: user.username, error: msg });
    }
  }
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'medals.sent', entityType: 'Contest', entityId: contest.id, details: { sent, failed: failed.map((f) => f.username), none } });
  return { sent, failed, none, left: todo.length - sent };
}
