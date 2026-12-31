import { createHmac, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/http/app.js";
import type { AiModel, AiReply } from "../src/integrations/gemini.js";
import type { Integrations } from "../src/integrations/index.js";
import { MetaApiError, type MetaClient, type MetaWebhook } from "../src/integrations/meta.js";
import { createMemoryStore } from "../src/integrations/r2.js";
import { createInlineQueue } from "../src/lib/queue.js";
import { createAuth } from "../src/modules/auth/auth.js";
import { knowledgeV1 } from "../src/modules/knowledge/seed-data.js";
import { approvedTemplates } from "../src/modules/templates/seed-data.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { createServices, jobHandlers } from "../src/services.js";
import { META_SIGNATURE_HEADER } from "../src/webhooks/meta.js";
import { post, signInWithMicrosoft, type Agent } from "./auth-flow.js";
import { memoryMailer, resetDatabase, silentLogger, testEnv, testPrisma } from "./helpers.js";
import { startMockIdp, type MockIdp } from "./mock-idp.js";

// WhatsApp integration tests (MASTER-PLAN Â§16 scope): webhook signatures, duplicate events,
// opt-out and suppression, consent renewal, the 24-hour window, handoff and the budget cap.
// Meta and Gemini are fakes; nothing leaves the machine.

const APP_SECRET = "test-meta-app-secret-0123456789";
const VERIFY_TOKEN = "test-meta-verify-token-0123456789abcdef";
const env = testEnv({
  META_APP_SECRET: APP_SECRET,
  META_VERIFY_TOKEN: VERIFY_TOKEN,
  META_PHONE_NUMBER_ID: "1",
  META_WABA_ID: "2",
});
const prisma = testPrisma();
const mailer = memoryMailer();
const auth = createAuth({ env, prisma, logger: silentLogger, mailer });

type Sent = { to: string; kind: "text" | "template"; body?: string; template?: string };
const sent: Sent[] = [];
let wamid = 0;
const fakeMeta: MetaClient = {
  sendText(to, body) {
    sent.push({ to, kind: "text", body });
    return Promise.resolve({ waMessageId: `wamid.out.${++wamid}` });
  },
  sendTemplate(to, t) {
    sent.push({ to, kind: "template", template: `${t.name}:${t.language}` });
    return Promise.resolve({ waMessageId: `wamid.out.${++wamid}` });
  },
  markRead: () => Promise.resolve(),
  downloadMedia: () => Promise.resolve({ bytes: Buffer.from("jpeg-bytes"), mime: "image/jpeg" }),
  createTemplate: () => Promise.resolve({ id: "tpl-1", status: "PENDING", category: "UTILITY" }),
  listTemplates: () => Promise.resolve([]),
  health: () =>
    Promise.resolve({ phone: "+1 555", name: "Test", qualityRating: null, messagingLimit: null }),
};

/** The next reply the fake model gives. */
let nextReply: AiReply;
let aiCalls = 0;
const fakeAi: AiModel = {
  model: "gemini-test",
  generate() {
    aiCalls++;
    return Promise.resolve({
      reply: nextReply,
      usage: { inputTokens: 4000, outputTokens: 100, cachedTokens: 0 },
      model: "gemini-test",
    });
  },
};
const answer = (over: Partial<AiReply> = {}): AiReply => ({
  reply: "Hello! I'm the Aeterna Tech Labs automated assistant. We build CRMs. How can we help?",
  language: "en",
  intent: "service_info",
  confidence: 0.92,
  handoff: false,
  handoffReason: null,
  ...over,
});

const store = createMemoryStore("leadbase-files");
const integrations: Integrations = {
  meta: fakeMeta,
  ai: fakeAi,
  sarvam: null,
  vobiz: null,
  tts: null,
  apify: null,
  store,
  configured: { meta: true, gemini: true, sarvam: false, r2: true, vobiz: false },
};
const services = createServices(prisma, {
  integrations,
  mailer,
  logger: silentLogger,
  queue: () => queue,
});
const queue = createInlineQueue(() => jobHandlers(services), silentLogger);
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

const CUSTOMER = "919676223939";
const CUSTOMER_E164 = "+919676223939";
let idp: MockIdp;
let admin: Agent;

function inbound(
  text: string,
  over: { id?: string; from?: string | null; type?: string; fromUserId?: string } = {},
): MetaWebhook {
  const id = over.id ?? `wamid.in.${randomUUID()}`;
  const from = over.from === null ? undefined : (over.from ?? CUSTOMER);
  const message =
    over.type === "image"
      ? {
          from,
          id,
          timestamp: String(Math.floor(Date.now() / 1000)),
          type: "image",
          image: { id: "media-1", caption: text },
        }
      : {
          from,
          id,
          timestamp: String(Math.floor(Date.now() / 1000)),
          type: "text",
          text: { body: text },
        };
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
              contacts: [{ wa_id: from, profile: { name: "Priya Shah" } }],
              messages: [{ ...message, from_user_id: over.fromUserId }],
            },
          },
        ],
      },
    ],
  };
}

