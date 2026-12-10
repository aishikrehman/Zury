// The submit page as an API. Redirects come back as { redirect, warning|info } for the page
// to follow; the check's result and the save answer in JSON, so the page stays in place.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { submission as subSvc, membership, userDirectory, submissionRules, wikiApi, eventTypes, effective, banCheck, participation, award, urls, notification } from '@zury/core';
import { HttpError } from '../../auth';
import type { EventContext } from '../../event';
import { eventFor, signedIn, notFound, say, type Loose, type PReq } from '../../lib/event-part/common';
import { addTexts, summaryFor } from '../../lib/event-part/eventText';

const { SubmissionError } = subSvc;

// Once the event is over nobody adds entries, by submitting or importing.
const isOver = (c: Loose) => ['completed', 'archived', 'cancelled'].includes(c.status) || (c.endDate && new Date(c.endDate) < new Date());

// Who may submit for someone else, by the event's "on behalf" setting: no one (site admins still can),
// the event's staff (organizers, jury), or anyone signed in.
function canSubmitOthers(req: PReq, c: EventContext): boolean {
  if (!req.user) return false;
  const rule = participation.read(c.settings).rules.onBehalf;
  const staff = c.permissions.has('submitOthersEntry') || c.permissions.has('manageEvent') || (c.scope.eventRoles || []).includes('jury');
  return rule === 'anyone' ? true : rule === 'staff' ? staff : c.permissions.has('deleteAnything');
}

// Notices "X submitted for you": at most this many people per sender per hour (one notice per person per submit).
const NOTICE_CAP = 30;
const noticesSent = new Map<number, number[]>();
function noticeAllowed(senderId: number): boolean {
  const now = Date.now();
  const recent = (noticesSent.get(senderId) || []).filter((t) => now - t < 3600e3);
  if (recent.length >= NOTICE_CAP) { noticesSent.set(senderId, recent); return false; }
  recent.push(now);
  noticesSent.set(senderId, recent);
  if (noticesSent.size > 5000) for (const [k, v] of noticesSent) if (!v.some((t) => now - t < 3600e3)) noticesSent.delete(k);
  return true;
}

// A multi-wiki event takes entries while any of its wikis does; each entry is then checked against its own wiki.
function eventWindow(c: EventContext): { open: boolean; reason?: string } {
  if (c.contextWiki || c.eventWikis.length < 2) return submissionRules.submissionWindow(c.effectiveContest);
  const windows = c.eventWikis.map((w) => submissionRules.submissionWindow(effective.effectiveFor(c.contest, c.eventSettings, w).contest));
  return windows.find((w) => w.open) || windows[0];
}

// Blocked from the event, or banned on Wikimedia (globally or on their wiki)? (Marked, so it never falls into
// the "credit the article's author" way round.)
const blockedError = (msg: string) => Object.assign(new SubmissionError(msg), { blocked: true });
async function assertAllowed(req: PReq, c: EventContext, person: Loose) {
  if (await membership.isBlocked(c.contest.id, person.id)) {
    throw blockedError(person.id === req.user!.id ? "You've been blocked from this event." : `${person.username} is blocked from this event.`);
  }
  const m = await prisma.contestMembership.findFirst({ where: { contestId: c.contest.id, userId: person.id, role: 'participant', status: 'active' } });
  const bans = await banCheck.wikimediaBans(person as { username: string }, m?.wiki || c.contextWiki?.wiki || c.contest.primaryWiki);
  if (bans.length) throw blockedError(bans.join(' '));
}

