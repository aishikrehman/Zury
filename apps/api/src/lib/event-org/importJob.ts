// A confirmed import runs in the background, in this API process (the importer's services live here, not in
// the worker), one per event at a time. Each part of STEP rows goes through the same check and save as the
// preview (import.ts), and the progress is kept in SiteSetting so the page can show it after leaving and
// coming back:
//   import:c<id>        the run: { status, total, done, added, skipped, failed, reviewed, … }
//   import:c<id>:f<n>   the rows that did not come in, with why, in parts that fit a TEXT column.
// A run that stops with the process (a restart) is shown as interrupted; what it saved stays saved.
import { randomUUID } from 'node:crypto';
import { prisma } from '@zury/db';
import { audit, submission as subSvc, wikiApi } from '@zury/core';
import type { Loose } from '@zury/core';
import * as I from './import';
import { ReadError } from '../tools/tracking';

const STEP = 50; // the entry checker's own batch
const PART_BYTES = 60000; // below TEXT's 65535
const STALE_MS = 3 * 60 * 1000; // another process's run with no word for this long has stopped
const BOOT = randomUUID(); // this process

export type JobStatus = 'running' | 'done' | 'failed' | 'interrupted';
export interface JobState {
  status: JobStatus;
  source: string;
  by: string | null;
  startedAt: string;
  finishedAt: string | null;
  beat: string;
  boot: string;
  total: number;
  done: number;
  added: number;
  skipped: number;
  failed: number;
  reviewed: number;
  parts: number;
  error?: string;
}
/** A row that did not come in: its place in the source (1 = first), what it said, and why. */
export interface NotImported { n: number; entry: string; outcome: 'skipped' | 'failed'; reasons: string[] }

const keyOf = (contestId: number) => `import:c${contestId}`;
const partKey = (contestId: number, i: number) => `import:c${contestId}:f${i}`;
const running = new Set<number>();

async function put(key: string, value: string) {
  await prisma.siteSetting.upsert({ where: { key }, update: { value }, create: { key, value } });
}

/** The event's last import as the page shows it, or null; a run whose process is gone is interrupted. */
export async function status(contestId: number): Promise<JobState | null> {
  const row = await prisma.siteSetting.findUnique({ where: { key: keyOf(contestId) } });
  if (!row) return null;
  let s: JobState;
  try { s = JSON.parse(row.value); } catch { return null; }
  if (s.status === 'running' && !alive(contestId, s)) s.status = 'interrupted';
  return s;
}
function alive(contestId: number, s: JobState) {
  if (s.boot === BOOT) return running.has(contestId);
  return Date.now() - new Date(s.beat).getTime() < STALE_MS;
}

/** The rows of the event's last import that did not come in. */
export async function notImported(contestId: number): Promise<NotImported[]> {
  const s = await status(contestId);
  if (!s || !s.parts) return [];
  const keys = Array.from({ length: s.parts }, (_, i) => partKey(contestId, i));
  const rows = await prisma.siteSetting.findMany({ where: { key: { in: keys } } });
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  const out: NotImported[] = [];
  for (const k of keys) { try { out.push(...(JSON.parse(byKey.get(k) || '[]') as NotImported[])); } catch { /* a part lost */ } }
  return out;
}

const messageOf = (e: unknown) => String((e as Error)?.message || e || '').split('\n')[0].trim().slice(0, 300) || 'Could not be imported.';
const known = (e: unknown) => e instanceof I.ImportError || e instanceof subSvc.SubmissionError || e instanceof wikiApi.WikiApiError || e instanceof ReadError;

/**
 * Starts the import of these rows (already read from the source) and answers at once with the run's state.
 * Refused (ImportError) while the event has one running.
 */
