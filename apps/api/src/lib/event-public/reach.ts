// Photo events, as the Wiki Loves statistics count them: how many of the
// photos are used in the wikis (Wikipedia and the rest, Commons itself not counted), and how many photographers
// opened their account after the event began (newcomers). Read from Commons; kept for an hour.
import { prisma } from '@zury/db';
import { wikiApi } from '@zury/core';
import type { Loose } from './common';
import { json } from './common';

const HOUR = 60 * 60 * 1000;
const cache = new Map<number, { at: number; data: Loose }>();
const chunks = <T>(a: T[], n: number): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

// File title → the pages (on other wikis) that show it.
async function usage(titles: string[]) {
  const out = new Map<string, Set<string>>(titles.map((t) => [t, new Set<string>()]));
  for (const part of chunks(titles, 50)) {
    let cont: Loose = {};
    for (let round = 0; round < 20; round += 1) {
      const d = (await wikiApi.get('commonswiki', { action: 'query', prop: 'globalusage', titles: part.join('|'), gulimit: 'max', gufilterlocal: '1', guprop: 'namespace', ...cont })) as Loose;
      for (const p of d?.query?.pages || []) {
        const set = out.get(p.title) || out.get(String(p.title).replace(/_/g, ' '));
        if (!set) continue;
        for (const u of p.globalusage || []) if (Number(u.ns) === 0) set.add(u.wiki + ':' + u.title);
      }
      if (!d?.continue) break;
      cont = d.continue;
    }
  }
  return out;
}

// Username → when the account was opened on Commons (null when unknown).
async function registered(names: string[]) {
  const out = new Map<string, Date | null>();
  for (const part of chunks(names, 50)) {
    const d = (await wikiApi.get('commonswiki', { action: 'query', list: 'users', ususers: part.join('|'), usprop: 'registration' })) as Loose;
    for (const u of d?.query?.users || []) if (u.name) out.set(u.name, u.registration ? new Date(u.registration) : null);
  }
  return out;
}

export async function reachFor(contest: Loose): Promise<Loose> {
  const hit = cache.get(contest.id);
  if (hit && Date.now() - hit.at < HOUR) return hit.data;
  const subs = await prisma.submission.findMany({
    where: { contestId: contest.id, entryType: 'file', status: { notIn: ['withdrawn', 'removed'] } },
    select: { title: true, status: true, metadata: true, participant: { select: { username: true } } },
    take: 5000,
  });
  if (!subs.length) return { uploads: 0 };
  const titles = [...new Set(subs.map((s) => s.title))];
  const used = await usage(titles);
  type P = { name: string; images: number; used: number; accepted: number; registered?: string | null; isNew?: boolean };
  const people = new Map<string, P>();
  for (const s of subs) {
    // The photographer is the uploader on Commons (an imported photo is credited to whoever brought it in).
    const up = String((json(s.metadata).file || {}).uploader || '');
    const who = up || (s.participant ? s.participant.username : '');
    if (!who) continue;
    if (!people.has(who)) people.set(who, { name: who, images: 0, used: 0, accepted: 0 });
    const p = people.get(who)!;
    p.images += 1;
    if (used.get(s.title) && used.get(s.title)!.size) p.used += 1;
    if (s.status === 'approved') p.accepted += 1;
  }
  const reg = await registered([...people.keys()]);
  const start = contest.startDate ? new Date(contest.startDate) : null;
  for (const p of people.values()) {
    const r = reg.get(p.name) || null;
    p.registered = r ? r.toISOString().slice(0, 10) : null;
    p.isNew = !!(r && start && r >= start);
  }
  const list = [...people.values()].sort((a, b) => b.images - a.images || a.name.localeCompare(b.name));
  const top = [...used.entries()].filter(([, s]) => s.size).sort((a, b) => b[1].size - a[1].size).slice(0, 5)
    .map(([title, s]) => ({ title, pages: s.size, wikis: new Set([...s].map((x) => x.split(':')[0])).size, url: 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(title.replace(/ /g, '_')) }));
  const data = {
    uploads: titles.length,
    used: [...used.values()].filter((s) => s.size).length,
    pages: [...used.values()].reduce((n, s) => n + s.size, 0),
    uploaders: list.length,
    newcomers: list.filter((p) => p.isNew).length,
    since: start ? start.toISOString().slice(0, 10) : null,
    top,
    people: list.slice(0, 100),
    at: new Date().toISOString(),
  };
  cache.set(contest.id, { at: Date.now(), data });
  return data;
}
