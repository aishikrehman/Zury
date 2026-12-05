// Recognition: certificates and wiki medals — who qualifies, giving them out, their designs, and
// checking a certificate by its ID.
//
// Kinds: P participant (a winner too), J reviewer, O organizer, S sessions (workshops, courses).
// Nothing is given out until the organizers publish the certificates: then everyone who qualifies
// gets one, written down with the figures of that moment and kept from then on (publishing again only
// adds people who qualify since). Each has an ID made of the kind, the event and the person, signed
// with a server secret, so it can't be guessed or made up.
//
// Designs are SVG files (certificates) or wikitext (wiki medals, posted on talk pages) with
// {{PLACEHOLDERS}}, kept for an event, an edition or a series. An event uses the first design that
// fits the person among its own, then its edition's, then its series'; with no certificate design,
// the built-in page.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const prisma = require('../config/prisma');
const env = require('../config/env');
const { readTypeConfig } = require('../events/eventTypes');
const { pageUrl } = require('../wiki/wikiUrls');

const KINDS = { p: 'participant', j: 'reviewer', o: 'organizer', s: 'sessions' };
const AUDIENCES = ['participant', 'winner', 'reviewer', 'organizer'];
const TYPES = ['certificate', 'medal'];
const MAX_SVG = 3 * 1024 * 1024;

// ── IDs ─────────────────────────────────────────────────────────────────────

const secret = () => process.env.CERT_SECRET || env.sessionSecret;
const sign = (body) => crypto.createHmac('sha256', secret()).update('zury-cert:' + body).digest('base64url').replace(/[-_]/g, '').slice(0, 10).toUpperCase();

// E.g. P-TS-135-J82WI0OSML: kind, event and person in base 36, then the signature.
function idFor(kind, contestId, userId) {
  const body = `${kind.toUpperCase()}-${Number(contestId).toString(36)}-${Number(userId).toString(36)}`.toUpperCase();
  return `${body}-${sign(body)}`;
}

function parse(id) {
  const m = /^([PJOS])-([0-9A-Z]{1,10})-([0-9A-Z]{1,10})-([0-9A-Z]{6,12})$/.exec(String(id || '').trim().toUpperCase());
  if (!m) return null;
  const body = `${m[1]}-${m[2]}-${m[3]}`;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(m[4]);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  return { kind: m[1].toLowerCase(), contestId: parseInt(m[2], 36), userId: parseInt(m[3], 36) };
}

// The site's own address: from the OAuth callback in production, else the request's host.
function origin(req) {
  try {
    if (env.wikimedia.callbackUrl) return new URL(env.wikimedia.callbackUrl).origin;
  } catch {
    /* the request's host */
  }
  return req ? `${req.protocol}://${req.get('host')}` : '';
}
const verifyUrl = (req, id) => `${origin(req)}/verify/${id}`;

async function qrSvg(url) {
  return QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#1d273b', light: '#0000' } });
}

// ── Who qualifies, and giving certificates out ──────────────────────────────

const CONTEST_INCLUDE = { settings: true, series: { select: { id: true, title: true } }, editionOf: { select: { id: true, title: true, seriesId: true, series: { select: { id: true, title: true } } } } };

const loadContest = (id) => prisma.contest.findUnique({ where: { id }, include: CONTEST_INCLUDE });

function details(m) {
  try {
    return JSON.parse((m && m.details) || '{}');
  } catch {
    return {};
  }
}

// One's place in the event by accepted words or accepted entries (as the event counts results);
// people with the same figure share a place. Kept a few seconds per event while publishing.
const boards = new Map();
async function placeOf(contest, userId) {
  const key = contest.id;
  let hit = boards.get(key);
  if (!hit || Date.now() - hit.at > 30000) {
    const rows = await prisma.submission.groupBy({ by: ['participantId'], where: { contestId: contest.id, status: 'approved' }, _count: { _all: true }, _sum: { wordCount: true } });
    const byWords = contest.settings && ['words', 'both'].includes(contest.settings.rankBy);
    const score = (r) => (byWords ? r._sum.wordCount || 0 : r._count._all);
    hit = { at: Date.now(), rows: rows.map((r) => ({ id: r.participantId, s: score(r) })).sort((a, b) => b.s - a.s) };
    boards.set(key, hit);
  }
  const me = hit.rows.find((r) => r.id === userId);
  return me ? hit.rows.filter((r) => r.s > me.s).length + 1 : null;
}

/**
 * Whether one person qualifies today for a certificate of one kind, with the figures.
 * Returns { ok, reason?, kind, letter, contest, user, facts }.
 */
