const env = require('./config/env');
const app = require('./app');
const { refreshStatuses } = require('./services/lifecycleService');
const { ensureFresh } = require('./wiki/catalogService');
const prisma = require('./config/prisma');
const trackingService = require('./services/trackingService');

const STATUS_SWEEP_MS = 10 * 60 * 1000;
const TRACKING_SWEEP_MS = 60 * 60 * 1000;

// A background job never runs twice at once: a run that comes while the last is still going is skipped.
const single = (fn) => { let busy = false; return async () => { if (busy) return null; busy = true; try { return await fn(); } finally { busy = false; } }; };

const sweep = single(async () => {
  try {
    const changed = await refreshStatuses();
    if (changed) console.log(`Updated the status of ${changed} event(s).`);
  } catch (err) {
    console.error('Event status sweep failed:', err);
  }
});

// Looks for new contributions in every running event that tracks them.
const trackingSweep = single(async () => {
  try {
    const events = await prisma.contest.findMany({ where: { status: 'active', deletedAt: null }, include: { settings: true, wikis: true } });
    for (const { settings, wikis, ...contest } of events) {
      if (!settings || !trackingService.isTracking(settings)) continue;
      const { added, errors } = await trackingService.refresh({ contest, settings, eventWikis: wikis });
      if (added) console.log(`Tracking: ${added} new contribution(s) for "${contest.title}".`);
      for (const e of errors) console.error(`Tracking "${contest.title}": ${e}`);
    }
  } catch (err) {
    console.error('Tracking sweep failed:', err);
  }
});

// Superusers' changes to the roles apply from the first request.
require('./services/rolePermissionService').load().catch((err) => console.error('Role permissions not loaded:', err.message));
const server = app.listen(env.port, () => {
  console.log(`Zury is running at http://127.0.0.1:${env.port}`);
  ensureFresh()
    .then((r) => r && console.log(`Wiki catalog refreshed: ${r.wikis} wikis, ${r.languages} languages.`))
    .catch((err) => console.error('Wiki catalog refresh failed:', err.message));
  sweep();
  setInterval(sweep, STATUS_SWEEP_MS).unref();
  // A backup every day (and the first one an hour after start).
  const backupNow = single(() => require('./services/backupService').write('daily').then((f) => console.log(`Backup written: ${f}`)).catch((err) => console.error('Backup failed:', err.message)));
  setTimeout(backupNow, 60 * 60 * 1000).unref();
  setInterval(backupNow, 24 * 60 * 60 * 1000).unref();
  // Chats of archived events, series and editions are deleted, once a day (and soon after start).
  const chatPrune = () => require('./services/chatService').prune().then((n) => n && console.log(`Chat: ${n} old messages deleted.`)).catch((err) => console.error('Chat prune failed:', err.message));
  setTimeout(chatPrune, 15 * 60 * 1000).unref();
  setInterval(chatPrune, 24 * 60 * 60 * 1000).unref();
  // Read notifications older than 90 days are dropped, once a day.
  setInterval(() => require('./services/notificationService').prune().catch(() => {}), 24 * 60 * 60 * 1000).unref();
  setInterval(trackingSweep, TRACKING_SWEEP_MS).unref();
  // Editathons followed on Fountain: entries and jury decisions, every hour.
  const fountainNow = single(() => require('./services/fountainService').syncAll().catch((err) => console.error('Fountain sync failed:', err.message)));
  setTimeout(fountainNow, 5 * 60 * 1000).unref();
  setInterval(fountainNow, 60 * 60 * 1000).unref();
  // Contests followed on Feather: entries and jury reviews, every hour.
  // Umbrellas first, so contests new under them come in and sync in the same round.
  const featherNow = single(() => require('./services/featherService').syncUmbrellas().catch((err) => console.error('Feather umbrella sync failed:', err.message))
    .then(() => require('./services/featherService').syncAll()).catch((err) => console.error('Feather sync failed:', err.message)));
  setTimeout(featherNow, 7 * 60 * 1000).unref();
  setInterval(featherNow, 60 * 60 * 1000).unref();
  // Entered articles: words by the event's word-count setting, deletions, redirects and moves; the deadline revision once it passes (every 30 minutes).
  const watchNow = single(() => require('./services/articleWatchService').sweep().then((n) => n && console.log('Article watch: ' + n + ' entries changed.')).catch((err) => console.error('Article watch failed:', err.message)));
  setTimeout(watchNow, 10 * 60 * 1000).unref();
  setInterval(watchNow, 30 * 60 * 1000).unref();
  // Photo events that take their entries from a Commons category, every 15 minutes.
  const intakeNow = single(() => require('./services/commonsIntakeService').sweep().then((n) => n && console.log('Commons intake: ' + n + ' new entries.')).catch((err) => console.error('Commons intake failed:', err.message)));
  setTimeout(intakeNow, 3 * 60 * 1000).unref();
  setInterval(intakeNow, 15 * 60 * 1000).unref();
  // Participants hear 3 days and 1 day before a running event ends.
  setInterval(single(() => require('./services/reminderService').sweep().catch((err) => console.error('Reminders failed:', err.message))), 60 * 60 * 1000).unref();
});

// Hosts stop the app with SIGTERM: finish open requests, close the database, exit.
function shutdown(signal) {
  console.log(`${signal} received, shutting down.`);
  server.close(() => {
    prisma.$disconnect().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => console.error('Unhandled rejection:', err));
