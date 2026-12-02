import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  createPrismaClient,
  seedBusinessLines,
  seedSystemRoles,
  type PrismaClient,
} from "@leadbase/db";
import type { Env } from "../src/config/env.js";
import { loadEnv } from "../src/config/env.js";
import { createLogger } from "../src/lib/logger.js";
import type { MailMessage, Mailer } from "../src/lib/mailer.js";
import type { JobQueue } from "../src/lib/queue.js";

const envFile = fileURLToPath(new URL("../.env", import.meta.url));
if (!process.env.DATABASE_URL_TEST && existsSync(envFile)) process.loadEnvFile(envFile);

/** Test-only website form secret. Real secrets never appear in tests. */
export const TEST_FORM_SECRET = "test-website-form-secret-0123456789abcdef";

/** Test env: test database, mock identity provider, no real secrets needed. */
export function testEnv(overrides: Partial<Record<string, string>> = {}): Env {
  const url = process.env.DATABASE_URL_TEST;
  if (!url) throw new Error("DATABASE_URL_TEST is not set");
  return loadEnv({
    NODE_ENV: "test",
    APP_URL: "http://localhost:3000",
    API_URL: "http://localhost:4000",
    DATABASE_URL: url,
    BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-0123456789",
    MS_TENANT_ID: "11111111-1111-4111-8111-111111111111",
    MS_CLIENT_ID: "22222222-2222-4222-8222-222222222222",
    MS_CLIENT_SECRET: "test-client-secret",
    MS_AUTHORITY: "http://127.0.0.1:4455",
    MAIL_SENDER: "no-reply@aeternatechlabs.com",
    MAIL_TRANSPORT: "outbox",
    ALLOWED_EMAIL_DOMAIN: "aeternatechlabs.com",
    LOG_LEVEL: "silent",
    WEBSITE_FORM_SECRET: TEST_FORM_SECRET,
    ...overrides,
  });
}

let prisma: PrismaClient | undefined;

export function testPrisma(): PrismaClient {
  prisma ??= createPrismaClient(testEnv().DATABASE_URL);
  return prisma;
}

export const silentLogger = createLogger("silent");

/** Truncates every table except migrations, then re-seeds the system roles. */
export async function resetDatabase(db: PrismaClient = testPrisma()): Promise<void> {
  const rows = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  if (rows.length) {
    const list = rows.map((r) => `"${r.tablename}"`).join(", ");
    await db.$executeRawUnsafe(`TRUNCATE ${list} RESTART IDENTITY CASCADE`);
  }
  await seedSystemRoles(db);
  await seedBusinessLines(db);
}

/** Captures sent email in memory. */
export function memoryMailer(): Mailer & { sent: MailMessage[] } {
  const sent: MailMessage[] = [];
  return {
    sent,
    send(message) {
      sent.push(message);
      return Promise.resolve();
    },
  };
}

/** A queue that drops jobs, for tests that never send one. */
export const nullQueue: JobQueue = { send: () => Promise.resolve() };