async function earned(contest, user, kind) {
  const base = { kind: KINDS[kind], letter: kind, contest, user };
  if (!contest || contest.deletedAt || !user) return { ...base, ok: false, reason: 'gone' };
  const member = await prisma.contestMembership.findMany({ where: { contestId: contest.id, userId: user.id, status: 'active' }, select: { role: true, details: true } });
  const d = details(member.find((m) => m.role === 'participant') || member[0]);
  const facts = { legalName: d.legalName || '', nameEn: d.nameEn || '' };

  if (kind === 's') {
    const min = readTypeConfig(contest.type, contest.settings && contest.settings.typeConfig).minSessionsForCertificate || 0;
    const row = (await require('./sessionService').attendanceSummary(contest.id, min)).find((s) => s.userId === user.id);
    if (!row || !row.certified) return { ...base, ok: false, reason: 'notEarned' };
    return { ...base, ok: true, facts: { ...facts, sessions: row.attended } };
  }

  if (kind === 'j') {
    const reviews = await prisma.review.count({ where: { contestId: contest.id, jurorId: user.id } });
    if (!reviews) return { ...base, ok: false, reason: 'notEarned' };
    return { ...base, ok: true, facts: { ...facts, reviews } };
  }

  if (kind === 'o') {
    if (!member.some((m) => m.role === 'organizer')) return { ...base, ok: false, reason: 'notEarned' };
    return { ...base, ok: true, facts };
  }

  // Participants: the event's minimum of accepted entries.
  const need = contest.settings ? contest.settings.certificateMin : 1;
  const rows = await prisma.submission.groupBy({ by: ['kind'], where: { contestId: contest.id, participantId: user.id, status: 'approved' }, _count: { _all: true }, _sum: { wordCount: true } });
  const accepted = rows.reduce((a, r) => a + r._count._all, 0);
  if (!need || accepted < need) return { ...base, ok: false, reason: 'notEarned' };
  const entries = await prisma.submission.count({ where: { contestId: contest.id, participantId: user.id, status: { notIn: ['withdrawn', 'draft'] } } });
  const rank = await placeOf(contest, user.id);
  return {
    ...base,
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

// Everyone who qualifies today, by kind.
async function holders(contest) {
  const out = [];
  const users = new Map();
  const add = async (kind, ids) => {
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
  const min = readTypeConfig(contest.type, contest.settings && contest.settings.typeConfig).minSessionsForCertificate || 0;
  if (min) {
    const att = await require('./sessionService').attendanceSummary(contest.id, min).catch(() => []);
    await add('s', att.filter((a) => a.certified).map((a) => a.userId));
  }
  return out;
}

// A certificate that was given out, as { ok, kind, letter, contest, user, facts, issuedAt }, or null.
async function issued(contestId, userId, kind) {
  const row = await prisma.certificateIssue.findUnique({ where: { contestId_userId_kind: { contestId, userId, kind } }, include: { user: { select: { id: true, username: true, avatarUrl: true, homeWiki: true, wikimediaRegisteredAt: true, globalEditCount: true } } } });
  if (!row) return null;
  const contest = await loadContest(contestId);
  if (!contest || contest.deletedAt) return null;
  let facts = {};
  try {
    facts = JSON.parse(row.facts || '{}');
  } catch {
    facts = {};
  }
  return { ok: true, kind: KINDS[kind], letter: kind, contest, user: row.user, facts: { ...facts, issued: row.issuedAt }, issuedAt: row.issuedAt, issue: row };
}

// Publishing: everyone who qualifies now gets a certificate (those who have one keep theirs, as it
// was). Returns the new ones.
async function publish({ contest, actor }) {
  const all = await holders(contest);
  const have = new Set((await prisma.certificateIssue.findMany({ where: { contestId: contest.id }, select: { userId: true, kind: true } })).map((r) => r.userId + ':' + r.kind));
  const fresh = all.filter((h) => !have.has(h.user.id + ':' + h.kind));
  if (fresh.length) {
    await prisma.certificateIssue.createMany({ data: fresh.map((h) => ({ contestId: contest.id, userId: h.user.id, kind: h.kind, facts: JSON.stringify(h.facts), issuedById: actor.id })), skipDuplicates: true });
  }
  if (!contest.settings || !contest.settings.certificatesAt) await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { certificatesAt: new Date() } });
  await require('./auditService').record({ actorId: actor.id, contestId: contest.id, action: 'certificates.published', entityType: 'Contest', entityId: contest.id, details: { added: fresh.length, total: have.size + fresh.length } });
  return fresh;
}

// Checking a certificate by its ID (the QR code leads here).
async function check(id) {
  const p = parse(id);
  if (!p) return { ok: false, reason: 'invalid' };
  const r = await issued(p.contestId, p.userId, p.kind);
  return r ? { ...r, id: String(id).trim().toUpperCase() } : { ok: false, reason: 'invalid' };
}

// ── Designs ─────────────────────────────────────────────────────────────────

// The levels an event looks at, in order: itself, its edition, its series.
function levelsOf(contest) {
  const out = [{ level: 'event', levelId: contest.id }];
  if (contest.editionId) out.push({ level: 'edition', levelId: contest.editionId });
  const seriesId = contest.seriesId || (contest.editionOf && contest.editionOf.seriesId);
  if (seriesId) out.push({ level: 'series', levelId: seriesId });
  return out;
}

// Within a level: winners (narrowest place first), then higher tiers of accepted entries first.
const order = (a, b) => a.sort - b.sort || (a.maxRank || 1e9) - (b.maxRank || 1e9) || b.minAccepted - a.minAccepted || a.id - b.id;

function fits(t, r) {
  const f = r.facts || {};
  if (r.letter === 'j') return t.audience === 'reviewer' && (f.reviews || 0) >= (t.minReviews || 1);
  if (r.letter === 'o') return t.audience === 'organizer';
  if (r.letter === 's') return t.audience === 'participant';
  if (t.audience === 'winner') return !!t.maxRank && !!f.rank && f.rank <= t.maxRank && (f.accepted || 0) >= (t.minAccepted || 0);
  return t.audience === 'participant' && (f.accepted || 0) >= (t.minAccepted || 0);
}

// The design of this type for a certificate, or null (certificates then use the built-in page).
async function designFor(r, type = 'certificate') {
  const levels = levelsOf(r.contest);
  const all = await prisma.certificateTemplate.findMany({ where: { type, OR: levels.map((l) => ({ level: l.level, levelId: l.levelId })) } });
  for (const l of levels) {
    const t = all.filter((x) => x.level === l.level && x.levelId === l.levelId).sort(order).find((x) => fits(x, r));
    if (t) return t;
  }
  return null;
}

const list = (level, levelId) => prisma.certificateTemplate.findMany({ where: { level, levelId } }).then((rows) => rows.sort(order));

// Uploaded SVGs are cleaned: no scripts, event handlers, embedded pages or outside links. They are
// also only ever shown as images or served with a locked-down policy, so nothing in them can run.
function sanitize(svg) {
  let s = String(svg || '').replace(/^﻿/, '').trim();
  if (Buffer.byteLength(s) > MAX_SVG) throw new Error('The file is too large (at most 3 MB).');
  s = s.replace(/<\?xml-stylesheet[\s\S]*?\?>/gi, '');
  // Illustrator and some others declare entities in the DOCTYPE (xmlns="&ns_svg;"): put their plain
  // values in place before the DOCTYPE goes, or the file no longer parses and shows as a broken image.
  const dt = /<!DOCTYPE[^[>]*(\[([\s\S]*?)\])?\s*>/i.exec(s);
  if (dt) {
    const ents = {};
    String(dt[2] || '').replace(/<!ENTITY\s+([A-Za-z_][\w.-]*)\s+(["'])([^"'<&%]*)\2\s*>/g, (m, name, q, val) => { ents[name] = val; return m; });
    s = s.slice(0, dt.index) + s.slice(dt.index + dt[0].length);
    if (Object.keys(ents).length) s = s.replace(/&([A-Za-z_][\w.-]*);/g, (m, name) => (name in ents ? ents[name] : m));
  }
  // An <img> shows an SVG only with its namespaces declared.
  s = s.replace(/<svg\b[^>]*>/i, (open) => {
    let o = open;
    if (!/\sxmlns\s*=/.test(o)) o = o.replace(/^<svg\b/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    if (/\sxlink:/.test(s) && !/\sxmlns:xlink\s*=/.test(o)) o = o.replace(/^<svg\b/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
    return o;
  });
  if (!/^(<\?xml[^>]*\?>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(s)) throw new Error('This is not an SVG file.');
  for (const tag of ['script', 'foreignObject', 'iframe', 'embed', 'object', 'audio', 'video', 'handler', 'listener']) {
    s = s.replace(new RegExp(`<${tag}[\\s\\S]*?<\\/${tag}\\s*>`, 'gi'), '').replace(new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi'), '');
  }
  s = s.replace(/<(set|animate|animateTransform|animateMotion)\b[^>]*>(?:[\s\S]*?<\/\1\s*>)?/gi, '');
  s = s.replace(/\s(on[a-z]+)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  s = s.replace(/\s((?:xlink:)?href)\s*=\s*("([^"]*)"|'([^']*)')/gi, (m, attr, q, a, b) => {
    const v = (a ?? b ?? '').trim();
    return /^#|^data:image\/(png|jpe?g|gif|webp);/i.test(v) ? m : '';
  });
  s = s.replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(['"]?)(?!#|data:(image|font)\/)[^)]*\)/gi, 'none').replace(/javascript:/gi, '');
  return s;
}

// Medal wikitext is kept as it is, only limited in size.
function cleanWiki(text) {
  const s = String(text || '').replace(/\r\n/g, '\n').trim();
  if (!s) throw new Error('Write the medal text.');
  if (s.length > 20000) throw new Error('The text is too long (at most 20,000 characters).');
  return s;
}

// Grouped for the tool's chips: the person, the event, the results, the certificate.
const PLACEHOLDER_GROUPS = {
  person: ['NAME', 'NAME_EN', 'USERNAME', 'ROLE', 'AVATAR', 'USER_PAGE_URL', 'HOME_WIKI', 'WIKI_SINCE', 'WIKI_YEARS', 'GLOBAL_EDITS'],
  event: ['EVENT', 'EDITION', 'SERIES', 'COMMUNITY', 'EVENT_DATES', 'START_DATE', 'END_DATE', 'YEAR', 'DAYS', 'WIKI', 'EVENT_LANGUAGE', 'TIMEZONE', 'EVENT_URL', 'EVENT_LOGO', 'EVENT_BANNER'],
  results: ['ACCEPTED_ARTICLES', 'ACCEPTED_WORDS', 'WORDS_PER_ARTICLE', 'ENTRIES', 'IMPROVED_ARTICLES', 'RANK', 'RANK_ORDINAL', 'TOTAL_PARTICIPANTS', 'REVIEWS', 'SESSIONS'],
  certificate: ['ISSUE_DATE', 'ISSUE_TIME', 'ISSUE_YEAR', 'CERT_ID', 'VERIFY_URL'],
};
const PLACEHOLDERS = Object.values(PLACEHOLDER_GROUPS).flat();
// Filters ({{NAME|upper}}) and image places (id="avatar"), for the tool's help.
const FILTERS = ['upper', 'lower', 'title', 'capitalize', 'initials', 'word:1', 'truncate:20', 'slice:0:10', 'length', 'default:—', 'prefix:#', 'suffix:.', 'digits:latin', 'digits:bn', 'digits:deva', 'digits:arab', 'number:en', 'ordinal', 'roman', 'pad:3', 'plural:# article:# articles', 'date:full', 'date:long:en', 'date:long:bn:indian', 'date:year', 'date:weekday', 'date:iso', 'replace:/\\s+/_/g', 'match:/^\\S+/', 'remove:/[()]/g', 'url'];

// Raw figures behind the shown ones (dates, the language): kept out of the {{KEY}} names.
const RAW = Symbol('raw');

// ── Digits in many scripts ──
const DIGIT_ZEROS = { latin: 0x30, en: 0x30, bn: 0x9e6, as: 0x9e6, beng: 0x9e6, hi: 0x966, ne: 0x966, mr: 0x966, sa: 0x966, deva: 0x966, ar: 0x660, arab: 0x660, fa: 0x6f0, ur: 0x6f0, ps: 0x6f0, gu: 0xae6, gujr: 0xae6, pa: 0xa66, guru: 0xa66, or: 0xb66, orya: 0xb66, ta: 0xbe6, taml: 0xbe6, te: 0xc66, telu: 0xc66, kn: 0xce6, knda: 0xce6, ml: 0xd66, mlym: 0xd66, si: 0xde6, th: 0xe50, thai: 0xe50, lo: 0xed0, bo: 0xf20, tibt: 0xf20, my: 0x1040, mymr: 0x1040, km: 0x17e0, khmr: 0x17e0, mn: 0x1810, mong: 0x1810, sat: 0x1c50, olck: 0x1c50, mni: 0xabf0, mtei: 0xabf0, nko: 0x7c0, limb: 0x1946 };
const ZEROS = [...new Set(Object.values(DIGIT_ZEROS))];
const zeroOf = (ch) => { const c = ch.codePointAt(0); return ZEROS.find((z) => c >= z && c <= z + 9); };
function toScript(s, script) {
  const z = typeof script === 'number' ? script : DIGIT_ZEROS[String(script || '').toLowerCase()];
  if (z == null) return String(s);
  return String(s).replace(/\p{Nd}/gu, (ch) => { const from = zeroOf(ch); return from == null ? ch : String.fromCodePoint(z + ch.codePointAt(0) - from); });
}
const scriptOf = (s) => { const m = /\p{Nd}/u.exec(String(s)); return (m && zeroOf(m[0])) || 0x30; };
const asNumber = (s) => {
  const x = toScript(String(s == null ? '' : s), 'latin').replace(/[,\s\u066c\u00a0\u202f]/g, '').replace('\u066b', '.');
  return /^-?\d+(\.\d+)?$/.test(x) ? Number(x) : NaN;
};

function ordinal(n, lang) {
  const l = String(lang || '').toLowerCase().split('-')[0];
  let s;
  try { s = new Intl.NumberFormat(lang).format(n); } catch { s = String(n); }
  if (l === 'bn') return s + ({ 1: 'ম', 2: 'য়', 3: 'য়', 4: 'র্থ', 5: 'ম', 6: 'ষ্ঠ', 7: 'ম', 8: 'ম', 9: 'ম', 10: 'ম' }[n] || 'তম');
  if (l === 'en') return s + ({ one: 'st', two: 'nd', few: 'rd' }[new Intl.PluralRules('en', { type: 'ordinal' }).select(n)] || 'th');
  if (l === 'hi') return s + ({ 1: 'ला', 2: 'रा', 3: 'रा', 4: 'था' }[n] || 'वाँ');
  if (l === 'fr') return s + (n === 1 ? 'er' : 'e');
  if (['es', 'it', 'pt', 'gl', 'ca'].includes(l)) return s + 'º';
  return s + '.';
}
function roman(n) {
  if (!(n >= 1 && n < 4000)) return String(n);
  let o = '';
  for (const [v, r] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) while (n >= v) { o += r; n -= v; }
  return o;
}

// /pattern/flags or /pattern/replacement/flags, written by an organizer: short, no nested repeats.
function regexOf(arg, withRepl) {
  arg = String(arg || '');
  if (!arg.startsWith('/')) return null;
  const parts = [];
  let cur = '';
  for (let i = 1; i < arg.length; i++) {
    if (arg[i] === '\\' && arg[i + 1] === '/') { cur += '/'; i++; continue; }
    if (arg[i] === '/') { parts.push(cur); cur = ''; continue; }
    cur += arg[i];
  }
  parts.push(cur);
  const pat = parts[0];
  const repl = withRepl ? parts[1] || '' : '';
  const flags = (withRepl ? parts[2] : parts[1]) || '';
  if (!pat || pat.length > 200 || !/^[gimsu]*$/.test(flags)) return null;
  if (/\([^)]*[+*}][^)]*\)\s*[+*{]/.test(pat) || /(\\[dws]|\.)[+*]\s*\1?[+*]/.test(pat)) return null;
  try {
    return { re: new RegExp(pat, flags + (flags.includes('u') ? '' : 'u')), repl };
  } catch {
    try { return { re: new RegExp(pat, flags), repl }; } catch { return null; }
  }
}

const DATE_STYLES = {
  short: { dateStyle: 'short' }, medium: { dateStyle: 'medium' }, long: { dateStyle: 'long' }, full: { dateStyle: 'full' },
  time: { timeStyle: 'short' }, datetime: { dateStyle: 'long', timeStyle: 'short' }, year: { year: 'numeric' }, month: { month: 'long' },
  monthyear: { month: 'long', year: 'numeric' }, day: { day: 'numeric' }, weekday: { weekday: 'long' }, daymonth: { day: 'numeric', month: 'long' },
};

// {{KEY|filter|filter:arg}}: each filter changes the shown text in turn; unknown ones are skipped.
function applyFilters(value, raw, filters, ctx) {
  let v = value == null ? '' : String(value).slice(0, 2000);
  const lang = ctx.lang || 'bn';
  for (const f of filters.slice(0, 12)) {
    const i = f.indexOf(':');
    const name = (i < 0 ? f : f.slice(0, i)).trim().toLowerCase();
    const arg = i < 0 ? '' : f.slice(i + 1);
    const args = arg.split(':');
    const n = asNumber(v);
    const words = () => v.trim().split(/\s+/).filter(Boolean);
    try {
      switch (name) {
        case 'upper': v = v.toLocaleUpperCase(lang); break;
        case 'lower': v = v.toLocaleLowerCase(lang); break;
        case 'title': v = v.replace(/(^|[\s-])(\p{L})/gu, (m, a, b) => a + b.toLocaleUpperCase(lang)); break;
        case 'capitalize': v = v.replace(/\p{L}/u, (c) => c.toLocaleUpperCase(lang)); break;
        case 'trim': v = v.trim(); break;
        case 'initials': v = words().map((w) => Array.from(w)[0]).join(''); break;
        case 'word': { const w = words(); const k = parseInt(args[0], 10) || 1; v = (k < 0 ? w[w.length + k] : w[k - 1]) || ''; break; }
        case 'truncate': { const a = Array.from(v); const k = Math.max(1, parseInt(args[0], 10) || 20); if (a.length > k) v = a.slice(0, k).join('').trimEnd() + (args[1] != null ? args[1] : '…'); break; }
        case 'slice': v = Array.from(v).slice(parseInt(args[0], 10) || 0, args[1] !== undefined && args[1] !== '' ? parseInt(args[1], 10) : undefined).join(''); break;
        case 'length': v = new Intl.NumberFormat(lang).format(Array.from(v).length); break;
        case 'default': case 'or': if (!v.trim()) v = arg; break;
        case 'prefix': if (v) v = arg + v; break;
        case 'suffix': if (v) v += arg; break;
        case 'digits': v = toScript(v, args[0] || 'latin'); break;
        case 'number': if (!Number.isNaN(n)) v = new Intl.NumberFormat(args[0] || lang, { maximumFractionDigits: 2, useGrouping: args[1] !== 'plain' }).format(n); break;
        case 'plain': if (!Number.isNaN(n)) v = toScript(String(n), scriptOf(v)); break;
        case 'ordinal': if (Number.isInteger(n)) v = ordinal(n, args[0] || lang); break;
        case 'roman': if (Number.isInteger(n)) v = roman(n); break;
        case 'pad': { const k = Math.min(20, parseInt(args[0], 10) || 2); const z = scriptOf(v); v = toScript(toScript(v, 'latin').padStart(k, '0'), z); break; }
        case 'plural': if (!Number.isNaN(n)) v = (new Intl.PluralRules(lang).select(n) === 'one' ? args[0] : args[1] != null ? args[1] : args[0]).replace(/#/g, v); break;
        case 'date': {
          const d = raw != null && raw !== '' ? new Date(raw) : null;
          if (!d || Number.isNaN(d.getTime())) break;
          const style = (args[0] || 'long').toLowerCase();
          if (style === 'iso') { v = d.toISOString().slice(0, 10); break; }
          const loc = (args[1] || lang) + (args[2] && /^[a-z0-9]{3,12}$/i.test(args[2]) ? '-u-ca-' + args[2] : '');
          v = new Intl.DateTimeFormat(loc, { ...(DATE_STYLES[style] || DATE_STYLES.long), timeZone: ctx.tz || 'UTC' }).format(d);
          break;
        }
        case 'replace': case 'remove': { const r = regexOf(arg, name === 'replace'); if (r) v = v.replace(r.re, r.repl); break; }
        case 'match': { const r = regexOf(arg, false); if (r) { const m = r.re.exec(v); v = m ? (m[1] != null ? m[1] : m[0]) : ''; } break; }
        case 'url': v = encodeURIComponent(v); break;
        default: break;
      }
    } catch {
      /* a filter that can't apply leaves the text as it was */
    }
  }
  return v;
}

const decodeXml = (s) => String(s).replace(/&(lt|gt|amp|quot|apos|#(\d+)|#x([0-9a-f]+));/gi, (m, e, d, h) => ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[e.toLowerCase()] || String.fromCodePoint(d ? Number(d) : parseInt(h, 16))));
const keyOf = (key) => key.toUpperCase().replace(/[\s-]+/g, '_');

// One condition: {{#if RANK}}, {{#if RANK <= 3}}, {{#if NAME ~ /^ক/}}, {{#unless WIKI == bnwiki}}.
function holds(vals, key, op, rhs) {
  const v = String(vals[keyOf(key)] == null ? '' : vals[keyOf(key)]);
  if (!op) return v.trim() !== '' && asNumber(v) !== 0;
  rhs = decodeXml(rhs || '').trim().replace(/^(["'])([\s\S]*)\1$/, '$2');
  const o = { eq: '==', '=': '==', ne: '!=', gt: '>', ge: '>=', lt: '<', le: '<=', has: '~' }[op.toLowerCase()] || op;
  if (o === '~') { const r = regexOf(rhs, false); return r ? r.re.test(v) : v.toLowerCase().includes(rhs.toLowerCase()); }
  const a = asNumber(v);
  const b = asNumber(rhs);
  const cmp = !Number.isNaN(a) && !Number.isNaN(b) ? a - b : v.localeCompare(rhs);
  return { '==': cmp === 0, '!=': cmp !== 0, '>': cmp > 0, '>=': cmp >= 0, '<': cmp < 0, '<=': cmp <= 0 }[o] || false;
}

// {{#if …}}…{{else}}…{{/if}} and {{#unless …}}, innermost first, so they can sit inside each other.
const COND = /\{\{#(if|unless)\s+([A-Za-z_][A-Za-z0-9_]*)\s*(?:(==|!=|>=|<=|&gt;=|&lt;=|>|<|&gt;|&lt;|~|=|eq|ne|gt|ge|lt|le|has)\s*((?:(?!\}\})[^\n])*?))?\s*\}\}((?:(?!\{\{#(?:if|unless)\s)[\s\S])*?)\{\{\/\1\s*\}\}/i;
function conditions(text) {
  return (vals) => {
    let s = String(text);
    for (let i = 0; i < 300; i++) {
      const m = COND.exec(s);
      if (!m) break;
      const [yes, no = ''] = m[5].split(/\{\{\s*else\s*\}\}/i);
      const ok = holds(vals, m[2], m[3] && decodeXml(m[3]), m[4]);
      s = s.slice(0, m.index) + ((m[1].toLowerCase() === 'if') === ok ? yes : no) + s.slice(m.index + m[0].length);
    }
    return s;
  };
}

const TAG = /\{\{\s*([A-Za-z_][A-Za-z0-9_ -]*?)\s*((?:\|(?:\\.|[^{}|\\])*)*)\}\}/g;
// The text with the details in it: wrap() makes each safe where it goes (XML or wikitext).
function fill(text, vals, { wrap, keepUnknown, decode = (x) => x }) {
  const raw = vals[RAW] || {};
  const ctx = { lang: raw.$lang, tz: raw.$tz };
  return conditions(text)(vals).replace(TAG, (m, key, fl) => {
    const k = keyOf(key);
    if (!(k in vals)) return keepUnknown ? m : '';
    const filters = fl ? fl.slice(1).split(/(?<!\\)\|/).map((x) => decode(x.replace(/\\\|/g, '|'))) : [];
    return wrap(applyFilters(vals[k], raw[k], filters, ctx));
  });
}

const xml = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

function values(r, { id, url, t = (s) => s }) {
  const c = r.contest;
  const f = r.facts || {};
  const lang = c.language || 'bn';
  const num = (n) => (n == null || n === '' ? '' : new Intl.NumberFormat(lang).format(n));
  const date = (d) => {
    if (!d) return '';
    try {
      return new Intl.DateTimeFormat(lang, { dateStyle: 'long', timeZone: c.timezone || 'UTC' }).format(new Date(d));
    } catch {
      return new Date(d).toISOString().slice(0, 10);
    }
  };
  const roles = { participant: 'Participant', reviewer: 'Reviewer', organizer: 'Organizer', sessions: 'Participant' };
  const u = r.user || {};
  const tz = c.timezone || 'UTC';
  const part = (d, opts) => {
    if (!d) return '';
    try {
      return new Intl.DateTimeFormat(lang, { ...opts, timeZone: tz }).format(new Date(d));
    } catch {
      return '';
    }
  };
  let site = '';
  try {
    site = new URL(url).origin;
  } catch {
    /* no address */
  }
  const issuedAt = f.issued || new Date();
  const days = c.startDate && c.endDate ? Math.max(1, Math.round((new Date(c.endDate) - new Date(c.startDate)) / 864e5) + 1) : null;
  let langName = '';
  try {
    langName = c.language ? new Intl.DisplayNames([lang], { type: 'language' }).of(c.language) : '';
  } catch {
    langName = c.language || '';
  }
  const since = u.wikimediaRegisteredAt ? new Date(u.wikimediaRegisteredAt) : null;
  const userWiki = c.primaryWiki || u.homeWiki || '';
  const out = {
    NAME: f.legalName || r.user.username,
    NAME_EN: f.nameEn || r.user.username,
    USERNAME: r.user.username,
    ROLE: t(roles[r.kind] || 'Participant'),
    EVENT: c.title,
    EDITION: c.editionOf ? c.editionOf.title : '',
    SERIES: (c.series && c.series.title) || (c.editionOf && c.editionOf.series && c.editionOf.series.title) || '',
    START_DATE: date(c.startDate),
    END_DATE: date(c.endDate),
    EVENT_DATES: [date(c.startDate), date(c.endDate)].filter(Boolean).join(' – '),
    WIKI: c.primaryWiki || '',
    ACCEPTED_ARTICLES: num(f.accepted),
    ACCEPTED_WORDS: num(f.words),
    ENTRIES: num(f.entries),
    IMPROVED_ARTICLES: num(f.improved),
    RANK: num(f.rank),
    REVIEWS: num(f.reviews),
    SESSIONS: num(f.sessions),
    ISSUE_DATE: date(issuedAt),
    CERT_ID: id,
    VERIFY_URL: url,
    AVATAR: u.avatarUrl || '',
    USER_PAGE_URL: (userWiki && pageUrl(userWiki, 'User:' + u.username)) || '',
    HOME_WIKI: u.homeWiki || '',
    WIKI_SINCE: date(since),
    WIKI_YEARS: since ? num(Math.max(0, Math.floor((new Date(issuedAt) - since) / (365.25 * 864e5)))) : '',
    GLOBAL_EDITS: num(u.globalEditCount),
    COMMUNITY: String(c.organizingCommunity || '').split(/\n+/).map((x) => x.trim()).filter(Boolean).join(', '),
    YEAR: part(c.startDate, { year: 'numeric' }),
    DAYS: num(days),
    EVENT_LANGUAGE: langName,
    TIMEZONE: tz,
    EVENT_URL: c.id && site ? site + (c.path || '/contest/' + c.id) : '',
    EVENT_LOGO: c.logoUrl || '',
    EVENT_BANNER: c.bannerUrl || '',
    WORDS_PER_ARTICLE: f.accepted ? num(Math.round((f.words || 0) / f.accepted)) : '',
    RANK_ORDINAL: f.rank ? ordinal(f.rank, lang) : '',
    TOTAL_PARTICIPANTS: num(f.of),
    ISSUE_TIME: part(issuedAt, { timeStyle: 'short' }),
    ISSUE_YEAR: part(issuedAt, { year: 'numeric' }),
  };
  // Behind the shown text: the dates and figures themselves, for filters such as |date:full.
  out[RAW] = {
    $lang: lang, $tz: tz,
    START_DATE: c.startDate, END_DATE: c.endDate, EVENT_DATES: c.startDate, YEAR: c.startDate,
    ISSUE_DATE: issuedAt, ISSUE_TIME: issuedAt, ISSUE_YEAR: issuedAt, WIKI_SINCE: since,
  };
  return out;
}

// A picture from Wikimedia (a profile picture on Commons, an event logo), put inside the file so it
// shows as an image too. Pictures from other sites are left out. Kept a while.
const pictures = new Map();
async function pictureData(url) {
  let u;
  try {
    u = new URL(String(url || ''));
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !/(^|\.)(wikimedia|wikipedia)\.org$/i.test(u.hostname)) return null;
  const hit = pictures.get(u.href);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return hit.data;
  let data = null;
  try {
    const res = await fetch(u.href, { headers: { 'User-Agent': env.userAgent }, signal: AbortSignal.timeout(8000), redirect: 'error' });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (res.ok && /^image\/(png|jpeg|gif|webp)$/.test(type)) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length <= 2 * 1024 * 1024) data = `data:${type};base64,${buf.toString('base64')}`;
    }
  } catch {
    data = null;
  }
  if (pictures.size > 300) pictures.delete(pictures.keys().next().value);
  pictures.set(u.href, { at: Date.now(), data });
  return data;
}

// An element with id="avatar" (or "logo", "banner"): a rect (rounded with rx), a circle or an image
// marking the place, filled with the picture, cut to that shape.
async function placePicture(s, id, url, keepEmpty) {
  const tag = new RegExp(`<(rect|circle|ellipse|image)\\b([^>]*\\bid\\s*=\\s*["']${id}["'][^>]*?)(\\/>|>([\\s\\S]*?)<\\/\\1>)`, 'i').exec(s);
  if (!tag) return s;
  const data = url ? await pictureData(url) : null;
  // No picture: the preview shows the place in light grey; a real certificate leaves it out.
  if (!data) return s.slice(0, tag.index) + (keepEmpty ? tag[0].replace(/^<\w+/, (m) => `${m} fill="#e6e8eb"`).replace(/\sfill\s*=\s*["'][^"']*["']/g, (m, i) => (i === tag[1].length + 1 ? m : '')) : '') + s.slice(tag.index + tag[0].length);
  const attr = (n, d) => {
    const m = new RegExp(`\\s${n}\\s*=\\s*["']([^"']*)["']`).exec(tag[2]);
    const v = m ? parseFloat(m[1]) : NaN;
    return Number.isNaN(v) ? d : v;
  };
  const kind = tag[1].toLowerCase();
  let box;
  let clip = '';
  const cid = `zury-${id}-clip`;
  if (kind === 'circle' || kind === 'ellipse') {
    const cx = attr('cx', 50); const cy = attr('cy', 50);
    const rx = kind === 'circle' ? attr('r', 50) : attr('rx', 50); const ry = kind === 'circle' ? rx : attr('ry', 50);
    box = { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 };
    clip = `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}"/>`;
  } else {
    box = { x: attr('x', 0), y: attr('y', 0), w: attr('width', 100), h: attr('height', 100) };
    const rx = attr('rx', NaN); const ry = attr('ry', rx);
    if (!Number.isNaN(rx)) clip = `<rect x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="${rx}" ry="${Number.isNaN(ry) ? rx : ry}"/>`;
  }
  const fit = /\bpreserveAspectRatio\s*=\s*["']([\w\s]+)["']/.exec(tag[2]);
  const img = `<image href="${data}" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" preserveAspectRatio="${xml(fit ? fit[1] : 'xMidYMid slice')}"${clip ? ` clip-path="url(#${cid})"` : ''}/>`;
  return s.slice(0, tag.index) + (clip ? `<defs><clipPath id="${cid}">${clip}</clipPath></defs>` : '') + img + s.slice(tag.index + tag[0].length);
}

// Fonts the design names are put inside the file (Bangla and Latin Google Sans), so it looks the same
// as an image, when downloaded and when printed.
let fontCss = null;
function embeddedFonts() {
  if (fontCss != null) return fontCss;
  try {
    const css = fs.readFileSync(path.join(__dirname, '..', 'styles', 'google-sans.css'), 'utf8');
    const faces = css.split('@font-face').slice(1).map((b) => '@font-face' + b.split('}')[0] + '}');
    fontCss = faces
      .filter((b) => /font-style:\s*normal/.test(b) && /\/(bengali|latin)\.woff2/.test(b))
      .map((b) => b.replace(/url\(\/fonts\/google-sans\/([a-z-]+\.woff2)\)/, (m, file) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'fonts', 'google-sans', file)).toString('base64')})`))
      .join('\n');
  } catch {
    fontCss = '';
  }
  return fontCss;
}

// The design with the person's details in it: {{NAME}} and the rest; an element with id="qr"
// (a rectangle marking the place) becomes the QR code.
async function render(svg, vals, { keepUnknown = false } = {}) {
  let s = fill(svg, vals, { wrap: xml, keepUnknown, decode: decodeXml });
  s = sanitize(s);
  s = await placePicture(s, 'avatar', vals.AVATAR, keepUnknown);
  s = await placePicture(s, 'logo', vals.EVENT_LOGO, keepUnknown);
  s = await placePicture(s, 'banner', vals.EVENT_BANNER, keepUnknown);
  const qrTag = /<(rect|image|g)\b([^>]*\bid\s*=\s*["']qr["'][^>]*?)(\/>|>([\s\S]*?)<\/\1>)/i.exec(s);
  if (qrTag && vals.VERIFY_URL) {
    const attr = (n) => {
      const m = new RegExp(`\\b${n}\\s*=\\s*["']([^"']*)["']`).exec(qrTag[2]);
      return m ? m[1] : null;
    };
    const code = await qrSvg(vals.VERIFY_URL);
    const inner = code.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
    const vb = (/viewBox="([^"]+)"/.exec(code) || [])[1] || '0 0 29 29';
    const box = `<svg x="${xml(attr('x') || 0)}" y="${xml(attr('y') || 0)}" width="${xml(attr('width') || 100)}" height="${xml(attr('height') || 100)}" viewBox="${vb}">${inner}</svg>`;
    s = s.slice(0, qrTag.index) + box + s.slice(qrTag.index + qrTag[0].length);
  }
  if (/Google Sans|Zury Sans/i.test(s)) {
    s = s.replace(/<svg\b[^>]*>/i, (open) => `${open}<style>${embeddedFonts()}</style>`);
  }
  return s;
}

// A wiki medal: the wikitext with the details in it (each kept as plain text, never as markup).
function renderWiki(text, vals) {
  const plain = (v) => {
    const x = String(v == null ? '' : v);
    return /[[\]{}|<>~'=]/.test(x) ? `<nowiki>${x.replace(/<\/?nowiki>/gi, '')}</nowiki>` : x;
  };
  return fill(text, vals, { wrap: plain, keepUnknown: true });
}

// Posts the medal on each certificate holder's talk page with the organizer's login, a batch at a
// time; each certificate remembers whether its medal went out (or why not).

// One run per event at a time: a second click (or a second organizer) while posts are going out
// waits for nothing and posts nothing, so no one gets the same message twice.
const busy_sendMedals = new Set();
async function sendMedals(opts) {
  const key = opts.contest.id;
  if (busy_sendMedals.has(key)) return { sent: 0, failed: [], none: 0, left: await prisma.certificateIssue.count({ where: { contestId: opts.contest.id, medalAt: null } }) };
  busy_sendMedals.add(key);
  try {
    return await sendMedalsNow(opts);
  } finally {
    busy_sendMedals.delete(key);
  }
}

async function sendMedalsNow({ contest, actor, accessToken, site, t = (x) => x, limit = 100 }) {
  const oauth = require('./wikimediaOAuthService');
  const rows = await prisma.certificateIssue.findMany({ where: { contestId: contest.id, medalAt: null }, orderBy: { id: 'asc' }, take: limit, include: { user: { select: { id: true, username: true } } } });
  const wiki = contest.primaryWiki;
  let token = null;
  let sent = 0;
  let none = 0;
  const failed = [];
  for (const row of rows) {
    const r = await issued(contest.id, row.userId, row.kind);
    const design = r && (await designFor(r, 'medal'));
    if (!design) {
      none += 1;
      continue;
    }
    const id = idFor(row.kind, contest.id, row.userId);
    const text = renderWiki(design.body, values(r, { id, url: `${site}/verify/${id}`, t }));
    try {
      if (!token) {
        const d = await oauth.userApi(wiki, accessToken, { action: 'query', meta: 'tokens', type: 'csrf' });
        token = d && d.query && d.query.tokens && d.query.tokens.csrftoken;
        if (!token) throw new Error('No edit token');
      }
      const res = await oauth.userApi(wiki, accessToken, { action: 'edit', title: `User talk:${row.user.username}`, section: 'new', sectiontitle: design.name, text: `${text} ~~~~`, summary: `${contest.title}: ${design.name}`, token }, { post: true });
      if (res.error) throw new Error(res.error.info || res.error.code);
      await prisma.certificateIssue.update({ where: { id: row.id }, data: { medalAt: new Date(), medalError: '' } });
      sent += 1;
    } catch (e) {
      await prisma.certificateIssue.update({ where: { id: row.id }, data: { medalError: String(e.message || e).slice(0, 500) } });
      failed.push({ username: row.user.username, error: e.message });
    }
  }
  await require('./auditService').record({ actorId: actor.id, contestId: contest.id, action: 'medals.sent', entityType: 'Contest', entityId: contest.id, details: { sent, failed: failed.map((f) => f.username), none } });
  const left = await prisma.certificateIssue.count({ where: { contestId: contest.id, medalAt: null } });
  return { sent, failed, none, left };
}

// The built-in certificate, for events without a design of their own (A4 landscape, 297 × 210).
function defaultSvg(r, v, t = (x) => x) {
  const tr = (s, p) => xml(t(s, p));
  const title = { participant: 'Certificate of participation', sessions: 'Certificate of participation', reviewer: 'Certificate of appreciation', organizer: 'Certificate of appreciation' }[r.kind] || 'Certificate of participation';
  const what = {
    participant: tr('took part in the event'),
    sessions: tr('attended'),
    reviewer: tr('reviewed the entries of'),
    organizer: tr('organized'),
  }[r.kind];
  const f = r.facts || {};
  const facts = [];
  if (r.kind === 'participant') {
    if (f.accepted) facts.push(tr('{n} accepted', { n: v.ACCEPTED_ARTICLES }));
    if (f.words) facts.push(tr('{n} words', { n: v.ACCEPTED_WORDS }));
    if (f.rank) facts.push(tr('place {n}', { n: v.RANK }));
  } else if (r.kind === 'reviewer') facts.push(tr('{n} reviews', { n: v.REVIEWS }));
  else if (r.kind === 'sessions') facts.push(tr('{n} sessions', { n: v.SESSIONS }));
  const sub = [v.SERIES && v.SERIES !== v.EVENT ? xml(v.SERIES) : '', xml(v.EVENT_DATES)].filter(Boolean).join(' · ');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 297 210" width="297mm" height="210mm" font-family="'Google Sans', 'Noto Sans Bengali', sans-serif">
  <rect width="297" height="210" fill="#ffffff"/>
  <rect x="8" y="8" width="281" height="194" rx="3" fill="none" stroke="#206bc4" stroke-width="1.6"/>
  <rect x="11" y="11" width="275" height="188" rx="2" fill="none" stroke="#206bc4" stroke-width=".4"/>
  <g transform="translate(138.5 22) scale(.32)" fill="none" stroke="#1d273b" stroke-linecap="round"><path d="M12 52 L49 15 M42 53 L52 43" stroke-width="13"/><circle cx="15" cy="15" r="8" fill="#1d273b" stroke="none"/></g>
  <text x="148.5" y="52" text-anchor="middle" font-size="7" font-weight="700" letter-spacing="1.6" fill="#667382">${tr(title).toUpperCase()}</text>
  <text x="148.5" y="66" text-anchor="middle" font-size="5" fill="#667382">${tr('This certifies that')}</text>
  <text x="148.5" y="86" text-anchor="middle" font-size="15" font-weight="700" fill="#1d273b">${xml(v.NAME)}</text>
  ${v.NAME !== v.USERNAME ? `<text x="148.5" y="94" text-anchor="middle" font-size="4.2" fill="#667382">${xml(v.USERNAME)}</text>` : ''}
  <text x="148.5" y="106" text-anchor="middle" font-size="5" fill="#667382">${what}</text>
  <text x="148.5" y="122" text-anchor="middle" font-size="10" font-weight="700" fill="#1d273b">${xml(v.EVENT)}</text>
  <text x="148.5" y="132" text-anchor="middle" font-size="4.5" fill="#667382">${sub}</text>
  ${facts.length ? `<text x="148.5" y="146" text-anchor="middle" font-size="5" fill="#1d273b">${facts.join('  ·  ')}</text>` : ''}
  <text x="24" y="186" font-size="4.2" fill="#667382">${xml(v.ISSUE_DATE)}</text>
  <rect id="qr" x="249" y="160" width="26" height="26"/>
  <text x="246" y="182" text-anchor="end" font-size="3.4" fill="#667382">${tr('Scan to check')}</text>
  <text x="246" y="186.5" text-anchor="end" font-size="3.2" font-family="monospace" fill="#667382">${xml(v.CERT_ID)}</text>
</svg>`;
}

// Sample details for previewing a design.
function sample(contest, user, audience) {
  const letter = { reviewer: 'j', organizer: 'o' }[audience] || 'p';
  return {
    kind: KINDS[letter],
    letter,
    contest,
    user: user || { username: 'Example' },
    facts: { accepted: 12, words: 9400, entries: 14, improved: 3, rank: audience === 'winner' ? 1 : 7, of: 48, reviews: 85, sessions: 4, issued: new Date() },
  };
}

module.exports = { defaultSvg, KINDS, AUDIENCES, TYPES, PLACEHOLDERS, PLACEHOLDER_GROUPS, FILTERS, applyFilters, idFor, parse, check, issued, publish, earned, holders, verifyUrl, origin, qrSvg, loadContest, designFor, list, levelsOf, sanitize, cleanWiki, render, renderWiki, sendMedals, values, sample };
