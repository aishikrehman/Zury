// Backups that don't depend on the database server: every table (except sign-in
// sessions) as compressed JSON, ids included. Made daily and before each start that
// changes the database, kept for two weeks, and restorable into an empty database.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Prisma } = require('@prisma/client');
const prisma = require('../config/prisma');

const DIR = process.env.ZURY_BACKUP_DIR || path.join(__dirname, '..', '..', 'backups');
const KEEP = 14;

// Every table but sign-in sessions; parents before children, so a restore finds every row a foreign key
// points at. A new model must be added here, or backups leave it out.
const ORDER = [
  'User', 'EventSeries', 'WikiSite', 'Language', 'WikiNamespace', 'Edition', 'Contest', 'ContestSettings',
  'ContestWiki', 'Team', 'ContestMembership', 'ContestPermission', 'UserGlobalRole', 'UserWikiRole',
  'EventBlock', 'EventSession', 'SessionAttendance', 'LocalEvent', 'Submission', 'SubmissionHistory',
  'Review', 'Appeal', 'ReviewAssignment', 'Contribution', 'AuditLog', 'RolePermissionChange', 'SeriesSlug',
  'RoundReview', 'ScopeRole', 'LevelSetting', 'Notification', 'ChatMessage', 'ChatRead', 'SiteSetting',
  'Tracker', 'ReviewConflict', 'TalkJob', 'CertificateTemplate', 'CertificateIssue', 'Organizer',
  'OrganizerMember', 'Fave',
];
const delegate = (client, model) => client[model.charAt(0).toLowerCase() + model.slice(1)];

const PAGE = 2000;
const json = (v) => JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? Number(x) : x));

// One table's rows, a page at a time, read with plain SQL as it is in the database right now: the
// backup before a migration must work while the code already expects the columns the migration adds.
async function* rowsOf(client, model) {
  let byId;
  try {
    // Paged only when the primary key is the id alone (WikiNamespace's id is a namespace number).
    const keys = await client.$queryRawUnsafe('SHOW KEYS FROM `' + model + "` WHERE Key_name = 'PRIMARY'");
    byId = keys.length === 1 && keys[0].Column_name === 'id';
  } catch {
    return; // a table a migration has not created yet
  }
  if (!byId) { yield await client.$queryRawUnsafe('SELECT * FROM `' + model + '`'); return; }
  for (let last = Number.MIN_SAFE_INTEGER; ;) {
    const rows = await client.$queryRawUnsafe('SELECT * FROM `' + model + '` WHERE id > ? ORDER BY id LIMIT ' + PAGE, last);
    if (!rows.length) return;
    yield rows;
    last = Number(rows[rows.length - 1].id);
    if (rows.length < PAGE) return;
  }
}

// Writes one backup file and keeps only the newest ones. Returns its path. The file is streamed
// table by table, a page at a time, so memory stays small however big the database grows; it is
// the same JSON ({ zury, createdAt, data: { Table: [rows] } }) that restore reads.
async function write(reason = 'daily', client = prisma) {
  fs.mkdirSync(DIR, { recursive: true });
  const createdAt = new Date().toISOString();
  const file = path.join(DIR, `zury-${createdAt.replace(/[:.]/g, '-')}-${reason}.json.gz`);
  const part = file + '.part';
  const gz = zlib.createGzip();
  const out = fs.createWriteStream(part);
  const done = new Promise((resolve, reject) => { out.on('finish', resolve); out.on('error', reject); gz.on('error', reject); });
  gz.pipe(out);
  const put = (s) => new Promise((resolve) => { if (gz.write(s)) resolve(); else gz.once('drain', resolve); });
  try {
    await put(`{"zury":${json(require('../../package.json').version)},"createdAt":${json(createdAt)},"data":{`);
    for (let i = 0; i < ORDER.length; i += 1) {
      await put((i ? ',' : '') + json(ORDER[i]) + ':[');
      let first = true;
      for await (const rows of rowsOf(client, ORDER[i])) {
        for (const row of rows) { await put((first ? '' : ',') + json(row)); first = false; }
      }
      await put(']');
    }
    await put('}}');
    gz.end();
    await done;
    fs.renameSync(part, file);
  } catch (err) {
    gz.destroy();
    out.destroy();
    fs.rmSync(part, { force: true });
    throw err;
  }
  // Kept per kind: restarts (before-start) never push the daily backups out.
  const kind = (f) => (f.match(/-([a-z-]+)\.json\.gz$/) || [])[1] || '';
  const old = fs.readdirSync(DIR).filter((f) => /^zury-.*\.json\.gz$/.test(f) && kind(f) === reason).sort().reverse().slice(reason === 'before-start' ? 5 : KEEP);
  for (const f of old) fs.rmSync(path.join(DIR, f), { force: true });
  return file;
}

// Loads a backup into an empty database (refuses otherwise, so nothing is overwritten).
async function restore(file, client = prisma) {
  if ((await client.user.count()) || (await client.contest.count())) throw new Error('The database is not empty; restore only into an empty one.');
  const dump = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  const models = Object.fromEntries(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
  const counts = {};
  for (const model of ORDER) {
    // To this version's columns: unknown ones dropped, missing ones left to their defaults,
    // and values typed as the schema says (MariaDB gives booleans as 0 and 1).
    const fields = models[model].fields.filter((f) => f.kind === 'scalar' || f.kind === 'enum');
    const rows = (dump.data[model] || []).map((raw) => {
      const row = {};
      for (const f of fields) {
        if (!(f.name in raw)) continue;
        const v = raw[f.name];
        if (v === null) row[f.name] = null;
        else if (f.type === 'DateTime') row[f.name] = new Date(v);
        else if (f.type === 'Boolean') row[f.name] = v === true || v === 1 || v === '1';
        else if (f.type === 'Int' || f.type === 'Float') row[f.name] = Number(v);
        else row[f.name] = typeof v === 'string' ? v : String(v);
      }
      return row;
    });
    for (let i = 0; i < rows.length; i += 500) await delegate(client, model).createMany({ data: rows.slice(i, i + 500) });
    counts[model] = rows.length;
  }
  return counts;
}

function list() {
  if (!fs.existsSync(DIR)) return [];
  return fs.readdirSync(DIR).filter((f) => /^zury-.*\.json\.gz$/.test(f)).sort().reverse().map((f) => ({ name: f, bytes: fs.statSync(path.join(DIR, f)).size }));
}

module.exports = { write, restore, list, DIR, ORDER };