// Decides whose entries these are and whether they may be submitted now.
async function resolveSubmitter(req: PReq, c: EventContext): Promise<{ participant: Loose; ensureParticipant: ((tx: Loose) => Promise<unknown>) | null; joinsNow?: boolean }> {
  const { contest, settings } = c;
  const user = req.user as Loose;
  const canOthers = canSubmitOthers(req, c);
  const window = eventWindow(c);
  if (!window.open && !canOthers) throw new SubmissionError(window.reason || '');
  const body = req.body || {};
  const onBehalfName = typeof body.participant === 'string' ? body.participant.trim() : '';
  const wiki = c.contextWiki?.wiki || '';
  if (onBehalfName && canOthers) {
    const participant = await userDirectory.findOrImport(onBehalfName);
    if (!participant) throw new SubmissionError(`No Wikimedia user named “${onBehalfName}” was found.`);
    const roles = await membership.activeRoles(contest.id, participant.id);
    await assertAllowed(req, c, participant);
    // Someone not on the list yet joins as a participant with the entry.
    if (!roles.includes('participant')) return { participant, ensureParticipant: (tx) => membership.joinInTx(tx as never, { user: participant, contest, wiki, source: 'behalf' }) };
    return { participant, ensureParticipant: null };
  }
  await assertAllowed(req, c, user);
  const roles = await membership.activeRoles(contest.id, user.id);
  if (roles.includes('participant')) {
    if (!c.permissions.has('submitEntry')) throw new SubmissionError("You can't submit entries to this event.", 403);
    return { participant: user, ensureParticipant: null };
  }
  if (settings.registrationRequired) throw new SubmissionError('Join this event before submitting.');
  const eligibility = membership.checkEligibility({ user, contest, settings, roles, participants: await membership.participantCount(contest.id) });
  if (!eligibility.eligible) throw new SubmissionError(eligibility.reasons.join(' '));
  return { participant: user, ensureParticipant: (tx) => membership.joinInTx(tx as never, { user, contest, wiki }), joinsNow: true };
}

// The guards of GET and POST /submit.
// A redirect comes back as the answer; null lets the request through.
function blocked(req: PReq, c: EventContext): Loose | null {
  if (isOver(c.effectiveContest)) return { redirect: `${c.base}/submissions`, warning: say('The event is over: entries can no longer be added.') };
  signedIn(req);
  if (c.syncFrom) {
    const msg = say('This event is kept in step with {name}: submit and review there. Turn the sync off to do it here.', { name: c.syncFrom === 'feather' ? 'Feather' : 'Fountain' });
    if (req.method !== 'GET') throw new HttpError(409, 'This event is kept in step with Feather or Fountain: submit and review there.');
    return { redirect: `${c.base}/submissions`, warning: msg };
  }
  const rules = participation.read(c.settings || {}).rules;
  const manager = c.permissions.has('manageEvent');
  if (rules.submitVia === 'organizers' && !manager) return { redirect: c.base, info: say('The organizers add the entries of this event.') };
  const fw = rules.submitVia === 'fountain' && c.eventWikis.find((w) => w.fountainCode);
  const fe = rules.submitVia === 'feather' && c.eventWikis.find((w) => w.featherCode);
  if ((!fw && !fe) || manager) return null;
  if (fe) return { redirect: `https://feather.toolforge.org/contests/${encodeURIComponent(fe.featherCode)}` };
  return { redirect: 'https://fountain.toolforge.org/editathons/' + encodeURIComponent((fw as Loose).fountainCode) };
}

async function guarded(req: PReq): Promise<{ c: EventContext; stop: Loose | null }> {
  const c = await eventFor(req);
  if (!eventTypes.takesEntries(c.contest.type)) throw notFound();
  return { c, stop: blocked(req, c) };
}

// What the form shows.
function formData(req: PReq, c: EventContext) {
  const typeConfig = eventTypes.readTypeConfig(c.contest.type, c.settings.typeConfig);
  const wikiList: string[] = c.eventWikis.length ? c.eventWikis.map((w) => w.wiki) : [c.effectiveContest.primaryWiki];
  return {
    maxBatch: subSvc.MAX_BATCH,
    canOthers: canSubmitOthers(req, c),
    window: eventWindow(c),
    typeConfig,
    awards: award.list(typeConfig),
    eligibleList: !!participation.eligibleSet(c.settings),
    wikiList,
    hosts: Object.fromEntries(wikiList.map((w) => [w, urls.dbnameToHost(w)])),
    // Found automatically unless the event turned it off (then titles are written by hand).
    auto: ['writing', 'editathon'].includes(c.contest.type) && typeConfig.autoFind !== false,
    // Submitting for someone else: is the reason asked for, or only recommended.
    behalfReason: participation.read(c.settings).rules.behalfReason === 'required' ? 'required' : 'optional',
  };
}

