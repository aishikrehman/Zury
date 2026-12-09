// The hourly Fountain and Feather sync: followed editathons and contests bring in their entries
// and jury decisions; Feather umbrellas first, so contests new under them come in and sync in the same round.
// Started from index.ts in production or with ZURY_JOBS=1 (the worker cannot reach the API's services).
import * as fountain from '../event-org/fountain';
import * as feather from '../event-org/feather';
import { sweep as articleSweep } from '../event-part/patrolWatch';

const HOUR = 60 * 60 * 1000;

/** A job that never runs twice at once. */
function single(fn: () => Promise<unknown>) {
  let running = false;
  return () => {
    if (running) return;
    running = true;
    fn().finally(() => { running = false; });
  };
}

export function startSyncJobs() {
  const fountainNow = single(() => fountain.syncAll().catch((err) => console.error('Fountain sync failed:', (err as Error).message)));
  setTimeout(fountainNow, 5 * 60 * 1000).unref();
  setInterval(fountainNow, HOUR).unref();
  const featherNow = single(() => feather.syncUmbrellas().catch((err) => console.error('Feather umbrella sync failed:', (err as Error).message))
    .then(() => feather.syncAll()).catch((err) => console.error('Feather sync failed:', (err as Error).message)));
  setTimeout(featherNow, 7 * 60 * 1000).unref();
  setInterval(featherNow, HOUR).unref();
  // The article watch (Patrol): every half hour, deleted, moved or changed articles and words that follow the wiki.
  const watchNow = single(() => articleSweep().then((n) => { if (n) console.log(`Article watch: ${n} entries changed.`); }).catch((err) => console.error('Article watch failed:', (err as Error).message)));
  setTimeout(watchNow, 9 * 60 * 1000).unref();
  setInterval(watchNow, HOUR / 2).unref();
}
