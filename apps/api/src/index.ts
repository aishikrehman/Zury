import { env, oauthVersion } from './config';
import { buildApp } from './app';
import { startSyncJobs } from './lib/series/jobs';
import { wordsOnce, recountOnce } from './lib/event-part/wordsOnce';
import { startAutoBackups } from './lib/admin/database';
import * as adminSvc from './lib/admin/service';

buildApp()
  .then(async (app) => {
    await app.listen({ port: env.port, host: env.production ? '0.0.0.0' : '127.0.0.1' });
    app.log.info(`Zury API on ${env.port}; login with OAuth ${oauthVersion() === 2 ? '2.0' : oauthVersion() === 1 ? '1.0a' : '(not set up)'}.`);
    if (env.production || process.env.ZURY_JOBS === '1') {
      startSyncJobs();
      startAutoBackups(async () => (await adminSvc.status()).version);
      setTimeout(() => {
        wordsOnce()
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
