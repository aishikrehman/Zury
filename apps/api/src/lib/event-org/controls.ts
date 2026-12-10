// The Manage window's and the header's actions on an event, and its downloads (the Data export menu on the settings page).
import { prisma } from '@zury/db';
import { assignment, audit, review, urls } from '@zury/core';
import type { Loose } from '@zury/core';
import { leaderboard } from '../event-public/leaderboard';
import { publishedBoard } from '../event-public/resultsCopy';
import { rollup } from '../series/levels';

export class ControlError extends Error {}

// ---- Results and assignment
export async function setResultsPublished({ actorId, contest, published }: { actorId: number; contest: Loose; published: boolean }): Promise<void> {
  await prisma.contest.update({ where: { id: contest.id }, data: { resultsPublishedAt: published ? new Date() : null } });
  await audit.record({ actorId, contestId: contest.id, action: published ? 'results.published' : 'results.unpublished', entityType: 'Contest', entityId: contest.id, details: { title: contest.title } });
}

/** Reviews reopened after the results are out (open), or locked again; kept in settings.extras.reviewsReopenedAt. */
export async function setReviewsOpen({ actorId, contest, open }: { actorId: number; contest: Loose; open: boolean }): Promise<void> {
  const row = await prisma.contestSettings.findUnique({ where: { contestId: contest.id }, select: { extras: true } });
  let x: Loose = {};
  try { x = JSON.parse((row && row.extras) || '{}') || {}; } catch { x = {}; }
  if (open) x.reviewsReopenedAt = new Date().toISOString(); else delete x.reviewsReopenedAt;
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { extras: JSON.stringify(x) } });
  await audit.record({ actorId, contestId: contest.id, action: open ? 'reviews.reopened' : 'reviews.locked', entityType: 'Contest', entityId: contest.id, details: { title: contest.title } });
}

/** Assignment on ('assigned', 'equal', 'fixed') or off ('open'): off takes back what nobody reviewed yet. */
export async function setAssignment({ actorId, contest, mode }: { actorId: number; contest: Loose; mode: string }): Promise<{ mode: string; cancelled: number }> {
  if (!['open', 'assigned', 'equal', 'fixed'].includes(mode)) throw new ControlError('Unknown way of assigning.');
  let cancelled = 0;
  if (mode === 'open') {
    const open = await prisma.reviewAssignment.findMany({
      where: { contestId: contest.id, submission: { status: { in: review.REVIEWABLE } } },
      select: { id: true, jurorId: true, submission: { select: { reviews: { select: { jurorId: true } } } } },
    });
    const ids = open.filter((a) => !a.submission.reviews.some((r) => r.jurorId === a.jurorId)).map((a) => a.id);
    if (ids.length) cancelled = (await prisma.reviewAssignment.deleteMany({ where: { id: { in: ids } } })).count;
  }
  const row = await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { reviewAssignment: mode } });
  if (['equal', 'fixed'].includes(mode)) await assignment.handOutWaiting({ contest, settings: row }).catch(() => null);
  await audit.record({ actorId, contestId: contest.id, action: 'assignments.mode', entityType: 'Contest', entityId: contest.id, details: { mode, cancelled } });
  return { mode, cancelled };
}

// ---- Feather and Fountain: hourly on or off, and unlinking (entries already brought in stay).
export async function setAuto({ contest, wikiId, kind, on }: { contest: Loose; wikiId: number; kind: 'fountain' | 'feather'; on: boolean }): Promise<void> {
  await prisma.contestWiki.updateMany({ where: { id: wikiId, contestId: contest.id }, data: kind === 'feather' ? { featherAuto: on } : { fountainAuto: on } });
}

export async function unlink({ actorId, contest, wikiId, kind }: { actorId: number; contest: Loose; wikiId: number; kind: 'fountain' | 'feather' }): Promise<void> {
  const w = await prisma.contestWiki.findFirst({ where: { id: wikiId, contestId: contest.id } });
  if (!w) return;
  if (kind === 'feather') {
    if (!w.featherCode) return;
    // Tracking only goes entirely (nothing was copied).
    if (w.featherTrackOnly) await prisma.contestWiki.update({ where: { id: w.id }, data: { featherCode: '', featherTrackOnly: false, featherSyncedAt: null } });
    else await prisma.contestWiki.update({ where: { id: w.id }, data: { featherAuto: false } });
    await audit.record({ actorId, contestId: contest.id, action: 'feather.unlinked', entityType: 'ContestWiki', entityId: w.id, details: { code: w.featherCode } });
    return;
  }
  // The code stays so the organizers can still update by hand.
  if (w.fountainTrackOnly) await prisma.contestWiki.update({ where: { id: w.id }, data: { fountainCode: '', fountainTrackOnly: false, fountainSyncedAt: null } });
  else await prisma.contestWiki.update({ where: { id: w.id }, data: { fountainAuto: false } });
  await audit.record({ actorId, contestId: contest.id, action: 'fountain.unlinked', entityType: 'ContestWiki', entityId: w.id, details: { code: w.fountainCode } });
}

