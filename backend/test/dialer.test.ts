import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import type { Integrations } from "../src/integrations/index.js";
import { createMemoryStore } from "../src/integrations/r2.js";
import type { SpeechModel } from "../src/integrations/sarvam-tts.js";
import {
  VOBIZ_NONCE_V3,
  VOBIZ_SIGNATURE_V1,
  VOBIZ_SIGNATURE_V3,
  vobizSignatureV1,
  vobizSignatureV3,
  type VobizClient,
} from "../src/integrations/vobiz.js";
import { createInlineQueue } from "../src/lib/queue.js";
import { createAuth } from "../src/modules/auth/auth.js";
import { seedCallTypes } from "../src/modules/dialer/call-types.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { createServices, jobHandlers } from "../src/services.js";
import { del, post, signInWithMicrosoft, type Agent } from "./auth-flow.js";
import { memoryMailer, resetDatabase, silentLogger, testEnv, testPrisma } from "./helpers.js";
import { startMockIdp, type MockIdp } from "./mock-idp.js";

// Team dialer integration tests (MASTER-PLAN §16 scope, Phase 5): the call checks (consent,
// suppression, cold leads, the real-customers switch), the signed Vobiz callbacks with the nonce
// replay cache, the recording decision on a real flow, segment download to R2, playback
// permission and audit, Keep and delete, retention, the mandatory outcome and missed inbound
// calls. Vobiz is a fake; nothing leaves the machine.

const AUTH_TOKEN = "test-vobiz-auth-token-0123456789abcdef";
const BASE = "https://dev-api.test.example";
const env = testEnv({ VOBIZ_AUTH_TOKEN: AUTH_TOKEN, WEBHOOK_BASE_URL: BASE });
const prisma = testPrisma();
const mailer = memoryMailer();
const auth = createAuth({ env, prisma, logger: silentLogger, mailer });

const AGENT_MOBILE = "+919676223939";
const TESTER = "+919626940318";
const CUSTOMER = "+919845012345";
const DID = "+918064264631";

type Placed = { to: string; answerUrl: string; uuid: string };
const placed: Placed[] = [];
const recordingsStarted: string[] = [];
const played: { uuid: string; url: string; legs: string }[] = [];
const deletedAtVobiz: string[] = [];
let n = 0;
const MP3 = Buffer.from([0xff, 0xe3, 0x18, 0xc4, 0x00, 0x00]);

const fakeVobiz: VobizClient = {
  callerId: DID,
  callerId140: null,
  makeCall(input) {
    const uuid = `call-${String(++n)}`;
    placed.push({ to: input.to, answerUrl: input.answerUrl, uuid });
    return Promise.resolve({ callUuid: uuid });
  },
  ownsNumber: (e164) => Promise.resolve(e164 === "+911401234567"),
  hangup: () => Promise.resolve(),
  startRecording(callUuid) {
    recordingsStarted.push(callUuid);
    const id = `rec-${String(++n)}`;
    return Promise.resolve({ recordingId: id, url: `https://media.vobiz.test/${id}.mp3` });
  },
  stopRecording: () => Promise.resolve(),
  play(uuid, url, legs) {
    played.push({ uuid, url, legs });
    return Promise.resolve();
  },
  speak: () => Promise.resolve(),
  downloadRecording: () => Promise.resolve({ bytes: MP3, mime: "audio/mpeg", ext: "mp3" }),
  deleteRecording(id) {
    deletedAtVobiz.push(id);
    return Promise.resolve();
  },
  balance: () => Promise.resolve({ available: 25, currency: "INR" }),
  configureInbound: () => Promise.resolve({ appId: "app-1" }),
};
const fakeTts: SpeechModel = { synthesize: () => Promise.resolve(Buffer.from("RIFF-notice")) };

