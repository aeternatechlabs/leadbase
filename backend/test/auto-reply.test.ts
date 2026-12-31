import { createHmac, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/http/app.js";
import type { AiModel } from "../src/integrations/gemini.js";
import type { Integrations } from "../src/integrations/index.js";
import { MetaApiError, type MetaClient, type MetaWebhook } from "../src/integrations/meta.js";
import { createMemoryStore } from "../src/integrations/r2.js";
import { createInlineQueue, jobNames } from "../src/lib/queue.js";
import { createAuth } from "../src/modules/auth/auth.js";
import * as activity from "../src/modules/activity/service.js";
import { knowledgeV1 } from "../src/modules/knowledge/seed-data.js";
import { approvedTemplates } from "../src/modules/templates/seed-data.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { FOLLOW_UP_DELAY_MS } from "../src/modules/whatsapp/rules.js";
import { createServices, jobHandlers } from "../src/services.js";
import { META_SIGNATURE_HEADER } from "../src/webhooks/meta.js";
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

// The website reply flow (MASTER-PLAN §11.1 steps 6–10; follow-up after 24 hours, owner decision
// 18 Dec 2026): the automatic first WhatsApp reply, the one follow-up, and the owner's fallback
// tasks. Meta and Gemini are fakes and time is controlled; nothing leaves the machine.

const APP_SECRET = "test-meta-app-secret-0123456789";
const env = testEnv({
  META_APP_SECRET: APP_SECRET,
  META_VERIFY_TOKEN: "test-meta-verify-token-0123456789abcdef",
  META_PHONE_NUMBER_ID: "1",
  META_WABA_ID: "2",
});
const prisma = testPrisma();
const mailer = memoryMailer();
const auth = createAuth({ env, prisma, logger: silentLogger, mailer });

type Sent = {
  to: string;
  kind: "text" | "template";
  body?: string;
  template?: string;
  params?: Record<string, string>;
};
const sent: Sent[] = [];
let wamid = 0;
/** Fails the next N sends the way Meta does when it is briefly down. */
let failNext = 0;
const fakeMeta: MetaClient = {
  sendText(to, body) {
    if (failNext > 0) {
      failNext--;
      return Promise.reject(new MetaApiError(503, 131000, "Service temporarily unavailable"));
    }
    sent.push({ to, kind: "text", body });
    return Promise.resolve({ waMessageId: `wamid.out.${++wamid}` });
  },
  sendTemplate(to, t) {
    if (failNext > 0) {
      failNext--;
      return Promise.reject(new MetaApiError(503, 131000, "Service temporarily unavailable"));
    }
    sent.push({
      to,
      kind: "template",
      template: `${t.name}:${t.language}`,
      params: Object.fromEntries(t.params.map((p) => [p.name, p.value])),
    });
    return Promise.resolve({ waMessageId: `wamid.out.${++wamid}` });
  },
  markRead: () => Promise.resolve(),
  downloadMedia: () => Promise.resolve({ bytes: Buffer.from(""), mime: "image/jpeg" }),
  createTemplate: () => Promise.resolve({ id: "tpl-1", status: "PENDING", category: "UTILITY" }),
  listTemplates: () => Promise.resolve([]),
  health: () =>
    Promise.resolve({ phone: "+1 555", name: "Test", qualityRating: null, messagingLimit: null }),
};

let aiCalls = 0;
const fakeAi: AiModel = {
  model: "gemini-test",
  generate() {
    aiCalls++;
    return Promise.resolve({
      reply: {
        reply:
          "Hello! I'm the Aeterna Tech Labs automated assistant. How can we help with your CRM?",
        language: "en",
        intent: "service_info",
        confidence: 0.95,
        handoff: false,
        handoffReason: null,
      },
      usage: { inputTokens: 100, outputTokens: 20, cachedTokens: 0 },
      model: "gemini-test",
    });
  },
};

const integrations: Integrations = {
  meta: fakeMeta,
  ai: fakeAi,
  sarvam: null,
  vobiz: null,
  tts: null,
  apify: null,
  store: createMemoryStore("leadbase-files"),
  configured: { meta: true, gemini: true, sarvam: false, r2: true, vobiz: false },
};
const services = createServices(prisma, {
  integrations,
  mailer,
  logger: silentLogger,
  queue: () => queue,
});
const queue = createInlineQueue(() => jobHandlers(services), silentLogger);
const handlers = jobHandlers(services);
const app = createApp({
  env,
  prisma,
  logger: silentLogger,
  mailer,
  auth,
  queue,
  services,
  rateLimits: { authPerMinute: 10_000, apiPerMinute: 10_000, webhookPerMinute: 10_000 },
});

const PHONE = "+91 96762 23939";
const E164 = "+919676223939";
const WA_FROM = "919676223939";
const wording = {
  version: "2026-12-17-v3",
  notice:
    "Aeterna Tech Labs will use your chosen method to reply and follow up about this enquiry. Calls may come from our team or our automated assistant and may be recorded. You can ask us to stop at any time.",
  replyLabel: "WhatsApp",
  updatesLabel:
    "Yes, I’d like to receive occasional marketing emails about Aeterna Tech Labs services. I can unsubscribe at any time.",
};

function form(over: Record<string, unknown> = {}) {
  return {
    submissionId: randomUUID(),
    submittedAt: new Date().toISOString(),
    name: "  Priya\n\tShah ",
    email: "priya@example.com",
    phone: PHONE,
    services: ["crm-solutions"],
    message: "We need a CRM.",
    reply: "whatsapp",
    updates: false,
    wording,
    ...over,
  };
}

/** Posts a form as the website's server does, then runs the queued jobs. */
async function submit(body: object) {
  const raw = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await request(app)
    .post("/webhooks/website-form")
    .set("content-type", "application/json")
    .set(TIMESTAMP_HEADER, ts)
    .set(SIGNATURE_HEADER, signWebsiteForm(TEST_FORM_SECRET, ts, raw))
    .send(raw);
  await queue.drain();
  return res;
}

async function deliver(body: MetaWebhook) {
  const raw = JSON.stringify(body);
  const sig = `sha256=${createHmac("sha256", APP_SECRET).update(raw).digest("hex")}`;
  const res = await request(app)
    .post("/webhooks/meta")
    .set("content-type", "application/json")
    .set(META_SIGNATURE_HEADER, sig)
    .send(raw);
  await queue.drain();
  return res;
}

function inbound(text: string): MetaWebhook {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "2",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: "1", display_phone_number: "15551694573" },
              contacts: [{ wa_id: WA_FROM, profile: { name: "Priya" } }],
              messages: [
                {
                  from: WA_FROM,
                  id: `wamid.in.${randomUUID()}`,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function failedStatus(waMessageId: string, code: number): MetaWebhook {
  return {
    object: "whatsapp_business_account",
    entry: [
      {
        id: "2",
        changes: [
          {
            field: "messages",
            value: {
              metadata: { phone_number_id: "1", display_phone_number: "15551694573" },
              statuses: [
                {
                  id: waMessageId,
                  status: "failed",
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  recipient_id: WA_FROM,
                  errors: [{ code, title: "Message undeliverable" }],
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

async function approve(name: string) {
  await prisma.template.update({
    where: { name_language: { name, language: "en" } },
    data: { status: "APPROVED" },
  });
}

const lead = () => prisma.lead.findFirstOrThrow({ orderBy: { createdAt: "desc" } });
const tasks = () => prisma.task.findMany({ orderBy: { createdAt: "asc" } });
const outbound = () =>
  prisma.message.findMany({ where: { direction: "out" }, orderBy: { createdAt: "asc" } });

/** Moves the first reply back in time, as if it went out `ms` ago. */
async function ageFirstReply(ms: number) {
  const at = new Date(Date.now() - ms);
  await prisma.whatsappAutoSend.updateMany({
    where: { kind: "first_reply" },
    data: { sentAt: at },
  });
  await prisma.whatsappEnquiryAttempt.updateMany({
    where: { kind: "first_reply" },
    data: { sentAt: at },
  });
  await prisma.message.updateMany({ where: { direction: "out" }, data: { createdAt: at } });
}

let adminId: string;

beforeEach(async () => {
  await resetDatabase(prisma);
  services.knowledge.clearCache();
  await services.knowledge.seedIfEmpty(knowledgeV1);
  await services.templates.seed(approvedTemplates);
  await approve("enquiry_whatsapp_reply");
  await approve("enquiry_follow_up");
  sent.length = 0;
  queue.scheduled.length = 0;
  failNext = 0;
  aiCalls = 0;
  await seedAdmins(prisma, ["arun.s@aeternatechlabs.com"], env.ALLOWED_EMAIL_DOMAIN);
  await prisma.user.updateMany({ data: { onDuty: true } });
  adminId = (await prisma.user.findFirstOrThrow()).id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("automatic first reply (§11.1 step 6)", () => {
  it("uses the website enquiry phone even when its conversation has a scoped ID", async () => {
    const scopedId = "IN.13491208655302741918";
    const contact = await prisma.contact.create({
      data: { name: "Priya", source: "manual", phones: { create: { e164: E164 } } },
    });
    await prisma.conversation.create({
      data: { contactId: contact.id, e164: E164, whatsappUserId: scopedId },
    });
    expect((await submit(form())).body.status).toBe("accepted");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: E164, kind: "template" });
  });

  it("sends one template with clean variables, as system, and keeps the conversation with the AI", async () => {
    expect((await submit(form())).body.status).toBe("accepted");
    expect(sent).toEqual([
      {
        to: E164,
        kind: "template",
        template: "enquiry_whatsapp_reply:en",
        params: { customer_name: "Priya", service: "CRM Solutions" },
      },
    ]);
    const [msg] = await outbound();
    expect(msg).toMatchObject({
      sentBy: "system",
      templateName: "enquiry_whatsapp_reply",
      status: "sent",
    });
    expect(msg?.body).toContain("Hi Priya, thank you for your enquiry about CRM Solutions");
    const c = await prisma.conversation.findUniqueOrThrow({ where: { e164: E164 } });
    expect(c.status).toBe("ai");
    expect(c.assigneeId).toBeNull();
    // The follow-up waits 24 hours after the first reply.
    expect(queue.scheduled).toHaveLength(1);
    const job = queue.scheduled[0];
    expect(job?.name).toBe(jobNames.whatsappFlowFollowUp);
    expect(job?.opts.startAfter?.getTime()).toBe(
      (msg?.createdAt.getTime() ?? 0) + FOLLOW_UP_DELAY_MS,
    );
    expect(await tasks()).toHaveLength(0);

    // The customer's reply gets the AI's answer straight away.
    await deliver(inbound("Hi, what does a CRM cost to start?"));
    expect(aiCalls).toBe(1);
    const last = (await outbound()).at(-1);
    expect(last?.sentBy).toBe("ai");
  });

  it("says 'your project' for several services or Not sure yet", async () => {
    await submit(form({ services: ["crm-solutions", "e-commerce"] }));
    expect(sent[0]?.params?.service).toBe("your project");
  });

  it.each(["email", "phone"])("sends nothing on WhatsApp when the choice is %s", async (reply) => {
    await submit(form({ reply }));
    expect(await prisma.lead.count()).toBe(1);
    expect(sent).toHaveLength(0);
    expect(await prisma.whatsappAutoSend.count()).toBe(0);
    expect(queue.scheduled).toHaveLength(0);
  });

  it("sends once for a duplicate submission and for a job that runs again", async () => {
    const body = form();
    await submit(body);
    expect((await submit(body)).body.status).toBe("duplicate");
    const { id } = await lead();
    await handlers[jobNames.whatsappFirstReply]({ leadId: id, kind: "first_reply" });
    // The stored form event processed again (a retried form job) sends nothing new either.
    const event = await prisma.webhookEvent.findFirstOrThrow();
    await handlers[jobNames.websiteForm]({ eventId: event.id });
    await queue.drain();
    expect(sent).toHaveLength(1);
    expect(await prisma.lead.count()).toBe(1);
  });

  it("sends the same text as a free message while the customer's window is open", async () => {
    await deliver(inbound("Hello"));
    aiCalls = 0;
    sent.length = 0;
    await submit(form());
    expect(sent).toHaveLength(1);
    expect(sent[0]?.kind).toBe("text");
    expect(sent[0]?.body).toContain("Hi Priya, thank you for your enquiry about CRM Solutions");
    expect((await outbound()).at(-1)?.sentBy).toBe("system");
  });

  it("is retried by the queue after a temporary Meta failure and sends exactly once", async () => {
    failNext = 1;
    await submit(form());
    expect(sent).toHaveLength(0);
    const row = await prisma.whatsappAutoSend.findFirstOrThrow();
    expect(row.status).toBe("pending");
    // pg-boss retries the job.
    await handlers[jobNames.whatsappFirstReply]({ leadId: row.leadId, kind: "first_reply" });
    await handlers[jobNames.whatsappFirstReply]({ leadId: row.leadId, kind: "first_reply" });
    expect(sent).toHaveLength(1);
    expect((await outbound()).map((m) => m.status)).toEqual(["failed", "sent"]);
    expect(await tasks()).toHaveLength(0);
  });

  it("never sends a second copy when Meta accepted the message before the job failed", async () => {
    await submit(form());
    const row = await prisma.whatsappAutoSend.findFirstOrThrow();
    // As if the worker stopped after Meta accepted but before the row was marked sent.
    await prisma.whatsappAutoSend.update({
      where: { id: row.id },
      data: { status: "pending", sentAt: null },
    });
    queue.scheduled.length = 0;
    await handlers[jobNames.whatsappFirstReply]({ leadId: row.leadId, kind: "first_reply" });
    expect(sent).toHaveLength(1);
    expect((await prisma.whatsappAutoSend.findFirstOrThrow()).status).toBe("sent");
    expect(queue.scheduled).toHaveLength(1);
  });

  it("holds accepted cost and books it only after delivery without double sending", async () => {
    await submit(form());

    expect(sent).toHaveLength(1);
    const row = await prisma.whatsappAutoSend.findFirstOrThrow();
    expect(row.status).toBe("sent");
    const message = await prisma.message.findFirstOrThrow({ where: { direction: "out" } });
    let ledger = await prisma.budgetLedger.findFirstOrThrow({ where: { provider: "meta" } });
    expect(Number(ledger.amount)).toBe(0);
    expect(Number(ledger.heldAmount)).toBe(115_000);

    await services.whatsapp.applyStatus({
      id: message.waMessageId!,
      status: "delivered",
      timestamp: String(Math.floor(Date.now() / 1000)),
      recipient_id: WA_FROM,
    });
    await handlers[jobNames.whatsappFirstReply]({ leadId: row.leadId, kind: "first_reply" });

    expect(sent).toHaveLength(1);
    ledger = await prisma.budgetLedger.findFirstOrThrow({ where: { provider: "meta" } });
    expect(Number(ledger.amount)).toBe(115_000);
    expect(Number(ledger.heldAmount)).toBe(0);
  });

  it("does not resend when Meta accepts the first reply but its response is lost", async () => {
    const send = fakeMeta.sendTemplate.bind(fakeMeta);
    const spy = vi.spyOn(fakeMeta, "sendTemplate").mockImplementationOnce(async (to, template) => {
      await send(to, template);
      throw new Error("connection lost after acceptance");
    });
    await submit(form());
    spy.mockRestore();
    const row = await prisma.whatsappAutoSend.findFirstOrThrow();
    expect(sent).toHaveLength(1);
    expect((await outbound())[0]).toMatchObject({ status: "queued", waMessageId: null });
    // Simulate a worker crash with a live lease. A retry must not acknowledge the job silently.
    await prisma.whatsappAutoSend.update({ where: { id: row.id }, data: { status: "sending" } });
    await expect(
      handlers[jobNames.whatsappFirstReply]({ leadId: row.leadId, kind: "first_reply" }),
    ).rejects.toThrow("still claimed");
    await prisma.whatsappAutoSend.update({
      where: { id: row.id },
      data: { updatedAt: new Date(Date.now() - 11 * 60_000) },
    });
    await handlers[jobNames.whatsappFirstReply]({ leadId: row.leadId, kind: "first_reply" });
    await handlers[jobNames.whatsappAutoFailed]({ leadId: row.leadId, kind: "first_reply" });
    expect(sent).toHaveLength(1);
    expect(queue.scheduled).toHaveLength(0);
    expect(await prisma.whatsappAutoSend.findFirstOrThrow()).toMatchObject({
      status: "failed",
      reason: "delivery_unknown",
    });
    expect(await tasks()).toHaveLength(1);
    expect((await tasks())[0]?.title).toMatch(/Check WhatsApp delivery/);
  });

  it("does not resend when the accepted Meta id could not be persisted", async () => {
    const persist = vi
      .spyOn(prisma.message, "update")
      .mockRejectedValueOnce(new Error("message database unavailable"));
    await submit(form());
    persist.mockRestore();
    const row = await prisma.whatsappAutoSend.findFirstOrThrow();
    expect(sent).toHaveLength(1);
    expect((await outbound())[0]).toMatchObject({ status: "queued", waMessageId: null });
    await handlers[jobNames.whatsappFirstReply]({ leadId: row.leadId, kind: "first_reply" });
    expect(sent).toHaveLength(1);
    expect(await tasks()).toHaveLength(1);
    expect(queue.scheduled).toHaveLength(0);
  });

  it("keeps an accepted message cost held until a delivery status arrives", async () => {
    await submit(form());

    const row = await prisma.whatsappAutoSend.findFirstOrThrow();
    await handlers[jobNames.whatsappAutoFailed]({ leadId: row.leadId, kind: "first_reply" });

    expect(sent).toHaveLength(1);
    expect(await tasks()).toHaveLength(0);
    expect(await prisma.whatsappAutoSend.findFirstOrThrow()).toMatchObject({ status: "sent" });
    const ledger = await prisma.budgetLedger.findFirstOrThrow({ where: { provider: "meta" } });
    expect(Number(ledger.amount)).toBe(0);
    expect(Number(ledger.heldAmount)).toBe(115_000);
  });

  it("gives the owner one task when every retry failed", async () => {
    failNext = 10;
    await submit(form());
    const { id } = await lead();
    await handlers[jobNames.whatsappAutoFailed]({ leadId: id, kind: "first_reply" });
    await handlers[jobNames.whatsappAutoFailed]({ leadId: id, kind: "first_reply" });
    const t = await tasks();
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ leadId: id, assigneeId: adminId, status: "open" });
    expect(t[0]?.title).toMatch(/failed after every retry/);
    expect(sent).toHaveLength(0);
  });
  it("reconciles a pre-O4 legacy send before a source-flow retry", async () => {
    await submit(form());
    const legacy = await prisma.whatsappAutoSend.findFirstOrThrow({
      where: { kind: "first_reply" },
    });
    const attempt = await prisma.whatsappEnquiryAttempt.findFirstOrThrow({
      where: { kind: "first_reply" },
      include: { flow: true },
    });
    await prisma.whatsappEnquiryAttempt.update({
      where: { id: attempt.id },
      data: { status: "pending", sentAt: null, messageId: null },
    });
    await handlers[jobNames.whatsappFlowFirstReply]({
      flowId: attempt.flowId,
      attemptId: attempt.id,
      kind: "first_reply",
    });
    expect(sent).toHaveLength(1);
    expect(
      await prisma.whatsappEnquiryAttempt.findUniqueOrThrow({ where: { id: attempt.id } }),
    ).toMatchObject({
      status: "sent",
      messageId: legacy.messageId,
    });
  });

  it("dual-writes an old queue payload so a rolled-back worker cannot resend", async () => {
    await submit(form());
    const legacy = await prisma.whatsappAutoSend.findFirstOrThrow({
      where: { kind: "first_reply" },
    });
    const attempt = await prisma.whatsappEnquiryAttempt.findFirstOrThrow({
      where: { kind: "first_reply" },
    });
    await prisma.whatsappAutoSend.update({
      where: { id: legacy.id },
      data: { status: "pending", sentAt: null },
    });
    await prisma.whatsappEnquiryAttempt.update({
      where: { id: attempt.id },
      data: { status: "pending", sentAt: null },
    });
    await handlers[jobNames.whatsappFirstReply]({ leadId: legacy.leadId, kind: "first_reply" });
    expect(sent).toHaveLength(1);
    expect(
      await prisma.whatsappEnquiryAttempt.findUniqueOrThrow({ where: { id: attempt.id } }),
    ).toMatchObject({
      status: "sent",
    });
  });
});

describe("blocked first reply (§11.1 steps 6, 10)", () => {
  it("retries a blocked first reply when its owner task could not be created", async () => {
    await prisma.template.update({
      where: { name_language: { name: "enquiry_whatsapp_reply", language: "en" } },
      data: { status: "PENDING" },
    });
    const task = vi
      .spyOn(activity, "ensureOwnerTask")
      .mockRejectedValueOnce(new Error("task database unavailable"));
    await submit(form());
    task.mockRestore();
    const row = await prisma.whatsappAutoSend.findFirstOrThrow();
    expect(row.status).toBe("pending");
    expect(await tasks()).toHaveLength(0);
    await handlers[jobNames.whatsappFirstReply]({ leadId: row.leadId, kind: "first_reply" });
    await handlers[jobNames.whatsappFirstReply]({ leadId: row.leadId, kind: "first_reply" });
    expect(await tasks()).toHaveLength(1);
    expect(await prisma.whatsappAutoSend.findFirstOrThrow()).toMatchObject({ status: "blocked" });
    expect(sent).toHaveLength(0);
  });
  it("never lifts a suppression: nothing is sent and the owner gets one task", async () => {
    await prisma.suppression.create({
      data: { e164: E164, channels: ["whatsapp", "call", "ai_call", "email"], reason: "STOP" },
    });
    const body = form();
    await submit(body);
    expect(sent).toHaveLength(0);
    expect(await prisma.suppression.count({ where: { e164: E164 } })).toBe(1);
    expect(await services.consent.isSuppressed(prisma, { e164: E164 }, "whatsapp")).toBe(true);
    const t = await tasks();
    expect(t).toHaveLength(1);
    expect(t[0]?.title).toMatch(/^Confirm by email before lifting the suppression/);
    // The same submission again changes nothing.
    await submit(body);
    expect(await tasks()).toHaveLength(1);
  });

  it("gives the owner a task when a suppressed email submits a form with another channel", async () => {
    await prisma.suppression.create({
      data: { emailKey: "priya@example.com", channels: ["email"], reason: "Asked to stop" },
    });
    await submit(form({ reply: "email" }));
    expect((await tasks())[0]?.title).toMatch(/^Confirm by email before lifting/);
    expect(await prisma.suppression.count()).toBe(1);
  });

  it("gives one task when the template is not approved", async () => {
    await prisma.template.update({
      where: { name_language: { name: "enquiry_whatsapp_reply", language: "en" } },
      data: { status: "PENDING" },
    });
    await submit(form());
    expect(sent).toHaveLength(0);
    const t = await tasks();
    expect(t).toHaveLength(1);
    expect(t[0]?.title).toMatch(/not approved by Meta/);
    expect((await prisma.whatsappAutoSend.findFirstOrThrow()).status).toBe("blocked");
    expect(queue.scheduled).toHaveLength(0);
  });

  it("gives one task when the WhatsApp budget is used up", async () => {
    await prisma.setting.upsert({
      where: { key: "budgets" },
      create: { key: "budgets", value: { geminiUsdPerDay: 1, metaInrPerDay: 0 } },
      update: { value: { geminiUsdPerDay: 1, metaInrPerDay: 0 } },
    });
    await submit(form());
    expect(sent).toHaveLength(0);
    expect((await tasks())[0]?.title).toMatch(/budget is used up/);
  });

  it("sends no second automatic reply to the same number within 24 hours", async () => {
    await submit(form());
    expect(sent).toHaveLength(1);
    await submit(form({ email: "priya.other@example.com" }));
    expect(sent).toHaveLength(1);
    const t = await tasks();
    expect(t).toHaveLength(1);
    expect(t[0]?.title).toMatch(/automatic reply in the last 24 hours/);
  });

  it("keeps the lead and gives a task when the phone number cannot be read", async () => {
    await submit(form({ phone: "12345" }));
    expect(await prisma.lead.count()).toBe(1);
    expect(sent).toHaveLength(0);
    expect((await tasks())[0]?.title).toMatch(/could not be read/);
  });
});

describe("the one follow-up 24 hours later (§11.1 step 6)", () => {
  async function runFollowUp() {
    await queue.runScheduled(jobNames.whatsappFlowFollowUp);
  }

  it("does not resend an unconfirmed follow-up even from dead-letter recovery", async () => {
    await submit(form());
    await ageFirstReply(FOLLOW_UP_DELAY_MS);
    const send = fakeMeta.sendTemplate.bind(fakeMeta);
    const spy = vi.spyOn(fakeMeta, "sendTemplate").mockImplementationOnce(async (to, template) => {
      await send(to, template);
      throw new Error("connection lost after acceptance");
    });
    await expect(runFollowUp()).rejects.toThrow();
    spy.mockRestore();
    const { id } = await lead();
    await handlers[jobNames.whatsappAutoFailed]({ leadId: id, kind: "follow_up" });
    await handlers[jobNames.whatsappFollowUp]({ leadId: id, kind: "follow_up" });
    expect(sent).toHaveLength(2);
    expect(await tasks()).toHaveLength(1);
    expect(
      await prisma.whatsappAutoSend.findFirstOrThrow({ where: { kind: "follow_up" } }),
    ).toMatchObject({ status: "failed", reason: "delivery_unknown" });
  });

  it("retries an exhausted follow-up fallback when the task transaction fails", async () => {
    await submit(form());
    await ageFirstReply(FOLLOW_UP_DELAY_MS);
    failNext = 10;
    await expect(runFollowUp()).rejects.toThrow();
    const { id } = await lead();
    const task = vi
      .spyOn(activity, "ensureOwnerTask")
      .mockRejectedValueOnce(new Error("task database unavailable"));
    await expect(
      handlers[jobNames.whatsappAutoFailed]({ leadId: id, kind: "follow_up" }),
    ).rejects.toThrow("task database unavailable");
    task.mockRestore();
    expect(
      await prisma.whatsappAutoSend.findFirstOrThrow({ where: { kind: "follow_up" } }),
    ).toMatchObject({ status: "pending" });
    await handlers[jobNames.whatsappAutoFailed]({ leadId: id, kind: "follow_up" });
    await handlers[jobNames.whatsappAutoFailed]({ leadId: id, kind: "follow_up" });
    expect(await tasks()).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it("sends once, 24 hours after the first reply, when the customer has not replied", async () => {
    await submit(form());
    const { id } = await lead();
    // Run early: nothing is sent, and it is put back for its time.
    await runFollowUp();
    expect(sent).toHaveLength(1);
    expect(queue.scheduled).toHaveLength(1);

    await ageFirstReply(FOLLOW_UP_DELAY_MS);
    await runFollowUp();
    expect(sent.map((s) => s.template)).toEqual([
      "enquiry_whatsapp_reply:en",
      "enquiry_follow_up:en",
    ]);
    expect(sent[1]?.params).toEqual({ customer_name: "Priya", service: "CRM Solutions" });
    expect((await outbound()).at(-1)).toMatchObject({
      sentBy: "system",
      templateName: "enquiry_follow_up",
    });

    // Never twice, and nothing more after it.
    await handlers[jobNames.whatsappFollowUp]({ leadId: id, kind: "follow_up" });
    await handlers[jobNames.whatsappFirstReply]({ leadId: id, kind: "first_reply" });
    await runFollowUp();
    expect(sent).toHaveLength(2);
    expect((await prisma.conversation.findFirstOrThrow()).status).toBe("ai");
  });

  it("holds follow-up cost and books it after delivery without double sending", async () => {
    await submit(form());
    await ageFirstReply(FOLLOW_UP_DELAY_MS);
    await runFollowUp();

    expect(sent).toHaveLength(2);
    const row = await prisma.whatsappAutoSend.findFirstOrThrow({ where: { kind: "follow_up" } });
    expect(row.status).toBe("sent");
    const message = await prisma.message.findFirstOrThrow({
      where: { templateName: "enquiry_follow_up" },
    });
    let ledger = await prisma.budgetLedger.findFirstOrThrow({ where: { provider: "meta" } });
    expect(Number(ledger.amount)).toBe(0);
    expect(Number(ledger.heldAmount)).toBe(230_000);

    await services.whatsapp.applyStatus({
      id: message.waMessageId!,
      status: "delivered",
      timestamp: String(Math.floor(Date.now() / 1000)),
      recipient_id: WA_FROM,
    });
    ledger = await prisma.budgetLedger.findFirstOrThrow({ where: { provider: "meta" } });
    expect(Number(ledger.amount)).toBe(115_000);
    expect(Number(ledger.heldAmount)).toBe(115_000);
  });

  it("is not sent once the customer has replied", async () => {
    await submit(form());
    await deliver(inbound("Thanks, tell me more"));
    await ageFirstReply(FOLLOW_UP_DELAY_MS);
    // The customer's message stays after the first reply.
    await prisma.message.updateMany({
      where: { direction: "in" },
      data: { createdAt: new Date() },
    });
    sent.length = 0;
    await runFollowUp();
    expect(sent).toHaveLength(0);
    expect(
      (await prisma.whatsappAutoSend.findFirstOrThrow({ where: { kind: "follow_up" } })).reason,
    ).toBe("replied");
  });

  it("is not sent after the contact asks to stop or the consent ends", async () => {
    await submit(form());
    const { contactId } = await lead();
    await services.consent.stopAll(contactId, "Asked to stop by email", { actorId: null });
    await ageFirstReply(FOLLOW_UP_DELAY_MS);
    sent.length = 0;
    await runFollowUp();
    expect(sent).toHaveLength(0);
    expect(await tasks()).toHaveLength(0);
  });

  it("is not sent when the consent has expired", async () => {
    await submit(form());
    await prisma.consent.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    await ageFirstReply(FOLLOW_UP_DELAY_MS);
    sent.length = 0;
    await runFollowUp();
    expect(sent).toHaveLength(0);
  });

  it("gives the owner a task when the follow-up template is not approved", async () => {
    await submit(form());
    await prisma.template.update({
      where: { name_language: { name: "enquiry_follow_up", language: "en" } },
      data: { status: "PAUSED" },
    });
    await ageFirstReply(FOLLOW_UP_DELAY_MS);
    sent.length = 0;
    await runFollowUp();
    expect(sent).toHaveLength(0);
    expect((await tasks())[0]?.title).toMatch(/^Follow up with this WhatsApp lead by hand/);
  });
});

describe("Meta error 131026 (§11.1 step 9)", () => {
  it("retries the delivery failure and owner task together when task creation fails", async () => {
    await submit(form());
    const [msg] = await outbound();
    const status = {
      id: msg?.waMessageId ?? "",
      status: "failed" as const,
      timestamp: "0",
      recipient_id: WA_FROM,
      errors: [{ code: 131026, title: "Message undeliverable" }],
    };
    const task = vi
      .spyOn(activity, "ensureOwnerTask")
      .mockRejectedValueOnce(new Error("task database unavailable"));
    await expect(services.whatsapp.applyStatus(status)).rejects.toThrow(
      "task database unavailable",
    );
    task.mockRestore();
    expect((await outbound())[0]?.status).toBe("sent");
    expect(await tasks()).toHaveLength(0);
    await services.whatsapp.applyStatus(status);
    await services.whatsapp.applyStatus(status);
    expect((await outbound())[0]?.status).toBe("failed");
    expect(await tasks()).toHaveLength(1);
  });
  it("gives one email task, and the follow-up is not sent", async () => {
    await submit(form());
    const [msg] = await outbound();
    const wa = msg?.waMessageId ?? "";
    await deliver(failedStatus(wa, 131026));
    // Meta can report the same failure more than once.
    await services.whatsapp.applyStatus({
      id: wa,
      status: "failed",
      timestamp: "0",
      recipient_id: WA_FROM,
      errors: [{ code: 131026, title: "Message undeliverable" }],
    });
    const t = await tasks();
    expect(t).toHaveLength(1);
    expect(t[0]?.title).toMatch(
      /^Email the customer from the team mailbox: WhatsApp could not reach/,
    );
    expect((await outbound())[0]?.status).toBe("failed");

    await ageFirstReply(FOLLOW_UP_DELAY_MS);
    sent.length = 0;
    await queue.runScheduled(jobNames.whatsappFlowFollowUp);
    expect(sent).toHaveLength(0);
  });

  it("gives no task for another failure code", async () => {
    await submit(form());
    const [msg] = await outbound();
    await deliver(failedStatus(msg?.waMessageId ?? "", 131049));
    expect(await tasks()).toHaveLength(0);
  });
});
