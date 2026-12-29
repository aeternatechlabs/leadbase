import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { enqueueMissedSchedules, type JobName } from "../src/lib/queue.js";
import { noIntegrations } from "../src/integrations/index.js";
import { createMemoryStore } from "../src/integrations/r2.js";
import { createOperationsService } from "../src/modules/operations/service.js";
import { defaultSourcing } from "../src/modules/settings/schema.js";
import { createServices } from "../src/services.js";
import { memoryMailer, nullQueue, resetDatabase, silentLogger, testPrisma } from "./helpers.js";

const prisma = testPrisma();

async function user(email: string) {
  const role = await prisma.role.findUniqueOrThrow({ where: { name: "Admin" } });
  return prisma.user.create({
    data: { name: email.split("@")[0] ?? email, email, roleId: role.id, status: "active" },
  });
}

beforeEach(async () => resetDatabase(prisma));
afterAll(async () => prisma.$disconnect());

describe("O4 durable operational jobs", () => {
  it("alerts independently for Apify plan credits and the CRM budget, once per threshold and cycle", async () => {
    await user("admin@aeternatechlabs.com");
    await prisma.setting.create({
      data: { key: "sourcing", value: { ...defaultSourcing, monthlyBudgetUsd: 100 } },
    });
    const day = "2026-12-29";
    const ledger = await prisma.budgetLedger.create({
      data: { provider: "apify", day, amount: 79_000_000n },
    });
    const mailer = memoryMailer();
    let providerUsedUsd = 3.99;
    let providerUnavailable = false;
    let cycleStart = "2026-12-13T00:00:00Z";
    let cycleEnd = "2027-01-13T00:00:00Z";
    const unexpectedProviderCall = () =>
      Promise.reject(new Error("Budget monitoring must not start or fetch a sourcing run"));
    const services = createServices(prisma, {
      mailer,
      integrations: {
        ...noIntegrations(),
        apify: {
          startRun: unexpectedProviderCall,
          getRun: unexpectedProviderCall,
          datasetItems: unexpectedProviderCall,
          me: () =>
            Promise.resolve({
              username: "fixture",
              plan: "FREE",
              accountId: "apify-account",
              monthlyUsageCreditsUsd: 5,
            }),
          limits: () =>
            providerUnavailable
              ? Promise.reject(new Error("Apify temporarily unavailable"))
              : Promise.resolve({ cycleStart, cycleEnd, usedUsd: providerUsedUsd, maxUsd: 10 }),
        },
      },
    });
    const hour = (value: string) => services.operations.budgets(new Date(`${day}T${value}:00:00Z`));
    const subjects = () => mailer.sent.map((message) => message.subject);

    await hour("01");
    expect(subjects()).toEqual([]);
    providerUsedUsd = 4;
    await hour("02");
    expect(subjects()).toEqual(["Apify plan credits reached 80%"]);

    providerUnavailable = true;
    await prisma.budgetLedger.update({ where: { id: ledger.id }, data: { amount: 80_000_000n } });
    await hour("03");
    expect(subjects().at(-1)).toBe("Human sourcing reached 80%");

    providerUnavailable = false;
    providerUsedUsd = 5;
    await hour("04");
    expect(subjects().at(-1)).toBe("Apify plan credits reached 100%");

    await prisma.budgetLedger.update({ where: { id: ledger.id }, data: { amount: 100_000_000n } });
    await hour("05");
    await hour("06");
    expect(subjects()).toEqual([
      "Apify plan credits reached 80%",
      "Human sourcing reached 80%",
      "Apify plan credits reached 100%",
      "Human sourcing reached 100%",
    ]);
    const notifications = await prisma.notification.findMany({ select: { title: true } });
    expect(notifications.map(({ title }) => title).sort()).toEqual(
      [
        "Apify plan credits reached 80%",
        "Apify plan credits reached 100%",
        "Apify: 80% of the monthly budget used",
        "Apify: monthly budget used up",
      ].sort(),
    );

    cycleStart = "2027-01-13T00:00:00Z";
    cycleEnd = "2027-02-13T00:00:00Z";
    providerUsedUsd = 4;
    await services.operations.budgets(new Date("2027-01-13T01:00:00Z"));
    expect(subjects()).toHaveLength(5);
    expect(subjects().at(-1)).toBe("Apify plan credits reached 80%");
  });

  it("retries failed admin mail without duplicating the in-app alert", async () => {
    const admin = await user("admin@aeternatechlabs.com");
    const mailer = memoryMailer();
    let attempts = 0;
    const services = createServices(prisma, {
      logger: silentLogger,
      queue: () => nullQueue,
      mailer: {
        async send(message) {
          if (++attempts === 1) throw new Error("Temporary transport failure");
          await mailer.send(message);
        },
      },
    });
    const alert = () => services.operations.alertAdmins("retry-test", "Test alert", "<test>");
    await expect(alert()).rejects.toThrow("Temporary transport failure");
    await alert();
    await alert();
    expect(await prisma.notification.count({ where: { userId: admin.id } })).toBe(1);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]?.html).toContain("&lt;test&gt;");
  });

  it("redrives stored website submissions that were never queued", async () => {
    const event = await prisma.webhookEvent.create({
      data: { provider: "website-form", eventKey: "missed-website", payload: {} },
    });
    const jobs: unknown[] = [];
    const services = createServices(prisma, {
      logger: silentLogger,
      queue: () => ({
        send: (name, data) => {
          jobs.push({ name, data });
          return Promise.resolve();
        },
      }),
    });
    const now = new Date();
    await services.operations.redrive(now);
    await services.operations.redrive(now);
    expect(jobs).toEqual([{ name: "website-form.process", data: { eventId: event.id } }]);
  });

  it("runs daily mail once per slot across recreated services", async () => {
    await user("admin@aeternatechlabs.com");
    const mailer = memoryMailer();
    const at = new Date("2026-12-27T03:30:00.000Z");
    const first = createServices(prisma, { mailer, logger: silentLogger, queue: () => nullQueue });
    await first.operations.dailySummary(at);
    const second = createServices(prisma, { mailer, logger: silentLogger, queue: () => nullQueue });
    await second.operations.dailySummary(at);
    expect(mailer.sent).toHaveLength(1);
    expect(await prisma.scheduledJobRun.count({ where: { job: "operations.daily-summary" } })).toBe(
      1,
    );
  });

  it("resumes per-assignee overdue digest after a partial failure without resending", async () => {
    const first = await user("first@aeternatechlabs.com");
    const second = await user("second@aeternatechlabs.com");
    await prisma.task.createMany({
      data: [first, second].map((assignee, index) => ({
        type: "follow_up",
        title: `Reply ${index}`,
        dueAt: new Date("2026-12-26T03:30:00.000Z"),
        assigneeId: assignee.id,
        priority: "high",
        source: "website_enquiry",
      })),
    });
    const calls: string[] = [];
    let failSecond = true;
    const mailer = {
      send(message: { to: string[] }) {
        calls.push(message.to[0] ?? "");
        if (calls.length === 2 && failSecond) {
          failSecond = false;
          return Promise.reject(new Error("mail unavailable"));
        }
        return Promise.resolve();
      },
    };
    const at = new Date("2026-12-27T03:30:00.000Z");
    await expect(
      createServices(prisma, {
        mailer,
        logger: silentLogger,
        queue: () => nullQueue,
      }).operations.overdueDigest(at),
    ).rejects.toThrow("mail unavailable");
    await createServices(prisma, {
      mailer,
      logger: silentLogger,
      queue: () => nullQueue,
    }).operations.overdueDigest(new Date(at.getTime() + 60_000));
    expect(calls).toHaveLength(3);
    expect(calls.filter((email) => email === calls[0])).toHaveLength(1);
    expect(
      await prisma.systemMailDelivery.count({
        where: { kind: "overdue-digest", sentAt: { not: null } },
      }),
    ).toBe(2);
  });

  it("documents Graph's post-accept boundary as one possible duplicate", async () => {
    await user("boundary@aeternatechlabs.com");
    const sent: string[] = [];
    let loseAcknowledgement = true;
    const mailer = {
      send(message: { subject: string }) {
        sent.push(message.subject);
        if (loseAcknowledgement) {
          loseAcknowledgement = false;
          return Promise.reject(new Error("process stopped after Graph accepted"));
        }
        return Promise.resolve();
      },
    };
    const at = new Date("2026-12-27T03:30:00.000Z");
    await expect(
      createServices(prisma, {
        mailer,
        logger: silentLogger,
        queue: () => nullQueue,
      }).operations.dailySummary(at),
    ).rejects.toThrow("after Graph accepted");
    await createServices(prisma, {
      mailer,
      logger: silentLogger,
      queue: () => nullQueue,
    }).operations.dailySummary(at);
    expect(sent).toHaveLength(2);
    expect(
      await prisma.systemMailDelivery.count({
        where: { kind: "daily-summary", sentAt: { not: null } },
      }),
    ).toBe(1);
  });

  it("queues each missed operational schedule once after its IST time", async () => {
    const names: JobName[] = [];
    await enqueueMissedSchedules(
      {
        send(name) {
          names.push(name);
          return Promise.resolve();
        },
      },
      new Date("2026-12-27T04:00:00.000Z"),
    );
    expect(names).toEqual(
      expect.arrayContaining([
        "webhooks.redrive",
        "integrations.health",
        "budgets.check",
        "meta.templates-sync",
        "backups.verify",
        "operations.daily-summary",
        "recordings.retention",
      ]),
    );
  });

  it("persists malformed health and alerts once for a stale production backup", async () => {
    await user("ops@aeternatechlabs.com");
    const mailer = memoryMailer();
    const store = createMemoryStore("backups");
    const operations = createOperationsService(prisma, {
      mailer,
      queue: () => nullQueue,
      store: createMemoryStore(),
      backupStore: store,
      backupRequired: true,
      syncTemplates: () => Promise.resolve(),
      budgetToday: () => Promise.resolve({}),
      budgetCheck: () => Promise.resolve(),
      healthChecks: [
        {
          provider: "sarvam",
          configured: true,
          check: () => Promise.resolve({ campaigns: "bad" }),
        },
      ],
    });
    const now = new Date("2026-12-27T03:30:00.000Z");
    await operations.health(now);
    await operations.backups(now);
    expect(
      await prisma.integrationState.findUniqueOrThrow({ where: { provider: "sarvam" } }),
    ).toMatchObject({ status: "failed" });
    expect(
      await prisma.integrationState.findUniqueOrThrow({ where: { provider: "backups" } }),
    ).toMatchObject({ status: "failed" });
    expect(await prisma.systemAlert.count()).toBe(2);
    expect(mailer.sent).toHaveLength(2);
  });

  it("persists unconfigured provider and backup health without sending alerts in tests", async () => {
    const mailer = memoryMailer();
    const services = createServices(prisma, {
      mailer,
      logger: silentLogger,
      queue: () => nullQueue,
    });
    await services.operations.health(new Date("2026-12-27T03:30:00.000Z"));
    await services.operations.backups(new Date("2026-12-27T02:30:00.000Z"));
    expect(
      await prisma.integrationState.count({ where: { status: "not_configured" } }),
    ).toBeGreaterThanOrEqual(4);
    expect(mailer.sent).toHaveLength(0);
  });
});