// What the result column shows of each checked entry.
function slimItem(i: Loose): Loose {
  const m = i.meta;
  return {
    input: i.input, ok: !!i.ok, reasons: i.reasons || [], warnings: i.warnings || [],
    meta: m ? {
      exists: m.exists, url: m.url, title: m.title, wiki: m.wiki, wordCount: m.wordCount, sizeBytes: m.sizeBytes, revId: m.revId, kind: m.kind, entryType: m.entryType, creator: m.creator,
      improvement: m.improvement ? { addedWords: m.improvement.addedWords, ownShare: m.improvement.ownShare, baseRevId: m.improvement.baseRevId } : null,
      file: m.file ? { megapixels: m.file.megapixels } : null,
      entity: m.entity ? { statementCount: m.entity.statementCount } : null,
    } : null,
  };
}

export default async function eventPartSubmit(app: FastifyInstance) {
  // The form. ?participant= keeps the person an organizer was submitting for; ?entry= comes filled in and is checked at once.
  app.get<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/submit', async (req) => {
    const { c, stop } = await guarded(req as PReq);
    if (stop) return stop;
    const q = req.query || {};
    const entry = typeof q.entry === 'string' ? q.entry.slice(0, 1000) : '';
    return {
      ...formData(req as PReq, c),
      participant: typeof q.participant === 'string' ? q.participant.slice(0, 255) : '',
      text: entry,
      autoCheck: !!entry,
    };
  });

  // Check (confirm: false) or submit (confirm: true).
  const handle = (confirm: boolean) => async (req: PReq) => {
    const { c, stop } = await guarded(req);
    if (stop) return stop;
    const body = req.body || {};
    const picks = ([] as unknown[]).concat(body.pick || []).filter((p): p is string => typeof p === 'string');
    const text = [typeof body.entries === 'string' ? body.entries : '', ...picks].filter((x) => x.trim()).join('\n');
    const participantName = typeof body.participant === 'string' ? body.participant : '';
    const bypassOn = body.bypass === 'on' || body.bypass === true;
    const awardChosen = typeof body.award === 'string' ? body.award.slice(0, 80) : '';
    const asOf = (input: string): string => (body.as && typeof body.as === 'object' ? body.as[input] : body[`as:${input}`]) || '';
    const user = req.user as Loose;
    try {
      // Someone who can't take part (a reviewer, say) may still submit another person's article: it goes to its author.
      let who: Awaited<ReturnType<typeof resolveSubmitter>>;
      let selfBlocked: string | null = null;
      try {
        who = await resolveSubmitter(req, c);
      } catch (e) {
        if (!(e instanceof SubmissionError) || participantName.trim() || (e as Loose).blocked) throw e;
        selfBlocked = e.message;
        who = { participant: user, ensureParticipant: null };
      }
      const items = await subSvc.prepare({
        contest: c.contest,
        settings: c.eventSettings,
        participantId: who.participant.id,
        participantName: who.participant.username,
        text,
        eventWikis: c.eventWikis,
        defaultWiki: c.contextWiki?.wiki,
        lateAllowed: c.permissions.has('submitOthersEntry'),
        // Superusers always; organizers when they tick it and the entry is someone else's (an article the checker can't read).
        bypassRules: c.permissions.has('maintainSite') || (bypassOn && c.permissions.has('manageEvent') && who.participant.id !== user.id),
      });
      const mineName = who.participant.username;
      const claims: Record<string, string> = {};
      // An improvement belongs to the person who improved it; a new article someone else created goes to its creator unless claimed.
      const byOther = (i: Loose) => i.ok && i.meta && i.meta.entryType === 'article' && i.meta.kind !== 'improved' && i.meta.creator && i.meta.creator !== mineName && (claims[i.input] ?? asOf(i.input)) !== 'expansion';
      // Not allowed to take part: only articles written by someone else can go in (credited to them).
      if (selfBlocked) {
        for (const i of items) {
          const others = i.ok && i.meta && i.meta.entryType === 'article' && i.meta.creator && i.meta.creator !== mineName;
          if (!others && i.ok) { i.ok = false; i.reasons = [selfBlocked]; }
          if (others) i.forAuthor = true;
        }
        if (confirm) items.forEach((i) => { if (i.forAuthor) claims[i.input] = 'author'; });
      }
      if (!confirm) return { ok: true, items: items.map(slimItem), participant: participantName, text, bypassOn, awardChosen };
      // Credited to the article's author (they join the event if they aren't in it yet). Authors blocked from the
      // event or banned stop the whole submission (checked before anything is saved).
      const authors = new Map<string, Loose[]>();
      for (const i of items.filter(byOther)) authors.set(i.meta.creator, [...(authors.get(i.meta.creator) || []), i]);
      const credited: [Loose | null, Loose[]][] = [];
      for (const [name, list] of authors) {
        const author = await userDirectory.findOrImport(name).catch(() => null);
        if (author && author.id !== user.id) await assertAllowed(req, c, author);
        credited.push([author, list]);
      }
      // For someone else, by those the event lets do that: why (kept with the entry for the organizers, told to
      // the person); the event may require it. From anyone else no reason is kept and no notice goes out.
      const canOthers = canSubmitOthers(req, c);
      const reason = canOthers && typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
      const behalfRules = participation.read(c.settings).rules;
      const forOthers = who.participant.id !== user.id || credited.some(([a]) => a && a.id !== user.id);
      if (canOthers && forOthers && behalfRules.behalfReason === 'required' && !reason) {
        return { ok: false, error: say('Write why you are submitting for someone else.'), participant: participantName, text, bypassOn, awardChosen };
      }
      const behalfOf = (list: Loose[], person: Loose): Loose[] => (!canOthers || person.id === user.id ? list : list.map((i) => (i.meta ? { ...i, meta: { ...i.meta, behalf: { by: user.username, ...(reason && { reason }) } } } : i)));
      const ownItems = selfBlocked ? [] : items.filter((i) => !byOther(i));
      const created: Loose[] = ownItems.some((i) => i.ok) ? await subSvc.save({
        actor: user, contest: c.contest, settings: c.settings, participant: who.participant, items: behalfOf(ownItems, who.participant), ensureParticipant: who.ensureParticipant, award: awardChosen,
      }) : [];
      const wiki = c.contextWiki?.wiki || '';
      for (const [author, list] of credited) {
        const roles = author ? await membership.activeRoles(c.contest.id, author.id) : [];
        // If the author can't be credited (unknown, or the save fails), the entry stays with the submitter.
        const asSubmitter = () => subSvc.save({ actor: user, contest: c.contest, settings: c.settings, participant: who.participant, items: behalfOf(list, who.participant), ensureParticipant: null, award: awardChosen });
        if (!author) { created.push(...(await asSubmitter())); continue; }
        created.push(...(await subSvc.save({
          actor: user, contest: c.contest, settings: c.settings, participant: author, items: behalfOf(list, author), award: awardChosen,
          ensureParticipant: roles.includes('participant') ? null : (tx: Loose) => membership.joinInTx(tx as never, { user: author, contest: c.contest, wiki, source: 'behalf' }),
        }).catch((e: Error) => { if (e instanceof SubmissionError) throw e; req.log.warn(`credit author: ${e.message}`); return asSubmitter(); })));
      }
      // The event's texts on the talk page and the article, with the submitter's login (in the background).
      const tcx = eventTypes.readTypeConfig(c.contest.type, c.settings.typeConfig);
      const talkText = tcx.talkText || (tcx.entryTemplateOnTalk !== false ? tcx.entryTemplate : '');
      const articleText = tcx.articleText || (tcx.entryTemplateOnTalk === false ? tcx.entryTemplate : '');
      const token = req.session.wikimediaToken;
      if ((talkText || articleText) && token && who.participant.id === user.id) {
        const summary = summaryFor({ settings: c.settings, contest: c.contest, url: `${req.protocol}://${req.headers.host}${c.base}` });
        setImmediate(async () => { for (const sub of created) await addTexts({ token, submission: sub, talkText, articleText, summary }).catch((e: Error) => req.log.warn(`event texts: ${e.message}`)); });
      }
      // Each person something was submitted for hears who did it, where, and why (unless the event turned it off).
      if (canOthers && behalfRules.behalfNotice !== 'off') {
        const toNotify = new Map<number, Loose[]>();
        for (const s of created) if (s.participantId !== user.id) toNotify.set(s.participantId, [...(toNotify.get(s.participantId) || []), s]);
        const link = `${c.contest.path || `/contest/${c.contest.id}`}/submissions?mine=1`;
        for (const [pid, list] of toNotify) {
          if (!noticeAllowed(user.id)) { req.log.warn(`on-behalf notices from ${user.username}: hourly cap reached`); break; }
          const one = list.length === 1;
          const message = one ? (reason ? '{name} submitted “{title}” for you in {event}. Reason: {reason}' : '{name} submitted “{title}” for you in {event}.') : (reason ? '{name} submitted {n} entries for you in {event}. Reason: {reason}' : '{name} submitted {n} entries for you in {event}.');
          await notification.notify(pid, { kind: 'entry.onBehalf', message, params: { name: user.username, title: list[0].title, n: list.length, event: c.contest.title, reason: reason.slice(0, 300) }, link, contestId: c.contest.id }).catch((e: Error) => req.log.warn(`on-behalf notice: ${e.message}`));
        }
      }
      const skipped = items.length - created.length;
      return {
        ok: true,
        success: say(`${created.length} entr${created.length === 1 ? 'y' : 'ies'} submitted${skipped ? `; ${skipped} skipped` : ''}${who.joinsNow ? '. You are now a participant' : ''}.`),
        redirect: `${c.base}/submissions${who.participant.id === user.id ? '?mine=1' : ''}`,
      };
    } catch (err) {
      if (err instanceof SubmissionError || err instanceof wikiApi.WikiApiError) {
        return { ok: false, error: say(err.message), participant: participantName, text, bypassOn, awardChosen };
      }
      throw err;
    }
  };
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/submit/preview', { config: { rateLimit: { max: 30, timeWindow: 60 * 1000 } } }, (req) => handle(false)(req as PReq));
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/submit', (req) => handle(true)(req as PReq));

  // The person's articles in the event's dates, new and (where the event takes them) improved.
  app.get<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/submit/mine', { config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await eventFor(req as PReq);
    if (!eventTypes.takesEntries(c.contest.type)) throw notFound();
    signedIn(req as PReq);
    const ev = c.effectiveContest;
    const tc = eventTypes.readTypeConfig(c.contest.type, c.settings.typeConfig);
    const takesImproved = c.contest.type === 'editathon' || !!tc.allowExpansions;
    const asked = typeof req.query.user === 'string' ? req.query.user.trim().slice(0, 255) : '';
    let person: Loose = req.user as Loose;
    if (asked && asked.replace(/_/g, ' ').toLowerCase() !== String(person.username).toLowerCase()) {
      if (!canSubmitOthers(req as PReq, c)) return reply.code(403).send({ error: "You can't submit for someone else in this event." });
      const found = await userDirectory.findOrImport(asked).catch(() => null);
      if (!found) return reply.code(404).send({ error: 'No Wikimedia user named “{name}” was found.', params: { name: asked } });
      person = found;
    }
    const wikis: string[] = c.wikiScope ? [c.wikiScope.wiki] : (c.eventWikis.length ? c.eventWikis.map((w) => w.wiki) : [ev.primaryWiki]).slice(0, 5);
    const start = ev.startDate ? new Date(ev.startDate) : null;
    const end = ev.endDate ? new Date(Math.min(new Date(ev.endDate).getTime(), Date.now())) : new Date();
    const entered = await prisma.submission.findMany({ where: { contestId: c.contest.id, status: { not: 'withdrawn' } }, select: { wiki: true, title: true, participantId: true, status: true } });
    const have = new Map(entered.map((s) => [s.wiki + '|' + s.title, s]));
    const items: Loose[] = [];
    for (const wiki of wikis) {
      const created = new Set<string>();
      const touched = new Map<string, { first: string; bytes: number; edits: number }>();
      let cont: Loose = {};
      for (let round = 0; round < 4; round += 1) {
        const d: Loose | null = await wikiApi.get(wiki, { action: 'query', list: 'usercontribs', ucuser: person.username, ucnamespace: '0', uclimit: '500', ucprop: 'title|timestamp|sizediff|flags', ucstart: end.toISOString(), ...(start && { ucend: start.toISOString() }), ...(takesImproved ? {} : { ucshow: 'new' }), ...cont }).catch(() => null);
        for (const x of (d && d.query && d.query.usercontribs) || []) {
          if (x.new === true || x.new === '') { created.add(x.title); touched.set(x.title, { first: x.timestamp, bytes: (touched.get(x.title) || { bytes: 0 }).bytes || 0, edits: 0 }); }
          const t = touched.get(x.title) || { first: x.timestamp, bytes: 0, edits: 0 };
          t.bytes += x.sizediff > 0 ? x.sizediff : 0; t.edits += 1;
          if (x.timestamp < t.first) t.first = x.timestamp;
          touched.set(x.title, t);
        }
        if (!d || !d.continue) break;
        cont = d.continue;
      }
      for (const [title, t] of touched) {
        const kind = created.has(title) ? 'new' : 'improved';
        // Improvements of a few bytes are not worth listing.
        if (kind === 'improved' && t.bytes < 200) continue;
        const h = have.get(wiki + '|' + title);
        items.push({ wiki, title, kind, created: t.first, bytes: t.bytes, edits: t.edits, entered: h ? { status: c.hiddenNow && h.status !== 'withdrawn' ? 'pending' : h.status, mine: h.participantId === person.id } : null });
      }
    }
    items.sort((a, b) => String(b.created).localeCompare(String(a.created)));
    // The dashboard asks without ?all: only what can still be submitted.
    const out = req.query.all ? items : items.filter((i) => !i.entered);
    return { user: person.username, takesImproved, from: start, to: end, items: out.slice(0, 500) };
  });

  // The event's participants, for the "for someone else" name box, in name order: those with entries
  // and those registered without entries yet. Staff who may submit for others only.
  app.get<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/submit/people', async (req, reply) => {
    const c = await eventFor(req as PReq);
    if (!eventTypes.takesEntries(c.contest.type)) throw notFound();
    signedIn(req as PReq);
    if (!canSubmitOthers(req as PReq, c)) return reply.code(403).send({ error: "You can't submit for someone else in this event." });
    // Anonymous participants are not listed to people outside the team (the name can still be typed).
    if (c.settings.anonymousParticipants && !['manageEvent', 'manageParticipants'].some((p) => c.permissions.has(p))) return { people: [] };
    const contestId = c.contest.id;
    const [byEntries, members] = await Promise.all([
      prisma.submission.groupBy({ by: ['participantId'], where: { contestId, status: { not: 'withdrawn' } }, _count: { _all: true }, _max: { submittedAt: true } }),
      prisma.contestMembership.findMany({ where: { contestId, role: 'participant', status: 'active' }, select: { userId: true, assignedAt: true }, orderBy: { assignedAt: 'desc' }, take: 5000 }),
    ]);
    byEntries.sort((a, b) => b._count._all - a._count._all || String(b._max.submittedAt).localeCompare(String(a._max.submittedAt)));
    const ids = [...new Set([...byEntries.map((g) => g.participantId), ...members.map((m) => m.userId)])].slice(0, 5000);
    const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true } });
    const nameOf = new Map(users.map((u) => [u.id, u.username]));
    const count = new Map(byEntries.map((g) => [g.participantId, g._count._all]));
    const me = req.user!.id;
    // The standard order, the same in every language of the site (Latin, then other scripts in Unicode's order).
    const byName = new Intl.Collator('und', { sensitivity: 'base', numeric: true });
    return { people: ids.filter((id) => id !== me && nameOf.has(id)).map((id) => [nameOf.get(id)!, count.get(id) || 0] as [string, number]).sort((a, b) => byName.compare(a[0], b[0])) };
  });
}