function statusUpdate(
  id: string,
  status: "delivered" | "read" | "failed",
  scopedId?: string,
): MetaWebhook {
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
                  id,
                  status,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...(scopedId ? { recipient_user_id: scopedId } : { recipient_id: CUSTOMER }),
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

/** Posts a webhook the way Meta does: raw body signed with the app secret. */
async function deliver(body: MetaWebhook, secret = APP_SECRET) {
  const raw = JSON.stringify(body);
  const sig = `sha256=${createHmac("sha256", secret).update(raw).digest("hex")}`;
  const res = await request(app)
    .post("/webhooks/meta")
    .set("content-type", "application/json")
    .set(META_SIGNATURE_HEADER, sig)
    .send(raw);
  await queue.drain();
  return res;
}

async function conversation() {
  return prisma.conversation.findUniqueOrThrow({ where: { e164: CUSTOMER_E164 } });
}

beforeAll(async () => {
  idp = await startMockIdp({ port: 4455, clientId: env.MS_CLIENT_ID, tenantId: env.MS_TENANT_ID });
});
afterAll(async () => {
  await idp.close();
  await prisma.$disconnect();
});

beforeEach(async () => {
  await resetDatabase(prisma);
  services.knowledge.clearCache();
  await services.knowledge.seedIfEmpty(knowledgeV1);
  sent.length = 0;
  aiCalls = 0;
  mailer.sent.length = 0;
  nextReply = answer();
  await seedAdmins(prisma, ["arun.s@aeternatechlabs.com"], env.ALLOWED_EMAIL_DOMAIN);
  admin = (
    await signInWithMicrosoft(app, idp, {
      email: "arun.s@aeternatechlabs.com",
      name: "Arun S",
      tid: env.MS_TENANT_ID,
    })
  ).agent;
  await prisma.user.updateMany({ data: { onDuty: true } });
});

describe("W7: the contact template route is removed (OUTREACH-BLUEPRINT O1)", () => {
  it("returns 404 and sends nothing", async () => {
    const contact = await prisma.contact.create({
      data: { name: "Opted in", source: "manual", phones: { create: { e164: "+919845012345" } } },
    });
    const res = await post(admin, `/api/contacts/${contact.id}/whatsapp-template`, {
      templateName: "enquiry_follow_up",
      language: "en",
    });
    expect(res.status).toBe(404);
    expect(sent).toHaveLength(0);
  });
});

describe("Meta webhook security (Â§4.3)", () => {
  it("answers Meta's verification only with the right token", async () => {
    const ok = await request(app).get("/webhooks/meta").query({
      "hub.mode": "subscribe",
      "hub.verify_token": VERIFY_TOKEN,
      "hub.challenge": "12345",
    });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe("12345");
    const bad = await request(app)
      .get("/webhooks/meta")
      .query({ "hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "12345" });
    expect(bad.status).toBe(403);
  });

  it("rejects a missing or wrong signature and stores nothing", async () => {
    const raw = JSON.stringify(inbound("Hi"));
    const none = await request(app)
      .post("/webhooks/meta")
      .set("content-type", "application/json")
      .send(raw);
    expect(none.status).toBe(401);
    expect((await deliver(inbound("Hi"), "another-secret-another-secret")).status).toBe(401);
    expect(await prisma.webhookEvent.count()).toBe(0);
    expect(await prisma.message.count()).toBe(0);
  });

  it("processes a retried delivery once", async () => {
    const body = inbound("Hello", { id: "wamid.in.dup" });
    expect((await deliver(body)).body).toEqual({ status: "accepted" });
    expect((await deliver(body)).body).toEqual({ status: "duplicate" });
    expect(await prisma.message.count({ where: { direction: "in" } })).toBe(1);
    expect(aiCalls).toBe(1);
    expect(sent).toHaveLength(1);
    expect(await prisma.webhookWorkItem.count({ where: { state: "terminal" } })).toBe(1);
  });
  it("terminalizes message and status siblings independently", async () => {
    const body = inbound("Sibling work", { id: "wamid.in.sibling" });
    const value = body.entry?.[0]?.changes?.[0]?.value;
    if (value)
      value.statuses = [
        {
          id: "wamid.unknown.status",
          status: "delivered",
          timestamp: String(Math.floor(Date.now() / 1000)),
          recipient_id: CUSTOMER,
        },
      ];
    await deliver(body);
    expect(await prisma.webhookWorkItem.count()).toBe(2);
    expect(await prisma.webhookWorkItem.count({ where: { state: "terminal" } })).toBe(2);
  });
});

describe("inbound message (Â§11.2)", () => {
  it("records promotional consent only from persisted written inbound evidence", async () => {
    await deliver(inbound("Yes, send me product updates"));
    const message = await prisma.message.findFirstOrThrow({ where: { direction: "in" } });
    const consent = await services.consent.recordPromotionalWhatsapp(message.id, { actorId: null });
    expect(consent).toMatchObject({
      channel: "whatsapp",
      purpose: "promotional",
      source: "whatsapp",
      sourceRef: message.id,
      wordingText: "Yes, send me product updates",
    });
  });

  it("creates the contact, lead and conversation, opens the window and sends the AI reply", async () => {
    await deliver(inbound("Hi, do you build CRMs?"));
    const c = await conversation();
    expect(c.windowExpiresAt?.getTime()).toBeGreaterThan(Date.now() + 23.9 * 3600_000);
    expect(c.status).toBe("ai");
    const contact = await prisma.contact.findUniqueOrThrow({
      where: { id: c.contactId },
      include: { leads: true },
    });
    expect(contact.name).toBe("Priya Shah");
    expect(contact.leads[0]?.source).toBe("whatsapp");
    expect(sent).toEqual([{ to: CUSTOMER_E164, kind: "text", body: answer().reply }]);
    const run = await prisma.aiRun.findFirstOrThrow();
    expect(run).toMatchObject({ decision: "replied", inputTokens: 4000, outputTokens: 100 });
    expect(run.costMicroUsd).toBe(1150);
  });

  it("uses the matching phone for AI and Inbox replies when Meta also supplies a scoped ID", async () => {
    const scopedId = "IN.13491208655302741918";
    await deliver(inbound("Hi", { fromUserId: scopedId }));
    const c = await conversation();
    expect(c.whatsappUserId).toBe(scopedId);
    expect(sent[0]).toMatchObject({ to: CUSTOMER_E164, kind: "text" });
    const reply = await post(admin, `/api/inbox/${c.id}/messages`, {
      body: "Hello from the team.",
    });
    expect(reply.status).toBe(201);
    expect(sent[1]).toMatchObject({ to: CUSTOMER_E164, kind: "text" });
    expect((await conversation()).status).toBe("human");
    await deliver(inbound("Thanks", { fromUserId: scopedId }));
    expect(sent).toHaveLength(2);
    expect((await post(admin, `/api/inbox/${c.id}/status`, { status: "ai" })).status).toBe(200);
    await deliver(inbound("What services do you offer?", { fromUserId: scopedId }));
    expect(sent[2]).toMatchObject({ to: CUSTOMER_E164, kind: "text", body: answer().reply });
  });

  it("replies to a username-only contact and records the provider delivery status", async () => {
    const scopedId = "IN.13491208655302741918";
    await deliver(inbound("Hi", { from: null, fromUserId: scopedId }));
    const c = await prisma.conversation.findUniqueOrThrow({ where: { whatsappUserId: scopedId } });
    expect(c.e164).toBe(`bsuid:${scopedId}`);
    expect(sent[0]).toMatchObject({ to: scopedId, kind: "text" });
    const outgoing = await prisma.message.findFirstOrThrow({
      where: { conversationId: c.id, direction: "out" },
    });
    await deliver(statusUpdate(outgoing.waMessageId!, "delivered", scopedId));
    expect(await prisma.message.findUnique({ where: { id: outgoing.id } })).toMatchObject({
      status: "delivered",
    });
  });

  it("copies media to file storage at once", async () => {
    await deliver(inbound("Our current site", { type: "image" }));
    const msg = await prisma.message.findFirstOrThrow({ where: { direction: "in" } });
    expect(msg.mediaFileId).not.toBeNull();
    const file = await prisma.file.findUniqueOrThrow({ where: { id: msg.mediaFileId ?? "" } });
    expect(store.objects.get(file.key)?.toString()).toBe("jpeg-bytes");
  });

  it("extends existing enquiry consents and never adds a channel (Â§3.1)", async () => {
    await deliver(inbound("Hi"));
    const c = await conversation();
    const old = new Date(Date.now() - 6 * 86_400_000);
    await prisma.consent.create({
      data: {
        contactId: c.contactId,
        channel: "call",
        purpose: "enquiry",
        basis: "enquiry",
        basisStartedAt: old,
        expiresAt: new Date(old.getTime() + 7 * 86_400_000),
        wordingVersion: "v1",
        wordingText: "Phone call",
        source: "website-form",
        grantedAt: old,
      },
    });
    await deliver(inbound("Any update?"));
    const consents = await prisma.consent.findMany({ where: { contactId: c.contactId } });
    expect(consents).toHaveLength(1);
    expect(consents[0]?.channel).toBe("call");
    expect(consents[0]?.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 6.9 * 86_400_000);
    expect(consents[0]?.renewedBy).toMatch(/^whatsapp:/);
  });
});

describe("opt-out (Â§3.2, Â§11.2 step 3)", () => {
  it("STOP suppresses every channel, confirms once and gets no AI reply", async () => {
    await deliver(inbound("Hi"));
    sent.length = 0;
    aiCalls = 0;
    await deliver(inbound("STOP"));
    expect(aiCalls).toBe(0);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toMatch(/won't get any more messages/);
    const sup = await prisma.suppression.findFirstOrThrow({ where: { e164: CUSTOMER_E164 } });
    expect(sup.channels.sort()).toEqual(["ai_call", "call", "email", "whatsapp"]);
    expect((await conversation()).status).toBe("closed");

    // Nothing more goes out: the AI stays silent and a person can't send free-form either.
    sent.length = 0;
    await deliver(inbound("hello again"));
    expect(sent).toHaveLength(0);
    const res = await post(admin, `/api/inbox/${(await conversation()).id}/messages`, {
      body: "Hi",
    });
    expect(res.status).toBe(409);
    expect(sent).toHaveLength(0);
  });
});

describe("handoff (Â§11.2 step 6)", () => {
  it("a price question goes to the on-duty user with an in-app alert, and the AI stops", async () => {
    nextReply = answer({
      reply: "Our team sends a written scope and quote after a free discovery call.",
      intent: "price",
      handoff: true,
      handoffReason: "price",
    });
    await deliver(inbound("How much does a CRM cost?"));
    const c = await conversation();
    expect(c.status).toBe("human");
    const h = await prisma.handoff.findFirstOrThrow({ where: { conversationId: c.id } });
    expect(h.reason).toBe("price");
    const arun = await prisma.user.findUniqueOrThrow({
      where: { email: "arun.s@aeternatechlabs.com" },
    });
    expect(h.assigneeId).toBe(arun.id);
    const n = await prisma.notification.findFirstOrThrow({
      where: { userId: arun.id, kind: "handoff_assigned" },
    });
    expect(n.link).toBe(`/inbox/?c=${c.id}`);
    // The customer is told a person will reply; the model's own answer is not sent.
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).not.toBe(nextReply.reply);

    aiCalls = 0;
    await deliver(inbound("Hello?"));
    expect(aiCalls).toBe(0);
  });

  it("never sends a reply that states a price, even if the model says it is confident", async () => {
    nextReply = answer({
      reply: "A CRM costs about â‚¹2 lakhs.",
      intent: "service_info",
      confidence: 0.99,
    });
    await deliver(inbound("Tell me about CRMs"));
    expect(sent.some((m) => m.body?.includes("lakhs"))).toBe(false);
    expect((await prisma.handoff.findFirstOrThrow()).reason).toBe("price");
  });

  it("hands off below the confidence threshold", async () => {
    nextReply = answer({ confidence: 0.4 });
    await deliver(inbound("Do you do blockchain audits for satellites?"));
    expect((await prisma.handoff.findFirstOrThrow()).reason).toBe("low_confidence");
  });

  it("escalates to admins after 30 minutes during business hours, once", async () => {
    nextReply = answer({ intent: "complaint", handoff: true, handoffReason: "complaint" });
    await deliver(inbound("This is unacceptable"));
    const h = await prisma.handoff.findFirstOrThrow();
    // 11:00 IST, 31 minutes after the handoff opened.
    const at = new Date("2026-12-01T05:30:00Z");
    await prisma.handoff.update({
      where: { id: h.id },
      data: { createdAt: new Date(at.getTime() - 31 * 60_000) },
    });
    expect(await services.handoffs.escalateOverdue(at)).toBe(1);
    expect(await services.handoffs.escalateOverdue(at)).toBe(0);
    expect(await prisma.notification.count({ where: { kind: "handoff_escalated" } })).toBe(1);
    expect(mailer.sent.at(-1)?.subject).toMatch(/handoff waiting/);
  });

  it("does not escalate outside business hours", async () => {
    nextReply = answer({ intent: "legal", handoff: true, handoffReason: "legal" });
    await deliver(inbound("Who owns the code?"));
    const h = await prisma.handoff.findFirstOrThrow();
    const night = new Date("2026-12-01T18:30:00Z"); // 00:00 IST
    await prisma.handoff.update({
      where: { id: h.id },
      data: { createdAt: new Date(night.getTime() - 60 * 60_000) },
    });
    expect(await services.handoffs.escalateOverdue(night)).toBe(0);
  });
});

describe("budget cap (Â§4.1)", () => {
  it("stops AI replies at 100% of the daily cap and hands off instead", async () => {
    await prisma.setting.create({
      data: { key: "budgets", value: { geminiUsdPerDay: 0.001, metaInrPerDay: 100 } },
    });
    await deliver(inbound("Hi"));
    // The first reply spends 1,150 micro-USD against a 1,000 cap.
    expect(aiCalls).toBe(1);
    expect(await prisma.notification.count({ where: { kind: "budget_alert" } })).toBe(1);
    await deliver(inbound("Are you there?"));
    expect(aiCalls).toBe(1);
    expect((await prisma.handoff.findFirstOrThrow()).reason).toBe("budget");
  });
});

describe("24-hour window (Â§3.3)", () => {
  it("allows a free-form reply inside the window and blocks it after", async () => {
    await deliver(inbound("Hi"));
    const c = await conversation();
    const ok = await post(admin, `/api/inbox/${c.id}/messages`, { body: "Hi Priya, Arun here." });
    expect(ok.status).toBe(201);
    expect((await conversation()).status).toBe("human");

    await prisma.conversation.update({
      where: { id: c.id },
      data: { windowExpiresAt: new Date(Date.now() - 1000) },
    });
    sent.length = 0;
    const blocked = await post(admin, `/api/inbox/${c.id}/messages`, { body: "Following up" });
    expect(blocked.status).toBe(409);
    expect((blocked.body as { error: { message: string } }).error.message).toMatch(/template/);
    expect(sent).toHaveLength(0);
  });

  it("sends an approved template after the window, and its status follows Meta's webhooks", async () => {
    await services.templates.seed(approvedTemplates);
    const t = await prisma.template.findFirstOrThrow({
      where: { name: "enquiry_follow_up", language: "en" },
    });
    await deliver(inbound("Hi"));
    const c = await conversation();
    await prisma.conversation.update({
      where: { id: c.id },
      data: { windowExpiresAt: new Date(Date.now() - 1000) },
    });

    // A draft template can't be sent.
    const draft = await post(admin, `/api/inbox/${c.id}/template`, {
      templateId: t.id,
      params: {},
    });
    expect(draft.status).toBe(409);

    await prisma.template.update({ where: { id: t.id }, data: { status: "APPROVED" } });
    const missing = await post(admin, `/api/inbox/${c.id}/template`, {
      templateId: t.id,
      params: {},
    });
    expect(missing.status).toBe(400);

    // Outside the window the contact needs a WhatsApp opt-in for a template.
    const noOptIn = await post(admin, `/api/inbox/${c.id}/template`, {
      templateId: t.id,
      params: { customer_name: "Priya", service: "a CRM" },
    });
    expect(noOptIn.status).toBe(409);
    await prisma.consent.create({
      data: {
        contactId: c.contactId,
        channel: "whatsapp",
        purpose: "enquiry",
        basis: "enquiry",
        basisStartedAt: new Date(),
        expiresAt: new Date(Date.now() + 7 * 86_400_000),
        wordingVersion: "v1",
        wordingText: "WhatsApp",
        source: "website-form",
        grantedAt: new Date(),
      },
    });
    sent.length = 0;
    const res = await post(admin, `/api/inbox/${c.id}/template`, {
      templateId: t.id,
      params: { customer_name: "Priya", service: "a CRM" },
    });
    expect(res.status).toBe(201);
    expect(sent).toEqual([
      { to: CUSTOMER_E164, kind: "template", template: "enquiry_follow_up:en" },
    ]);
    const msg = res.body as { message: { id: string; body: string } };
    expect(msg.message.body).toContain("Hi Priya, we're following up on your enquiry about a CRM.");

    const row = await prisma.message.findUniqueOrThrow({ where: { id: msg.message.id } });
    await deliver(statusUpdate(row.waMessageId ?? "", "delivered"));
    await deliver(statusUpdate(row.waMessageId ?? "", "read"));
    expect((await prisma.message.findUniqueOrThrow({ where: { id: row.id } })).status).toBe("read");
  });

  it("seeds updated text into drafts never sent to Meta, and leaves the rest alone", async () => {
    const [first] = approvedTemplates;
    if (!first) throw new Error("no templates");
    await services.templates.seed([first]);
    const where = { name_language: { name: first.name, language: first.language } };
    await services.templates.seed([{ ...first, body: `${first.body} Updated.` }]);
    expect((await prisma.template.findUniqueOrThrow({ where })).body).toBe(
      `${first.body} Updated.`,
    );

    await prisma.template.update({ where, data: { status: "PENDING", metaTemplateId: "tpl-9" } });
    const res = await services.templates.seed([first]);
    expect(res).toEqual({ created: 0, refreshed: 0 });
    expect((await prisma.template.findUniqueOrThrow({ where })).body).toBe(
      `${first.body} Updated.`,
    );
  });

  it("keeps every template inside Meta's limits", () => {
    for (const t of approvedTemplates) {
      expect(t.body.length, `${t.name}:${t.language}`).toBeLessThanOrEqual(1024);
      expect((t.footer ?? "").length, `${t.name}:${t.language}`).toBeLessThanOrEqual(60);
      expect(t.body, `${t.name}:${t.language}`).not.toMatch(/\n{3,}/);
    }
  });
});

describe("late delivery outside the window (Â§3.3)", () => {
  it("never sends a free-form reply when the customer's message is over 24 hours old", async () => {
    const body = inbound("Hi from yesterday");
    const m = body.entry?.[0]?.changes?.[0]?.value.messages?.[0];
    if (m) m.timestamp = String(Math.floor((Date.now() - 25 * 3600_000) / 1000));
    await deliver(body);
    expect(sent).toHaveLength(0);
    expect(aiCalls).toBe(0);
    const out = await prisma.message.findFirst({
      where: { direction: "out", status: { not: "failed" } },
    });
    expect(out).toBeNull();
  });
});

describe("provider errors reach the CRM (Â§16: provider failures)", () => {
  it("shows Meta's reason when a submit is refused, and keeps the template a draft", async () => {
    await services.templates.seed(approvedTemplates);
    const t = await prisma.template.findFirstOrThrow({
      where: { name: "enquiry_follow_up", language: "en" },
    });
    const spy = vi
      .spyOn(fakeMeta, "createTemplate")
      .mockRejectedValue(new MetaApiError(400, 100, "Invalid parameter"));
    try {
      const res = await post(admin, `/api/templates/${t.id}/submit`);
      expect(res.status).toBe(503);
      expect((res.body as { error: { message: string } }).error.message).toBe(
        "Meta refused the request: Invalid parameter (code 100)",
      );
    } finally {
      spy.mockRestore();
    }
    const after = await prisma.template.findUniqueOrThrow({ where: { id: t.id } });
    expect(after.status).toBe("DRAFT");
    expect(after.metaTemplateId).toBeNull();
  });

  it("shows Meta's reason when Check status fails", async () => {
    const spy = vi
      .spyOn(fakeMeta, "listTemplates")
      .mockRejectedValue(new MetaApiError(401, 190, "Error validating access token"));
    try {
      const res = await post(admin, "/api/templates/sync");
      expect(res.status).toBe(503);
      expect((res.body as { error: { message: string } }).error.message).toBe(
        "Meta refused the request: Error validating access token (code 190)",
      );
    } finally {
      spy.mockRestore();
    }
  });
});

describe("quick successive messages (Â§11.2 step 5)", () => {
  it("answers the newest customer message, not an earlier one", async () => {
    const lastTurns: string[] = [];
    const spy = vi.spyOn(fakeAi, "generate").mockImplementation(({ turns }) => {
      lastTurns.push(turns.at(-1)?.text ?? "");
      return Promise.resolve({
        reply: answer(),
        usage: { inputTokens: 10, outputTokens: 10, cachedTokens: 0 },
        model: "gemini-test",
      });
    });
    try {
      // Meta's timestamps are whole seconds, so both arrive in the same second as the first reply.
      await deliver(inbound("Hi, do you build CRMs?"));
      await deliver(inbound("How much does a CRM cost?"));
    } finally {
      spy.mockRestore();
    }
    expect(lastTurns).toHaveLength(2);
    expect(lastTurns[0]).toContain("Hi, do you build CRMs?");
    expect(lastTurns[1]).toContain("How much does a CRM cost?");
    const order = await prisma.message.findMany({
      orderBy: { createdAt: "asc" },
      select: { direction: true, body: true },
    });
    expect(order.map((m) => m.direction)).toEqual(["in", "out", "in", "out"]);
  });
});
