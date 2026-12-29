import { createHmac } from "node:crypto";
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
import type { PlivoClient } from "../src/integrations/plivo.js";
import { createInlineQueue } from "../src/lib/queue.js";
import { createAuth } from "../src/modules/auth/auth.js";
import { seedCallTypes } from "../src/modules/dialer/call-types.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { createServices, jobHandlers } from "../src/services.js";
import { APP, csrfToken, del, post, signInWithMicrosoft, type Agent } from "./auth-flow.js";
import { memoryMailer, resetDatabase, silentLogger, testEnv, testPrisma } from "./helpers.js";
import { startMockIdp, type MockIdp } from "./mock-idp.js";

// Team dialer integration tests (MASTER-PLAN §16 scope, Phase 5): the call checks (consent,
// suppression, cold leads, the real-customers switch), the signed Vobiz callbacks with the nonce
// replay cache, the recording decision on a real flow, segment download to R2, playback
// permission and audit, Keep and delete, retention, the mandatory outcome and missed inbound
// calls. Vobiz is a fake; nothing leaves the machine.

const AUTH_TOKEN = "test-vobiz-auth-token-0123456789abcdef";
const PLIVO_TOKEN = "synthetic-plivo-auth-token-0123456789";
const BASE = "https://dev-api.test.example";
const env = testEnv({
  VOBIZ_AUTH_TOKEN: AUTH_TOKEN,
  PLIVO_AUTH_TOKEN: PLIVO_TOKEN,
  WEBHOOK_BASE_URL: BASE,
});
const prisma = testPrisma();
const mailer = memoryMailer();
const auth = createAuth({ env, prisma, logger: silentLogger, mailer });

const AGENT_MOBILE = "+919676223939";
const TESTER = "+919626940318";
const CUSTOMER = "+919845012345";
const DID = "+918064264631";

type Placed = { to: string; answerUrl: string; uuid: string };
const placed: Placed[] = [];
const plivoPlaced: { to: string; from: string | undefined; answerUrl: string }[] = [];
const plivoRecordingsStarted: string[] = [];
const recordingsStarted: string[] = [];
const played: { uuid: string; url: string; legs: string }[] = [];
const deletedAtVobiz: string[] = [];
let n = 0;
const MP3 = Buffer.from([0xff, 0xe3, 0x18, 0xc4, 0x00, 0x00]);

