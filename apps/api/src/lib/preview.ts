import { prisma } from '@zury/db';

export type Preview = { title: string; description: string; image: string; url: string };

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (s: unknown, n = 200) => {
  const t = String(s || '').replace(/<[^>]*>/g, ' ').replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/[*_#=']{2,}/g, '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
};
const open = (x: { visibility?: string | null; status?: string | null; deletedAt?: Date | null } | null) => !!x && !x.deletedAt && x.visibility !== 'private' && x.status !== 'draft';

export async function previewFor(pathname: string, origin: string): Promise<Preview | null> {
  const segs = pathname.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  if (!segs.length) return null;
  const url = origin + pathname;
  for (let n = Math.min(segs.length, 3); n >= 1; n -= 1) {
    const c = await prisma.contest.findUnique({ where: { path: '/' + segs.slice(0, n).join('/') }, select: { title: true, description: true, bannerUrl: true, logoUrl: true, visibility: true, status: true, deletedAt: true } }).catch(() => null);
    if (c) return open(c) ? { title: c.title, description: plain(c.description), image: c.bannerUrl || c.logoUrl || '', url } : null;
  }
  const sSlug = segs[0] === 'series' ? segs[1] : segs[0];
  const eSlug = segs[0] === 'series' ? segs[2] : segs[1];
  if (!sSlug) return null;
  const sr = await prisma.eventSeries.findUnique({ where: { slug: sSlug } }).catch(() => null);
  if (!sr || !open(sr)) return null;
  if (eSlug) {
    const entry = await prisma.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId: sr.id, slug: eSlug } } }).catch(() => null);
    const ed = entry && entry.editionId ? await prisma.edition.findFirst({ where: { id: entry.editionId, deletedAt: null } }) : null;
    if (ed && open(ed)) return { title: ed.title, description: plain(ed.description || sr.shortDescription || sr.description), image: ed.bannerUrl || sr.bannerUrl || ed.logoUrl || sr.logoUrl || '', url };
  }
  return { title: sr.title, description: plain(sr.shortDescription || sr.description), image: sr.bannerUrl || sr.logoUrl || '', url };
}

export function previewTags(p: Preview | null): string {
  if (!p) return '';
  const m = (k: string, v: string, attr = 'property') => (v ? `<meta ${attr}="${k}" content="${esc(v)}">` : '');
  return [
    m('og:site_name', 'Zury'), m('og:type', 'website'), m('og:title', p.title), m('og:description', p.description), m('og:url', p.url), m('og:image', p.image),
    m('twitter:card', p.image ? 'summary_large_image' : 'summary', 'name'), m('twitter:title', p.title, 'name'), m('twitter:description', p.description, 'name'), m('twitter:image', p.image, 'name'),
    m('description', p.description, 'name'),
  ].filter(Boolean).join('');
}

export const titled = (html: string, p: Preview | null) => (p ? html.replace('<title>Zury</title>', `<title>${esc(p.title)} — Zury</title>${previewTags(p)}`) : html);
