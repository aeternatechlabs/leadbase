import { createPrismaClient } from "@leadbase/db";
import { GOOGLE_MAPS_ACTOR } from "@leadbase/shared";
import { loadEnv } from "./config/env.js";
import { integrationsFromEnv } from "./integrations/index.js";
import { createLogger } from "./lib/logger.js";
import { createMailer } from "./lib/mailer.js";
import {
  createPgBossQueue,
  enqueueMissedSchedules,
  startPgBoss,
  startWorkers,
} from "./lib/queue.js";
import { createApifyCampaignProvider } from "./modules/sourcing/unified/campaigns.js";
import { apifyWebhookUrl, createServices, jobHandlers } from "./services.js";

// The leadbase-worker process (MASTER-PLAN §2, §6). It runs every pg-boss job: website form
// intake, Meta webhooks (AI replies, media, statuses), and two sweeps pg-boss schedules every
// minute: "callback due in 15 minutes" and handoff escalation (§11.2, §14). Phase 5 adds Vobiz
// callbacks, the dialer sweep (recording downloads) and nightly recording retention (§3.4).
// In-app reminders stay here, not in n8n, because they must keep working if n8n is down (§4.1).

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const prisma = createPrismaClient(env.DATABASE_URL);
const integrations = integrationsFromEnv(env);
const apify = integrations.apify;
const apifyWebhook = apifyWebhookUrl(env.WEBHOOK_BASE_URL ?? env.API_URL, env.APIFY_WEBHOOK_SECRET);
// Only the worker runs cron schedules; the API's pg-boss instance only sends.
const boss = await startPgBoss(env.DATABASE_URL, logger, { schedule: true });
// Jobs that start other jobs: the website form's first WhatsApp reply, then its follow-up.
const queue = createPgBossQueue(boss);
const services = createServices(prisma, {
  integrations,
  mailer: createMailer(env),
  logger,
  queue: () => queue,
  webhookBaseUrl: env.WEBHOOK_BASE_URL,
  apifyWebhookUrl: apifyWebhook,
  backupRequired: env.NODE_ENV === "production",
  campaignProvider:
    integrations.apify && apifyWebhook
      ? createApifyCampaignProvider({
          client: integrations.apify,
          actor: GOOGLE_MAPS_ACTOR,
          webhookUrl: apifyWebhook,
        })
      : undefined,
  campaignFunds:
    apify && apifyWebhook
      ? async () => {
          try {
            const limits = await apify.limits();
            return {
              known: true,
              remainingMicroUsd: Math.max(
                0,
                Math.round((limits.maxUsd - limits.usedUsd) * 1_000_000),
              ),
            };
          } catch {
            return { known: false, remainingMicroUsd: null };
          }
        }
      : env.NODE_ENV === "production"
        ? () => Promise.resolve({ known: false, remainingMicroUsd: null })
        : undefined,
});
await startWorkers(boss, jobHandlers(services), logger);
await enqueueMissedSchedules(queue);

let stopping = false;
async function fallback() {
  try {
    await services.sourcing.pollRuns();
    await services.sourcing.checkNextMobile();
  } catch {
    logger.warn("Search status refresh failed");
  }
  if (!stopping) setTimeout(() => void fallback(), 5000 + Math.random() * 1200).unref();
}
void fallback();
logger.info("leadbase worker running");

function shutdown(signal: string) {
  stopping = true;
  logger.info({ signal }, "worker shutting down");
  void boss
    .stop({ graceful: true, timeout: 8_000 })
    .then(() => prisma.$disconnect())
    .finally(() => process.exit(0));
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => {
  shutdown("SIGTERM");
});
process.on("SIGINT", () => {
  shutdown("SIGINT");
});
