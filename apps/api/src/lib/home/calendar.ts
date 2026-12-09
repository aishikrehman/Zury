// One month of events for the calendar (?month=2026-11), on the home page and the dashboard
//. Each event comes with its address and its project's colour.
import { prisma } from '@zury/db';
import { eventProject } from '../../eventLook';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function monthOf(query: unknown) {
  let m = /^(\d{4})-(\d{2})$/.exec(String(query || ''));
  if (m && (+m[1] < 1970 || +m[1] > 9998 || +m[2] < 1 || +m[2] > 12)) m = null;
  const today = new Date();
  return { year: m ? Number(m[1]) : today.getUTCFullYear(), month: m ? Number(m[2]) - 1 : today.getUTCMonth() };
}

export interface CalEvent { id: number; title: string; startDate: Date; endDate: Date; href: string; color: string }
export interface Cal { year: number; month: number; events: CalEvent[] }

/** `where` narrows the events, e.g. to the public ones or those a person takes part in. */
export async function month(query?: unknown, where: Loose = {}): Promise<Cal> {
  const { year, month: mon } = monthOf(query);
  const monthStart = new Date(Date.UTC(year, mon, 1));
  const monthEnd = new Date(Date.UTC(year, mon + 1, 1));
  const events = await prisma.contest.findMany({
    where: { deletedAt: null, status: { notIn: ['draft', 'cancelled'] }, startDate: { lt: monthEnd }, endDate: { gte: monthStart }, ...where },
    select: { id: true, title: true, startDate: true, endDate: true, path: true, primaryWiki: true, wikis: { select: { wiki: true } } },
    orderBy: { startDate: 'asc' },
  });
  return {
    year,
    month: mon,
    events: events.filter((e) => e.startDate && e.endDate).map((e) => ({ id: e.id, title: e.title, startDate: e.startDate!, endDate: e.endDate!, href: e.path || `/contest/${e.id}`, color: eventProject(e).color })),
  };
}
