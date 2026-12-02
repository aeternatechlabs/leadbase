import { defaultRolePermissions } from "@leadbase/shared";
import request from "supertest";
import type { AuthContext } from "../src/modules/auth/types.js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import type { ApifyClient, ApifyPlace, ApifyRunState } from "../src/integrations/apify.js";
import type { Integrations } from "../src/integrations/index.js";
import { createMemoryStore } from "../src/integrations/r2.js";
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
import { apifyWebhookUrl, createServices, jobHandlers } from "../src/services.js";
import { patch, post, signInWithMicrosoft, type Agent } from "./auth-flow.js";
import { memoryMailer, resetDatabase, silentLogger, testEnv, testPrisma } from "./helpers.js";
import { startMockIdp, type MockIdp } from "./mock-idp.js";

// Lead sourcing integration tests (MASTER-PLAN §16 scope, Phase 8A): the Apify webhook (fetch,
// never trust the body), the charge cap and budget stop, distribution with lines, Get more,
// follow-ups, retries, Unreachable, closing, recycling and pause, convert to lead, the prospect
// call checks, the inbound match to the owner and the dashboard scope. Apify and Vobiz are fakes.

const SECRET = "test-apify-webhook-secret-0123456789abcdef";
const AUTH_TOKEN = "test-vobiz-auth-token-0123456789abcdef";
const BASE = "https://dev-api.test.example";
const env = testEnv({
  APIFY_WEBHOOK_SECRET: SECRET,
  VOBIZ_AUTH_TOKEN: AUTH_TOKEN,
  WEBHOOK_BASE_URL: BASE,
});
const prisma = testPrisma();
const mailer = memoryMailer();
const auth = createAuth({ env, prisma, logger: silentLogger, mailer });

const TECH = "bl_tech_services";
const STUDY = "bl_study_abroad";
const TESTER = "+919626940318";
const NUMBER_140 = "+911401234567";

// ---------- Fake Apify ----------
const started: { input: Record<string, unknown>; cap: number; webhookUrl: string }[] = [];
let remote: ApifyRunState = { id: "", status: "RUNNING", datasetId: null, usageTotalUsd: null };
let dataset: ApifyPlace[] = [];
let refuse: string | null = null;
let runN = 0;
const fakeApify: ApifyClient = {
  startRun({ input, maxTotalChargeUsd, webhookUrl }) {
    if (refuse) return Promise.reject(new Error(refuse));
    started.push({ input, cap: maxTotalChargeUsd, webhookUrl });
    runN += 1;
    remote = {
      id: `RUN${String(runN).padStart(6, "0")}`,
      status: "RUNNING",
      datasetId: `DS${String(runN)}`,
      usageTotalUsd: null,
    };
    return Promise.resolve({ ...remote });
  },
  getRun: () => Promise.resolve({ ...remote }),
  datasetItems: () => Promise.resolve(dataset),
  me: () => Promise.resolve({ username: "test", plan: "FREE" }),
};

// ---------- Fake Vobiz ----------
const placed: { to: string; from?: string }[] = [];
let n = 0;
const fakeVobiz: VobizClient = {
  callerId: "+918064264631",
  callerId140: null,
  makeCall(input) {
    placed.push({ to: input.to, from: input.from });
    return Promise.resolve({ callUuid: `call-${String(++n)}` });
  },
  ownsNumber: (e164) => Promise.resolve(e164 === NUMBER_140),
  hangup: () => Promise.resolve(),
  startRecording: (uuid) => Promise.resolve({ recordingId: `rec-${uuid}`, url: "" }),
  stopRecording: () => Promise.resolve(),
  play: () => Promise.resolve(),
  speak: () => Promise.resolve(),
  downloadRecording: () =>
    Promise.resolve({ bytes: Buffer.from([0xff, 0xe3]), mime: "audio/mpeg", ext: "mp3" }),
  deleteRecording: () => Promise.resolve(),
  balance: () => Promise.resolve({ available: 25, currency: "INR" }),
  configureInbound: () => Promise.resolve({ appId: "app-1" }),
};

