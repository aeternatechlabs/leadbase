import { createPrismaClient } from "@leadbase/db";
import { loadEnv } from "./config/env.js";
import { createApp } from "./http/app.js";
import { createEventHub } from "./lib/events.js";
import { createLogger } from "./lib/logger.js";
import { createMailer } from "./lib/mailer.js";
import { createPgBossQueue, startPgBoss } from "./lib/queue.js";

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const prisma = createPrismaClient(env.DATABASE_URL);
// The API only sends jobs; the worker (src/worker.ts) runs them.
const boss = await startPgBoss(env.DATABASE_URL, logger);
const events = createEventHub(env.DATABASE_URL, logger);
const app = createApp({
  env,
  prisma,
  logger,
  mailer: createMailer(env),
  queue: createPgBossQueue(boss),
  events,
});

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, "leadbase api listening");
});

function shutdown(signal: string) {
  logger.info({ signal }, "shutting down");
  server.close(() => {
    void Promise.allSettled([events.close(), boss.stop({ graceful: true })])
      .then(() => prisma.$disconnect())
      .finally(() => process.exit(0));
  });
  // Open SSE streams keep the server from closing; end them after a short grace period.
  setTimeout(() => {
    server.closeAllConnections();
  }, 2_000).unref();
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => {
  shutdown("SIGTERM");
});
process.on("SIGINT", () => {
  shutdown("SIGINT");
});
