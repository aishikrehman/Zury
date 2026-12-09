// Files to keep: a chat as plain text and an event's
// reviewers as a CSV.
import { prisma } from '@zury/db';
import { review, participation, membership, eventContext } from '@zury/core';
import type { EventContext } from '../../event';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The whole chat as plain text, oldest first; hidden messages are left out. */
export async function chatText(channel: string, title = ''): Promise<string> {
  const rows = await prisma.chatMessage.findMany({ where: { channel, hiddenAt: null }, orderBy: { id: 'asc' } });
  const ids = [...new Set(rows.map((m) => m.userId))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true } }) : [];
  const name = new Map(users.map((u) => [u.id, u.username]));
  const stamp = (d: Date) => new Date(d).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  return [title, ''].concat(rows.map((m) => `[${stamp(m.createdAt)}] ${name.get(m.userId) || '?'}: ${m.body.replace(/\n/g, '\n    ')}`)).join('\n') + '\n';
}

/** The file's name and body (a byte-order mark first, for spreadsheet and text programs). */
export async function chatFile(channel: string, title: string): Promise<{ name: string; body: string }> {
  return { name: `zury-chat-${channel}-${new Date().toISOString().slice(0, 10)}.txt`, body: '﻿' + (await chatText(channel, title)) };
}

// A cell that starts like a formula (= + - @) is written as text, so a spreadsheet never runs it.
const noFormula = (v: unknown) => (typeof v === 'string' && /^[=+\-@\t\r]/.test(v) && !/^-?\d+(\.\d+)?$/.test(v) ? `'${v}` : v);
const csvCell = (v0: unknown) => { const v = String(noFormula(v0 == null ? '' : v0 instanceof Date ? v0.toISOString() : v0)); return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };

/**
 * The reviewers' work as a CSV. 404: hidden until results from this person; 403: not theirs to see
 * (the event's "who sees the reviewers" rule, as on the review statistics).
 */
export async function juryCsv(c: EventContext, user: Loose | null): Promise<{ status: 404 | 403 } | { name: string; body: string }> {
  if (eventContext.hiddenFor(c.permissions, c.contest, c.settings)) return { status: 404 };
  const pp = participation.read(c.settings) as Loose;
  const mine = user ? await membership.activeRoles(c.contest.id, user.id) : [];
  const hasReviews = c.settings.juryReviewEnabled || (await prisma.review.count({ where: { contestId: c.contest.id }, take: 1 })) > 0;
  const allowed = hasReviews && ((pp.rules && pp.rules.stats === 'anyone') || mine.includes('jury') || ['manageEvent', 'manageJury', 'reviewEvent', 'assignJury'].some((p) => c.scope.permissions.has(p)));
  if (!allowed) return { status: 403 };
  const rows = await review.juryActivity(c.contest.id, { wiki: c.wikiScope?.wiki });
  const lines = [['reviewer', 'assigned', 'remaining', 'reviews', 'accepted', 'not_accepted', 'agreement_percent', 'last_review'].join(',')]
    .concat(rows.map((j) => [j.username, j.assigned ?? '', j.remaining ?? '', j.reviews, j.accepted, j.rejected, j.agreement ?? '', j.lastAt ? new Date(j.lastAt).toISOString() : ''].map(csvCell).join(',')));
  return { name: `${String(c.contest.slug).replace(/[^\w.-]/g, '_')}-reviewers.csv`, body: '﻿' + lines.join('\n') };
}