const integrations: Integrations = {
  meta: null,
  ai: null,
  sarvam: null,
  vobiz: fakeVobiz,
  tts: null,
  apify: fakeApify,
  store: createMemoryStore("leadbase-files"),
  configured: { meta: false, gemini: false, sarvam: false, r2: true, vobiz: true, apify: true },
};
const services = createServices(prisma, {
  integrations,
  mailer,
  logger: silentLogger,
  webhookBaseUrl: BASE,
  apifyWebhookUrl: apifyWebhookUrl(BASE, SECRET),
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

const place = (i: number, extra: Partial<ApifyPlace> = {}): ApifyPlace => ({
  placeId: `place-${String(i)}`,
  title: `Cafe ${String(i)}`,
  categoryName: "Cafe",
  phone: `+91 98450 ${String(10000 + i)}`,
  website: `https://cafe${String(i)}.example.in`,
  address: `${String(i)} 80 Feet Road, Koramangala, Bengaluru, Karnataka 560034`,
  totalScore: 4.2,
  reviewsCount: 120,
  ...extra,
});

async function setSourcing(over: Record<string, unknown> = {}) {
  const value = {
    ...(await services.settings.sourcing()),
    ...over,
  };
  await prisma.setting.upsert({
    where: { key: "sourcing" },
    create: { key: "sourcing", value },
    update: { value },
  });
}

async function setCompliance(over: Record<string, unknown> = {}) {
  const value = { ...(await services.settings.compliance()), testNumbers: [TESTER], ...over };
  await prisma.setting.upsert({
    where: { key: "compliance" },
    create: { key: "compliance", value },
    update: { value },
  });
}

async function search(line = TECH) {
  const res = await post(admin, "/api/sourcing/searches", {
    name: "Cafes",
    businessLineId: line,
    searchTerms: ["cafe", "bakery"],
    categories: ["Cafe"],
    areas: ["Koramangala, Bengaluru, India", "Indiranagar, Bengaluru, India"],
    maxPlaces: 20,
  });
  expect(res.status).toBe(201);
  return (res.body as { search: { id: string } }).search.id;
}

/** Apify reports a finished run; the body says nothing we trust. */
async function webhook(runId: string, secret = SECRET, body: object = {}) {
  const res = await request(app)
    .post(`/webhooks/apify/${secret}`)
    .send({ eventType: "ACTOR.RUN.SUCCEEDED", eventData: { actorRunId: runId }, ...body });
  await queue.drain();
  return res;
}

/** A user with a role, signed in through the mock identity provider. */
async function member(email: string, role: string, data: Record<string, unknown> = {}) {
  const roleRow = await prisma.role.findUniqueOrThrow({ where: { name: role } });
  const res = await post(admin, "/api/invites", { email, roleId: roleRow.id });
  expect(res.status).toBe(201);
  const token = /token=([\w-]+)/.exec(mailer.sent.at(-1)?.text ?? "")?.[1] ?? "";
  const { agent } = await signInWithMicrosoft(
    app,
    idp,
    { email, name: email.split("@")[0] ?? email, tid: env.MS_TENANT_ID },
    { inviteToken: token },
  );
  const user = await prisma.user.update({ where: { email }, data: { onDuty: true, ...data } });
  return { agent, id: user.id };
}

async function prospects(count: number, line = TECH, over: Record<string, unknown> = {}) {
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const p = await prisma.prospect.create({
      data: {
        businessLineId: line,
        name: `P ${line} ${String(i)}`,
        e164: `+9198450${String(Math.floor(Math.random() * 90000) + 10000)}`,
        ...over,
      },
    });
    ids.push(p.id);
  }
  return ids;
}

/** The admin as the services see them, to check rules at a chosen time. */
function adminAuth(): AuthContext {
  return {
    user: {
      id: adminId,
      name: "Arun S",
      email: "arun.s@aeternatechlabs.com",
      image: null,
      roleId: "",
      roleName: "Admin",
      teamId: null,
      isBreakGlass: false,
      onDuty: false,
    },
    session: { id: "s", createdAt: new Date(), updatedAt: new Date(), expiresAt: new Date() },
    permissions: defaultRolePermissions.Admin,
  };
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
  started.length = 0;
  placed.length = 0;
  dataset = [];
  refuse = null;
  mailer.sent.length = 0;
  await seedAdmins(prisma, ["arun.s@aeternatechlabs.com"], env.ALLOWED_EMAIL_DOMAIN);
  admin = (
    await signInWithMicrosoft(app, idp, {
      email: "arun.s@aeternatechlabs.com",
      name: "Arun S",
      tid: env.MS_TENANT_ID,
    })
  ).agent;
  adminId = (
    await prisma.user.update({
      where: { email: "arun.s@aeternatechlabs.com" },
      data: { mobileE164: "+919676223939", onDuty: false },
    })
  ).id;
  await setCompliance();
});

