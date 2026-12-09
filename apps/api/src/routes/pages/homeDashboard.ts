// The dashboard.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { wikiApi } from '@zury/core';
import { requireAuth } from '../../auth';
import { wikiLocalFor } from '../../eventLook';
import { languageFor } from '../shell';
import { dashboard } from '../../lib/home/dash';
import { pendingFor } from '../../lib/admin/service';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export default async function homeDashboardRoutes(app: FastifyInstance) {
  app.get<{ Querystring: Loose }>('/dashboard', { preHandler: requireAuth }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const data = await dashboard(req, req.query, pendingFor);
    const wikiLocal = await wikiLocalFor(languageFor(req));
    // Wiki names in the page's language, ready.
    const names: Record<string, string> = {};
    const name = (w: string | null | undefined) => { if (w && !(w in names)) names[w] = wikiLocal(w); };
    data.running.forEach((r) => name(r.contest.primaryWiki));
    data.suggested.forEach((c) => name(c.primaryWiki));
    data.pendingWikis.forEach((w) => name(w.wiki));
    (data.approvals?.events || []).forEach((x: Loose) => name(x.primaryWiki));
    return { ...data, wikiNames: names };
  });

  // Improvement hints: quick checks on one's latest accepted articles (sources, categories, links, the wiki's
  // own lint errors), asked for by the dashboard after the page has loaded.
  app.get('/dashboard/hints.json', { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req) => {
    const subs = await prisma.submission.findMany({
      where: { participantId: req.user!.id, status: 'approved', entryType: 'article', contest: { deletedAt: null } },
      orderBy: { updatedAt: 'desc' }, take: 8,
      select: { id: true, wiki: true, title: true, url: true, contest: { select: { title: true, path: true } } },
    });
    const out: Loose[] = [];
    for (const s of subs) {
      const d = (await wikiApi.get(s.wiki, { action: 'query', titles: s.title, prop: 'revisions|categories|links|info', rvprop: 'content', rvslots: 'main', cllimit: 'max', clshow: '!hidden', plnamespace: '0', pllimit: '50' }).catch(() => null)) as Loose | null;
      const p = d && d.query && d.query.pages && d.query.pages[0];
      if (!p || p.missing) continue;
      const text = (p.revisions && p.revisions[0] && p.revisions[0].slots && p.revisions[0].slots.main && p.revisions[0].slots.main.content) || '';
      const refs = (text.match(/<ref[\s>]/gi) || []).length + (text.match(/\{\{\s*(sfn|harv)/gi) || []).length;
      const lint = (await wikiApi.get(s.wiki, { action: 'query', list: 'linterrors', lnpageid: String(p.pageid), lnlimit: '50' }).catch(() => null)) as Loose | null;
      const lints = ((lint && lint.query && lint.query.linterrors) || []).filter((e: Loose) => !['obsolete-tag', 'night-mode-unaware-background-color', 'large-tables', 'missing-image-alt-text', 'duplicate-ids'].includes(e.category) && !e.templateInfo).length;
      const issues: string[] = [];
      if (!refs) issues.push('norefs');
      if (!(p.categories || []).length) issues.push('nocat');
      if ((p.links || []).length < 3) issues.push('fewlinks');
      if (lints) issues.push('lint:' + lints);
      if (issues.length) out.push({ title: s.title, url: s.url, edit: String(s.url || '').replace(/\/wiki\/(.*)$/, (_m: string, t: string) => '/w/index.php?title=' + t + '&action=edit'), contest: s.contest, issues });
      if (out.length >= 5) break;
    }
    return { items: out };
  });

  // My goal: accepted words and/or articles, in a year, a month or in all. Empty clears it.
  app.post<{ Body: Loose }>('/account/goal', { preHandler: requireAuth }, async (req) => {
    const body = req.body || {};
    const u = await prisma.user.findUnique({ where: { id: req.user!.id }, select: { uiPrefs: true } });
    let p: Loose = {};
    try { p = JSON.parse((u && u.uiPrefs) || '{}') || {}; } catch { p = {}; }
    const num = (v: unknown) => Math.min(100000000, Math.max(0, Number.parseInt(String(v || '').replace(/[^\d০-৯]/g, '').replace(/[০-৯]/g, (c) => String('০১২৩৪৫৬৭৮৯'.indexOf(c))), 10) || 0));
    const goal = { words: num(body.words), articles: num(body.articles), period: ['year', 'month', 'all'].includes(body.period) ? body.period : 'year' };
    if (body.clear || (!goal.words && !goal.articles)) delete p.goal; else p.goal = goal;
    await prisma.user.update({ where: { id: req.user!.id }, data: { uiPrefs: JSON.stringify(p) } });
    return { ok: true };
  });
}