const store = createMemoryStore("leadbase-files");
const integrations: Integrations = {
  meta: null,
  ai: null,
  sarvam: null,
  vobiz: fakeVobiz,
  tts: fakeTts,
  apify: null,
  store,
  configured: { meta: false, gemini: false, sarvam: false, r2: true, vobiz: true },
};
const services = createServices(prisma, {
  queue: () => queue,
  integrations,
  mailer,
  logger: silentLogger,
  webhookBaseUrl: BASE,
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

let idp: MockIdp;
let admin: Agent;
let adminId: string;
let nonce = 10_000_000_000_000_000_000n;

/** Posts a Vobiz callback as Vobiz does: form body, V1 and V3 signatures with a fresh nonce. */
async function vobiz(
  path: string,
  params: Record<string, string>,
  opts: { nonce?: string; token?: string; tamper?: Record<string, string> } = {},
) {
  const url = `${BASE}${path}`;
  const entries = Object.entries(params);
  const sent = new URLSearchParams({ ...params, ...opts.tamper });
  const use = opts.nonce ?? String(++nonce);
  const res = await request(app)
    .post(path)
    .set("content-type", "application/x-www-form-urlencoded")
    .set(VOBIZ_SIGNATURE_V1, vobizSignatureV1(url, entries, opts.token ?? AUTH_TOKEN))
    .set(VOBIZ_SIGNATURE_V3, vobizSignatureV3(url, use, opts.token ?? AUTH_TOKEN))
    .set(VOBIZ_NONCE_V3, use)
    .send(sent.toString());
  await queue.drain();
  return res;
}

async function setCompliance(over: { teamCallsToCustomers?: boolean } = {}) {
  const value = {
    enquiryDays: 7,
    applicationDays: 90,
    stageBasis: { application: ["proposal_sent"], relationship: ["won"] },
    aiCallsToCustomers: false,
    teamCallsToCustomers: over.teamCallsToCustomers ?? false,
    testNumbers: [TESTER, AGENT_MOBILE],
  };
  await prisma.setting.upsert({
    where: { key: "compliance" },
    create: { key: "compliance", value },
    update: { value },
  });
}

/** A contact with a lead, and a "Phone call" consent unless told otherwise. */
async function contact(
  name: string,
  e164: string,
  over: { consent?: boolean; source?: string; doNotRecord?: boolean; language?: string } = {},
) {
  const c = await prisma.contact.create({
    data: {
      name,
      source: over.source ?? "website",
      doNotRecord: over.doNotRecord ?? false,
      language: over.language ?? "en",
      ownerId: adminId,
      phones: { create: { e164, primary: true } },
      leads: {
        create: { source: over.source ?? "website", serviceInterest: [], ownerId: adminId },
      },
    },
    include: { leads: true },
  });
  if (over.consent !== false)
    await prisma.consent.create({
      data: {
        contactId: c.id,
        leadId: c.leads[0]?.id ?? null,
        channel: "call",
        purpose: "enquiry",
        basis: "enquiry",
        basisStartedAt: new Date(),
        expiresAt: new Date(Date.now() + 6 * 24 * 60 * 60 * 1000),
        wordingVersion: "test",
        wordingText: "test wording",
        source: "website-form",
        grantedAt: new Date(),
      },
    });
  return { contactId: c.id, leadId: c.leads[0]?.id ?? "" };
}

const typeId = async (name: string) =>
  (await prisma.callType.findUniqueOrThrow({ where: { name } })).id;

async function place(contactId: string, type = "Lead call") {
  return post(admin, "/api/dialer/calls", { contactId, callTypeId: await typeId(type) });
}

/** Runs a placed call through Vobiz's callbacks: agent answers, customer answers, hangup. */
async function connect(uuid: string) {
  const answer = await vobiz("/webhooks/vobiz/answer", {
    CallUUID: uuid,
    Direction: "outbound",
    Event: "StartApp",
  });
  await vobiz("/webhooks/vobiz/status", {
    Event: "DialAnswer",
    CallUUID: uuid,
    DialALegUUID: uuid,
    DialBLegUUID: `${uuid}-b`,
  });
  return answer;
}

async function hangup(uuid: string) {
  return vobiz("/webhooks/vobiz/hangup", {
    CallUUID: uuid,
    Event: "Hangup",
    Direction: "outbound",
  });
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
  await seedCallTypes(prisma);
  placed.length = 0;
  recordingsStarted.length = 0;
  played.length = 0;
  deletedAtVobiz.length = 0;
  store.objects.clear();
  await setCompliance();
  await seedAdmins(prisma, ["arun.s@aeternatechlabs.com"], env.ALLOWED_EMAIL_DOMAIN);
  admin = (
    await signInWithMicrosoft(app, idp, {
      email: "arun.s@aeternatechlabs.com",
      name: "Arun S",
      tid: env.MS_TENANT_ID,
    })
  ).agent;
  const user = await prisma.user.update({
    where: { email: "arun.s@aeternatechlabs.com" },
    data: { mobileE164: AGENT_MOBILE, onDuty: true },
  });
  adminId = user.id;
});

describe("call checks before Vobiz dials (§11.4 step 2)", () => {
  it("rings the agent's own mobile first for a listed test number", async () => {
    const { contactId } = await contact("Tester", TESTER);
    const res = await place(contactId);
    expect(res.status).toBe(201);
    expect(placed).toHaveLength(1);
    expect(placed[0]?.to).toBe(AGENT_MOBILE);
    expect(placed[0]?.answerUrl).toBe(`${BASE}/webhooks/vobiz/answer`);
    const audit = await prisma.auditLog.findFirst({ where: { action: "call.placed" } });
    expect(audit?.actorId).toBe(adminId);
  });

  it("blocks a real customer while Team calls to real customers is off", async () => {
    const { contactId } = await contact("Customer", CUSTOMER);
    const res = await place(contactId);
    expect(res.status).toBe(409);
    expect((res.body as { error: { details: { block: string } } }).error.details.block).toBe(
      "real_customers_disabled",
    );
    expect(placed).toHaveLength(0);
  });

  it("blocks a cold lead with the reason shown, even with a consent and the switch on", async () => {
    await setCompliance({ teamCallsToCustomers: true });
    const { contactId } = await contact("Scraped Co", CUSTOMER, { source: "apify" });
    const check = await admin.get(`/api/dialer/check?contactId=${contactId}`);
    expect((check.body as { block: string; reason: string }).block).toBe("cold_lead");
    expect((check.body as { reason: string }).reason).toMatch(/140-series/);
    expect((await place(contactId)).status).toBe(409);
    expect(placed).toHaveLength(0);
  });

  it("blocks a suppressed number and a contact with no relationship basis", async () => {
    const suppressed = await contact("Stopped", TESTER);
    await services.consent.stopAll(suppressed.contactId, "Asked to stop", { actorId: null });
    expect((await place(suppressed.contactId)).status).toBe(409);

    const noBasis = await contact("No consent", AGENT_MOBILE, { consent: false });
    const res = await place(noBasis.contactId);
    expect((res.body as { error: { details: { block: string } } }).error.details.block).toBe(
      "no_basis",
    );
    expect(placed).toHaveLength(0);
  });

  it("an existing client needs no enquiry consent", async () => {
    const { contactId } = await contact("Client", TESTER, { consent: false });
    await prisma.contact.update({ where: { id: contactId }, data: { existingClient: true } });
    expect((await place(contactId)).status).toBe(201);
  });

  it("refuses a support agent without dialer.use", async () => {
    const roleId = (await prisma.role.findUniqueOrThrow({ where: { name: "Support agent" } })).id;
    const inv = await post(admin, "/api/invites", {
      email: "s.upport@aeternatechlabs.com",
      roleId,
    });
    expect(inv.status).toBe(201);
    const token = /token=([\w-]+)/.exec(mailer.sent.at(-1)?.text ?? "")?.[1] ?? "";
    const { agent } = await signInWithMicrosoft(
      app,
      idp,
      { email: "s.upport@aeternatechlabs.com", name: "Support", tid: env.MS_TENANT_ID },
      { inviteToken: token },
    );
    const { contactId } = await contact("Tester", TESTER);
    const res = await post(agent, "/api/dialer/calls", {
      contactId,
      callTypeId: await typeId("Lead call"),
    });
    expect(res.status).toBe(403);
  });
});

describe("signed Vobiz callbacks (§4.3)", () => {
  it("refuses a bad signature, a changed parameter and a replayed nonce", async () => {
    const params = { CallUUID: "x", Event: "Hangup" };
    expect(
      (await vobiz("/webhooks/vobiz/hangup", params, { token: "wrong-token-0000000000000" }))
        .status,
    ).toBe(401);
    expect(
      (await vobiz("/webhooks/vobiz/hangup", params, { tamper: { Event: "Answer" } })).status,
    ).toBe(401);
    expect(
      (
        await request(app)
          .post("/webhooks/vobiz/hangup")
          .set("content-type", "application/x-www-form-urlencoded")
          .send("CallUUID=x")
      ).status,
    ).toBe(401);

    const once = "55555555555555555555";
    expect((await vobiz("/webhooks/vobiz/hangup", params, { nonce: once })).status).toBe(200);
    expect((await vobiz("/webhooks/vobiz/hangup", params, { nonce: once })).status).toBe(401);
  });

  it("processes a retried delivery once", async () => {
    const { contactId } = await contact("Tester", TESTER);
    await place(contactId);
    const uuid = placed[0]?.uuid ?? "";
    await connect(uuid);
    await hangup(uuid);
    await hangup(uuid);
    expect(
      await prisma.webhookEvent.count({
        where: { provider: "vobiz", payload: { path: ["_kind"], equals: "hangup" } },
      }),
    ).toBe(1);
  });
});

describe("the call flow and the recording decision (§11.4 steps 3–6)", () => {
  it("Lead call (Always): dials the customer with the company caller ID, plays the notice, records", async () => {
    const { contactId } = await contact("Tester", TESTER, { language: "kn" });
    await place(contactId);
    const uuid = placed[0]?.uuid ?? "";
    const answer = await connect(uuid);
    expect(answer.text).toContain(`callerId="${DID}"`);
    expect(answer.text).toContain(`<Number>${TESTER}</Number>`);
    expect(answer.text).toContain("/webhooks/vobiz/notice?notice=kn");
    expect(recordingsStarted).toEqual([uuid]);

    const notice = await vobiz("/webhooks/vobiz/notice?notice=kn", { CallUUID: uuid });
    // No R2 URLs in the memory store, so the Kannada clip falls back to Vobiz's English voice.
    expect(notice.text).toContain("<Speak");

    await hangup(uuid);
    const seg = await prisma.callRecording.findFirstOrThrow({
      where: { call: { providerCallId: uuid } },
    });
    await vobiz("/webhooks/vobiz/recording", {
      recording_id: seg.providerRecordingId ?? "",
      record_url: `https://media.vobiz.test/${seg.providerRecordingId ?? ""}.mp3`,
      call_uuid: uuid,
      recording_duration: "42",
    });
    const stored = await prisma.callRecording.findUniqueOrThrow({
      where: { id: seg.id },
      include: { file: true },
    });
    expect(stored.status).toBe("stored");
    expect(stored.durationSec).toBe(42);
    expect(stored.file?.key).toMatch(/^recordings\/team\//);
    expect(store.objects.has(stored.file?.key ?? "")).toBe(true);
    expect(stored.deleteAfter?.getTime()).toBeGreaterThan(Date.now() + 89 * 24 * 60 * 60 * 1000);
    expect(deletedAtVobiz).toEqual([seg.providerRecordingId]);
  });

  it("Confirmation (Never): no notice and no recording", async () => {
    const { contactId } = await contact("Tester", TESTER);
    await place(contactId, "Confirmation");
    const uuid = placed[0]?.uuid ?? "";
    const answer = await connect(uuid);
    expect(answer.text).not.toContain("confirmSound");
    expect(recordingsStarted).toHaveLength(0);
  });

  it("Do not record overrides Record all and Always", async () => {
    await services.settings.setRecording(
      { ...(await services.settings.recording()), recordAll: true },
      { actorId: null },
    );
    const { contactId } = await contact("Objector", TESTER, { doNotRecord: true });
    await place(contactId);
    const uuid = placed[0]?.uuid ?? "";
    const answer = await connect(uuid);
    expect(answer.text).not.toContain("confirmSound");
    expect(recordingsStarted).toHaveLength(0);
    const call = await prisma.call.findUniqueOrThrow({ where: { providerCallId: uuid } });
    expect(call.recordingDecision).toBe("do_not_record");
  });

  it("Record all records a Never call type", async () => {
    await services.settings.setRecording(
      { ...(await services.settings.recording()), recordAll: true },
      { actorId: null },
    );
    const { contactId } = await contact("Tester", TESTER);
    await place(contactId, "Confirmation");
    await connect(placed[0]?.uuid ?? "");
    expect(recordingsStarted).toHaveLength(1);
  });

  it("Agent decides (default off): Record starts a segment with the notice, Stop ends it", async () => {
    const { contactId } = await contact("Client", TESTER);
    const res = await place(contactId, "Client support");
    const callId = (res.body as { call: { id: string } }).call.id;
    const uuid = placed[0]?.uuid ?? "";
    await connect(uuid);
    expect(recordingsStarted).toHaveLength(0);

    const on = await post(admin, `/api/dialer/calls/${callId}/recording`, { on: true });
    expect(on.status).toBe(200);
    expect(recordingsStarted).toHaveLength(1);
    await post(admin, `/api/dialer/calls/${callId}/recording`, { on: false });
    await post(admin, `/api/dialer/calls/${callId}/recording`, { on: true });
    expect(await prisma.callRecording.count({ where: { callId } })).toBe(2);
    expect(
      await prisma.auditLog.count({ where: { action: "recording.started", entityId: callId } }),
    ).toBe(2);
  });

  it("Always types offer no Record/Stop", async () => {
    const { contactId } = await contact("Tester", TESTER);
    const res = await place(contactId);
    const callId = (res.body as { call: { id: string } }).call.id;
    await connect(placed[0]?.uuid ?? "");
    expect((await post(admin, `/api/dialer/calls/${callId}/recording`, { on: false })).status).toBe(
      403,
    );
  });
});

describe("mandatory outcome (§11.4 step 7)", () => {
  it("blocks the next call until an outcome is chosen; Callback creates a task", async () => {
    const { contactId, leadId } = await contact("Tester", TESTER);
    const res = await place(contactId);
    const callId = (res.body as { call: { id: string } }).call.id;
    await connect(placed[0]?.uuid ?? "");
    await hangup(placed[0]?.uuid ?? "");

    const next = await place(contactId);
    expect(next.status).toBe(409);
    expect((next.body as { error: { message: string } }).error.message).toMatch(/outcome/);

    expect(
      (await post(admin, `/api/dialer/calls/${callId}/outcome`, { outcome: "callback" })).status,
    ).toBe(400);
    const done = await post(admin, `/api/dialer/calls/${callId}/outcome`, {
      outcome: "callback",
      callbackAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    expect(done.status).toBe(200);
    expect(await prisma.task.count({ where: { leadId, type: "callback" } })).toBe(1);
    expect((await prisma.lead.findUniqueOrThrow({ where: { id: leadId } })).stage).toBe(
      "contacted",
    );
    expect((await place(contactId)).status).toBe(201);
  });

  /** One connected call to the contact, ended, waiting for its outcome. */
  async function connectedCall(contactId: string) {
    const res = await place(contactId);
    expect(res.status).toBe(201);
    const callId = (res.body as { call: { id: string } }).call.id;
    const uuid = placed.at(-1)?.uuid ?? "";
    await connect(uuid);
    await hangup(uuid);
    return callId;
  }
  const inAnHour = () => new Date(Date.now() + 60 * 60 * 1000).toISOString();

  it("a second Callback replaces the first, so a lead has one open callback (5 Dec 2026)", async () => {
    const { contactId, leadId } = await contact("Tester", TESTER);
    for (let i = 0; i < 2; i++) {
      const callId = await connectedCall(contactId);
      const r = await post(admin, `/api/dialer/calls/${callId}/outcome`, {
        outcome: "callback",
        callbackAt: inAnHour(),
      });
      expect(r.status).toBe(200);
    }
    expect(await prisma.task.count({ where: { leadId, status: "open" } })).toBe(1);
  });

  it("Not interested on the call back needs a reason, closes the callback and loses the lead (5 Dec 2026)", async () => {
    const { contactId, leadId } = await contact("Tester", TESTER);
    const first = await connectedCall(contactId);
    await post(admin, `/api/dialer/calls/${first}/outcome`, {
      outcome: "callback",
      callbackAt: inAnHour(),
    });
    const second = await connectedCall(contactId);
    // A lost lead needs its reason (§10).
    const noReason = await post(admin, `/api/dialer/calls/${second}/outcome`, {
      outcome: "not_interested",
    });
    expect(noReason.status).toBe(400);
    const ok = await post(admin, `/api/dialer/calls/${second}/outcome`, {
      outcome: "not_interested",
      reason: "Price",
    });
    expect(ok.status).toBe(200);
    expect(await prisma.task.count({ where: { leadId, status: "open" } })).toBe(0);
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: leadId } });
    expect(lead).toMatchObject({ stage: "lost", lostReason: "Price", nextActionAt: null });
    expect(await prisma.leadStageHistory.count({ where: { leadId, toStage: "lost" } })).toBe(1);
  });

  it("Wrong number loses the lead with that reason; No answer keeps the callback", async () => {
    const { contactId, leadId } = await contact("Tester", TESTER);
    const first = await connectedCall(contactId);
    await post(admin, `/api/dialer/calls/${first}/outcome`, {
      outcome: "callback",
      callbackAt: inAnHour(),
    });
    // An unanswered call back leaves the callback where it is.
    await place(contactId);
    const unanswered = placed.at(-1)?.uuid ?? "";
    await vobiz("/webhooks/vobiz/answer", { CallUUID: unanswered, Direction: "outbound" });
    await hangup(unanswered);
    expect(await prisma.task.count({ where: { leadId, status: "open" } })).toBe(1);
    const third = await connectedCall(contactId);
    expect(
      (await post(admin, `/api/dialer/calls/${third}/outcome`, { outcome: "wrong_number" })).status,
    ).toBe(200);
    expect(await prisma.task.count({ where: { leadId, status: "open" } })).toBe(0);
    expect(await prisma.lead.findUniqueOrThrow({ where: { id: leadId } })).toMatchObject({
      stage: "lost",
      lostReason: "Wrong number",
    });
  });

  it("Do not contact suppresses the contact on every channel", async () => {
    const { contactId } = await contact("Tester", TESTER);
    const res = await place(contactId);
    const callId = (res.body as { call: { id: string } }).call.id;
    await connect(placed[0]?.uuid ?? "");
    await hangup(placed[0]?.uuid ?? "");
    await post(admin, `/api/dialer/calls/${callId}/outcome`, { outcome: "do_not_contact" });
    const s = await prisma.suppression.findFirstOrThrow({ where: { e164: TESTER } });
    expect(s.channels).toEqual(expect.arrayContaining(["call", "ai_call", "whatsapp", "email"]));
  });

  it("an unanswered customer leg records No answer without asking the agent", async () => {
    const { contactId } = await contact("Tester", TESTER);
    await place(contactId);
    const uuid = placed[0]?.uuid ?? "";
    await vobiz("/webhooks/vobiz/answer", { CallUUID: uuid, Direction: "outbound" });
    await hangup(uuid);
    const call = await prisma.call.findUniqueOrThrow({ where: { providerCallId: uuid } });
    expect(call.status).toBe("no_answer");
    expect(call.outcome).toBe("no_answer");
    expect((await place(contactId)).status).toBe(201);
  });
});

describe("Phone-call fallback (§11.1 step 7)", () => {
  /** Places a call the customer does not answer, then moves it back past the attempt window. */
  async function unanswered(contactId: string) {
    expect((await place(contactId)).status).toBe(201);
    const uuid = placed.at(-1)?.uuid ?? "";
    await vobiz("/webhooks/vobiz/answer", { CallUUID: uuid, Direction: "outbound" });
    await hangup(uuid);
    await prisma.call.update({
      where: { providerCallId: uuid },
      data: { createdAt: new Date(Date.now() - 25 * 60 * 60 * 1000) },
    });
  }
  const fallbackTasks = (leadId: string) =>
    prisma.task.findMany({
      where: { leadId, title: { startsWith: "Send the customer one email" } },
    });

  it("gives the owner one email task after 2 unanswered calls to a website Phone-call lead", async () => {
    const { contactId, leadId } = await contact("Tester", TESTER);
    await prisma.lead.update({ where: { id: leadId }, data: { preferredChannel: "phone" } });
    await unanswered(contactId);
    expect(await fallbackTasks(leadId)).toHaveLength(0);
    await unanswered(contactId);
    const tasks = await fallbackTasks(leadId);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ assigneeId: adminId, contactId, status: "open" });
    // Another unanswered call adds no second task, and nothing goes on WhatsApp.
    await unanswered(contactId);
    expect(await fallbackTasks(leadId)).toHaveLength(1);
    expect(await prisma.message.count()).toBe(0);
  });

  it("does nothing for a website lead that chose another channel", async () => {
    const { contactId, leadId } = await contact("Tester", TESTER);
    await prisma.lead.update({ where: { id: leadId }, data: { preferredChannel: "email" } });
    await unanswered(contactId);
    await unanswered(contactId);
    expect(await fallbackTasks(leadId)).toHaveLength(0);
  });
});