describe("runs: charge cap and monthly budget (§11.5 step 2)", () => {
  it("starts every run with the per-run cap and the ad-hoc webhook, using the next area", async () => {
    const id = await search();
    const est = await admin.get(`/api/sourcing/searches/${id}/estimate`);
    // 2 terms × 20 places × ($4 + $1 × 2 filters: category, skip closed) ÷ 1,000 = $0.24
    expect(est.body).toMatchObject({ estimateUsd: 0.24, capUsd: 1, block: null });
    expect((await post(admin, `/api/sourcing/searches/${id}/run`)).status).toBe(201);
    expect((await post(admin, `/api/sourcing/searches/${id}/run`)).status).toBe(201);
    expect(started.map((s) => s.cap)).toEqual([1, 1]);
    expect(started[0]?.webhookUrl).toBe(`${BASE}/webhooks/apify/${SECRET}`);
    expect(started.map((s) => s.input.locationQuery)).toEqual([
      "Koramangala, Bengaluru, India",
      "Indiranagar, Bengaluru, India",
    ]);
    expect(started[0]?.input.maximumLeadsEnrichmentRecords).toBe(0);
  });

  it("holds the cap against the budget and refuses a run once it is reached, with alerts", async () => {
    await setSourcing({ monthlyBudgetUsd: 2, runCapUsd: 1 });
    const id = await search();
    expect((await post(admin, `/api/sourcing/searches/${id}/run`)).status).toBe(201);
    const second = await post(admin, `/api/sourcing/searches/${id}/run`);
    expect(second.status).toBe(201);
    const third = await post(admin, `/api/sourcing/searches/${id}/run`);
    expect(third.status).toBe(409);
    expect((third.body as { error: { message: string } }).error.message).toMatch(/budget/);
    expect(started).toHaveLength(2);
    const alerts = await prisma.notification.findMany({ where: { kind: "budget_alert" } });
    expect(alerts.map((a) => a.title)).toContain("Apify: monthly budget used up");
  });

  it("releases the hold when Apify refuses a run below its minimum cap", async () => {
    refuse = "Apify 400: max-total-charge-usd-below-minimum";
    const id = await search();
    const res = await post(admin, `/api/sourcing/searches/${id}/run`);
    expect(res.status).toBe(503);
    expect((res.body as { error: { message: string } }).error.message).toMatch(/below-minimum/);
    const ledger = await prisma.budgetLedger.findMany({ where: { provider: "apify" } });
    expect(ledger.reduce((s, r) => s + Number(r.amount), 0)).toBe(0);
    expect((await prisma.sourcingRun.findFirstOrThrow()).status).toBe("refused");
  });

  it("records a run stopped at its cap with what Apify charged, keeping its places", async () => {
    const id = await search();
    await post(admin, `/api/sourcing/searches/${id}/run`);
    dataset = [place(1), place(2)];
    remote = { ...remote, status: "ABORTED", usageTotalUsd: 1 };
    await webhook(remote.id);
    const run = await prisma.sourcingRun.findFirstOrThrow();
    expect(run).toMatchObject({ status: "aborted", chargedMicroUsd: 1_000_000, created: 2 });
    expect(run.error).toMatch(/charge cap/);
  });
});

