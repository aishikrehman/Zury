import { prisma } from '@zury/db';

export type Preview = { title: string; description: string; image: string; url: string; ld?: Record<string, unknown> | null; noindex?: boolean };
const SITE_DESC = 'Zury runs Wikimedia contests and events in one place: registration, submissions, jury review, results and certificates.';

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
    const c = await prisma.contest.findUnique({ where: { path: '/' + segs.slice(0, n).join('/') }, select: { title: true, description: true, bannerUrl: true, logoUrl: true, visibility: true, status: true, deletedAt: true, startDate: true, endDate: true, organizingCommunity: true } }).catch(() => null);
    if (c) {
      if (!open(c)) return { title: '', description: '', image: '', url, noindex: true };
      const org = String(c.organizingCommunity || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)[0];
      const ld = c.startDate ? { '@context': 'https://schema.org', '@type': 'Event', name: c.title, description: plain(c.description, 300) || undefined, url, image: c.bannerUrl || c.logoUrl || undefined, startDate: new Date(c.startDate).toISOString(), endDate: c.endDate ? new Date(c.endDate).toISOString() : undefined, eventAttendanceMode: 'https://schema.org/OnlineEventAttendanceMode', eventStatus: 'https://schema.org/EventScheduled', location: { '@type': 'VirtualLocation', url }, organizer: org ? { '@type': 'Organization', name: org } : undefined } : null;
      return { title: c.title, description: plain(c.description) || SITE_DESC, image: c.bannerUrl || c.logoUrl || '', url, ld };
    }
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
  if (p.noindex) return '<meta name="robots" content="noindex">';
  const m = (k: string, v: string, attr = 'property') => (v ? `<meta ${attr}="${k}" content="${esc(v)}">` : '');
  return [
    m('og:site_name', 'Zury'), m('og:type', 'website'), m('og:title', p.title), m('og:description', p.description), m('og:url', p.url), m('og:image', p.image),
    m('twitter:card', p.image ? 'summary_large_image' : 'summary', 'name'), m('twitter:title', p.title, 'name'), m('twitter:description', p.description, 'name'), m('twitter:image', p.image, 'name'),
    m('description', p.description, 'name'),
    `<link rel="canonical" href="${esc(p.url)}">`,
    p.ld ? `<script type="application/ld+json">${JSON.stringify(p.ld).replace(/</g, '\\u003c')}</script>` : '',
  ].filter(Boolean).join('');
}

const PRIVATE = /^\/(admin|api|user\/settings|preferences|dashboard|review|login|chat|notifications)(\/|$)|\/(export|settings|submit|import|clone)(\/|$)/;
export function siteDefault(pathname: string, origin: string): Preview {
  const home = pathname === '/' || pathname === '/home';
  return { title: home ? 'Zury — Wikimedia contests and events' : 'Zury', description: SITE_DESC, image: origin + '/images/apple-touch.png', url: origin + (home ? '/' : pathname), noindex: PRIVATE.test(pathname), ld: home ? { '@context': 'https://schema.org', '@type': 'WebApplication', name: 'Zury', url: origin + '/', applicationCategory: 'CollaborationApplication', operatingSystem: 'Any', description: SITE_DESC, offers: { '@type': 'Offer', price: '0' } } : null };
}
export const titled = (html: string, p: Preview | null) => {
  if (!p) return html;
  if (p.noindex && !p.title) return html.replace('<title>Zury</title>', '<title>Zury</title><meta name="robots" content="noindex">');
  const title = p.title === 'Zury' || p.title.startsWith('Zury —') ? p.title : `${p.title} — Zury`;
  const tags = p.noindex ? '<meta name="robots" content="noindex">' + previewTags({ ...p, noindex: false }) : previewTags(p);
  return html.replace('<title>Zury</title>', `<title>${esc(title)}</title>${tags}`);
};

const APP_ROOTS = new Set(['home', 'admin', 'api', 'chat', 'create', 'dashboard', 'events', 'notifications', 'organizers', 'preferences', 'review', 'series', 'tools', 'user', 'users', 'verify', 'contest', 'login', 'logout']);
export async function pageExists(pathname: string): Promise<boolean> {
  const segs = pathname.split('/').filter(Boolean).map((s) => { try { return decodeURIComponent(s); } catch { return s; } });
  if (!segs.length || APP_ROOTS.has(segs[0])) return true;
  const paths = Array.from({ length: Math.min(segs.length, 3) }, (_, i) => '/' + segs.slice(0, i + 1).join('/'));
  const [c, sr] = await Promise.all([
    prisma.contest.findFirst({ where: { path: { in: paths }, deletedAt: null }, select: { id: true } }),
    prisma.eventSeries.findFirst({ where: { slug: segs[0], deletedAt: null }, select: { id: true } }),
  ]);
  if (c) return true;
  if (!sr || segs.length > 3) return false;
  if (segs.length === 1 || (segs.length === 2 && ['statistics', 'settings', 'current'].includes(segs[1]))) return true;
  if (segs.length === 3 && !['statistics', 'settings'].includes(segs[2])) return false;
  return !!(await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: segs[1], deletedAt: null }, select: { id: true } }));
}
