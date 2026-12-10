// A person in one event (/wam/2026/bn/user/<name>): someone with entries goes
// to the entries list filtered to them; otherwise their roles and the reviews they gave.
import type { FastifyInstance } from 'fastify';
import { eventContext } from '@zury/core';
import { eventFor, notFound, type PReq } from '../../lib/event-public/common';
import { findPerson, inEvent } from '../../lib/series/person';

export default async function seriesPersonRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string; username: string } }>('/events/:id/person/:username', async (req, reply) => {
    const c = await eventFor(req as unknown as PReq);
    const person = await findPerson(String(req.params.username || ''));
    if (!person) throw notFound('Not Found');
    const insider = c.permissions.has('viewAllSubmissions') || c.permissions.has('manageEvent');
    // Anonymous events: no names until the results are out (except for organizers and the person).
    const namesHidden = (c.settings.anonymousParticipants && !eventContext.resultsOpen(c.contest, c.settings)) || eventContext.blindFor(c.permissions, c.contest, c.settings);
    const isSelf = req.user?.id === person.id;
    if (namesHidden && !insider && !isSelf) throw notFound('Not Found');
    const data = await inEvent({ contest: c.contest, settings: c.eventSettings || c.settings, person, showNotes: isSelf || insider });
    if (!data.entries.length && !data.roles.length && !data.reviews.accept && !data.reviews.reject) throw notFound('Not Found');
    reply.header('Cache-Control', 'no-store');
    if (data.entries.length) return { redirect: `${c.base}/submissions?view=list&participant=${isSelf ? 'me' : person.id}` };
    return { person: { id: person.id, username: person.username, avatarUrl: person.avatarUrl }, data, isSelf };
  });
}