describe("the Apify webhook (§11.5 step 3)", () => {
  it("refuses a wrong secret and stores nothing", async () => {
    const res = await webhook("RUN000001", "wrong-secret-wrong-secret-wrong-secret-00");
    expect(res.status).toBe(404);
    expect(await prisma.webhookEvent.count()).toBe(0);
  });

  it("never trusts the body: places come from the run fetched from Apify", async () => {
    const id = await search();
    await post(admin, `/api/sourcing/searches/${id}/run`);
    dataset = [place(1)];
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.12 };
    // A forged body with its own items and status is ignored.
    await webhook(remote.id, SECRET, {
      resource: { id: remote.id, status: "SUCCEEDED", items: [place(99)] },
    });
    const names = (await prisma.prospect.findMany()).map((p) => p.name);
    expect(names).toEqual(["Cafe 1"]);
    const run = await prisma.sourcingRun.findFirstOrThrow();
    expect(run.chargedMicroUsd).toBe(120_000);
  });

  it("does nothing while Apify still reports the run as running", async () => {
    const id = await search();
    await post(admin, `/api/sourcing/searches/${id}/run`);
    dataset = [place(1)];
    await webhook(remote.id);
    expect(await prisma.prospect.count()).toBe(0);
    expect((await prisma.sourcingRun.findFirstOrThrow()).status).toBe("running");
  });

  it("processes a retried delivery once", async () => {
    const id = await search();
    await post(admin, `/api/sourcing/searches/${id}/run`);
    dataset = [place(1)];
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.1 };
    expect((await webhook(remote.id)).body).toEqual({ status: "accepted" });
    expect((await webhook(remote.id)).body).toEqual({ status: "duplicate" });
    expect(await prisma.prospect.count()).toBe(1);
  });
});

describe("import: normalisation and de-duplication (§11.5 step 3)", () => {
  it("normalises phones, drops closed places, skips duplicates and existing contacts", async () => {
    await prisma.contact.create({
      data: {
        name: "Known",
        source: "website",
        phones: { create: { e164: "+919845010003", primary: true } },
      },
    });
    await prisma.suppression.create({
      data: { e164: "+919845010004", channels: ["call"], reason: "stop" },
    });
    const id = await search();
    await post(admin, `/api/sourcing/searches/${id}/run`);
    dataset = [
      place(1),
      place(2, { permanentlyClosed: true }),
      place(3),
      place(4),
      place(5, { phone: null, phoneUnformatted: null, website: null }),
      { ...place(6), placeId: "place-1" },
    ];
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.1 };
    await webhook(remote.id);
    const run = await prisma.sourcingRun.findFirstOrThrow();
    expect(run).toMatchObject({
      placesFound: 6,
      created: 3,
      closedDropped: 1,
      existingContact: 1,
      duplicates: 1,
      suppressed: 1,
      noPhone: 1,
    });
    const p1 = await prisma.prospect.findUniqueOrThrow({ where: { placeId: "place-1" } });
    expect(p1).toMatchObject({
      e164: "+919845010001",
      domain: "cafe1.example.in",
      pincode: "560034",
    });
    const dnc = await prisma.prospect.findUniqueOrThrow({ where: { placeId: "place-4" } });
    expect(dnc).toMatchObject({ status: "closed", closedReason: "do_not_contact" });

    // A second identical run adds no duplicates.
    await post(admin, `/api/sourcing/searches/${id}/run`);
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.1 };
    await webhook(remote.id);
    expect(await prisma.prospect.count()).toBe(3);
  });

  it("hides places with no phone from the default view", async () => {
    await prospects(2);
    await prisma.prospect.create({ data: { businessLineId: TECH, name: "No phone" } });
    const def = await admin.get("/api/sourcing/prospects");
    expect((def.body as { total: number }).total).toBe(2);
    const all = await admin.get("/api/sourcing/prospects?phone=any");
    expect((all.body as { total: number }).total).toBe(3);
  });
});