export async function start({ ctx, actor, rows, source }: { ctx: I.Ctx; actor: Loose; rows: I.Row[]; source: string }): Promise<JobState> {
  const id = ctx.contest.id as number;
  if (!rows.length) throw new I.ImportError('Nothing to import: no titles were found.');
  if (rows.length > I.MAX_ROWS) throw new I.ImportError('At most 20000 entries in one import.');
  if (running.has(id)) throw new I.ImportError('An import is already running for this event. Wait until it finishes.');
  running.add(id); // before any wait, so a second click in this process is refused
  try {
    const last = await status(id);
    if (last && last.status === 'running') throw new I.ImportError('An import is already running for this event. Wait until it finishes.');
    await prisma.siteSetting.deleteMany({ where: { key: { startsWith: `import:c${id}:f` } } });
    const now = new Date().toISOString();
    const state: JobState = { status: 'running', source, by: actor.username || null, startedAt: now, finishedAt: null, beat: now, boot: BOOT, total: rows.length, done: 0, added: 0, skipped: 0, failed: 0, reviewed: 0, parts: 0 };
    await put(keyOf(id), JSON.stringify(state));
    void run({ ctx, actor, rows, source, state }).finally(() => running.delete(id));
    return state;
  } catch (e) {
    running.delete(id);
    throw e;
  }
}

async function run({ ctx, actor, rows, source, state }: { ctx: I.Ctx; actor: Loose; rows: I.Row[]; source: string; state: JobState }) {
  const id = ctx.contest.id as number;
  const seen = new Set<string>();
  const people = new Map<string, Loose | null>();
  // The rows that did not come in, in parts of at most PART_BYTES; only the last part changes.
  const parts: NotImported[][] = [];
  let bytes = 0;
  let from = 0; // the first part not written since it last changed
  const miss = (n: number, entry: string, outcome: NotImported['outcome'], reasons: string[]) => {
    const r: NotImported = { n, entry: String(entry || '').slice(0, 500), outcome, reasons: (reasons.length ? reasons : ['Could not be imported.']).map((x) => String(x).slice(0, 500)) };
    const size = Buffer.byteLength(JSON.stringify(r), 'utf8') + 1;
    if (!parts.length || bytes + size > PART_BYTES) { parts.push([]); bytes = 2; }
    parts[parts.length - 1].push(r);
    bytes += size;
    state[outcome] += 1;
  };
  const save = async () => {
    for (let i = from; i < parts.length; i += 1) await put(partKey(id, i), JSON.stringify(parts[i]));
    from = Math.max(0, parts.length - 1);
    state.parts = parts.length;
    state.beat = new Date().toISOString();
    await put(keyOf(id), JSON.stringify(state));
  };
  try {
    for (let i = 0; i < rows.length; i += STEP) {
      const part = rows.slice(i, i + STEP);
      let preview: I.Preview | null = null;
      try {
        preview = await I.check({ ctx, user: actor, rows: part, seen });
      } catch (e) {
        if (!known(e)) console.error(`Import into event ${id}: a check failed:`, (e as Error).message);
        const why = known(e) ? [messageOf(e)] : ['Could not check.', messageOf(e)];
        part.forEach((r, j) => miss(i + j + 1, r.article, 'failed', why));
      }
      if (preview) {
        const saved = new Set<string>();
        let saveError: unknown = null;
        if (preview.summary.ready) {
          try {
            const d = await I.commit({ ctx, actor, preview, source, saved, people, quiet: true });
            state.reviewed += d.reviewed;
          } catch (e) {
            saveError = e;
            if (!known(e)) console.error(`Import into event ${id}: a save failed:`, (e as Error).message);
          }
        }
        preview.rows.forEach((r, j) => {
          const n = i + j + 1;
          if (r.ok && r.meta && saved.has(`${r.meta.wiki}:${r.meta.title}`)) state.added += 1;
          else if (r.ok) {
            if (saveError) miss(n, r.article, 'failed', known(saveError) ? [messageOf(saveError)] : ['Could not be saved.', messageOf(saveError)]);
            else miss(n, r.article, 'skipped', ['Already in the event.']);
          } else miss(n, r.article, r.kind === 'duplicate' ? 'skipped' : 'failed', r.reasons);
        });
      }
      state.done = Math.min(rows.length, i + part.length);
      await save();
    }
    state.status = 'done';
  } catch (e) {
    console.error(`Import into event ${id} stopped:`, (e as Error).message);
    state.status = 'failed';
    state.error = messageOf(e);
  }
  state.finishedAt = new Date().toISOString();
  await save().catch((e) => console.error(`Import into event ${id}: progress not saved:`, (e as Error).message));
  await audit.record({ actorId: actor.id, contestId: id, action: 'entries.imported', entityType: 'Contest', entityId: id, details: { source, total: state.total, created: state.added, skipped: state.skipped, failed: state.failed, reviewed: state.reviewed } }).catch(() => null);
}
