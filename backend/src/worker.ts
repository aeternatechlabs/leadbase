import { createPrismaClient } from "@leadbase/db";
import { loadEnv } from "./config/env.js";
import { createLogger } from "./lib/logger.js";
import { startPgBoss, startWorkers } from "./lib/queue.js";
import { createServices, jobHandlers } from "./services.js";

// The leadbase-worker process (MASTER-PLAN §2, §6): runs pg-boss jobs and the per-minute sweep
// for "callback due in 15 minutes" notifications (§14). Phase 5 moves schedules to n8n where the
// plan says so; in-app reminders stay here because they must keep working if n8n is down (§4.1).

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const prisma = createPrismaClient(env.DATABASE_URL);
const services = createServices(prisma);
const boss = await startPgBoss(env.DATABASE_URL, logger);
await startWorkers(boss, jobHandlers(services), logger);

const sweep = setInterval(() => {
  services.activity.notifyDueTasks().catch((err: unknown) => {
    logger.error({ err }, "due-task sweep failed");
  });
}, 60_000);

logger.info("leadbase worker running");

function shutdown(signal: string) {
  logger.info({ signal }, "worker shutting down");
  clearInterval(sweep);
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
