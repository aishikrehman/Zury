import { prisma } from '@zury/db';
import { review, participation, membership, eventContext } from '@zury/core';
import type { EventContext } from '../../event';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function chatText(channel: string, title = ''): Promise<string> {
  const rows = await prisma.chatMessage.findMany({ where: { channel, hiddenAt: null }, orderBy: { id: 'asc' } });
  const ids = [...new Set(rows.map((m) => m.userId))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true } }) : [];
  const name = new Map(users.map((u) => [u.id, u.username]));
  const stamp = (d: Date) => new Date(d).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  return [title, ''].concat(rows.map((m) => `[${stamp(m.createdAt)}] ${name.get(m.userId) || '?'}: ${m.body.replace(/\n/g, '\n    ')}`)).join('\n') + '\n';
}

export async function chatFile(channel: string, title: string): Promise<{ name: string; body: string }> {
  return { name: `zury-chat-${channel}-${new Date().toISOString().slice(0, 10)}.txt`, body: '﻿' + (await chatText(channel, title)) };
}

const noFormula = (v: unknown) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v);
const csvCell = (v0: unknown) => { const v = String(noFormula(v0 == null ? '' : v0 instanceof Date ? v0.toISOString() : v0)); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };

async function juryRows(c: EventContext, user: Loose | null): Promise<{ status: 404 | 403 } | { rows: Loose[] }> {
  if (eventContext.hiddenFor(c.permissions, c.contest, c.settings)) return { status: 404 };
  const pp = participation.read(c.settings) as Loose;
  const mine = user ? await membership.activeRoles(c.contest.id, user.id) : [];
  const hasReviews = c.settings.juryReviewEnabled || (await prisma.review.count({ where: { contestId: c.contest.id }, take: 1 })) > 0;
  const allowed = hasReviews && ((pp.rules && pp.rules.stats === 'anyone') || mine.includes('jury') || ['manageEvent', 'manageJury', 'reviewEvent', 'assignJury'].some((p) => c.scope.permissions.has(p)));
  if (!allowed) return { status: 403 };
  return { rows: await review.juryActivity(c.contest.id, { wiki: c.wikiScope?.wiki }) };
}

const juryName = (c: EventContext, ext: string) => `${String(c.contest.slug).replace(/[^\w.-]/g, '_')}-reviewers.${ext}`;
const iso = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export async function juryCsv(c: EventContext, user: Loose | null): Promise<{ status: 404 | 403 } | { name: string; body: string }> {
  const out = await juryRows(c, user);
  if ('status' in out) return out;
  const lines = [['reviewer', 'assigned', 'remaining', 'reviews', 'accepted', 'not_accepted', 'agreement_percent', 'last_review'].join(',')]
    .concat(out.rows.map((j) => [j.username, j.assigned ?? '', j.remaining ?? '', j.reviews, j.accepted, j.rejected, j.agreement ?? '', j.lastAt ? new Date(j.lastAt).toISOString() : ''].map(csvCell).join(',')));
  return { name: juryName(c, 'csv'), body: '\uFEFF' + lines.join('\n') };
}

export async function juryJson(c: EventContext, user: Loose | null): Promise<{ status: 404 | 403 } | { name: string; body: string }> {
  const out = await juryRows(c, user);
  if ('status' in out) return out;
  const reviewers = out.rows.map((j) => ({ reviewer: j.username, assigned: j.assigned ?? null, remaining: j.remaining ?? null, reviews: j.reviews, accepted: j.accepted, notAccepted: j.rejected, agreementPercent: j.agreement ?? null, lastReview: iso(j.lastAt) }));
  return { name: juryName(c, 'json'), body: JSON.stringify({ event: { id: c.contest.id, slug: c.contest.slug, title: c.contest.title, type: c.contest.type }, wiki: c.wikiScope?.wiki || null, generated: new Date().toISOString(), reviewers }, null, 2) };
}

export async function juryWiki(c: EventContext, user: Loose | null): Promise<{ status: 404 | 403 } | { name: string; body: string }> {
  const out = await juryRows(c, user);
  if ('status' in out) return out;
  const cell = (v: unknown) => String(v ?? '').replace(/\|/g, '{{!}}');
  const assigned = out.rows.some((j) => j.assigned);
  const sum = (k: string) => out.rows.reduce((n, j) => n + (Number(j[k]) || 0), 0);
  const head = ['Reviewer', ...(assigned ? ['Assigned', 'Remaining'] : []), 'Reviews', 'Accepted', 'Not accepted', 'Agreement %'];
  const lines = ['{| class="wikitable sortable"', '! ' + head.join(' !! ')]
    .concat(...out.rows.map((j) => ['|-', '| [[User:' + cell(j.username) + '|' + cell(j.username) + ']] || ' + [...(assigned ? [j.assigned ?? '', j.remaining ?? ''] : []), j.reviews, j.accepted, j.rejected, j.agreement ?? ''].map(cell).join(' || ')]))
    .concat(['|-', '! Total !! ' + [...(assigned ? [sum('assigned'), sum('remaining')] : []), sum('reviews'), sum('accepted'), sum('rejected'), ''].join(' !! '), '|}']);
  return { name: juryName(c, 'wiki.txt'), body: lines.join('\n') + '\n' };
}
