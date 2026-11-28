import { PgBoss } from "pg-boss";
import type { Logger } from "./logger.js";

/**
 * Background jobs (MASTER-PLAN §2: pg-boss inside PostgreSQL, no Redis). The API only sends jobs;
 * the worker process runs them. Tests use the inline queue, which runs the handler right after
 * the request, so they can await it with drain().
 */
export const jobNames = { websiteForm: "website-form.process" } as const;
export type JobName = (typeof jobNames)[keyof typeof jobNames];
export type JobData = { [jobNames.websiteForm]: { eventId: string } };
export type JobHandlers = { [K in JobName]: (data: JobData[K]) => Promise<void> };

export type JobQueue = {
  send<K extends JobName>(name: K, data: JobData[K]): Promise<void>;
};

export function createPgBossQueue(boss: PgBoss): JobQueue {
  return {
    async send(name, data) {
      await boss.send(name, data, { retryLimit: 5, retryDelay: 30, retryBackoff: true });
    },
  };
}

export async function startPgBoss(connectionString: string, logger: Logger): Promise<PgBoss> {
  const boss = new PgBoss({ connectionString, schema: "pgboss" });
  boss.on("error", (err: unknown) => {
    logger.error({ err }, "job queue error");
  });
  await boss.start();
  for (const name of Object.values(jobNames)) await boss.createQueue(name);
  return boss;
}

/** Registers every job handler on pg-boss. Used by the worker process. */
export async function startWorkers(
  boss: PgBoss,
  handlers: JobHandlers,
  logger: Logger,
): Promise<void> {
  await boss.work<JobData[typeof jobNames.websiteForm]>(jobNames.websiteForm, async (jobs) => {
    for (const job of jobs) {
      try {
        await handlers[jobNames.websiteForm](job.data);
      } catch (err) {
        logger.error({ err, jobId: job.id }, "website form job failed");
        throw err;
      }
    }
  });
}

/** Runs handlers in the same process after the current request. For tests and the e2e server. */
export function createInlineQueue(
  handlers: () => JobHandlers,
  logger: Logger,
): JobQueue & { drain(): Promise<void> } {
  let pending: Promise<void>[] = [];
  return {
    send(name, data) {
      const run = new Promise<void>((resolve) => setImmediate(resolve))
        .then(() => handlers()[name](data))
        .catch((err: unknown) => {
          logger.error({ err, job: name }, "inline job failed");
        });
      pending.push(run);
      return Promise.resolve();
    },
    async drain() {
      while (pending.length) {
        const batch = pending;
        pending = [];
        await Promise.all(batch);
      }
    },
  };
}
