import * as fountain from '../event-org/fountain';
import * as feather from '../event-org/feather';
import { sweep as articleSweep } from '../event-part/patrolWatch';
import { startLiveCount } from '../event-part/liveCount';
import * as wikiCatalog from '../admin/wikiCatalog';
import * as autoEntries from '../event-org/autoEntries';
import * as discipline from '../event-org/discipline';
import * as proofTrack from '../event-part/proofTrack';

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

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
  const watchNow = single(() => articleSweep().then((n) => { if (n) console.log(`Article watch: ${n} entries changed.`); }).catch((err) => console.error('Article watch failed:', (err as Error).message)));
  setTimeout(watchNow, 9 * 60 * 1000).unref();
  setInterval(watchNow, HOUR / 2).unref();
  if (process.env.ZURY_LIVE_COUNT !== '0') startLiveCount();
  const wikisNow = () => wikiCatalog.refresh()
    .then((r) => { if (r.added || r.changed || r.closed) console.log(`Wiki list: ${r.added} new, ${r.changed} changed, ${r.closed} closed.`); })
    .catch((err) => console.error('Wiki list refresh failed:', (err as Error).message));
  setTimeout(wikisNow, 60 * 1000).unref();
  setInterval(wikisNow, DAY).unref();
  const autoNow = single(() => autoEntries.sweep().then((n) => { if (n) console.log(`Automatic entries: ${n} new.`); }).catch((err) => console.error('Automatic entries failed:', (err as Error).message)));
  setTimeout(autoNow, 3 * 60 * 1000).unref();
  setInterval(autoNow, 15 * 60 * 1000).unref();
  const disciplineNow = single(() => discipline.sweep().then((n) => { if (n) console.log(`Disqualified by the event's rules: ${n}.`); }).catch((err) => console.error('Disqualification check failed:', (err as Error).message)));
  setTimeout(disciplineNow, 11 * 60 * 1000).unref();
  setInterval(disciplineNow, 3 * HOUR).unref();
  const proofNow = single(() => proofTrack.sweep().then((n) => { if (n) console.log(`Proofreading tracking: ${n} pages changed.`); }).catch((err) => console.error('Proofreading tracking failed:', (err as Error).message)));
  setTimeout(proofNow, 4 * 60 * 1000).unref();
  setInterval(proofNow, 15 * 60 * 1000).unref();
}
