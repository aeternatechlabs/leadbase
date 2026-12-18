import { randomUUID } from "node:crypto";
import type { PgBoss } from "pg-boss";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import {
  createPgBossQueue,
  DUE_SWEEP_CRON,
  jobNames,
  startPgBoss,
  startWorkers,
} from "../src/lib/queue.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { createServices, jobHandlers } from "../src/services.js";
import {
  SIGNATURE_HEADER,
  signWebsiteForm,
  TIMESTAMP_HEADER,
} from "../src/webhooks/website-form.js";
import {
  memoryMailer,
  resetDatabase,
  silentLogger,
  TEST_FORM_SECRET,
  testEnv,
  testPrisma,
} from "./helpers.js";

// The production job path (MASTER-PLAN §2, §4.1): the API only queues a job in pg-boss; a
// separate pg-boss instance, as in the leadbase-worker process, picks it up and runs it.

const env = testEnv();
const prisma = testPrisma();
const services = createServices(prisma);
let apiBoss: PgBoss;
let workerBoss: PgBoss | undefined;

const wording = {
  version: "2026-11-28",
  notice:
    "Aeterna Tech Labs will contact you about this enquiry by the method you choose. Calls may come from our team or our automated assistant and may be recorded. You can ask us to stop at any time.",
  replyLabel: "Phone call",
  updatesLabel: "Also send me occasional updates from Aeterna Tech Labs by email.",
};

async function waitFor<T>(read: () => Promise<T>, done: (v: T) => boolean, ms = 15_000) {
  const until = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (done(value)) return value;
    if (Date.now() > until) throw new Error(`timed out; last value ${JSON.stringify(value)}`);
    await new Promise((r) => setTimeout(r, 250));
  }
}

async function startWorker() {
  workerBoss = await startPgBoss(env.DATABASE_URL, silentLogger, { schedule: true });
  await startWorkers(workerBoss, jobHandlers(services), silentLogger, {
    pollingIntervalSeconds: 0.5,
  });
}

beforeAll(async () => {
  apiBoss = await startPgBoss(env.DATABASE_URL, silentLogger);
});

afterAll(async () => {
  await workerBoss?.stop({ graceful: false });
  await apiBoss.stop({ graceful: false });
  await prisma.$disconnect();
});

beforeEach(async () => {
  await workerBoss?.stop({ graceful: false });
  workerBoss = undefined;
  await resetDatabase(prisma);
  for (const name of Object.values(jobNames)) await apiBoss.deleteAllJobs(name);
  await seedAdmins(prisma, ["ravi.m@aeternatechlabs.com"], env.ALLOWED_EMAIL_DOMAIN);
  await prisma.user.updateMany({ data: { onDuty: true } });
});

describe("jobs run through pg-boss in the worker, not the API", () => {
  it("a signed website enquiry is queued by the API and processed by the worker", async () => {
    const app = createApp({
      env,
      prisma,
      logger: silentLogger,
      mailer: memoryMailer(),
      services,
      queue: createPgBossQueue(apiBoss),
      rateLimits: { authPerMinute: 10_000, apiPerMinute: 10_000, webhookPerMinute: 10_000 },
    });
    const body = JSON.stringify({
      submissionId: randomUUID(),
      submittedAt: new Date().toISOString(),
      name: "Worker Test",
      email: "worker.test@example.com",
      phone: "+91 98861 09955",
      services: ["crm-solutions"],
      reply: "phone",
      updates: false,
      wording,
    });
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await request(app)
      .post("/webhooks/website-form")
      .set("content-type", "application/json")
      .set(TIMESTAMP_HEADER, ts)
      .set(SIGNATURE_HEADER, signWebsiteForm(TEST_FORM_SECRET, ts, body))
      .send(body);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("accepted");

    // The API stored the event and queued a job, but did no processing itself.
    const event = await prisma.webhookEvent.findFirstOrThrow();
    expect(event.status).toBe("received");
    const queued = await apiBoss.findJobs(jobNames.websiteForm);
    expect(queued).toHaveLength(1);
    expect(queued[0]?.data).toEqual({ eventId: event.id });
    expect(await prisma.lead.count()).toBe(0);

    await startWorker();
    const lead = await waitFor(
      () => prisma.lead.findFirst({ include: { contact: true } }),
      (l) => l !== null,
    );
    expect(lead?.contact.name).toBe("Worker Test");
    expect((await prisma.webhookEvent.findUniqueOrThrow({ where: { id: event.id } })).status).toBe(
      "processed",
    );
    expect(await prisma.consent.count({ where: { channel: { in: ["call", "ai_call"] } } })).toBe(2);
    await waitFor(
      () => apiBoss.findJobs(jobNames.websiteForm),
      (jobs) => jobs.every((j) => j.state === "completed"),
    );
  });

  it("queues the WhatsApp follow-up 24 hours ahead, with retries and a dead-letter job", async () => {
    const queue = createPgBossQueue(apiBoss);
    const at = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await queue.send(
      jobNames.whatsappFollowUp,
      { leadId: "lead-1", kind: "follow_up" },
      { startAfter: at, deadLetter: jobNames.whatsappAutoFailed },
    );
    const [job] = await apiBoss.findJobs(jobNames.whatsappFollowUp);
    expect(job?.data).toEqual({ leadId: "lead-1", kind: "follow_up" });
    expect(job?.state).toBe("created");
    expect(Math.abs((job?.startAfter.getTime() ?? 0) - at.getTime())).toBeLessThan(1000);
    expect(job?.retryLimit).toBe(5);
    expect((job as { deadLetter?: string } | undefined)?.deadLetter).toBe(
      jobNames.whatsappAutoFailed,
    );
  });

  it("schedules the due sweep every minute and its job sends the 15-minute notice once", async () => {
    const user = await prisma.user.findFirstOrThrow();
    const contact = await prisma.contact.create({ data: { name: "Asha", source: "manual" } });
    const task = await prisma.task.create({
      data: {
        type: "callback",
        title: "Call Asha back",
        dueAt: new Date(Date.now() + 10 * 60_000),
        assigneeId: user.id,
        contactId: contact.id,
      },
    });
    await prisma.task.create({
      data: {
        type: "follow_up",
        title: "Later",
        dueAt: new Date(Date.now() + 2 * 60 * 60_000),
        assigneeId: user.id,
        contactId: contact.id,
      },
    });

    await startWorker();
    const schedules = await apiBoss.getSchedules(jobNames.notifyDueTasks);
    expect(schedules.map((s) => s.cron)).toEqual([DUE_SWEEP_CRON]);

    // Run the scheduled job now instead of waiting for the next minute.
    await createPgBossQueue(apiBoss).send(jobNames.notifyDueTasks, {});
    const notices = await waitFor(
      () => prisma.notification.findMany({ where: { kind: "task_due" } }),
      (n) => n.length > 0,
    );
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ userId: user.id, title: "Callback due: Call Asha back" });
    expect(
      (await prisma.task.findUniqueOrThrow({ where: { id: task.id } })).dueNotifiedAt,
    ).not.toBeNull();

    // A second run finds nothing new: each task is notified once.
    await createPgBossQueue(apiBoss).send(jobNames.notifyDueTasks, {});
    await waitFor(
      () => apiBoss.findJobs(jobNames.notifyDueTasks),
      (jobs) => jobs.length >= 2 && jobs.every((j) => j.state === "completed"),
    );
    expect(await prisma.notification.count({ where: { kind: "task_due" } })).toBe(1);
  });
});
