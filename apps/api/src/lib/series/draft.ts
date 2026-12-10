// The create-event form saved as one fills it in: one unfinished event per person, kept in SiteSetting under
// eventDraft:<userId> (a JSON of the form's fields, the step reached and where it was opened), so it can be taken
// up later on any device. Gone once the event is created, when the person starts anew, or after 30 days.
import type { FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { eventTypes, permission } from '@zury/core';
import type { Loose } from '@zury/core';
import * as F from '../event-org/form';
import { catalog } from '../event-org/events';
import * as C from './create';

export const PREFIX = 'eventDraft:';
const MAX_BYTES = 100_000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SLUG = /^[a-z0-9-]{1,80}$/;
// Never kept: the form token, and anything that looks like a secret.
const SKIP = /^_csrf$|token|secret|password/i;

export interface Draft { type: string; project: string; series: string; edition: string; step: number; fields: [string, string][]; savedAt: string }

const key = (userId: number) => `${PREFIX}${userId}`;
const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

/** The person's unfinished event, or null (an old one is dropped). */
export async function load(userId: number): Promise<Draft | null> {
  const row = await prisma.siteSetting.findUnique({ where: { key: key(userId) } }).catch(() => null);
  if (!row) return null;
  let d: Draft | null = null;
  try { d = JSON.parse(row.value); } catch { d = null; }
  if (!d || !eventTypes.EVENT_TYPES[d.type] || !Array.isArray(d.fields) || Date.now() - row.updatedAt.getTime() > MAX_AGE_MS) {
    await remove(userId);
    return null;
  }
  return { ...d, savedAt: row.updatedAt.toISOString() };
}

/** What a list or the dashboard shows of it. */
export function summary(d: Draft | null): Loose | null {
  if (!d) return null;
  const title = (d.fields.find(([k]) => k === 'title') || [])[1] || '';
  const q = new URLSearchParams({ type: d.type });
  if (d.project) q.set('project', d.project);
  if (d.series) q.set('series', d.series);
  if (d.edition) q.set('edition', d.edition);
  q.set('draft', '1');
  return { title: title.trim().slice(0, 200), type: d.type, typeLabel: eventTypes.EVENT_TYPES[d.type]?.label || d.type, step: d.step, savedAt: d.savedAt, href: `/create/event?${q}` };
}

/** Saves what was sent; a message when it can't be kept. */
export async function save(userId: number, body: Loose): Promise<string | null> {
  const type = str(body?.type, 40);
  if (!eventTypes.EVENT_TYPES[type]) return 'Unknown type.';
  if (!Array.isArray(body.fields) || body.fields.length > 3000) return 'Too many fields.';
  const fields: [string, string][] = [];
  for (const pair of body.fields) {
    if (!Array.isArray(pair) || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') continue;
    if (!pair[0] || pair[0].length > 100 || SKIP.test(pair[0])) continue;
    fields.push([pair[0], pair[1]]);
  }
  const series = str(body.series, 80);
  const edition = str(body.edition, 20);
  const d = {
    type, project: str(body.project, 20).replace(/[^a-z]/g, ''),
    series: SLUG.test(series) ? series : '', edition: /^[a-z0-9-]{1,20}$/.test(edition) ? edition : '',
    step: Math.max(0, Math.min(50, Math.floor(Number(body.step) || 0))), fields,
  };
  const value = JSON.stringify(d);
  if (Buffer.byteLength(value) > MAX_BYTES) return 'Too large to keep.';
  await prisma.siteSetting.upsert({ where: { key: key(userId) }, update: { value }, create: { key: key(userId), value } });
  return null;
}

export async function remove(userId: number): Promise<void> {
  await prisma.siteSetting.deleteMany({ where: { key: key(userId) } }).catch(() => null);
}

/** The form drawn again from the saved fields (as when it comes back with problems, but none marked). */
export async function formPage(req: FastifyRequest, d: Draft): Promise<Loose> {
  const body: Loose = {};
  for (const [k, v] of d.fields) {
    if (k in body) body[k] = ([] as string[]).concat(body[k], v);
    else body[k] = v;
  }
  const parsed = F.parse(body, { type: d.type, wikiAllowed: (w) => permission.canUseWikiForEvents(req.subject, w), catalog: await catalog() });
  return C.pageData(req, { type: d.type, form: parsed.form, project: d.project });
}
