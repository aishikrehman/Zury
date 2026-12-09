// A read-only look at the database for superusers: every
// table, its row count, and its rows page by page; one row removed (not from the protected tables); and a
// backup of every table but sign-in sessions as compressed JSON.
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { prisma, Prisma, ROOT } from '@zury/db';
import { audit } from '@zury/core';
import type { Loose } from '@zury/core';

const HIDDEN = new Set(['Session']);
// Never removed here: accounts, roles and permissions, and the logs that record who did what.
export const PROTECTED = new Set(['User', 'UserGlobalRole', 'UserWikiRole', 'ScopeRole', 'ContestPermission', 'RolePermissionChange', 'AuditLog']);
const PER_PAGE = 50;

const models = () => Prisma.dmmf.datamodel.models.filter((m) => !HIDDEN.has(m.name));
const delegate = (name: string) => (prisma as unknown as Loose)[name.charAt(0).toLowerCase() + name.slice(1)];

function cell(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString().replace('T', ' ').slice(0, 19);
  const s = typeof value === 'object' ? JSON.stringify(value, (k, x) => (typeof x === 'bigint' ? Number(x) : x)) : String(value);
  return s.length > 200 ? `${s.slice(0, 200)}…` : s;
}

export async function view(table: string, pageParam: unknown, canMaintain: boolean) {
  const list = models();
  const counts = await Promise.all(list.map((m) => delegate(m.name).count()));
  const tables = list.map((m, i) => ({ name: m.name, rows: counts[i] as number }));
  const model = list.find((m) => m.name === table);
  let v: Loose | null = null;
  if (model) {
    const columns = model.fields.filter((f) => f.kind === 'scalar' || f.kind === 'enum').map((f) => f.name);
    const total = tables.find((t) => t.name === table)!.rows;
    const pages = Math.max(1, Math.ceil(total / PER_PAGE));
    const page = Math.min(pages, Math.max(1, parseInt(String(pageParam), 10) || 1));
    const id = model.fields.find((f) => f.isId);
    const rows: Loose[] = await delegate(table).findMany({ select: Object.fromEntries(columns.map((c) => [c, true])), ...(id ? { orderBy: { [id.name]: 'desc' } } : {}), skip: (page - 1) * PER_PAGE, take: PER_PAGE });
    v = { name: table, columns, rows: rows.map((r) => columns.map((c) => cell(r[c]))), total, page, pages };
  }
  const canRemove = !!(canMaintain && model && !PROTECTED.has(model.name) && model.fields.some((f) => f.isId));
  return { tables, view: v, canRemove, idField: model ? (model.fields.find((f) => f.isId) || { name: null }).name : null };
}

export async function removeRow(actorId: number, table: string, rawId: string): Promise<boolean> {
  const model = models().find((m) => m.name === table);
  const id = model && model.fields.find((f) => f.isId);
  if (!model || !id || PROTECTED.has(table)) return false;
  const value = id.type === 'Int' ? Number(rawId) : String(rawId);
  await delegate(table).delete({ where: { [id.name]: value } });
  await audit.record({ actorId, action: 'database.row_removed', entityType: table, entityId: String(value), details: { table, id: String(value) } });
  return true;
}

// ---- Backups
const DIR = process.env.ZURY_BACKUP_DIR || path.join(ROOT, 'backups');
// Parents before children, so a restore finds every row a foreign key points at.
const ORDER = [
  'User', 'EventSeries', 'WikiSite', 'Language', 'WikiNamespace', 'Edition', 'Contest', 'ContestSettings',
  'ContestWiki', 'Team', 'ContestMembership', 'ContestPermission', 'UserGlobalRole', 'UserWikiRole',
  'EventBlock', 'EventSession', 'SessionAttendance', 'LocalEvent', 'Submission', 'SubmissionHistory',
  'Review', 'Appeal', 'ReviewAssignment', 'Contribution', 'AuditLog', 'RolePermissionChange', 'SeriesSlug',
  'RoundReview', 'ScopeRole', 'LevelSetting', 'Notification', 'ChatMessage', 'ChatRead', 'SiteSetting',
  'Tracker', 'ReviewConflict', 'TalkJob', 'CertificateTemplate', 'CertificateIssue', 'Organizer',
  'OrganizerMember', 'Fave',
];
const PAGE = 2000;
const json = (v: unknown) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x) : x));

async function* rowsOf(model: string): AsyncGenerator<Loose[]> {
  let byId: boolean;
  try {
    const keys = await prisma.$queryRawUnsafe<Loose[]>('SHOW KEYS FROM `' + model + "` WHERE Key_name = 'PRIMARY'");
    byId = keys.length === 1 && keys[0].Column_name === 'id';
  } catch {
    return;
  }
  if (!byId) { yield await prisma.$queryRawUnsafe<Loose[]>('SELECT * FROM `' + model + '`'); return; }
  for (let last = Number.MIN_SAFE_INTEGER; ;) {
    const rows = await prisma.$queryRawUnsafe<Loose[]>('SELECT * FROM `' + model + '` WHERE id > ? ORDER BY id LIMIT ' + PAGE, last);
    if (!rows.length) return;
    yield rows;
    last = Number(rows[rows.length - 1].id);
    if (rows.length < PAGE) return;
  }
}

/** A fresh backup file, kept with the others. Its path. */
export async function backup(actorId: number, version: string): Promise<string> {
  fs.mkdirSync(DIR, { recursive: true });
  const createdAt = new Date().toISOString();
  const file = path.join(DIR, `zury-${createdAt.replace(/[:.]/g, '-')}-manual.json.gz`);
  const part = file + '.part';
  const gz = zlib.createGzip();
  const out = fs.createWriteStream(part);
  const done = new Promise<void>((resolve, reject) => { out.on('finish', () => resolve()); out.on('error', reject); gz.on('error', reject); });
  gz.pipe(out);
  const put = (s: string) => new Promise<void>((resolve) => { if (gz.write(s)) resolve(); else gz.once('drain', () => resolve()); });
  try {
    await put(`{"zury":${json(version)},"createdAt":${json(createdAt)},"data":{`);
    for (let i = 0; i < ORDER.length; i += 1) {
      await put((i ? ',' : '') + json(ORDER[i]) + ':[');
      let first = true;
      for await (const rows of rowsOf(ORDER[i])) for (const row of rows) { await put((first ? '' : ',') + json(row)); first = false; }
      await put(']');
    }
    await put('}}');
    gz.end();
    await done;
    fs.renameSync(part, file);
  } catch (err) {
    gz.destroy(); out.destroy();
    fs.rmSync(part, { force: true });
    throw err;
  }
  await audit.record({ actorId, action: 'site.backup', entityType: 'Site', entityId: 'database', details: { file: path.basename(file) } });
  return file;
}
