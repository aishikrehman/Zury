// A wiki of an event following a Feather contest: link, update now, import a tracked one, unlink,
// hourly on or off. (The import page itself is in fountainController, beside Fountain and CampWiz.)
const prisma = require('../config/prisma');
const feather = require('../services/featherService');
const { EventWikiError } = require('../services/eventWikiService');

const summary = (req, r) => (r ? req.t('Feather: {added} new, {updated} updated.', { added: r.added, updated: r.updated }) : req.t('Following on Feather for its numbers only; nothing is copied.'));

function back(req, res, fn) {
  return fn()
    .then((message) => req.flash('success', message))
    .catch((err) => {
      if (!(err instanceof feather.FeatherError || err instanceof EventWikiError)) throw err;
      req.flash('danger', req.t(err.message));
    })
    .then(() => res.redirect((req.body && req.body.back === 'manage' ? require('../utils/safePath').localOr(req.body.page, req.eventBase) + '#manage' : `${req.eventBase}/config#feather`)));
}

const rowOf = (req) => prisma.contestWiki.findFirst({ where: { id: Number(req.params.wikiId), contestId: req.contest.id, featherCode: { not: '' } } });

function link(req, res, next) {
  back(req, res, async () => summary(req, (await feather.link({ actorId: req.user.id, contest: req.contest, input: req.body.code, trackOnly: req.body.mode !== 'import' })).result)).catch(next);
}

function sync(req, res, next) {
  back(req, res, async () => {
    const row = await rowOf(req);
    if (!row) throw new feather.FeatherError('This wiki does not follow a Feather contest.');
    return summary(req, await feather.sync(row, { actorId: req.user.id }));
  }).catch(next);
}

function importTracked(req, res, next) {
  back(req, res, async () => {
    const row = await rowOf(req);
    if (!row) throw new feather.FeatherError('Nothing to import.');
    await prisma.contestWiki.update({ where: { id: row.id }, data: { featherTrackOnly: false, featherAuto: true } });
    return summary(req, await feather.sync({ ...row, featherTrackOnly: false }, { actorId: req.user.id }));
  }).catch(next);
}

function unlink(req, res, next) {
  back(req, res, async () => {
    await feather.unlink({ actorId: req.user.id, contest: req.contest, wikiId: Number(req.params.wikiId) });
    return req.t('No longer following Feather. Imported entries stay.');
  }).catch(next);
}

function setAuto(req, res, next) {
  back(req, res, async () => {
    await prisma.contestWiki.updateMany({ where: { id: Number(req.params.wikiId), contestId: req.contest.id }, data: { featherAuto: req.body.auto === 'on' } });
    return req.t(req.body.auto === 'on' ? 'Feather will be followed every hour.' : 'Feather is updated only when you ask.');
  }).catch(next);
}

module.exports = { link, sync, importTracked, unlink, setAuto };
