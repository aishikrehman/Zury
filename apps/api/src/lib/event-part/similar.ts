import { prisma } from '@zury/db';
import { wikiApi } from '@zury/core';
import type { Loose } from '@zury/core';
import { memo } from '../memo';

const TAKE = 200;
const SHINGLE = 5;
const MIN_TOKENS = 40;
const SHOW_FROM = 0.4;

function clean(w: string): string {
  let s = w.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<ref[^>]*\/>/gi, ' ').replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, ' ');
  for (let i = 0; i < 4; i += 1) s = s.replace(/\{\{[^{}]*\}\}/g, ' ').replace(/\{\|[\s\S]*?\|\}/g, ' ');
  return s.replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[https?:[^\s\]]+\s?([^\]]*)\]/g, '$1').replace(/<[^>]+>/g, ' ').replace(/'{2,}/g, '').replace(/^=+.*=+\s*$/gm, ' ');
}

function shingles(text: string): Set<string> {
  const words = clean(text).toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
  const out = new Set<string>();
  if (words.length < MIN_TOKENS) return out;
  for (let i = 0; i + SHINGLE <= words.length; i += 1) out.add(words.slice(i, i + SHINGLE).join(' '));
  return out;
}

async function texts(wiki: string, titles: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (let i = 0; i < titles.length; i += 50) {
    const data: Loose = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', rvprop: 'content', rvslots: 'main', titles: titles.slice(i, i + 50).join('|'), redirects: '1' }).catch(() => null);
    if (!data || !data.query) continue;
    const back = new Map<string, string>();
    for (const n of [...(data.query.normalized || []), ...(data.query.redirects || [])]) back.set(n.to, back.get(n.from) || n.from);
    for (const p of data.query.pages || []) {
      const body = p.revisions && p.revisions[0] && p.revisions[0].slots && p.revisions[0].slots.main ? String(p.revisions[0].slots.main.content || '') : '';
      if (body) out.set(back.get(p.title) || p.title, body.slice(0, 300000));
    }
  }
  return out;
}

async function compute(contestId: number, wikis: string[] | null) {
  const rows = await prisma.submission.findMany({
    where: { contestId, status: { not: 'withdrawn' }, wordCount: { not: null }, ...(wikis && { wiki: { in: wikis } }) },
    select: { id: true, title: true, wiki: true, url: true, participantId: true, participant: { select: { username: true } } },
    orderBy: { id: 'desc' }, take: TAKE,
  });
  const byWiki = new Map<string, Loose[]>();
  for (const r of rows) byWiki.set(r.wiki, [...(byWiki.get(r.wiki) || []), r]);
  const sets: { r: Loose; s: Set<string> }[] = [];
  for (const [wiki, list] of byWiki) {
    const got = await texts(wiki, [...new Set(list.map((r) => r.title))]);
    for (const r of list) { const t = got.get(r.title); if (t) { const s = shingles(t); if (s.size) sets.push({ r, s }); } }
  }
  const pairs: Loose[] = [];
  for (let i = 0; i < sets.length; i += 1) {
    for (let j = i + 1; j < sets.length; j += 1) {
      const a = sets[i]; const b = sets[j];
      if (a.r.participantId === b.r.participantId || (a.r.wiki === b.r.wiki && a.r.title === b.r.title)) continue;
      const [small, big] = a.s.size <= b.s.size ? [a.s, b.s] : [b.s, a.s];
      let same = 0;
      for (const x of small) if (big.has(x)) same += 1;
      const share = same / small.size;
      if (share >= SHOW_FROM) pairs.push({ share: Math.round(share * 100), a: brief(a.r), b: brief(b.r) });
    }
  }
  pairs.sort((x, y) => y.share - x.share);
  return { checked: sets.length, pairs: pairs.slice(0, 50), at: new Date().toISOString() };
}

const brief = (r: Loose) => ({ id: r.id, title: r.title, url: r.url, wiki: r.wiki, by: r.participant ? r.participant.username : '' });

export const similarFor = (contestId: number, wikis: string[] | null) => memo(contestId, `similar|${(wikis || []).join(',')}`, 1_800_000, () => compute(contestId, wikis));