// ---- The event's dates for one's calendar app.
const icsEsc = (s: unknown) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (d: Date | string) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
// Lines longer than 75 octets fold (RFC 5545), never inside a character.
function fold(line: string): string {
  const out: string[] = [];
  let buf = Buffer.from(line, 'utf8');
  while (buf.length > 74) {
    let cut = 74;
    while (cut > 0 && (buf[cut] & 0xc0) === 0x80) cut -= 1;
    out.push(buf.subarray(0, cut).toString('utf8'));
    buf = buf.subarray(cut);
  }
  out.push(buf.toString('utf8'));
  return out.join('\r\n ');
}
const EVENT_DATES: [string, string][] = [['registrationClosesAt', 'Registration closes'], ['submissionDeadline', 'Submission deadline'], ['reviewDeadline', 'Review deadline'], ['appealDeadline', 'Appeal deadline']];

export function eventFile(c: Loose, { site, t = (s: string) => s }: { site: string; t?: (s: string) => string }): string {
  const url = `${site}${c.path || `/contest/${c.id}`}`;
  const now = stamp(new Date());
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Zury//Event//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  const add = (uid: string, start: Date, end: Date, summary: string, alarm: boolean) => {
    lines.push('BEGIN:VEVENT', `UID:${uid}`, `DTSTAMP:${now}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(end)}`, fold(`SUMMARY:${icsEsc(summary)}`), fold(`URL:${url}`), fold(`DESCRIPTION:${icsEsc(url)}`));
    if (alarm) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-P1D', fold(`DESCRIPTION:${icsEsc(summary)}`), 'END:VALARM');
    lines.push('END:VEVENT');
  };
  if (c.startDate && c.endDate) add(`${c.id}-event@zury`, new Date(c.startDate), new Date(c.endDate), c.title, false);
  for (const [key, label] of EVENT_DATES) {
    if (!c[key]) continue;
    const end = new Date(c[key]);
    add(`${c.id}-${key}@zury`, new Date(end.getTime() - 30 * 60000), end, `${t(label)}: ${c.title}`, true);
  }
  lines.push('END:VCALENDAR');
  return lines.join('\r\n') + '\r\n';
}

// ---- The event's data out.
export const DATASETS: Record<string, string> = { entries: 'Entries', results: 'Results', people: 'People', reviews: 'Reviews', summary: 'Summary report' };
export const FORMATS: Record<string, string> = { csv: 'CSV', xls: 'Excel', wiki: 'Wikitext', md: 'Markdown', txt: 'Text', json: 'JSON' };
type Table = { columns: unknown[]; rows: unknown[][] };
export type File = { body: string; type: string; ext: string };

const day = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 16).replace('T', ' ') : '');

export async function table(contest: Loose, settings: Loose, dataset: string, { wiki }: { wiki?: string | null } = {}): Promise<Table> {
  const where = { contestId: contest.id, ...(wiki && { wiki }) };
  if (dataset === 'entries') {
    const items = await prisma.submission.findMany({ where, orderBy: { submittedAt: 'asc' }, include: { participant: { select: { username: true } } } });
    // Status and score are the final ones; where an organizer set them by hand, the jury's and the reason follow.
    const hand = (s: Loose) => review.overrideOf(s);
    return {
      columns: ['Title', 'Wiki', 'Participant', 'Status', 'Words', 'Score', 'Jury status', 'Jury score', 'Set by hand', 'Submitted', 'URL'],
      rows: items.map((s) => { const o = hand(s); return [s.title, s.wiki, s.participant.username, s.status, s.wordCount ?? '', s.score ?? '', o && o.jury ? o.jury.status : '', o && o.jury ? (o.jury.score ?? '') : '', o ? `${o.by}: ${o.reason}` : '', day(s.submittedAt), s.url]; }),
    };
  }
  if (dataset === 'results') {
    // Once published, the results as published (the kept copy), else as they stand.
    const rows = (await publishedBoard(contest, settings, wiki)) || await leaderboard({ contest, settings, wiki });
    return { columns: ['Rank', 'Participant', 'Submitted', 'Accepted', 'Points', 'Words'], rows: rows.map((r) => [r.rank, r.username, r.submitted ?? r.entries, r.entries, r.points, r.words]) };
  }
  if (dataset === 'people') {
    const items = await prisma.contestMembership.findMany({ where: { contestId: contest.id, status: 'active', ...(wiki && { wiki: { in: ['', wiki] } }) }, include: { user: { select: { username: true, homeWiki: true } } }, orderBy: [{ role: 'asc' }, { user: { username: 'asc' } }] });
    return { columns: ['Username', 'Role', 'Wiki', 'Home wiki', 'Since'], rows: items.map((m) => [m.user.username, m.role, m.wiki || 'all', m.user.homeWiki || '', day(m.assignedAt)]) };
  }
  if (dataset === 'reviews') {
    const items = await prisma.review.findMany({ where: { contestId: contest.id, ...(wiki && { submission: { wiki } }) }, include: { submission: { select: { title: true, wiki: true } }, juror: { select: { username: true } } }, orderBy: { createdAt: 'asc' } });
    return { columns: ['Entry', 'Wiki', 'Reviewer', 'Decision', 'Points', 'Comment', 'Date'], rows: items.map((r) => [r.submission.title, r.submission.wiki, r.juror.username, r.decision, r.points, r.comment, day(r.createdAt)]) };
  }
  throw new ControlError('Unknown dataset.');
}

