/* eslint-disable no-console -- startup output for the Playwright web server */
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/http/app.js";
import { createEventHub } from "../src/lib/events.js";
import { createLogger } from "../src/lib/logger.js";
import { createInlineQueue } from "../src/lib/queue.js";
import { seedDefaultTags } from "../src/modules/views/service.js";
import { createServices, jobHandlers } from "../src/services.js";
import { createOutboxMailer } from "../src/lib/mailer.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import migrateTestDatabase from "./global-setup.js";
import { resetDatabase, testEnv, testPrisma } from "./helpers.js";
import { startMockIdp } from "./mock-idp.js";

/**
 * API for Playwright: the test database (DATABASE_URL_TEST, wiped on start), the mock
 * Microsoft identity provider on :4455 and email written to .outbox/e2e. Never uses real
 * Microsoft credentials or the development database.
 */
const outbox = fileURLToPath(new URL("../../.outbox/e2e", import.meta.url));
const env = testEnv({ MAIL_OUTBOX_DIR: outbox });

migrateTestDatabase();
const prisma = testPrisma();
await rm(outbox, { recursive: true, force: true });
await resetDatabase(prisma);
await seedAdmins(
  prisma,
  ["ravi.m@aeternatechlabs.com", "arun.s@aeternatechlabs.com"],
  env.ALLOWED_EMAIL_DOMAIN,
);

await seedDefaultTags(prisma);

const logger = createLogger("warn");
const services = createServices(prisma);
// Jobs run in this process right after the request, so a signed form shows up at once.
const queue = createInlineQueue(() => jobHandlers(services), logger);
const events = createEventHub(env.DATABASE_URL, logger);

await startMockIdp({ port: 4455, clientId: env.MS_CLIENT_ID, tenantId: env.MS_TENANT_ID });
const app = createApp({
  env,
  prisma,
  logger,
  mailer: createOutboxMailer(outbox, env.MAIL_SENDER),
  queue,
  services,
  events,
  rateLimits: { authPerMinute: 10_000, apiPerMinute: 10_000, webhookPerMinute: 10_000 },
});
app.listen(env.PORT, () => {
  console.log(`e2e api on :${env.PORT}, mock identity provider on :4455`);
});
