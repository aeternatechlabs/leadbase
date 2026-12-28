/* eslint-disable no-console -- startup output for the Playwright web server */
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createApp } from "../src/http/app.js";
import { createEventHub } from "../src/lib/events.js";
import { createLogger } from "../src/lib/logger.js";
import { createInlineQueue } from "../src/lib/queue.js";
import { seedDefaultTags } from "../src/modules/views/service.js";
import { seedCallTypes } from "../src/modules/dialer/call-types.js";
import { apifyWebhookUrl, createServices, jobHandlers } from "../src/services.js";
import { createOutboxMailer } from "../src/lib/mailer.js";
import { createKnowledgeService } from "../src/modules/knowledge/service.js";
import { knowledgeV1 } from "../src/modules/knowledge/seed-data.js";
import { defaultHours, settingKeys } from "../src/modules/settings/schema.js";
import { createTemplateService } from "../src/modules/templates/service.js";
import { approvedTemplates } from "../src/modules/templates/seed-data.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { fakeIntegrations } from "./fake-integrations.js";
import migrateTestDatabase from "./global-setup.js";
import { resetDatabase, testEnv, testPrisma } from "./helpers.js";
import { startMockIdp } from "./mock-idp.js";

/**
 * API for Playwright: the test database (DATABASE_URL_TEST, wiped on start), the mock
 * Microsoft identity provider on :4456 and email written to .outbox/e2e. Never uses real
 * Microsoft credentials or the development database.
 */
const outbox = fileURLToPath(
  new URL(process.env.LB_ISOLATED ? "../../.outbox/unified" : "../../.outbox/e2e", import.meta.url),
);
// Test-only Meta secrets: the Playwright specs sign webhooks with them. Real keys are never used.
const E2E_META_APP_SECRET = "e2e-meta-app-secret-0123456789";
const env = testEnv({
  ...(process.env.LB_ISOLATED
    ? { PORT: "4308", APP_URL: "http://localhost:3308", API_URL: "http://localhost:4308" }
    : {}),
  MS_AUTHORITY: "http://127.0.0.1:4456",
  MAIL_OUTBOX_DIR: outbox,
  META_APP_SECRET: E2E_META_APP_SECRET,
  META_VERIFY_TOKEN: "e2e-meta-verify-token-0123456789abcdef",
  META_PHONE_NUMBER_ID: "1",
  META_WABA_ID: "2",
  // Test-only Sarvam hook token and signing secret, used by tests/e2e/ai-calls.spec.ts.
  SARVAM_WEBHOOK_TOKEN: "e2e-sarvam-webhook-token-0123456789abcdef",
  SARVAM_WEBHOOK_SECRET: "whsec_e2e_sarvam_signing_secret_0123",
  // Test-only Vobiz signing token and public base, used by tests/e2e/dialer.spec.ts.
  VOBIZ_AUTH_TOKEN: "e2e-vobiz-auth-token-0123456789abcdef",
  WEBHOOK_BASE_URL: "https://dev-api.e2e.example",
  // Test-only Apify webhook secret, used by tests/e2e/sourcing.spec.ts.
  APIFY_WEBHOOK_SECRET: "e2e-apify-webhook-secret-0123456789abcdef",
});

migrateTestDatabase();
const prisma = testPrisma();
await rm(outbox, { recursive: true, force: true });
await resetDatabase(prisma);
await prisma.setting.create({
  data: {
    key: "sourcing.v2.rights",
    value: {
      approval: "Synthetic browser fixtures only",
      maps: true,
      rateDate: new Date().toISOString().slice(0, 10),
      retentionDays: 30,
      network: true,
      networkBudgetMicro: 100000,
    },
  },
});
await seedAdmins(
  prisma,
  ["ravi.m@aeternatechlabs.com", "arun.s@aeternatechlabs.com"],
  env.ALLOWED_EMAIL_DOMAIN,
);

// Automatic prospect distribution only runs on outbound working days. Every day counts here, so
// the sourcing specs give the same result on a Sunday as on a Monday.
await prisma.setting.upsert({
  where: { key: settingKeys.hours },
  create: {
    key: settingKeys.hours,
    value: { ...defaultHours, outbound: { ...defaultHours.outbound, days: [0, 1, 2, 3, 4, 5, 6] } },
  },
  update: {},
});

await prisma.team.create({ data: { name: "Partner CRM team" } });
await seedDefaultTags(prisma);
await seedCallTypes(prisma);
// One scraped prospect, as Phase 8's Apify import will create them, so the dialer spec can show
// that a cold lead is blocked with its reason (§3.1). No API creates Apify contacts before Phase 8.
const owner = await prisma.user.findUniqueOrThrow({
  where: { email: "ravi.m@aeternatechlabs.com" },
});
await prisma.salesRoutingRule.update({
  where: { businessLineId: "bl_tech_services" },
  data: { mode: "round_robin", userIds: [owner.id] },
});
await prisma.contact.create({
  data: {
    name: "Scraped Prospect Co",
    source: "apify",
    ownerId: owner.id,
    phones: { create: { e164: "+919800000001", primary: true } },
    leads: { create: { source: "apify", ownerId: owner.id, serviceInterest: [] } },
  },
});
await createKnowledgeService(prisma).seedIfEmpty(knowledgeV1);
await createTemplateService(prisma, { meta: null }).seed(approvedTemplates);

const logger = createLogger("warn");
// Meta and Gemini are offline fakes, so the specs never send real messages or spend money.
const services = createServices(prisma, {
  queue: () => queue,
  integrations: fakeIntegrations(),
  logger,
  webhookBaseUrl: env.WEBHOOK_BASE_URL,
  apifyWebhookUrl: apifyWebhookUrl(env.WEBHOOK_BASE_URL, env.APIFY_WEBHOOK_SECRET),
});
// Jobs run in this process right after the request, so a signed form shows up at once.
const queue = createInlineQueue(() => jobHandlers(services), logger);
const events = createEventHub(env.DATABASE_URL, logger);

const idp = await startMockIdp({
  port: 4456,
  clientId: env.MS_CLIENT_ID,
  tenantId: env.MS_TENANT_ID,
});
const app = createApp({
  env,
  prisma,
  logger,
  guestDirectory: {
    invite: (email, returnUrl) => Promise.resolve(idp.provisionGuest(email, returnUrl)),
  },
  mailer: createOutboxMailer(outbox, env.MAIL_SENDER),
  queue,
  services,
  events,
  rateLimits: { authPerMinute: 10_000, apiPerMinute: 10_000, webhookPerMinute: 10_000 },
});
app.listen(env.PORT, () => {
  console.log(`e2e api on :${env.PORT}, mock identity provider on :4456`);
});
