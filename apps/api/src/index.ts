// Starts Zury's API (PORT, 5100 by default).
import { env, oauthVersion } from './config';
import { buildApp } from './app';
import { startSyncJobs } from './lib/series/jobs';
import { wordsOnce, recountOnce } from './lib/event-part/wordsOnce';

buildApp()
  .then(async (app) => {
    await app.listen({ port: env.port, host: env.production ? '0.0.0.0' : '127.0.0.1' });
    app.log.info(`Zury API on ${env.port}; login with OAuth ${oauthVersion() === 2 ? '2.0' : oauthVersion() === 1 ? '1.0a' : '(not set up)'}.`);
    // The hourly Fountain and Feather sync: only on the live site (or when asked), not in every dev copy.
    if (env.production || process.env.ZURY_JOBS === '1') {
      startSyncJobs();
      // Once per site: words counted until the reviews are done, the running events' words brought up to today.
      setTimeout(() => {
        wordsOnce()
          // Then once more after the reused-reference fix to the word count.
          .then(() => recountOnce('once:words-reused-refs'))
          .catch((err) => console.error('Words once failed:', (err as Error).message));
      }, 20_000).unref();
    }
    const stop = async () => {
      await app.close();
      process.exit(0);
    };
    process.once('SIGTERM', stop);
    process.once('SIGINT', stop);
  })
  .catch((err) => {
    console.error('Zury API could not start:', err);
    process.exit(1);
  });