describe("distribution (§11.5 step 5)", () => {
  it("tops each agent up to their limit with prospects from their lines only", async () => {
    await setSourcing({ dailyLimit: 3 });
    const a = await member("a.tech@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    const b = await member("b.study@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [STUDY],
      dailyLimitOverride: 2,
    });
    await prospects(5, TECH);
    await prospects(5, STUDY);
    await services.sourcing.distribute();
    const owned = (id: string) => prisma.prospect.findMany({ where: { ownerId: id } });
    expect((await owned(a.id)).map((p) => p.businessLineId)).toEqual([TECH, TECH, TECH]);
    expect((await owned(b.id)).map((p) => p.businessLineId)).toEqual([STUDY, STUDY]);
    // Untouched prospects count toward the limit: a second round adds nothing.
    await services.sourcing.distribute();
    expect(await owned(a.id)).toHaveLength(3);
  });

  it("skips agents who are off duty or paused", async () => {
    const off = await member("off@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      onDuty: false,
    });
    const paused = await member("paused@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    // A manager pauses sourcing for a person.
    expect(
      (await patch(admin, `/api/sourcing/agents/${paused.id}`, { sourcingPaused: true })).status,
    ).toBe(200);
    await prospects(3);
    await services.sourcing.distribute();
    expect(await prisma.prospect.count({ where: { ownerId: { in: [off.id, paused.id] } } })).toBe(
      0,
    );
  });

  it("keeps follow-ups and retries out of the limit, and closes as Unreachable", async () => {
    await setSourcing({ dailyLimit: 1, unansweredBeforeClose: 2 });
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    await prospects(3);
    await services.sourcing.distribute();
    const [first] = await prisma.prospect.findMany({ where: { ownerId: a.id } });
    const out = (outcome: string, extra: object = {}) =>
      post(a.agent, `/api/sourcing/prospects/${first?.id ?? ""}/outcome`, { outcome, ...extra });
    expect((await out("no_answer")).status).toBe(200);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: first?.id } })).status).toBe(
      "retry",
    );
    // The retry no longer counts: the agent gets one new untouched prospect.
    await services.sourcing.distribute();
    expect(await prisma.prospect.count({ where: { ownerId: a.id, status: "assigned" } })).toBe(1);
    await out("busy");
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: first?.id } })).toMatchObject({
      status: "closed",
      closedReason: "unreachable",
    });
    const [second] = await prisma.prospect.findMany({
      where: { ownerId: a.id, status: "assigned" },
    });
    const cb = await post(a.agent, `/api/sourcing/prospects/${second?.id ?? ""}/outcome`, {
      outcome: "callback",
      callbackAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    expect(cb.status).toBe(200);
    expect(await prisma.task.count({ where: { prospectId: second?.id, assigneeId: a.id } })).toBe(
      1,
    );
  });

  it("closes for good on Not interested and suppresses on Do not contact", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    await prospects(2);
    await services.sourcing.distribute();
    const [p1, p2] = await prisma.prospect.findMany({ where: { ownerId: a.id } });
    await post(a.agent, `/api/sourcing/prospects/${p1?.id ?? ""}/outcome`, {
      outcome: "not_interested",
    });
    await post(a.agent, `/api/sourcing/prospects/${p2?.id ?? ""}/outcome`, {
      outcome: "do_not_contact",
    });
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: p1?.id } })).closedReason).toBe(
      "not_interested",
    );
    expect(await prisma.suppression.count({ where: { e164: p2?.e164 } })).toBe(1);
    const again = await post(a.agent, `/api/sourcing/prospects/${p1?.id ?? ""}/outcome`, {
      outcome: "interested",
    });
    expect(again.status).toBe(409);
  });

  it("recycles inactive prospects to the pool, then never back to their previous owner", async () => {
    await setSourcing({ dailyLimit: 1, recycleDays: 7 });
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    const [id] = await prospects(1);
    await services.sourcing.distribute();
    await prisma.prospect.update({
      where: { id },
      data: { lastActivityAt: new Date(Date.now() - 8 * 86_400_000) },
    });
    expect((await services.sourcing.recycle()).recycled).toBe(1);
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "pool",
      ownerId: null,
      recycled: true,
      previousOwnerIds: [a.id],
    });
    await services.sourcing.distribute();
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id } })).ownerId).toBeNull();
    const b = await member("b@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    await services.sourcing.distribute();
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id } })).ownerId).toBe(b.id);
  });

  it("lets an agent with no untouched prospects Get more, up to the daily maximum", async () => {
    await setSourcing({ dailyLimit: 2, getMoreMax: 3 });
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    await prospects(10);
    await services.sourcing.distribute();
    expect((await post(a.agent, "/api/sourcing/get-more")).status).toBe(409);
    await prisma.prospect.updateMany({
      where: { ownerId: a.id },
      data: { status: "follow_up" },
    });
    const first = await post(a.agent, "/api/sourcing/get-more");
    expect(first.body).toEqual({ assigned: 2 });
    await prisma.prospect.updateMany({
      where: { ownerId: a.id, status: "assigned" },
      data: { status: "follow_up" },
    });
    expect((await post(a.agent, "/api/sourcing/get-more")).body).toEqual({ assigned: 1 });
    await prisma.prospect.updateMany({
      where: { ownerId: a.id, status: "assigned" },
      data: { status: "follow_up" },
    });
    expect((await post(a.agent, "/api/sourcing/get-more")).status).toBe(409);
  });

  it("lets managers bulk reassign, and agents only see their own prospects", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    const b = await member("b@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    const ids = await prospects(3);
    expect(
      (await post(a.agent, "/api/sourcing/prospects/assign", { ids, ownerId: a.id })).status,
    ).toBe(403);
    const res = await post(admin, "/api/sourcing/prospects/assign", { ids, ownerId: b.id });
    expect(res.body).toMatchObject({ updated: 3 });
    expect(((await a.agent.get("/api/sourcing/prospects")).body as { total: number }).total).toBe(
      0,
    );
    expect(((await b.agent.get("/api/sourcing/prospects")).body as { total: number }).total).toBe(
      3,
    );
  });
});

