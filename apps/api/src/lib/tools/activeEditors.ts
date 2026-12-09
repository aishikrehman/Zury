// Active editors of a wiki over a period (bots left out), for mass messages and lists.
// On Toolforge the wiki's database replica answers for any period; elsewhere (no
// replica credentials) the API's list of active users is used, which only knows the last 30 days. For local
// work the query can run on Toolforge over SSH (REPLICA_SSH=user@dev.toolforge.org), or a tunnel to the
// replica can be named with TOOL_REPLICA_HOST and TOOL_REPLICA_PORT.
// The direct replica way uses the mysql2 package; when it cannot connect, that way falls back to SSH when
// REPLICA_SSH is set, else says the database could not be read.
import { spawn } from 'child_process';
import { wikiApi } from '@zury/core';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Editor { username: string; edits: number; why: string | null }
export interface ActiveEditors { people: Editor[]; left: Editor[]; days: number; source: 'replica' | 'api' }

const MAX = 5000;
// Names that look like bots, flagged or not: "bot" not followed by a letter ("AishikBot", "Bot X",
// "Cyberbot II", "JhsBot2", "x_bot"), or "বট". "Botanist", "Abbott" and "RobotLab" are kept.
const BOT_NAME = /bot(?![a-z])|বট/i;
const DBNAME = /^[a-z0-9_]{2,40}$/;

export function replicaReady(): boolean {
  return !!(process.env.TOOL_REPLICA_USER && process.env.TOOL_REPLICA_PASSWORD) || !!process.env.REPLICA_SSH;
}

const sinceOf = (days: number) => new Date(Date.now() - days * 86400000).toISOString().replace(/[-:T]/g, '').slice(0, 14);
// The SQL, shared by both ways in. The wiki is checked against DBNAME; the numbers are numbers.
const SQL = (since: string, minEdits: number, max: number) => `SELECT x.name, x.edits,
        x.uid IN (SELECT ug_user FROM user_groups WHERE ug_group = 'bot') AS bot,
        x.uid IN (SELECT ufg_user FROM user_former_groups WHERE ufg_group = 'bot') AS formerBot
   FROM (SELECT a.actor_name AS name, a.actor_user AS uid, COUNT(*) AS edits
           FROM revision_userindex r JOIN actor_revision a ON a.actor_id = r.rev_actor
          WHERE r.rev_timestamp >= '${since}' AND a.actor_user IS NOT NULL AND a.actor_name NOT LIKE '~%'
          GROUP BY a.actor_user, a.actor_name HAVING edits >= ${Number(minEdits)} ORDER BY edits DESC LIMIT ${Number(max)}) x`;
const toRow = (name: unknown, edits: unknown, bot: unknown, formerBot: unknown): Editor => ({
  username: String(name),
  edits: Number(edits),
  why: Number(bot) ? 'Bot flag' : Number(formerBot) ? 'Was a bot' : BOT_NAME.test(String(name)) ? 'Bot-like name' : null,
});

// The same replica, reached by running the query on Toolforge over SSH (the tool's own replica.my.cnf).
function fromSsh(wiki: string, days: number, minEdits: number): Promise<Editor[]> {
  const sql = 'SET SESSION max_statement_time = 120; ' + SQL(sinceOf(days), minEdits, MAX).replace(/\s+/g, ' ');
  const cmd = `mariadb --defaults-file=$HOME/replica.my.cnf -h ${wiki}.analytics.db.svc.wikimedia.cloud ${wiki}_p -B -N -e "${sql}"\n`;
  return new Promise((resolve, reject) => {
    const p = spawn('ssh', ['-o', 'BatchMode=yes', String(process.env.REPLICA_SSH), `sudo -niu ${process.env.REPLICA_SSH_TOOL || 'tools.zury'} bash -l`]);
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', () => reject(new Error('The wiki database could not be read.')));
    const timer = setTimeout(() => p.kill(), 180000);
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error('The wiki database could not be read: ' + (err.trim().split('\n').pop() || 'code ' + code)));
      resolve(out.split('\n').filter(Boolean).map((l) => { const [a, b, c, d] = l.split('\t'); return toRow(a, b, c, d); }));
    });
    p.stdin.end(cmd);
  });
}

