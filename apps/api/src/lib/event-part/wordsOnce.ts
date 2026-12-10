// Run once per site (kept in SiteSetting): every event counts words until its reviews are done ("reviews",
// now the default), and the running events' articles are read once more so their words are today's.
// Events that are over keep their settled counts; locked results never change (articleWatch.resultsFinal).
import { prisma } from '@zury/db';
import { articleWatch } from '@zury/core';
import type { Loose } from '@zury/core';
import { checkEvent } from './patrolWatch';

const KEY = 'once:wordsAt-reviews';

export async function wordsOnce(): Promise<void> {
  const done = await prisma.siteSetting.findUnique({ where: { key: KEY } });
  if (done) return;
  // Claimed first, so a second copy of the server never runs it too.
  const claimed = await prisma.siteSetting.create({ data: { key: KEY, value: JSON.stringify({ startedAt: new Date().toISOString() }) } }).catch(() => null);
  if (!claimed) return;
  const all = await prisma.contestSettings.findMany({ select: { contestId: true, participation: true } });
  let changed = 0;
  for (const s of all) {
    let p: Loose = {};
    try { p = JSON.parse(s.participation || '{}') || {}; } catch { p = {}; }
    if (p.rules && p.rules.wordsAt === 'reviews') continue;
    p.rules = { ...(p.rules || {}), wordsAt: 'reviews' };
    await prisma.contestSettings.update({ where: { contestId: s.contestId }, data: { participation: JSON.stringify(p) } });
    changed += 1;
  }
  const events = await prisma.contest.findMany({ where: { deletedAt: null, status: { notIn: ['draft', 'cancelled', 'completed', 'archived'] } }, include: { settings: true } });
  let words = 0;
  for (const { settings, ...contest } of events as Loose[]) {
    if (!settings || !articleWatch.running(contest)) continue;
    try { words += await checkEvent(contest, settings, { force: true, recount: true }); } catch (err) { console.error(`Words once, "${contest.title}": ${(err as Error).message}`); }
  }
  await prisma.siteSetting.update({ where: { key: KEY }, data: { value: JSON.stringify({ finishedAt: new Date().toISOString(), settingsChanged: changed, eventsRecounted: events.length, entriesChanged: words }) } });
  console.log(`Words once: ${changed} events set to count until the reviews are done; ${words} entries brought up to today.`);
}

// Run once per site after a fix to the word count (here: a reused reference, <ref name="x" />, used to swallow
// the text up to the next </ref>): the running events' articles are counted again. Events that are over keep
// their settled counts; locked results never change.
export async function recountOnce(key: string): Promise<void> {
  if (await prisma.siteSetting.findUnique({ where: { key } })) return;
  const claimed = await prisma.siteSetting.create({ data: { key, value: JSON.stringify({ startedAt: new Date().toISOString() }) } }).catch(() => null);
  if (!claimed) return;
  const events = await prisma.contest.findMany({ where: { deletedAt: null, status: { notIn: ['draft', 'cancelled', 'completed', 'archived'] } }, include: { settings: true } });
  let words = 0;
  for (const { settings, ...contest } of events as Loose[]) {
    if (!settings || !articleWatch.running(contest)) continue;
    try { words += await checkEvent(contest, settings, { force: true, recount: true }); } catch (err) { console.error(`Recount, "${contest.title}": ${(err as Error).message}`); }
  }
  await prisma.siteSetting.update({ where: { key }, data: { value: JSON.stringify({ finishedAt: new Date().toISOString(), entriesChanged: words }) } });
  console.log(`Recount (${key}): ${words} entries brought up to today.`);
}