describe("inbound calls (§11.4 step 8)", () => {
  it("rings the on-duty agents with the notice, and a missed call creates a callback task", async () => {
    const answer = await vobiz("/webhooks/vobiz/answer", {
      CallUUID: "in-1",
      Direction: "inbound",
      From: "919845099999",
      To: "918064264631",
    });
    expect(answer.text).toContain(`<Number>${AGENT_MOBILE}</Number>`);
    // The Inbound rule is Always: the caller hears the notice before the agents ring.
    expect(answer.text).toMatch(/<Speak|<Play/);
    await vobiz("/webhooks/vobiz/status?step=1", {
      CallUUID: "in-1",
      DialALegUUID: "in-1",
      DialStatus: "no-answer",
    });
    await vobiz("/webhooks/vobiz/hangup", { CallUUID: "in-1", Direction: "inbound" });
    const call = await prisma.call.findUniqueOrThrow({ where: { providerCallId: "in-1" } });
    expect(call.status).toBe("missed");
    const task = await prisma.task.findFirstOrThrow({ where: { contactId: call.contactId ?? "" } });
    expect(task.type).toBe("callback");
    expect(task.assigneeId).toBe(adminId);
  });
});

describe("calls and recordings: playback, Keep, delete, retention (§3.4, §12)", () => {
  async function recordedCall() {
    const { contactId } = await contact("Tester", TESTER);
    await place(contactId);
    const uuid = placed[0]?.uuid ?? "";
    await connect(uuid);
    await hangup(uuid);
    const seg = await prisma.callRecording.findFirstOrThrow({
      where: { call: { providerCallId: uuid } },
    });
    await vobiz("/webhooks/vobiz/recording", {
      recording_id: seg.providerRecordingId ?? "",
      record_url: "https://media.vobiz.test/r.mp3",
      call_uuid: uuid,
    });
    return seg.id;
  }

  it("lists team calls with filters and audits every playback and download", async () => {
    const segId = await recordedCall();
    const list = await admin.get("/api/call-log?channel=human&recorded=yes");
    expect((list.body as { total: number }).total).toBe(1);
    expect((await admin.get("/api/call-log?channel=ai")).body).toMatchObject({ total: 0 });

    const link = await post(admin, `/api/recordings/${segId}/link`, { kind: "play" });
    expect(link.status).toBe(200);
    const stream = await admin.get((link.body as { url: string }).url);
    expect(stream.status).toBe(200);
    await post(admin, `/api/recordings/${segId}/link`, { kind: "download" });
    expect(await prisma.auditLog.count({ where: { action: "recording.played" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "recording.downloaded" } })).toBe(1);
  });

  it("a lead gen agent cannot download, nor play another agent's contact", async () => {
    const segId = await recordedCall();
    const roleId = (await prisma.role.findUniqueOrThrow({ where: { name: "Lead gen agent" } })).id;
    await post(admin, "/api/invites", { email: "l.gen@aeternatechlabs.com", roleId });
    const token = /token=([\w-]+)/.exec(mailer.sent.at(-1)?.text ?? "")?.[1] ?? "";
    const { agent } = await signInWithMicrosoft(
      app,
      idp,
      { email: "l.gen@aeternatechlabs.com", name: "Lead Gen", tid: env.MS_TENANT_ID },
      { inviteToken: token },
    );
    expect((await post(agent, `/api/recordings/${segId}/link`, { kind: "download" })).status).toBe(
      403,
    );
    expect((await post(agent, `/api/recordings/${segId}/link`, { kind: "play" })).status).toBe(404);
    expect(await prisma.auditLog.count({ where: { action: "recording.played" } })).toBe(0);
  });

  it("retention deletes expired recordings unless marked Keep; admins delete early", async () => {
    const segId = await recordedCall();
    await post(admin, `/api/recordings/${segId}/keep`, { keep: true });
    await prisma.callRecording.update({ where: { id: segId }, data: { deleteAfter: new Date(0) } });
    expect((await services.recordings.applyRetention()).deleted).toBe(0);

    await post(admin, `/api/recordings/${segId}/keep`, { keep: false });
    await prisma.callRecording.update({ where: { id: segId }, data: { deleteAfter: new Date(0) } });
    expect((await services.recordings.applyRetention()).deleted).toBe(1);
    const gone = await prisma.callRecording.findUniqueOrThrow({ where: { id: segId } });
    expect(gone.status).toBe("deleted");
    expect(gone.deletedReason).toBe("retention");
    expect(store.objects.size).toBe(0);
  });

  it("an admin deletes a recording early, audited; the call row stays", async () => {
    const segId = await recordedCall();
    expect((await del(admin, `/api/recordings/${segId}`)).status).toBe(204);
    const seg = await prisma.callRecording.findUniqueOrThrow({ where: { id: segId } });
    expect(seg.status).toBe("deleted");
    expect(seg.deletedReason).toBe("admin");
    expect(store.objects.size).toBe(0);
    expect(await prisma.auditLog.count({ where: { action: "recording.deleted" } })).toBe(1);
  });

  it("retention covers AI call recordings too", async () => {
    const file = await prisma.file.create({
      data: {
        bucket: "leadbase-files",
        key: "recordings/ai/x.wav",
        mime: "audio/wav",
        size: 4,
        sha256: "x",
        purpose: "recording",
      },
    });
    await store.put(file.key, Buffer.from("RIFF"), "audio/wav");
    await prisma.call.create({
      data: {
        channel: "ai",
        direction: "outbound",
        providerCallId: "ai-1",
        e164: TESTER,
        status: "connected",
        recordings: { create: { fileId: file.id, deleteAfter: new Date(0) } },
      },
    });
    expect((await services.recordings.applyRetention()).deleted).toBe(1);
    expect(store.objects.has(file.key)).toBe(false);
  });
});