function mysql(): Loose | null {
  try {
    return require('mysql2/promise'); // eslint-disable-line @typescript-eslint/no-require-imports
  } catch {
    return null;
  }
}

async function fromReplica(wiki: string, days: number, minEdits: number): Promise<Editor[]> {
  const driver = process.env.TOOL_REPLICA_USER && process.env.TOOL_REPLICA_PASSWORD ? mysql() : null;
  if (!driver) {
    if (process.env.REPLICA_SSH) return fromSsh(wiki, days, minEdits);
    throw new Error('The wiki database could not be read.');
  }
  const conn = await driver.createConnection({
    host: process.env.TOOL_REPLICA_HOST || `${wiki}.analytics.db.svc.wikimedia.cloud`,
    port: Number(process.env.TOOL_REPLICA_PORT) || 3306,
    user: process.env.TOOL_REPLICA_USER,
    password: process.env.TOOL_REPLICA_PASSWORD,
    database: `${wiki}_p`,
    connectTimeout: 15000,
  });
  try {
    await conn.query('SET SESSION max_statement_time = 120');
    // Counted per person first; the bot checks then run once per person, not once per edit.
    const [rows] = await conn.query(SQL(sinceOf(days), minEdits, MAX));
    return (rows as Loose[]).map((r) => toRow(r.name, r.edits, r.bot, r.formerBot));
  } finally {
    await conn.end().catch(() => {});
  }
}

async function fromApi(wiki: string, minEdits: number): Promise<Editor[]> {
  const out: Editor[] = [];
  let cont: Loose = {};
  for (let i = 0; i < 20 && out.length < MAX; i += 1) {
    const d: Loose = await wikiApi.get(wiki, { action: 'query', list: 'allusers', auactiveusers: '1', auprop: 'groups', aulimit: 'max', ...cont });
    for (const u of d.query?.allusers || []) {
      if ((u.recentactions || 0) >= minEdits) out.push({ username: u.name, edits: u.recentactions || 0, why: (u.groups || []).includes('bot') ? 'Bot flag' : BOT_NAME.test(u.name) ? 'Bot-like name' : null });
    }
    if (!d.continue) break;
    cont = d.continue;
  }
  return out.sort((a, b) => b.edits - a.edits).slice(0, MAX);
}

async function fresh({ wiki, days, minEdits }: { wiki: string; days?: unknown; minEdits?: unknown }): Promise<ActiveEditors> {
  if (!DBNAME.test(String(wiki || ''))) throw new Error('Choose a wiki.');
  const d = Math.min(3650, Math.max(1, Number(days) || 365));
  const m = Math.min(100000, Math.max(1, Number(minEdits) || 1));
  if (!replicaReady() && d !== 30) throw new Error('Only the last 30 days can be counted here; other periods need the Wikimedia database, which works on Toolforge.');
  const all = replicaReady() ? await fromReplica(wiki, d, m) : await fromApi(wiki, m);
  return { people: all.filter((p) => !p.why), left: all.filter((p) => p.why), days: d, source: replicaReady() ? 'replica' : 'api' };
}

// Kept 30 minutes, so moving between the steps of /tools/mass does not ask again.
const kept = new Map<string, { at: number; value: ActiveEditors }>();
export async function activeEditors(opts: { wiki: string; days?: unknown; minEdits?: unknown }): Promise<ActiveEditors> {
  const key = JSON.stringify(opts);
  const hit = kept.get(key);
  if (hit && Date.now() - hit.at < 1800000) return hit.value;
  const value = await fresh(opts);
  if (kept.size > 50) kept.delete(kept.keys().next().value as string);
  kept.set(key, { at: Date.now(), value });
  return value;
}
