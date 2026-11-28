import { createPrismaClient } from "@leadbase/db";
import { loadEnv } from "./config/env.js";
import { createApp } from "./http/app.js";
import { createLogger } from "./lib/logger.js";
import { createMailer } from "./lib/mailer.js";

const env = loadEnv();
const logger = createLogger(env.LOG_LEVEL);
const prisma = createPrismaClient(env.DATABASE_URL);
const app = createApp({ env, prisma, logger, mailer: createMailer(env) });

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, "leadbase api listening");
});

function shutdown(signal: string) {
  logger.info({ signal }, "shutting down");
  server.close(() => {
    void prisma.$disconnect().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => {
  shutdown("SIGTERM");
});
process.on("SIGINT", () => {
  shutdown("SIGINT");
});