describe("who works prospects (owner decision, 2 Dec 2026)", () => {
  it("gives prospects only to agents: admins and managers supervise", async () => {
    const mgr = await member("mgr@aeternatechlabs.com", "Manager", { businessLineIds: [TECH] });
    await prisma.user.update({
      where: { id: adminId },
      data: { onDuty: true, businessLineIds: [TECH] },
    });
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    await prospects(5);
    await services.sourcing.distribute();
    expect(await prisma.prospect.count({ where: { ownerId: { in: [adminId, mgr.id] } } })).toBe(0);
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(5);
    // Get more is for agents, and a manager cannot assign prospects to an admin or manager.
    expect((await post(admin, "/api/sourcing/get-more")).status).toBe(403);
    expect((await post(mgr.agent, "/api/sourcing/get-more")).status).toBe(403);
    const ids = (await prisma.prospect.findMany({ select: { id: true } })).map((p) => p.id);
    expect(
      (await post(admin, "/api/sourcing/prospects/assign", { ids, ownerId: mgr.id })).status,
    ).toBe(400);
    // Managers still see every prospect and can reassign; agents see only their own.
    const all = (await mgr.agent.get("/api/sourcing/prospects")).body as { total: number };
    expect(all.total).toBe(5);
  });
});

describe("convert to lead (§11.5 step 6)", () => {
  it("is allowed only after Interested, and keeps the line, owner and Apify source", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [STUDY] });
    await prospects(1, STUDY);
    await services.sourcing.distribute();
    const [p] = await prisma.prospect.findMany({ where: { ownerId: a.id } });
    const early = await post(a.agent, `/api/sourcing/prospects/${p?.id ?? ""}/convert`);
    expect(early.status).toBe(409);
    await post(a.agent, `/api/sourcing/prospects/${p?.id ?? ""}/outcome`, {
      outcome: "interested",
    });
    const res = await post(a.agent, `/api/sourcing/prospects/${p?.id ?? ""}/convert`);
    expect(res.status).toBe(201);
    const lead = await prisma.lead.findUniqueOrThrow({
      where: { id: (res.body as { leadId: string }).leadId },
      include: { contact: { include: { phones: true } } },
    });
    expect(lead).toMatchObject({ source: "apify", ownerId: a.id, businessLineId: STUDY });
    expect(lead.contact.phones[0]?.e164).toBe(p?.e164);
    // No consent basis: the converted lead is still blocked as an ordinary team call.
    expect(await prisma.consent.count({ where: { contactId: lead.contactId } })).toBe(0);
    const check = await admin.get(`/api/dialer/check?contactId=${lead.contactId}`);
    expect((check.body as { block: string }).block).toBe("cold_lead");
  });
});

