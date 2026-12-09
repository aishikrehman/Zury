// Zury's background worker. First job: photos put in an event's Commons category come in
// as entries (@zury/core's commonsIntake, the same rules and saving as the web side).
import { Queue, Worker, type Job } from 'bullmq';
import IORedis from 'ioredis';
import { QUEUES, type IntakeJob, type IntakeProgress, type IntakeResult } from '@zury/shared';
import { prisma } from '@zury/db';
import { commonsIntake as intake } from '@zury/core';
import { redisConnection, redisPrefix, SWEEP_EVERY_MS, REQUESTS_EVERY_MS } from './config';
import { redisIntakeStore } from './intakeStore';

const connection = redisConnection();
const prefix = redisPrefix();

// The intake's own keys (where it stopped, files that did not pass), beside BullMQ's.
const redis = new IORedis(connection as never);
const store = redisIntakeStore(redis, prefix);

const queue = new Queue<IntakeJob, IntakeResult>(QUEUES.intake, {
  connection,
  prefix,
  defaultJobOptions: { removeOnComplete: { age: 24 * 3600, count: 200 }, removeOnFail: { age: 7 * 24 * 3600 }, attempts: 2, backoff: { type: 'exponential', delay: 60_000 } },
});

async function run(job: Job<IntakeJob, IntakeResult>): Promise<IntakeResult> {
  // The job's data comes from the queue: only an event id (a positive integer) or nothing.
  const asked = job.data && job.data.contestId;
  if (asked != null && !(Number.isSafeInteger(asked) && asked > 0)) throw new Error('Bad intake job: contestId must be a positive integer.');
  const state: IntakeProgress = { stage: 'events', contestId: job.data.contestId, events: { done: 0, total: job.data.contestId ? 1 : 0 }, files: 0, created: 0 };
  const report = (change: Partial<IntakeProgress>) => {
    Object.assign(state, change);
    job.updateProgress({ ...state }).catch(() => undefined);
  };
  const progress = (s: { stage: IntakeProgress['stage']; contestId: number; files: number; created: number }) => report({ stage: s.stage, contestId: s.contestId, files: s.files, created: s.created });

  let created: number;
  if (job.data.contestId) {
    created = await intake.runNow(job.data.contestId, { store, progress });
    report({ stage: 'done', events: { done: 1, total: 1 }, created });
    return { created, events: 1 };
  }
  created = await intake.sweep({ store, progress, onEvent: (e) => report({ events: { done: e.done, total: e.total }, contestId: e.contestId }) });
  report({ stage: 'done', created });
  if (created) console.log(`Commons intake: ${created} new entries.`);
  return { created, events: state.events.total };
}

// One job at a time: two runs over one category would race for the same files.
const worker = new Worker<IntakeJob, IntakeResult>(QUEUES.intake, run, { connection, prefix, concurrency: 1 });
worker.on('failed', (job, err) => console.error(`Commons intake job ${job?.id} failed: ${err.message}`));

// "Now, please" for one event, left in the database by the web process (after an event's settings change).
async function pickUpRequests(): Promise<void> {
  const rows = await prisma.siteSetting.findMany({ where: { key: { startsWith: intake.REQUEST_KEY } }, select: { key: true } });
  if (!rows.length) return;
  await prisma.siteSetting.deleteMany({ where: { key: { in: rows.map((r) => r.key) } } });
  for (const { key } of rows) {
    const contestId = Number(key.slice(intake.REQUEST_KEY.length));
    if (Number.isSafeInteger(contestId) && contestId > 0) await queue.add('event', { contestId });
  }
}

async function main(): Promise<void> {
  // Every running photo event, every 15 minutes (one schedule, however many workers start).
  await queue.upsertJobScheduler('sweep', { every: SWEEP_EVERY_MS }, { name: 'sweep', data: { contestId: null } });
  const timer = setInterval(() => pickUpRequests().catch((err) => console.error('Intake requests:', err.message)), REQUESTS_EVERY_MS);
  console.log(`Zury worker: ${QUEUES.intake} ready.`);

  const stop = async () => {
    clearInterval(timer);
    await worker.close();
    await queue.close();
    redis.disconnect();
    await prisma.$disconnect();
    process.exit(0);
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
}

main().catch((err) => {
  console.error('Zury worker could not start:', err);
  process.exit(1);
});