const fakeVobiz: VobizClient = {
  callerId: DID,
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
const fakePlivo: PlivoClient = {
  callerId: DID,
  makeCall(input) {
    plivoPlaced.push({ to: input.to, from: input.from, answerUrl: input.answerUrl });
    return Promise.resolve({ requestUuid: `plivo-request-${String(plivoPlaced.length)}` });
  },
  ownsNumber: (e164) => Promise.resolve(e164 === DID || e164 === "+911407654321"),
  cancelRequest: () => Promise.resolve(),
  hangup: () => Promise.resolve(),
  startRecording(uuid) {
    plivoRecordingsStarted.push(uuid);
    return Promise.resolve({
      recordingId: "plivo-recording-e2e",
      url: "https://s3.amazonaws.com/recordings_e2e/file.mp3",
    });
  },
  stopRecording: () => Promise.resolve(),
  play: () => Promise.resolve(),
  speak: () => Promise.resolve(),
  downloadRecording: () => Promise.resolve({ bytes: MP3, mime: "audio/mpeg", ext: "mp3" }),
  deleteRecording: () => Promise.resolve(),
  balance: () => Promise.resolve({ available: 10, currency: "unknown" }),
  configureInbound: () => Promise.resolve({ appId: "plivo-inbound-app", previousAppId: null }),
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
const plivoIntegrations: Integrations = {
  ...integrations,
  plivo: fakePlivo,
  humanCallProvider: "plivo",
  plivoMode: "test",
  plivoMaxLegs: 2,
  plivoOutboundCps: 10,
  configured: { ...integrations.configured, plivo: true },
};
const plivoServices = createServices(prisma, {
  integrations: plivoIntegrations,
  mailer,
  logger: silentLogger,
  webhookBaseUrl: BASE,
});
const plivoQueue = createInlineQueue(() => jobHandlers(plivoServices), silentLogger);
const plivoApp = createApp({
  env,
  prisma,
  logger: silentLogger,
  mailer,
  auth,
  queue: plivoQueue,
  services: plivoServices,
  rateLimits: { authPerMinute: 10_000, apiPerMinute: 10_000, webhookPerMinute: 10_000 },
});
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

let plivoNonce = 0;
async function plivoPost(
  path: string,
  fields: Record<string, string>,
  query: Record<string, string> = {},
) {
  const nonceValue = `plivo-offline-${Date.now()}-${++plivoNonce}`;
  const url = new URL(path, BASE);
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value);
  const canonicalQuery = [...url.searchParams]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("&");
  const canonicalFields = Object.keys(fields)
    .sort()
    .map((key) => `${key}${fields[key] ?? ""}`)
    .join("");
  const canonical = `${url.origin}${url.pathname}${canonicalQuery ? `?${canonicalQuery}.` : Object.keys(fields).length ? "?" : ""}${canonicalFields}.${nonceValue}`;
  const signature = createHmac("sha256", PLIVO_TOKEN).update(canonical).digest("base64");
  return request(plivoApp)
    .post(`${url.pathname}${url.search}`)
    .set("content-type", "application/x-www-form-urlencoded")
    .set("X-Plivo-Signature-V3", signature)
    .set("X-Plivo-Signature-V3-Nonce", nonceValue)
    .send(new URLSearchParams(fields).toString());
}

async function setCompliance(
  over: { teamCallsToCustomers?: boolean; testNumbers?: string[]; ordinaryUntil140?: boolean } = {},
) {
  const value = {
    enquiryDays: 7,
    applicationDays: 90,
    stageBasis: { application: ["proposal_sent"], relationship: ["won"] },
    aiCallsToCustomers: false,
    teamCallsToCustomers: over.teamCallsToCustomers ?? false,
    testNumbers: over.testNumbers ?? [TESTER, AGENT_MOBILE],
    ordinaryUntil140: over.ordinaryUntil140 ?? false,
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

async function place(
  contactId: string,
  type = "Lead call",
  recordingPreference: "default" | "record" | "skip" = "default",
) {
  return post(admin, "/api/dialer/calls", {
    contactId,
    callTypeId: await typeId(type),
    recordingPreference,
  });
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
  plivoPlaced.length = 0;
  plivoRecordingsStarted.length = 0;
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

  it("keeps ordinary and 140 routing separate on the selected provider", async () => {
    const { contactId } = await contact("Outreach", TESTER);
    const callTypeId = await typeId("Sales outreach");
    const path = `/api/dialer/check?contactId=${contactId}&callTypeId=${callTypeId}`;
    expect((await admin.get(path)).body).toMatchObject({ block: "no_promotional_consent" });
    const permission = await post(admin, `/api/contacts/${contactId}/consents`, {
      channels: ["call"],
      purpose: "promotional",
      evidence: "Customer opted into promotional phone calls on the test form.",
    });
    expect(permission.status).toBe(201);
    // A listed test number may use the ordinary number before a 140 number exists.
    expect((await admin.get(path)).body).toMatchObject({
      block: null,
      callerId: DID,
      series: "ordinary",
    });
    await services.settings.setNumbers(
      {
        ...(await services.settings.numbers()),
        vobiz140: "+911401234567",
        plivo140: "+911407654321",
      },
      { actorId: adminId },
    );
    expect((await admin.get(path)).body).toMatchObject({
      callerId: "+911401234567",
      series: "140",
    });
    const plivoAdmin = (
      await signInWithMicrosoft(plivoApp, idp, {
        email: "arun.s@aeternatechlabs.com",
        name: "Arun S",
        tid: env.MS_TENANT_ID,
      })
    ).agent;
    expect((await plivoAdmin.get(path)).body).toMatchObject({
      callerId: "+911407654321",
      block: null,
    });
    expect((await post(plivoAdmin, "/api/dialer/calls", { contactId, callTypeId })).status).toBe(
      201,
    );
    expect(plivoPlaced[0]?.from).toBe("+911407654321");
    const routed = await prisma.call.findFirstOrThrow({ where: { contactId } });
    expect(routed).toMatchObject({ callerId: "+911407654321", numberSeries: "140" });
    const { contactId: serviceId } = await contact("Service", TESTER);
    expect((await plivoAdmin.get(`/api/dialer/check?contactId=${serviceId}`)).body).toMatchObject({
      callerId: DID,
      series: "ordinary",
    });
  });

  it("an existing client needs no enquiry consent", async () => {
    const { contactId } = await contact("Client", TESTER, { consent: false });
    await prisma.contact.update({ where: { id: contactId }, data: { existingClient: true } });
    expect((await place(contactId)).status).toBe(201);
  });

  it("rings the guest for an in-scope lead and uses consent for the same lead", async () => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "Lead gen agent" } });
    const team = await prisma.team.create({ data: { name: "Dialer guest team" } });
    const oid = "f83766ec-94e5-45b6-b4d1-c2b58665152e";
    const guest = await prisma.user.create({
      data: {
        email: "dialer@partner.example",
        name: "Guest agent",
        roleId: role.id,
        teamId: team.id,
        businessLineIds: ["bl_tech_services"],
        mobileE164: AGENT_MOBILE,
        entraGuestOid: oid,
        accounts: { create: { providerId: "microsoft", accountId: oid } },
      },
    });
    const { agent } = await signInWithMicrosoft(app, idp, {
      email: guest.email,
      name: guest.name,
      tid: env.MS_TENANT_ID,
      oid,
      userType: "Guest",
    });
    const target = await prisma.contact.create({
      data: {
        name: "Scoped company",
        source: "website",
        ownerId: guest.id,
        phones: { create: { e164: TESTER, primary: true } },
      },
    });
    const lead = (businessLineId: string) =>
      prisma.lead.create({
        data: { contactId: target.id, ownerId: guest.id, source: "website", businessLineId },
      });
    const allowed = await lead("bl_tech_services");
    const restricted = await lead("bl_study_abroad");
    const consent = {
      contactId: target.id,
      channel: "call",
      purpose: "enquiry",
      basis: "enquiry",
      wordingVersion: "dialer-test",
      wordingText: "Synthetic test approval",
      source: "website-form",
      grantedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    };
    await prisma.consent.create({ data: { ...consent, leadId: restricted.id } });
    const check = (id: string) =>
      agent.get("/api/dialer/check?contactId=" + target.id + "&leadId=" + id);
    const callTypeId = await typeId("Lead call");
    const dial = (id: string) =>
      post(agent, "/api/dialer/calls", {
        contactId: target.id,
        leadId: id,
        callTypeId,
      });
    expect((await check(restricted.id)).status).toBe(404);
    expect((await dial(restricted.id)).status).toBe(404);
    expect((await check(allowed.id)).body).toMatchObject({ block: "no_basis" });
    expect((await dial(allowed.id)).status).toBe(409);
    expect(placed).toHaveLength(0);
    const queue = await agent.get("/api/dialer/queue");
    expect(queue.status).toBe(200);
    expect(queue.body.leads).toMatchObject([{ id: allowed.id, block: "no_basis" }]);
    await prisma.consent.create({ data: { ...consent, leadId: allowed.id } });
    const placedCall = await dial(allowed.id);
    expect(placedCall.status).toBe(201);
    expect(placed).toHaveLength(1);
    expect(placed[0]?.to).toBe(AGENT_MOBILE);
    expect((await agent.get("/api/dialer/current")).body.call.id).toBe(placedCall.body.call.id);
    const call = await prisma.call.findUniqueOrThrow({ where: { id: placedCall.body.call.id } });
    expect(call).toMatchObject({ leadId: allowed.id, contactId: target.id, agentId: guest.id });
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

describe("calling numbers (OUTREACH-BLUEPRINT §2)", () => {
  const salesCheck = async (contactId: string) =>
    (
      await admin.get(
        `/api/dialer/check?contactId=${contactId}&callTypeId=${await typeId("Sales outreach")}`,
      )
    ).body as { block: string | null; callerId: string | null; series: string; reason: string };
  const serviceCheck = async (contactId: string) =>
    (await admin.get(`/api/dialer/check?contactId=${contactId}`)).body as {
      block: string | null;
      callerId: string | null;
    };
  const alerts = () =>
    prisma.notification.findMany({
      where: { userId: adminId, title: { startsWith: "Promotional" } },
    });

  async function promotionalConsent(contactId: string) {
    await prisma.consent.create({
      data: {
        contactId,
        channel: "call",
        purpose: "promotional",
        wordingVersion: "test",
        wordingText: "test wording",
        source: "manual",
        grantedAt: new Date(),
      },
    });
  }

  /** Promotional calls already made from the ordinary number today. */
  async function promotionalCalls(n: number, answered: boolean) {
    await prisma.call.createMany({
      data: Array.from({ length: n }, (_, i) => ({
        channel: "human",
        direction: "outbound",
        purpose: "promotional",
        numberSeries: "ordinary",
        telephonyProvider: "vobiz",
        callerId: DID,
        e164: `+9198450${String(10_000 + i)}`,
        providerCallId: `seed-promotional-${String(i)}`,
        status: answered ? "completed" : "no_answer",
        startedAt: new Date(),
        answeredAt: answered ? new Date() : null,
        endedAt: new Date(),
      })),
    });
  }

  it("blocks a promotional call with no 140 number until the ordinary number is allowed", async () => {
    // Calling hours all day, so the real customer is not blocked by the clock.
    await services.settings.setHours(
      {
        ...(await services.settings.hours()),
        outbound: { days: [0, 1, 2, 3, 4, 5, 6], start: "00:00", end: "23:59" },
      },
      { actorId: adminId },
    );
    await setCompliance({ teamCallsToCustomers: true });
    const { contactId } = await contact("Customer", CUSTOMER);
    await promotionalConsent(contactId);
    const blocked = await salesCheck(contactId);
    expect(blocked).toMatchObject({ block: "no_140_caller_id", callerId: null });
    expect(blocked.reason).toMatch(/Settings → Compliance/);
    expect((await place(contactId, "Sales outreach")).status).toBe(409);
    // A service call never needs a 140 number.
    expect(await serviceCheck(contactId)).toMatchObject({ block: null, callerId: DID });

    await setCompliance({ teamCallsToCustomers: true, ordinaryUntil140: true });
    expect(await salesCheck(contactId)).toMatchObject({
      block: null,
      callerId: DID,
      series: "ordinary",
    });
    expect((await place(contactId, "Sales outreach")).status).toBe(201);
    expect(await prisma.call.findFirstOrThrow({ where: { contactId } })).toMatchObject({
      purpose: "promotional",
      numberSeries: "ordinary",
      callerId: DID,
    });
  });

  it("lets an admin turn on Prospect calls with the switch on and no 140 number", async () => {
    const putCompliance = async (over: Record<string, unknown>) => {
      const token = await csrfToken(admin);
      const body = { ...(await services.settings.compliance()), ...over };
      return admin
        .put("/api/settings/compliance")
        .set("origin", APP)
        .set("x-csrf-token", token)
        .send(body);
    };
    expect((await putCompliance({ prospectCalls: true })).status).toBe(400);
    expect((await putCompliance({ ordinaryUntil140: true, prospectCalls: true })).status).toBe(200);
    expect(await services.settings.compliance()).toMatchObject({
      ordinaryUntil140: true,
      prospectCalls: true,
    });
    expect(
      await prisma.auditLog.count({ where: { action: "compliance.ordinary_until_140" } }),
    ).toBe(1);
  });

  it("stops promotional calls on a number at its daily cap and alerts admins once; service calls continue", async () => {
    const { contactId } = await contact("Tester", TESTER);
    await promotionalConsent(contactId);
    await services.settings.setNumbers(
      { ...(await services.settings.numbers()), caps: { vobiz: 2, plivo: 200, sarvam: 200 } },
      { actorId: adminId },
    );
    await promotionalCalls(2, true);
    expect(await salesCheck(contactId)).toMatchObject({
      block: "promotional_cap_reached",
      callerId: null,
    });
    expect((await place(contactId, "Sales outreach")).status).toBe(409);
    expect(await alerts()).toHaveLength(1);
    expect(await serviceCheck(contactId)).toMatchObject({ block: null, callerId: DID });
    expect((await place(contactId, "Lead call")).status).toBe(201);
  });

  it("pauses promotional calls after 30 attempts with fewer than 5% connected; service calls continue", async () => {
    const { contactId } = await contact("Tester", TESTER);
    await promotionalConsent(contactId);
    await promotionalCalls(30, false);
    expect(await salesCheck(contactId)).toMatchObject({ block: "promotional_paused" });
    const sent = await alerts();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.title).toMatch(/paused/);
    expect(await serviceCheck(contactId)).toMatchObject({ block: null, callerId: DID });
    await prisma.call.updateMany({
      where: { callerId: DID, purpose: "promotional" },
      data: { status: "completed", answeredAt: new Date() },
    });
    expect(await salesCheck(contactId)).toMatchObject({ block: "promotional_paused" });
  });
});

describe("Plivo inbound test-mode routing", () => {
  it("creates one provider-owned inbound call, announces recording, and ignores a duplicate answer", async () => {
    const fields = {
      CallUUID: "plivo-inbound-call-1",
      RequestUUID: "plivo-inbound-request-1",
      Direction: "inbound",
      From: TESTER,
      To: DID,
    };
    const first = await plivoPost("/webhooks/plivo/answer", fields);
    expect(first.status).toBe(200);
    const call = await prisma.call.findFirst({
      where: { telephonyProvider: "plivo", providerCallId: "plivo:plivo-inbound-call-1" },
    });
    expect(call).toMatchObject({ direction: "inbound", status: "dialing_agent" });
    expect(first.text).toContain("<Speak");
    expect(first.text).toContain("<Dial");
    expect(first.text.indexOf("<Speak")).toBeLessThan(first.text.indexOf("<Dial"));
    expect(first.text).toContain(`<Number>${AGENT_MOBILE}</Number>`);
    if (!call) throw new Error("Expected the inbound Plivo call row.");
    expect(call.recordingDecision).toBe("always");

    const retry = await plivoPost("/webhooks/plivo/answer", fields);
    expect(retry.status).toBe(200);
    expect(retry.text).toContain("<Hangup");
    expect(
      await prisma.call.count({
        where: { telephonyProvider: "plivo", providerCallId: "plivo:plivo-inbound-call-1" },
      }),
    ).toBe(1);
  });

  it("hangs up for an unapproved caller or an unbound DID without creating a call", async () => {
    const unknownCaller = await plivoPost("/webhooks/plivo/answer", {
      CallUUID: "plivo-inbound-unknown-caller",
      Direction: "inbound",
      From: CUSTOMER,
      To: DID,
    });
    expect(unknownCaller.text).toContain("<Hangup");
    const unknownDid = await plivoPost("/webhooks/plivo/answer", {
      CallUUID: "plivo-inbound-unknown-did",
      Direction: "inbound",
      From: TESTER,
      To: CUSTOMER,
    });
    expect(unknownDid.text).toContain("<Hangup");
    expect(await prisma.call.count({ where: { telephonyProvider: "plivo" } })).toBe(0);
  });
});

describe("Plivo outbound recorded call lifecycle", () => {
  it("uses the selected Plivo provider for an authorized test prospect and rechecks its owner", async () => {
    const plivoAgent = (
      await signInWithMicrosoft(plivoApp, idp, {
        email: "arun.s@aeternatechlabs.com",
        name: "Arun S",
        tid: env.MS_TENANT_ID,
      })
    ).agent;
    await prisma.user.update({ where: { id: adminId }, data: { callMode: "automatic" } });
    const line = await prisma.businessLine.findFirstOrThrow({ select: { id: true } });
    const prospect = await prisma.prospect.create({
      data: {
        businessLineId: line.id,
        name: "Plivo test prospect",
        e164: TESTER,
        status: "assigned",
        ownerId: adminId,
        assignedAt: new Date(),
        assignedBy: "manual",
      },
    });
    const converted = await contact("Converted", TESTER, { doNotRecord: true });
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: {
        status: "converted",
        convertedContactId: converted.contactId,
        convertedLeadId: converted.leadId,
      },
    });
    const check = await plivoAgent.get(`/api/sourcing/prospects/${prospect.id}/call-check`);
    expect(check.body).toMatchObject({ doNotRecord: true });
    const placedResponse = await post(plivoAgent, `/api/sourcing/prospects/${prospect.id}/call`, {
      recordingPreference: "record",
      callTypeId: await typeId("Lead call"),
    });
    expect(placedResponse.status).toBe(201);
    expect(plivoPlaced).toHaveLength(1);
    expect(plivoPlaced[0]).toMatchObject({ to: AGENT_MOBILE, from: DID });
    const answerUrl = new URL(plivoPlaced[0]?.answerUrl ?? "https://invalid.example");
    const attempt = answerUrl.searchParams.get("attempt");
    if (!attempt) throw new Error("Expected a Plivo attempt correlation.");
    const answer = await plivoPost(
      "/webhooks/plivo/answer",
      {
        CallUUID: "plivo-prospect-agent-leg",
        RequestUUID: "plivo-request-1",
        Direction: "outbound",
        From: DID,
        To: AGENT_MOBILE,
      },
      { attempt },
    );
    expect(answer.text).toContain(`<Number>${TESTER}</Number>`);
    expect(answer.text).not.toContain("confirmSound");
    expect(
      await prisma.call.findFirstOrThrow({ where: { providerAttemptId: attempt } }),
    ).toMatchObject({
      telephonyProvider: "plivo",
      numberSeries: "ordinary",
      prospectId: prospect.id,
      recordingDecision: "do_not_record",
    });
  });

  it("uses the signed attempt to reconcile a hangup before the live call UUID is stored", async () => {
    const plivoAdmin = (
      await signInWithMicrosoft(plivoApp, idp, {
        email: "arun.s@aeternatechlabs.com",
        name: "Arun S",
        tid: env.MS_TENANT_ID,
      })
    ).agent;
    const { contactId } = await contact("Early hangup contact", TESTER);
    const created = await post(plivoAdmin, "/api/dialer/calls", {
      contactId,
      callTypeId: await typeId("Lead call"),
    });
    expect(created.status).toBe(201);
    const answerUrl = new URL(plivoPlaced[0]?.answerUrl ?? "https://invalid.example");
    const attempt = answerUrl.searchParams.get("attempt");
    if (!attempt) throw new Error("Expected a Plivo attempt correlation.");
    const res = await plivoPost(
      "/webhooks/plivo/hangup",
      { RequestUUID: "plivo-request-1", CallStatus: "no-answer" },
      { attempt },
    );
    expect(res.status).toBe(200);
    const call = await prisma.call.findFirstOrThrow({ where: { providerAttemptId: attempt } });
    expect(call.status).toBe("agent_no_answer");
    expect(call.endedAt).not.toBeNull();
    expect(call.providerReservedLegs).toBe(0);
  });

  it("reserves the shared leg cap before starting a second agent's call", async () => {
    const secondMobile = "+919876540321";
    await setCompliance({ testNumbers: [TESTER, AGENT_MOBILE, secondMobile] });
    await seedAdmins(prisma, ["second.agent@aeternatechlabs.com"], env.ALLOWED_EMAIL_DOMAIN);
    await prisma.user.update({
      where: { email: "second.agent@aeternatechlabs.com" },
      data: { mobileE164: secondMobile, onDuty: true },
    });
    const secondAgent = (
      await signInWithMicrosoft(plivoApp, idp, {
        email: "second.agent@aeternatechlabs.com",
        name: "Second Agent",
        tid: env.MS_TENANT_ID,
      })
    ).agent;
    const firstAgent = (
      await signInWithMicrosoft(plivoApp, idp, {
        email: "arun.s@aeternatechlabs.com",
        name: "Arun S",
        tid: env.MS_TENANT_ID,
      })
    ).agent;
    const firstContact = await contact("First Plivo contact", TESTER);
    const secondContact = await contact("Second Plivo contact", TESTER);
    const callTypeId = await typeId("Lead call");
    expect(
      (
        await post(firstAgent, "/api/dialer/calls", {
          contactId: firstContact.contactId,
          callTypeId,
        })
      ).status,
    ).toBe(201);
    const second = await post(secondAgent, "/api/dialer/calls", {
      contactId: secondContact.contactId,
      callTypeId,
    });
    expect(second.status).toBe(409);
    expect((second.body as { error: { message: string } }).error.message).toMatch(/capacity/i);
    expect(plivoPlaced).toHaveLength(1);
    expect(
      await prisma.call.aggregate({
        where: { telephonyProvider: "plivo", endedAt: null },
        _sum: { providerReservedLegs: true },
      }),
    ).toMatchObject({ _sum: { providerReservedLegs: 2 } });
  });

  it("rings agent first, requires the notice confirmation, then starts recording after bridge", async () => {
    const plivoAdmin = (
      await signInWithMicrosoft(plivoApp, idp, {
        email: "arun.s@aeternatechlabs.com",
        name: "Arun S",
        tid: env.MS_TENANT_ID,
      })
    ).agent;
    const { contactId } = await contact("Plivo test contact", TESTER);
    const created = await post(plivoAdmin, "/api/dialer/calls", {
      contactId,
      callTypeId: await typeId("Lead call"),
    });
    expect(created.status).toBe(201);
    expect(plivoPlaced).toHaveLength(1);
    expect(plivoPlaced[0]).toMatchObject({ to: AGENT_MOBILE, from: DID });

    const answerUrl = new URL(plivoPlaced[0]?.answerUrl ?? "https://invalid.example");
    const attempt = answerUrl.searchParams.get("attempt");
    expect(attempt).toMatch(/^[0-9a-f-]{36}$/i);
    if (!attempt) throw new Error("Expected a Plivo attempt correlation.");
    const answered = await plivoPost(
      "/webhooks/plivo/answer",
      {
        CallUUID: "plivo-agent-call-1",
        RequestUUID: "plivo-request-1",
        Direction: "outbound",
        From: DID,
        To: AGENT_MOBILE,
      },
      { attempt },
    );
    expect(answered.text).toContain("confirmSound=");
    expect(answered.text).toContain('confirmKey="1"');
    expect(answered.text).toContain("/webhooks/plivo/notice");

    const notice = await plivoPost(
      "/webhooks/plivo/notice",
      { CallUUID: "plivo-customer-call-1" },
      { attempt, notice: "en" },
    );
    expect(notice.text).toContain("press 1 to continue");
    expect(notice.text).toContain("This call is recorded for quality and our records.");

    const connected = await plivoPost(
      "/webhooks/plivo/status",
      {
        CallUUID: "plivo-agent-call-1",
        RequestUUID: "plivo-request-1",
        DialAction: "connected",
        DialALegUUID: "plivo-agent-call-1",
        DialBLegUUID: "plivo-customer-call-1",
        DialBLegStatus: "answer",
      },
      { attempt },
    );
    expect(connected.status).toBe(200);
    expect(plivoRecordingsStarted).toEqual(["plivo-agent-call-1"]);

    const action = await plivoPost(
      "/webhooks/plivo/status",
      {
        CallUUID: "plivo-agent-call-1",
        RequestUUID: "plivo-request-1",
        DialALegUUID: "plivo-agent-call-1",
        DialBLegUUID: "plivo-customer-call-1",
        DialStatus: "completed",
        DialBLegStatus: "completed",
      },
      { attempt, step: "0" },
    );
    expect(action.text).toContain("<Hangup");
    expect(plivoRecordingsStarted).toEqual(["plivo-agent-call-1"]);
    const call = await prisma.call.findFirstOrThrow({
      where: { telephonyProvider: "plivo", providerCallId: "plivo:plivo-agent-call-1" },
      include: { recordings: true },
    });
    expect(call.recordingOn).toBe(true);
    expect(call.recordings[0]?.providerRecordingId).toBe("plivo:plivo-recording-e2e");
    const callback = await plivoPost("/webhooks/plivo/recording", {
      call_uuid: "plivo-agent-call-1",
      recording_id: "plivo-recording-e2e",
      record_url: "https://s3.amazonaws.com/recordings_e2e/file.mp3",
      recording_duration_ms: "42000",
    });
    expect(callback.status).toBe(200);
    await plivoServices.dialer.sweep();
    const segment = await prisma.callRecording.findFirstOrThrow({ where: { callId: call.id } });
    expect(segment).toMatchObject({ status: "stored", durationSec: 42 });
    const link = await post(plivoAdmin, `/api/recordings/${segment.id}/link`, { kind: "play" });
    expect(link.status).toBe(200);
    const playback = await plivoAdmin.get((link.body as { url: string }).url);
    expect(playback.status).toBe(200);
    expect(playback.body).toEqual(MP3);
  });

  it("honors a per-call no-record choice before starting the Plivo leg", async () => {
    const plivoAdmin = (
      await signInWithMicrosoft(plivoApp, idp, {
        email: "arun.s@aeternatechlabs.com",
        name: "Arun S",
        tid: env.MS_TENANT_ID,
      })
    ).agent;
    const { contactId } = await contact("Plivo no-record contact", TESTER);
    const created = await post(plivoAdmin, "/api/dialer/calls", {
      contactId,
      callTypeId: await typeId("Lead call"),
      recordingPreference: "skip",
    });
    expect(created.status).toBe(201);
    const call = await prisma.call.findFirstOrThrow({
      where: { telephonyProvider: "plivo", contactId, direction: "outbound" },
    });
    expect(call.recordingDecision).toBe("call_off");

    const answerUrl = new URL(plivoPlaced[0]?.answerUrl ?? "https://invalid.example");
    const attempt = answerUrl.searchParams.get("attempt");
    if (!attempt) throw new Error("Expected a Plivo attempt correlation.");
    const connected = await plivoPost(
      "/webhooks/plivo/status",
      {
        CallUUID: "plivo-agent-no-record",
        RequestUUID: "plivo-request-1",
        DialAction: "connected",
        DialALegUUID: "plivo-agent-no-record",
        DialBLegUUID: "plivo-customer-no-record",
        DialBLegStatus: "answer",
      },
      { attempt },
    );
    expect(connected.status).toBe(200);
    expect(plivoRecordingsStarted).toEqual([]);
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

  it("records a Confirmation call when the agent chooses recording for that call", async () => {
    const { contactId } = await contact("Tester", TESTER);
    await place(contactId, "Confirmation", "record");
    const uuid = placed[0]?.uuid ?? "";
    const answer = await connect(uuid);
    expect(answer.text).toContain("/webhooks/vobiz/notice");
    expect(recordingsStarted).toEqual([uuid]);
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

  it("uses the saved email follow-up threshold and never duplicates an existing task", async () => {
    const { contactId, leadId } = await contact("Tester", TESTER);
    await prisma.lead.update({ where: { id: leadId }, data: { preferredChannel: "phone" } });
    const { dialer: settings } = (await admin.get("/api/settings/dialer")).body as {
      dialer: Awaited<ReturnType<typeof services.settings.dialer>>;
    };
    const saveThreshold = async (threshold: number) => {
      const token = await csrfToken(admin);
      return admin
        .put("/api/settings/dialer")
        .set("origin", env.APP_URL)
        .set("x-csrf-token", token)
        .send({ ...settings, emailFollowUpAfterUnanswered: threshold });
    };
    const saved = await saveThreshold(3);
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    expect((await services.settings.dialer()).emailFollowUpAfterUnanswered).toBe(3);
    expect((await saveThreshold(0)).status).toBe(400);
    await unanswered(contactId);
    await unanswered(contactId);
    expect(await fallbackTasks(leadId)).toHaveLength(0);
    await unanswered(contactId);
    expect(await fallbackTasks(leadId)).toHaveLength(1);
    expect((await saveThreshold(1)).status).toBe(200);
    await unanswered(contactId);
    expect(await fallbackTasks(leadId)).toHaveLength(1);
  });

  it("preserves an email task created before the threshold became configurable", async () => {
    const { contactId, leadId } = await contact("Tester", TESTER);
    await prisma.lead.update({ where: { id: leadId }, data: { preferredChannel: "phone" } });
    await prisma.task.create({
      data: {
        leadId,
        contactId,
        assigneeId: adminId,
        type: "follow_up",
        dueAt: new Date(),
        title:
          "Send the customer one email from the team mailbox: 2 calls to this website enquiry went unanswered",
      },
    });
    const settings = await services.settings.dialer();
    await services.settings.setDialer(
      { ...settings, emailFollowUpAfterUnanswered: 1 },
      { actorId: adminId, ip: null, userAgent: null },
    );
    await unanswered(contactId);
    expect(await fallbackTasks(leadId)).toHaveLength(1);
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
