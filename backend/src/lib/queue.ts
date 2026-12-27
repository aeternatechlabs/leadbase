import { PgBoss } from "pg-boss";
import type { Logger } from "./logger.js";

/**
 * Background jobs (MASTER-PLAN §2: pg-boss inside PostgreSQL, no Redis). The API only sends jobs;
 * the worker process runs them. Tests use the inline queue, which runs the handler right after
 * the request, so they can await it with drain().
 */
export const jobNames = {
  websiteForm: "website-form.process",
  /** "Callback due in 15 minutes" (§14). Scheduled every minute by the worker. */
  notifyDueTasks: "tasks.notify-due",
  /** One stored Meta webhook delivery (§4.1, §11.2). */
  metaWebhook: "meta.webhook",
  /** Handoffs not picked up in time go to admins (§11.2). Scheduled every minute by the worker. */
  escalateHandoffs: "handoffs.escalate",
  /** One stored Sarvam attempt result (§11.3 step 7). */
  sarvamWebhook: "sarvam.webhook",
  /**
   * AI call second attempts 24 h later, recordings and transcripts still to fetch, and campaigns
   * past their end (§3.1, §11.3). Scheduled every minute by the worker.
   */
  aiCallSweep: "ai-calls.sweep",
  /** One stored Vobiz callback: hangup, recording or Dial event (§11.4 step 6). */
  vobizWebhook: "vobiz.webhook",
  /**
   * Team call recordings still to download, Vobiz copies still to delete, calls that never
   * reported a hangup, and expired webhook nonces (§4.3, §11.4). Every minute.
   */
  dialerSweep: "dialer.sweep",
  /**
   * Deletes AI and team call recordings past their retention date unless marked Keep (§3.4).
   * Nightly at 02:30 IST, like the Phase 2 due-task sweep it runs on a pg-boss schedule.
   */
  recordingRetention: "recordings.retention",
  /** One stored Apify run webhook: fetch the run and its dataset, then import (§11.5). */
  apifyWebhook: "apify.webhook",
  /**
   * Lead sourcing every minute: runs missing their webhook, and once a day at their set times
   * the scheduled searches, recycling and distribution, and the "Needs attention" alerts.
   */
  coldSend: "cold-email.send",
  coldRead: "cold-email.read",
  sourcingTick: "sourcing.tick",
  /** The automatic first WhatsApp reply to a website lead that chose WhatsApp (§11.1 step 6). */
  whatsappFirstReply: "whatsapp.first-reply",
  /** The one follow-up 24 hours after the first reply, sent only without a reply (§11.1 step 6). */
  whatsappFollowUp: "whatsapp.follow-up",
  /** A first reply or follow-up that failed after every retry: the owner gets a task. */
  whatsappAutoFailed: "whatsapp.auto-failed",
  whatsappFlowFirstReply: "whatsapp.flow-first-reply",
  whatsappFlowFollowUp: "whatsapp.flow-follow-up",
  whatsappFlowFailed: "whatsapp.flow-failed",
  dailySummary: "operations.daily-summary",
  webhookRedrive: "webhooks.redrive",
  integrationsHealth: "integrations.health",
  budgetsCheck: "budgets.check",
  templatesSync: "meta.templates-sync",
  backupsVerify: "backups.verify",
} as const;
export type JobName = (typeof jobNames)[keyof typeof jobNames];
export type JobData = {
  [jobNames.websiteForm]: { eventId: string };
  [jobNames.notifyDueTasks]: Record<string, never>;
  [jobNames.metaWebhook]: { eventId: string };
  [jobNames.escalateHandoffs]: Record<string, never>;
  [jobNames.sarvamWebhook]: { eventId: string };
  [jobNames.aiCallSweep]: Record<string, never>;
  [jobNames.vobizWebhook]: { eventId: string };
  [jobNames.dialerSweep]: Record<string, never>;
  [jobNames.recordingRetention]: Record<string, never>;
  [jobNames.apifyWebhook]: { eventId: string };
  [jobNames.coldSend]: Record<string, never>;
  [jobNames.coldRead]: Record<string, never>;
  [jobNames.sourcingTick]: Record<string, never>;
  // `kind` is part of the original payload because pg-boss copies that payload unchanged to the
  // dead-letter queue after the last retry.
  [jobNames.whatsappFirstReply]: { leadId: string; kind: "first_reply" };
  [jobNames.whatsappFollowUp]: { leadId: string; kind: "follow_up" };
  [jobNames.whatsappAutoFailed]: { leadId: string; kind: AutoSendKind };
  [jobNames.whatsappFlowFirstReply]: { flowId: string; attemptId: string; kind: "first_reply" };
  [jobNames.whatsappFlowFollowUp]: { flowId: string; attemptId: string; kind: "follow_up" };
  [jobNames.whatsappFlowFailed]: { flowId: string; attemptId: string; kind: AutoSendKind };
  [jobNames.dailySummary]: Record<string, never>;
  [jobNames.webhookRedrive]: Record<string, never>;
  [jobNames.integrationsHealth]: Record<string, never>;
  [jobNames.budgetsCheck]: Record<string, never>;
  [jobNames.templatesSync]: Record<string, never>;
  [jobNames.backupsVerify]: Record<string, never>;
};
export type AutoSendKind = "first_reply" | "follow_up";
export type JobHandlers = { [K in JobName]: (data: JobData[K]) => Promise<void> };

