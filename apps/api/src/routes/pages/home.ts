// The front page: running events,
// what ended lately, events by project, series, the numbers, top contributors, communities and the calendar.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { i18n } from '@zury/shared';
import { dictionary, languageFor, viewerZone } from '../shell';
import { listByGroup, cardsFor, eventPath } from '../../lib/home/cards';
import { month } from '../../lib/home/calendar';
import { overview, every, entriesPerDay } from '../../lib/home/overview';
import { CONTEST_TYPES, wikiLocalFor } from '../../eventLook';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const TYPE_ICONS: Record<string, string> = { photo: 'photo', writing: 'writing', data: 'database', audio: 'microphone', editathon: 'users-group', workshop: 'presentation', training: 'school', photowalk: 'walk', proofread: 'book', glam: 'building-bank', digitization: 'scan' };

export default async function homeRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { month?: string } }>('/home', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const code = languageFor(req);
    const h = i18n.helpers(code, dictionary(code), viewerZone(req));
    const [active, eventCount, trend, home, recentDone, calendar] = await Promise.all([
      listByGroup('active', 200),
      prisma.contest.count({ where: { deletedAt: null, visibility: 'public', status: { not: 'draft' } } }),
      every('platform', 5 * 60000, () => entriesPerDay()),
      overview(),
      listByGroup('completed', 6).catch(() => [] as Loose[]),
      month(req.query.month, { visibility: 'public' }),
    ]);
    // Running now: the same series and edition side by side; ten at most (the rest under "See all").
    const groupKey = (c: Loose) => (c.editionOf && c.editionOf.series ? c.editionOf.series.slug : c.series ? c.series.slug : '~' + c.title) + '|' + (c.editionId || 0);
    const activeAll = [...active].sort((a, b) => groupKey(a).localeCompare(groupKey(b)) || a.title.localeCompare(b.title));
    const wikiLocal = await wikiLocalFor(code);
    // Entries and accepted per event, for the cards' numbers.
    const shown = activeAll.slice(0, 10);
    const counts: Record<number, { e: number; a: number }> = {};
    const ids = [...shown, ...recentDone].map((c: Loose) => c.id);
    if (ids.length) {
      const rows = await prisma.submission.groupBy({ by: ['contestId', 'status'], where: { contestId: { in: ids }, status: { not: 'withdrawn' } }, _count: { _all: true } });
      for (const r of rows) { const c = counts[r.contestId] || (counts[r.contestId] = { e: 0, a: 0 }); c.e += r._count._all; if (r.status === 'approved') c.a += r._count._all; }
    }
    return {
      activeTotal: activeAll.length,
      active: await cardsFor(shown, h, (c) => ({ stats: counts[c.id] || null })),
      recentDone: await cardsFor(recentDone, h, (c) => ({ stats: counts[c.id] || null })),
      eventCount,
      trend: trend.values,
      home: {
        ...home,
        ending: home.ending.map((c) => ({ ...c, href: eventPath(c) })),
        wikis: home.wikis.map((w) => ({ ...w, name: wikiLocal(w.wiki) })),
      },
      calendar,
      types: Object.keys(CONTEST_TYPES).map((k) => ({ key: k, label: CONTEST_TYPES[k], icon: TYPE_ICONS[k] || 'calendar-event' })),
    };
  });

  // The calendar alone, for its month buttons (the page stays as it is).
  app.get<{ Querystring: { month?: string } }>('/home/calendar', async (req) => month(req.query.month, { visibility: 'public' }));
}