// A cell that starts like a formula (= + - @) is written as text, so a spreadsheet never runs it.
const noFormula = (v: unknown) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v);
const esc = {
  csv: (v0: unknown) => { const v = String(noFormula(v0) ?? ''); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; },
  xml: (v: unknown) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string),
  wiki: (v: unknown) => String(v ?? '').replace(/\|/g, '&#124;').replace(/\n/g, ' '),
  md: (v: unknown) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' '),
};

export function render({ columns, rows }: Table, format: string, title: string): File {
  if (format === 'csv') {
    // The byte-order mark makes Excel read Bangla and other scripts correctly.
    return { body: '\uFEFF' + [columns, ...rows].map((r) => r.map(esc.csv).join(',')).join('\r\n'), type: 'text/csv; charset=utf-8', ext: 'csv' };
  }
  if (format === 'xls') {
    // Excel's own XML spreadsheet: opens directly in Excel and LibreOffice.
    const cell = (v: unknown) => `<Cell><Data ss:Type="${typeof v === 'number' ? 'Number' : 'String'}">${esc.xml(v)}</Data></Cell>`;
    const body = `<?xml version="1.0" encoding="UTF-8"?>\n<?mso-application progid="Excel.Sheet"?>\n<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="${esc.xml(title.slice(0, 30))}"><Table>`
      + [columns, ...rows].map((r) => `<Row>${r.map(cell).join('')}</Row>`).join('') + '</Table></Worksheet></Workbook>';
    return { body, type: 'application/vnd.ms-excel; charset=utf-8', ext: 'xls' };
  }
  if (format === 'wiki') {
    const body = `{| class="wikitable sortable"\n|+ ${esc.wiki(title)}\n! ${columns.map(esc.wiki).join(' !! ')}\n` + rows.map((r) => `|-\n| ${r.map(esc.wiki).join(' || ')}`).join('\n') + '\n|}\n';
    return { body, type: 'text/plain; charset=utf-8', ext: 'wiki.txt' };
  }
  if (format === 'md') {
    const body = `# ${title}\n\n| ${columns.map(esc.md).join(' | ')} |\n|${columns.map(() => ' --- ').join('|')}|\n` + rows.map((r) => `| ${r.map(esc.md).join(' | ')} |`).join('\n') + '\n';
    return { body, type: 'text/markdown; charset=utf-8', ext: 'md' };
  }
  if (format === 'txt') {
    // Plain text: columns padded to line up (wide scripts count as one each; close enough for a text file).
    const cells = [columns, ...rows].map((r) => r.map((v) => String(v ?? '').replace(/\s+/g, ' ')));
    const width = columns.map((_, i) => Math.max(...cells.map((r) => [...(r[i] || '')].length)));
    const line = (r: string[]) => r.map((v, i) => v + ' '.repeat(Math.max(0, width[i] - [...v].length))).join('  ').trimEnd();
    const body = [title, '', line(cells[0]), width.map((w) => '-'.repeat(w)).join('  '), ...cells.slice(1).map(line), ''].join('\n');
    return { body, type: 'text/plain; charset=utf-8', ext: 'txt' };
  }
  if (format === 'json') {
    // One object per row, keyed by the column names.
    const keys = columns.map((c) => String(c).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'value');
    return { body: JSON.stringify({ title, rows: rows.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? null]))) }, null, 2) + '\n', type: 'application/json; charset=utf-8', ext: 'json' };
  }
  throw new ControlError('Unknown format.');
}