/** pg-boss cron runs at minute resolution; every minute keeps a reminder within 1 minute of due-15. */
export const DUE_SWEEP_CRON = "* * * * *";
/** Recording retention runs once a night, outside working hours (§3.4). */
export const RETENTION_CRON = "30 2 * * *";

export type SendOptions = {
  /** Run no earlier than this time (a delayed job). */
  startAfter?: Date;
  /**
   * The job that gets this job's data once every retry has failed: pg-boss copies a job to its
   * dead-letter queue only after the last retry.
   */
  deadLetter?: JobName;
};

export type JobQueue = {
  send<K extends JobName>(name: K, data: JobData[K], opts?: SendOptions): Promise<void>;
};

export function createPgBossQueue(boss: PgBoss): JobQueue {
  return {
    async send(name, data, opts = {}) {
      await boss.send(name, data, {
        retryLimit: 5,
        retryDelay: 30,
        retryBackoff: true,
        ...(opts.startAfter ? { startAfter: opts.startAfter } : {}),
        ...(opts.deadLetter ? { deadLetter: opts.deadLetter } : {}),
      });
    },
  };
}

export type PgBossOptions = {
  /** Seconds between polls for new jobs. Default 2; tests use 0.5. */
  pollingIntervalSeconds?: number;
  /** Whether this instance runs cron schedules. Only the worker does. */
  schedule?: boolean;
};

export async function startPgBoss(
  connectionString: string,
  logger: Logger,
  opts: PgBossOptions = {},
): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString,
    schema: "pgboss",
    schedule: opts.schedule ?? false,
  });
  boss.on("error", (err: unknown) => {
    logger.error({ err }, "job queue error");
  });
  await boss.start();
  for (const name of Object.values(jobNames)) await boss.createQueue(name);
  return boss;
}

/**
 * Registers every job handler on pg-boss and schedules the due-task sweep. Used by the worker
 * process. A failed job is retried by pg-boss with backoff.
 */
export async function startWorkers(
  boss: PgBoss,
  handlers: JobHandlers,
  logger: Logger,
  opts: Pick<PgBossOptions, "pollingIntervalSeconds"> = {},
): Promise<void> {
  const workOptions = { pollingIntervalSeconds: opts.pollingIntervalSeconds ?? 2 };
  for (const name of Object.values(jobNames)) {
    await boss.work<JobData[typeof name]>(name, workOptions, async (jobs) => {
      for (const job of jobs) {
        try {
          await handlers[name](job.data as never);
          logger.info({ job: name, jobId: job.id }, "job done");
        } catch (err) {
          logger.error({ err, job: name, jobId: job.id }, "job failed");
          throw err;
        }
      }
    });
  }
  await boss.schedule(jobNames.notifyDueTasks, DUE_SWEEP_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.escalateHandoffs, DUE_SWEEP_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.aiCallSweep, DUE_SWEEP_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.dialerSweep, DUE_SWEEP_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.recordingRetention, RETENTION_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.coldSend, DUE_SWEEP_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.coldRead, "*/2 * * * *", {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.sourcingTick, DUE_SWEEP_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.dailySummary, "0 9 * * *", {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.webhookRedrive, DUE_SWEEP_CRON, {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.integrationsHealth, "*/15 * * * *", {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.budgetsCheck, "0 * * * *", {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.templatesSync, "0 * * * *", {}, { tz: "Asia/Kolkata" });
  await boss.schedule(jobNames.backupsVerify, "0 8 * * *", {}, { tz: "Asia/Kolkata" });
}

export async function enqueueMissedSchedules(queue: JobQueue, now = new Date()): Promise<void> {
  const ist = new Date(now.getTime() + 330 * 60_000);
  const minutes = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  await queue.send(jobNames.webhookRedrive, {});
  await queue.send(jobNames.integrationsHealth, {});
  await queue.send(jobNames.budgetsCheck, {});
  await queue.send(jobNames.templatesSync, {});
  if (minutes >= 8 * 60) await queue.send(jobNames.backupsVerify, {});
  if (minutes >= 9 * 60) await queue.send(jobNames.dailySummary, {});
  if (minutes >= 2 * 60 + 30) await queue.send(jobNames.recordingRetention, {});
}

export type ScheduledJob = { name: JobName; data: unknown; opts: SendOptions };

/**
 * Runs handlers in the same process after the current request. For tests and the e2e server.
 * A delayed job (startAfter) is not run: it waits in `scheduled`, so a test controls time and runs
 * it with runScheduled().
 */
export function createInlineQueue(
  handlers: () => JobHandlers,
  logger: Logger,
): JobQueue & {
  drain(): Promise<void>;
  scheduled: ScheduledJob[];
  runScheduled(name: JobName): Promise<void>;
} {
  let pending: Promise<void>[] = [];
  const scheduled: ScheduledJob[] = [];
  return {
    scheduled,
    async runScheduled(name) {
      const due = scheduled.filter((j) => j.name === name);
      for (const j of due) scheduled.splice(scheduled.indexOf(j), 1);
      for (const j of due) await handlers()[name](j.data as never);
    },
    send(name, data, opts = {}) {
      if (opts.startAfter) {
        scheduled.push({ name, data, opts });
        return Promise.resolve();
      }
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