describe("prospect calls (§3.1 'Prospect calls')", () => {
  async function ownedProspect(e164: string) {
    const p = await prisma.prospect.create({
      data: { businessLineId: TECH, name: "Callable", e164, ownerId: adminId, status: "assigned" },
    });
    return p.id;
  }
  const callType = async () =>
    (await prisma.callType.findUniqueOrThrow({ where: { name: "Lead call" } })).id;

  it("blocks a real prospect until the 140 caller ID is set and the switch is on", async () => {
    const id = await ownedProspect("+919845012345");
    const blocked = await admin.get(`/api/sourcing/prospects/${id}/call-check`);
    expect((blocked.body as { block: string }).block).toBe("prospect_calls_off");
    // The switch cannot go on without the 140 number.
    const c = await services.settings.compliance();
    const putCompliance = async () => {
      const token = ((await admin.get("/api/csrf")).body as { token: string }).token;
      return admin
        .put("/api/settings/compliance")
        .set("origin", "http://localhost:3000")
        .set("x-csrf-token", token)
        .send({ ...c, prospectCalls: true });
    };
    expect((await putCompliance()).status).toBe(400);
    // The 140 number must start with +91140 and be on the Vobiz account.
    const s = await services.settings.sourcing();
    const putSourcing = async (callerId140: string) => {
      const token = ((await admin.get("/api/csrf")).body as { token: string }).token;
      return admin
        .put("/api/settings/sourcing")
        .set("origin", "http://localhost:3000")
        .set("x-csrf-token", token)
        .send({ ...s, callerId140 });
    };
    expect((await putSourcing("+918064264631")).status).toBe(400);
    expect((await putSourcing("+911409999999")).status).toBe(400);
    expect((await putSourcing(NUMBER_140)).status).toBe(200);
    expect((await putCompliance()).status).toBe(200);
    // Inside the hours every check passes; at 21:00 IST the call is blocked.
    const me = adminAuth();
    const tuesday11 = new Date("2026-12-01T05:30:00Z");
    expect((await services.dialer.checkProspect(me, id, tuesday11)).block).toBeNull();
    const nine = new Date("2026-12-01T15:30:00Z");
    expect((await services.dialer.checkProspect(me, id, nine)).block).toBe(
      "outside_prospect_hours",
    );
  });

  it("blocks a suppressed prospect number", async () => {
    await setSourcing({ callerId140: NUMBER_140 });
    await setCompliance({ prospectCalls: true });
    const id = await ownedProspect("+919845012345");
    await prisma.suppression.create({
      data: { e164: "+919845012345", channels: ["call"], reason: "stop" },
    });
    const check = await admin.get(`/api/sourcing/prospects/${id}/call-check`);
    expect((check.body as { block: string }).block).toBe("suppressed");
  });

  it("calls a listed test number from a prospect, with the switch off", async () => {
    const id = await ownedProspect(TESTER);
    const res = await post(admin, `/api/sourcing/prospects/${id}/call`, {
      callTypeId: await callType(),
    });
    expect(res.status).toBe(201);
    expect(placed).toEqual([{ to: "+919676223939", from: "+918064264631" }]);
    const call = await prisma.call.findFirstOrThrow();
    expect(call.prospectId).toBe(id);
  });

  it("uses the 140 number as caller ID once it is set", async () => {
    await setSourcing({ callerId140: NUMBER_140 });
    const id = await ownedProspect(TESTER);
    await post(admin, `/api/sourcing/prospects/${id}/call`, { callTypeId: await callType() });
    expect(placed[0]?.from).toBe(NUMBER_140);
  });
});