// The event's report once it's over: key figures, the winners and the longest accepted articles.
export async function summary(contest: Loose, settings: Loose, format: string, { wiki, t = (x: string) => x }: { wiki?: string | null; t?: (x: string) => string } = {}): Promise<File> {
  const where = { contestId: contest.id, ...(wiki && { wiki }) };
  const [roll, board, longest] = await Promise.all([
    rollup([contest.id]),
    publishedBoard(contest, settings, wiki).then((b) => b || leaderboard({ contest, settings, wiki })),
    prisma.submission.findMany({ where: { ...where, status: 'approved' }, orderBy: [{ wordCount: 'desc' }, { id: 'asc' }], take: 10, select: { title: true, wiki: true, url: true, wordCount: true, participant: { select: { username: true } } } }),
  ]);
  const sv: Loose = (roll as Loose).survival || {};
  const dates = [contest.startDate, contest.endDate].filter(Boolean).map((d) => new Date(d).toISOString().slice(0, 10)).join(' – ');
  const figures: unknown[][] = [
    [t('Dates'), dates || '—'],
    [t('Participants'), roll.participants],
    [t('Entries'), roll.entries],
    [t('Accepted'), roll.approved],
    ...(settings.wordCountEnabled ? [[t('Words accepted'), roll.approvedWords]] : []),
    [t('Wikis'), (roll.wikis as Loose[]).map((w) => w.code || w.wiki).join(', ') || '—'],
    ...(sv.checked ? [[t('Articles still standing'), `${sv.stand} / ${sv.checked}`]] : []),
  ];
  const winners = board.slice(0, 10).map((r) => [r.rank, r.username, r.entries, settings.wordCountEnabled ? r.words : r.points]);
  const winCols = [t('Rank'), t('Participant'), t('Accepted'), settings.wordCountEnabled ? t('Words') : t('Points')];
  const longCols = [t('Article'), t('Participant'), t('Words')];
  const title = `${contest.title} — ${t('Summary report')}`;
  if (format === 'wiki') {
    const link = (x: Loose) => (wiki || !x.wiki || x.wiki === contest.primaryWiki ? `[[${x.title}]]` : `[https://${urls.dbnameToHost(x.wiki) || ''}/wiki/${encodeURIComponent(x.title.replace(/ /g, '_'))} ${x.title}]`);
    const tbl = (cols: unknown[], rows: unknown[][]) => `{| class="wikitable sortable"\n! ${cols.map(esc.wiki).join(' !! ')}\n` + rows.map((r) => `|-\n| ${r.join(' || ')}`).join('\n') + '\n|}\n';
    const body = `== ${esc.wiki(title)} ==\n`
      + '{| class="wikitable"\n' + figures.map(([k, v]) => `|-\n! ${esc.wiki(k)}\n| ${esc.wiki(v)}`).join('\n') + '\n|}\n\n'
      + (winners.length ? `=== ${t('Winners')} ===\n` + tbl(winCols, winners.map(([rk, u, n, w]) => [rk, `[[User:${esc.wiki(u)}|${esc.wiki(u)}]]`, n, w])) + '\n' : '')
      + (longest.length ? `=== ${t('Longest accepted articles')} ===\n` + tbl(longCols, longest.map((x) => [link(x), `[[User:${esc.wiki(x.participant.username)}|${esc.wiki(x.participant.username)}]]`, x.wordCount ?? ''])) : '')
      + `\n<small>${t('Made with Zury')}</small>\n`;
    return { body, type: 'text/plain; charset=utf-8', ext: 'wiki.txt' };
  }
  if (format === 'md') {
    const tbl = (cols: unknown[], rows: unknown[][]) => `| ${cols.map(esc.md).join(' | ')} |\n|${cols.map(() => ' --- ').join('|')}|\n` + rows.map((r) => `| ${r.map(esc.md).join(' | ')} |`).join('\n') + '\n';
    const body = `# ${title}\n\n` + figures.map(([k, v]) => `- **${k}:** ${v}`).join('\n') + '\n\n'
      + (winners.length ? `## ${t('Winners')}\n\n` + tbl(winCols, winners) + '\n' : '')
      + (longest.length ? `## ${t('Longest accepted articles')}\n\n` + tbl(longCols, longest.map((x) => [x.title, x.participant.username, x.wordCount ?? ''])) : '');
    return { body, type: 'text/markdown; charset=utf-8', ext: 'md' };
  }
  // CSV and Excel: one sheet, the sections one under another.
  const rows = [...figures, [], [t('Winners')], winCols, ...winners, [], [t('Longest accepted articles')], longCols, ...longest.map((x) => [x.title, x.participant.username, x.wordCount ?? ''])];
  return render({ columns: [t('Summary report'), contest.title], rows }, format, title);
}

/** A download's file name, safe in a header. */
export const fileName = (s: string) => s.replace(/[^\w.-]/g, '_');
