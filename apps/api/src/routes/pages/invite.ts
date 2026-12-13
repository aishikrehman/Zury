import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { wikiApi, type Loose } from '@zury/core';
import { i18n } from '@zury/shared';
import { HttpError } from '../../auth';
import { eventFor, signedIn, type PReq } from '../../lib/event-part/common';
import { localeOf } from '../../lib/event-part/certificate';
import { userApi } from '../../oauth';
import { dictionary, viewerZone } from '../shell';
import { env } from '../../config';

const DAILY = 30;
const NAME = /^[^#<>[\]|{}\n\r\t]{1,85}$/;

function origin(req: PReq) {
  return env.siteUrl.replace(/\/+$/, '') || `${req.protocol}://${req.headers.host}`;
}

function inviteText(req: PReq, c: Loose, to: string) {
  const locale = localeOf(c);
  const lang = locale.split('-')[0];
  const t = i18n.helpers(lang, dictionary(lang), viewerZone(req)).t;
  const day = (d: unknown) => { try { return d ? new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: c.timezone || 'UTC' }).format(new Date(d as string)) : ''; } catch { return ''; } };
  const url = origin(req) + (c.path || `/contest/${c.id}`);
  const when = c.startDate && c.endDate ? ' ' + t('It runs from {start} to {end}.', { start: day(c.startDate), end: day(c.endDate) }) : '';
  const heading = t('Invitation: {event}', { event: c.title });
  const lead = to ? t('Hello {user}! You are warmly invited to take part in {event}.', { user: to, event: `[${url} ${c.title}]` }) : t('You are warmly invited to take part in {event}.', { event: `[${url} ${c.title}]` });
  const body = `${lead}${when}\n\n${t('To join, open the event and press “Join this event”.')} ${url}`;
  return { heading, body, lang };
}

const TASK: Record<string, string> = {
  writing: 'Then submit the articles you write or expand.',
  data: 'Then submit the items you create or improve.',
  photo: 'Then upload your photos to Wikimedia Commons and submit them.',
  photowalk: 'Then upload your photos from the walk to Wikimedia Commons.',
  audio: 'Then upload your recordings to Wikimedia Commons and submit them.',
  proofread: 'Then proofread pages of the event’s books on Wikisource.',
  glam: 'Then upload the files to Wikimedia Commons.',
  digitization: 'Then upload the scans to Wikimedia Commons.',
  editathon: 'Your edits during the event are counted by themselves.',
  workshop: 'Your edits during the event are counted by themselves.',
  training: 'Your edits during the event are counted by themselves.',
};

function announceText(req: PReq, c: Loose) {
  const { heading, lang } = inviteText(req, c, '');
  const locale = localeOf(c);
  const t = i18n.helpers(lang, dictionary(lang), viewerZone(req)).t;
  const day = (d: unknown) => { try { return d ? new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: c.timezone || 'UTC' }).format(new Date(d as string)) : ''; } catch { return ''; } };
  const url = origin(req) + (c.path || `/contest/${c.id}`);
  const lines = [`== ${heading} ==`, t('You are warmly invited to take part in {event}.', { event: `[${url} ${c.title}]` })];
  if (c.startDate && c.endDate) lines.push(`* ${t('Dates')}: ${day(c.startDate)} – ${day(c.endDate)}`);
  lines.push(`* ${t('Link')}: ${url}`);
  lines.push(`* ${t('Rules')}: ${url}/about`);
  lines.push('', `${t('To join, open the event and press “Join this event”.')}${TASK[c.type] ? ' ' + t(TASK[c.type]) : ''} ~~~~`);
  return lines.join('\n');
}

export default async function routes(app: FastifyInstance) {
  app.get<{ Params: Loose; Querystring: Loose }>('/events/:id/announce', async (req) => {
    const { contest: c } = await eventFor(req as PReq);
    return { text: announceText(req as PReq, c) };
  });

  app.get<{ Params: Loose; Querystring: Loose; Body: Loose }>('/events/:id/invite', async (req) => {
    signedIn(req as PReq);
    const { contest: c } = await eventFor(req as PReq);
    const to = String(req.query.to || '').trim().replace(/^user:/i, '');
    if (to && !NAME.test(to)) throw new HttpError(400, 'That is not a username.');
    const { heading, body } = inviteText(req as PReq, c, to);
    const text = to ? `${body} ~~~~` : `== ${heading} ==\n${body} ~~~~`;
    let html = '';
    if (c.primaryWiki && to) {
      const d: Loose = await wikiApi.get(c.primaryWiki, { action: 'parse', text: `== ${heading} ==\n${text}`, title: `User talk:${to}`, contentmodel: 'wikitext', prop: 'text', pst: '1', disablelimitreport: '1', disableeditsection: '1' }).catch(() => null);
      html = (d && d.parse && typeof d.parse.text === 'string' && d.parse.text) || '';
    }
    const host = c.primaryWiki ? wikiApi.apiUrl(c.primaryWiki).replace(/^https?:\/\//, '').split('/')[0] : '';
    return { wiki: c.primaryWiki || '', host, heading, text, html, canPost: !!req.session.wikimediaToken };
  });

  app.post<{ Params: Loose; Querystring: Loose; Body: Loose }>('/events/:id/invite', async (req) => {
    signedIn(req as PReq);
    const { contest: c } = await eventFor(req as PReq);
    const to = String((req.body || {}).to || '').trim().replace(/^user:/i, '');
    if (!NAME.test(to)) return { ok: false, danger: { text: 'That is not a username.', params: {} } };
    if (!c.primaryWiki) return { ok: false, danger: { text: 'This event has no wiki to post on.', params: {} } };
    if (!req.session.wikimediaToken) return { ok: false, danger: { text: 'Log in with your Wikimedia account to send messages.', params: {} } };
    const since = new Date(Date.now() - 864e5);
    if ((await prisma.auditLog.count({ where: { actorId: req.user!.id, action: 'event.invite', createdAt: { gt: since } } })) >= DAILY) return { ok: false, danger: { text: 'You have sent many invitations today. Try again tomorrow.', params: {} } };
    const { heading, body } = inviteText(req as PReq, c, to);
    const token = req.session.wikimediaToken as Parameters<typeof userApi>[1];
    const tk: Loose = await userApi(c.primaryWiki, token, { action: 'query', meta: 'tokens', type: 'csrf' });
    const csrf = tk && tk.query && tk.query.tokens && tk.query.tokens.csrftoken;
    if (!csrf) return { ok: false, danger: { text: 'The wiki did not let Zury post. Log in again and retry.', params: {} } };
    const res: Loose = await userApi(c.primaryWiki, token, { action: 'edit', title: `User talk:${to}`, section: 'new', sectiontitle: heading, text: `${body} ~~~~`, summary: heading, token: csrf }, { post: true });
    if (res.error) return { ok: false, danger: { text: res.error.info || res.error.code, params: {} } };
    await prisma.auditLog.create({ data: { actorId: req.user!.id, contestId: c.id, action: 'event.invite', entityType: 'User', entityId: to, details: JSON.stringify({ wiki: c.primaryWiki }) } });
    return { ok: true, success: { text: 'Invitation posted on {user}’s talk page.', params: { user: to } } };
  });
}