describe("inbound match to the owner (§11.4 step 8)", () => {
  let nonce = 30_000_000_000_000_000_000n;
  async function inbound(from: string) {
    const path = "/webhooks/vobiz/answer";
    const params = { CallUUID: `in-${String(++n)}`, Direction: "inbound", From: from };
    const use = String(++nonce);
    const url = `${BASE}${path}`;
    return request(app)
      .post(path)
      .set("content-type", "application/x-www-form-urlencoded")
      .set(VOBIZ_SIGNATURE_V1, vobizSignatureV1(url, Object.entries(params), AUTH_TOKEN))
      .set(VOBIZ_SIGNATURE_V3, vobizSignatureV3(url, use, AUTH_TOKEN))
      .set(VOBIZ_NONCE_V3, use)
      .send(new URLSearchParams(params).toString());
  }

  it("rings the prospect's owner first, alone", async () => {
    const owner = await member("owner@aeternatechlabs.com", "Lead gen agent", {
      mobileE164: "+919800000011",
      onDuty: false,
    });
    await member("other@aeternatechlabs.com", "Lead gen agent", { mobileE164: "+919800000022" });
    await prisma.user.update({ where: { id: adminId }, data: { onDuty: true } });
    const p = await prisma.prospect.create({
      data: {
        businessLineId: TECH,
        name: "Calls back",
        e164: "+919845055555",
        ownerId: owner.id,
        status: "follow_up",
      },
    });
    const res = await inbound("+919845055555");
    expect(res.text).toContain("<Number>+919800000011</Number>");
    expect(res.text).not.toContain("+919800000022");
    const call = await prisma.call.findFirstOrThrow({ where: { direction: "inbound" } });
    expect(call.prospectId).toBe(p.id);
    // No new contact or lead is made for a known prospect.
    expect(await prisma.contact.count()).toBe(0);
  });
});

describe("team performance scope (§11.5 step 8)", () => {
  it("shows an agent their own row, a manager their team, an admin everyone", async () => {
    const team = await prisma.team.create({ data: { name: "Blr" } });
    const mgr = await member("mgr@aeternatechlabs.com", "Manager", { teamId: team.id });
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      teamId: team.id,
    });
    const b = await member("b@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    await prospects(4);
    await services.sourcing.distribute();
    const [p] = await prisma.prospect.findMany({ where: { ownerId: a.id } });
    await post(a.agent, `/api/sourcing/prospects/${p?.id ?? ""}/outcome`, {
      outcome: "interested",
    });

    const ids = async (agent: Agent) =>
      (
        (await agent.get("/api/team-performance")).body as { rows: { agent: { id: string } }[] }
      ).rows
        .map((r) => r.agent.id)
        .sort();
    expect(await ids(a.agent)).toEqual([a.id]);
    // Only agents have rows: admins and managers supervise (owner decision, 2 Dec 2026).
    expect(await ids(mgr.agent)).toEqual([a.id]);
    expect(await ids(admin)).toEqual([a.id, b.id].sort());

    // A second outcome on the same prospect does not count it as worked twice.
    await post(a.agent, `/api/sourcing/prospects/${p?.id ?? ""}/outcome`, {
      outcome: "callback",
      callbackAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const mine = (await a.agent.get("/api/team-performance")).body as {
      rows: { assigned: number; worked: number; interested: number; today: { worked: number } }[];
      attention: unknown;
    };
    expect(mine.rows[0]).toMatchObject({
      assigned: 2,
      worked: 1,
      interested: 1,
      today: { worked: 1 },
    });
    expect(mine.attention).toBeNull();
  });
});
