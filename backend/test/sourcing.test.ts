import { defaultRolePermissions, type TeamCallOutcome } from "@leadbase/shared";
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
import { applyProspectOutcome } from "../src/modules/sourcing/outcomes.js";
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

/** An outcome, as the dialer applies it when a call to the prospect ends. */
async function logOutcome(
  prospectId: string | undefined,
  input: { outcome: string; callbackAt?: string },
) {
  const s = await services.settings.sourcing();
  const ok = await prisma.$transaction((tx) =>
    applyProspectOutcome(tx, {
      prospectId: prospectId ?? "",
      outcome: input.outcome as TeamCallOutcome,
      actorId: null,
      unansweredBeforeClose: s.unansweredBeforeClose,
      callbackAt: input.callbackAt ? new Date(input.callbackAt) : undefined,
    }),
  );
  return { status: ok ? 200 : 409 };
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
  // These tests exercise the dialer (Automatic); Vobiz is connected here, so it can be the
  // default. The call mode tests set Manual where they need it.
  await setSourcing({ defaultCallMode: "automatic" });
});

describe("runs: charge cap and monthly budget (§11.5 step 2)", () => {
  it("starts every run with the per-run cap and the ad-hoc webhook, using the next area", async () => {
    const id = await search();
    const est = await admin.get(`/api/sourcing/searches/${id}/estimate`);
    // 2 terms × 20 places × ($4 + $1 × 1 filter: category; skip closed is off) ÷ 1,000 = $0.20
    expect(est.body).toMatchObject({ estimateUsd: 0.2, capUsd: 1, block: null });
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

  it("tops an agent up as soon as they come on duty, after the morning run", async () => {
    await setSourcing({ dailyLimit: 3 });
    const a = await member("late@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      onDuty: false,
    });
    await prospects(5);
    await services.sourcing.distribute();
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(0);
    const token = ((await a.agent.get("/api/csrf")).body as { token: string }).token;
    const res = await a.agent
      .put("/api/me/duty")
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", token)
      .send({ onDuty: true });
    expect(res.status).toBe(200);
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(3);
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
      logOutcome(first?.id, { outcome, ...extra });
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
    const cb = await logOutcome(second?.id, {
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
    await logOutcome(p1?.id, {
      outcome: "not_interested",
    });
    await logOutcome(p2?.id, {
      outcome: "do_not_contact",
    });
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: p1?.id } })).closedReason).toBe(
      "not_interested",
    );
    expect(await prisma.suppression.count({ where: { e164: p2?.e164 } })).toBe(1);
    const again = await logOutcome(p1?.id, {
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
    await logOutcome(p?.id, {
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
    // No consent basis: the converted lead is called as a prospect call, under its checks.
    expect(await prisma.consent.count({ where: { contactId: lead.contactId } })).toBe(0);
    const check = await a.agent.get(`/api/dialer/check?contactId=${lead.contactId}`);
    expect((check.body as { block: string }).block).toBe("prospect_calls_off");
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
    // Off duty after work: the owner is not rung; the others are.
    await prisma.user.update({ where: { id: owner.id }, data: { onDuty: false } });
    const later = await inbound("+919845055555");
    expect(later.text).not.toContain("+919800000011");
    expect(later.text).toContain("+919800000022");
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
    await logOutcome(p?.id, {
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
    await logOutcome(p?.id, {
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

// ---------- Owner decisions of 2 Dec 2026: refill, team lead, default line and the gaps ----------

let vnonce = 50_000_000_000_000_000_000n;
async function vobizPost(path: string, params: Record<string, string>) {
  const use = String(++vnonce);
  const url = `${BASE}${path}`;
  const res = await request(app)
    .post(path)
    .set("content-type", "application/x-www-form-urlencoded")
    .set(VOBIZ_SIGNATURE_V1, vobizSignatureV1(url, Object.entries(params), AUTH_TOKEN))
    .set(VOBIZ_SIGNATURE_V3, vobizSignatureV3(url, use, AUTH_TOKEN))
    .set(VOBIZ_NONCE_V3, use)
    .send(new URLSearchParams(params).toString());
  await queue.drain();
  return res;
}

describe("automatic refill", () => {
  async function refillSearch(areas: string[]) {
    const res = await post(admin, "/api/sourcing/searches", {
      name: "Refill",
      businessLineId: STUDY,
      searchTerms: ["coaching centre"],
      categories: ["coaching center"],
      areas,
      maxPlaces: 50,
    });
    expect(res.status).toBe(201);
    return (res.body as { search: { id: string } }).search.id;
  }

  it("runs only while prospect calls are on, and only when the line is short", async () => {
    await member("a@aeternatechlabs.com", "Lead gen agent", { onDuty: false });
    await refillSearch(["Jayanagar, Bengaluru, India", "HSR Layout, Bengaluru, India"]);
    expect((await services.sourcing.refill()).started).toBe(0);
    await setSourcing({ callerId140: NUMBER_140 });
    await setCompliance({ prospectCalls: true });
    // An off-duty agent still counts: the pool is filled before they come in.
    expect((await services.sourcing.refill()).started).toBe(1);
    expect(started.at(-1)?.input.locationQuery).toBe("Jayanagar, Bengaluru, India");
    // The run fits under the $1 cap: 1 term at $0.005 a place allows the 50 asked for.
    expect(started.at(-1)?.input.maxCrawledPlacesPerSearch).toBe(50);
    // A run in progress for the line holds the next one back.
    expect((await services.sourcing.refill()).started).toBe(0);
  });

  it("runs while Manual prospect calls is on, with no 140 number, and at once when it is turned on", async () => {
    await member("a@aeternatechlabs.com", "Lead gen agent");
    await refillSearch(["Jayanagar, Bengaluru, India"]);
    expect((await services.settings.sourcing()).callerId140).toBeNull();
    // Turning the switch on through Settings → Compliance starts a refill straight away.
    const c = await services.settings.compliance();
    const token = ((await admin.get("/api/csrf")).body as { token: string }).token;
    const res = await admin
      .put("/api/settings/compliance")
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", token)
      .send({ ...c, manualProspectCalls: true });
    expect(res.status).toBe(200);
    expect(started).toHaveLength(1);
    expect(started[0]?.input.locationQuery).toBe("Jayanagar, Bengaluru, India");
    // With both switches off, nothing runs.
    await setCompliance({ manualProspectCalls: false, prospectCalls: false });
    await prisma.sourcingRun.deleteMany();
    expect((await services.sourcing.refill()).started).toBe(0);
  });

  it("does not run when the pool already holds two days for the team", async () => {
    await member("a@aeternatechlabs.com", "Lead gen agent");
    await refillSearch(["Jayanagar, Bengaluru, India"]);
    await setSourcing({ callerId140: NUMBER_140 });
    await setCompliance({ prospectCalls: true });
    await prospects(40, STUDY);
    expect((await services.sourcing.refill()).started).toBe(0);
  });

  it("retries an area stopped at the cap and waits out the cooldown after a full run", async () => {
    await member("a@aeternatechlabs.com", "Lead gen agent");
    const id = await refillSearch(["Jayanagar, Bengaluru, India"]);
    await setSourcing({ callerId140: NUMBER_140 });
    await setCompliance({ prospectCalls: true });
    await services.sourcing.refill();
    remote = { ...remote, status: "ABORTED", usageTotalUsd: 1 };
    dataset = [];
    await webhook(remote.id);
    expect((await prisma.savedSearch.findUniqueOrThrow({ where: { id } })).areaSearchedAt).toEqual(
      {},
    );
    const older = new Date(Date.now() - 13 * 60 * 60 * 1000);
    await prisma.sourcingRun.updateMany({ data: { createdAt: older } });
    expect((await services.sourcing.refill()).started).toBe(1);
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.1 };
    await webhook(remote.id);
    await prisma.sourcingRun.updateMany({ data: { createdAt: older } });
    const done = await prisma.savedSearch.findUniqueOrThrow({ where: { id } });
    expect(Object.keys(done.areaSearchedAt as object)).toEqual(["Jayanagar, Bengaluru, India"]);
    expect((await services.sourcing.refill()).started).toBe(0);
    const alerts = await prisma.notification.findMany({ where: { kind: "sourcing" } });
    expect(alerts.map((x) => x.title)).toContain("The prospect pool could not be refilled");
  });
});

describe("team performance daily limit", () => {
  it("shows a team lead's own limit, and an override, as distribution uses them", async () => {
    const lead = await member("lead@aeternatechlabs.com", "Lead gen team lead");
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const b = await member("b@aeternatechlabs.com", "Lead gen agent", { dailyLimitOverride: 15 });
    const rows = (
      (await admin.get("/api/team-performance")).body as {
        rows: { agent: { id: string }; today: { limit: number } }[];
      }
    ).rows;
    const limit = (id: string) => rows.find((r) => r.agent.id === id)?.today.limit;
    expect(limit(lead.id)).toBe(10);
    expect(limit(a.id)).toBe(20);
    expect(limit(b.id)).toBe(15);
  });
});

describe("team lead and default line", () => {
  it("gives a new agent the default line and a team lead the lower limit", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const tl = await member("tl@aeternatechlabs.com", "Lead gen team lead");
    await prospects(40, STUDY);
    await services.sourcing.distribute();
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(20);
    expect(await prisma.prospect.count({ where: { ownerId: tl.id } })).toBe(10);
  });

  it("lets a team lead see and assign only within their team and its lines", async () => {
    const team = await prisma.team.create({ data: { name: "Overseas" } });
    const tl = await member("tl@aeternatechlabs.com", "Lead gen team lead", { teamId: team.id });
    const mine = await member("a@aeternatechlabs.com", "Lead gen agent", { teamId: team.id });
    const other = await member("b@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    const pool = await prospects(2, STUDY);
    const [theirs] = await prospects(1, TECH, { ownerId: other.id, status: "assigned" });
    await prospects(1, TECH);
    const seen = (await tl.agent.get("/api/sourcing/prospects")).body as {
      prospects: { id: string }[];
    };
    const ids = seen.prospects.map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining(pool));
    expect(ids).not.toContain(theirs);
    const ok = await post(tl.agent, "/api/sourcing/prospects/assign", {
      ids: pool,
      ownerId: mine.id,
    });
    expect(ok.body).toMatchObject({ updated: 2 });
    const no = await post(tl.agent, "/api/sourcing/prospects/assign", {
      ids: pool,
      ownerId: other.id,
    });
    expect(no.status).toBe(400);
    expect(
      (await patch(tl.agent, `/api/sourcing/agents/${mine.id}`, { onDuty: false })).status,
    ).toBe(200);
    const outside = await patch(tl.agent, `/api/sourcing/agents/${other.id}`, {
      sourcingPaused: true,
    });
    expect(outside.status).toBe(403);
  });
});

describe("closing the remaining gaps", () => {
  it("closes a prospect for good when the operator blocks the call for DND", async () => {
    const p = await prisma.prospect.create({
      data: {
        businessLineId: TECH,
        name: "DND",
        e164: TESTER,
        ownerId: adminId,
        status: "assigned",
      },
    });
    const type = await prisma.callType.findUniqueOrThrow({ where: { name: "Lead call" } });
    const placedRes = await post(admin, `/api/sourcing/prospects/${p.id}/call`, {
      callTypeId: type.id,
    });
    expect(placedRes.status).toBe(201);
    const call = await prisma.call.findFirstOrThrow({ where: { prospectId: p.id } });
    await prisma.call.update({ where: { id: call.id }, data: { status: "dialing_customer" } });
    await vobizPost("/webhooks/vobiz/hangup", {
      CallUUID: call.providerCallId,
      Event: "Hangup",
      Direction: "outbound",
      HangupCause: "DND_BLOCKED",
    });
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: p.id } })).toMatchObject({
      status: "closed",
      closedReason: "dnd_blocked",
    });
  });

  it("keeps a prospect with a future callback out of recycling", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const [id] = await prospects(1, STUDY, {
      ownerId: a.id,
      status: "follow_up",
      lastActivityAt: new Date(Date.now() - 9 * 86_400_000),
    });
    await prisma.task.create({
      data: {
        type: "callback",
        title: "Call back",
        dueAt: new Date(Date.now() + 3 * 86_400_000),
        assigneeId: a.id,
        prospectId: id,
      },
    });
    expect((await services.sourcing.recycle()).recycled).toBe(0);
  });

  it("puts a callback that is due first in the agent's queue", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", {
      mobileE164: "+919800000044",
    });
    await prospects(2, STUDY, { ownerId: a.id, status: "assigned", assignedAt: new Date(0) });
    const [due] = await prospects(1, STUDY, {
      ownerId: a.id,
      status: "follow_up",
      assignedAt: new Date(),
    });
    await prisma.task.create({
      data: {
        type: "callback",
        title: "Due",
        dueAt: new Date(Date.now() - 60_000),
        assigneeId: a.id,
        prospectId: due,
      },
    });
    const q = (await a.agent.get("/api/dialer/prospect-queue")).body as {
      prospects: { id: string }[];
    };
    expect(q.prospects[0]?.id).toBe(due);
  });

  it("returns a deactivated agent's prospects to the pool", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    await prospects(3, STUDY, { ownerId: a.id, status: "assigned" });
    expect((await post(admin, `/api/users/${a.id}/deactivate`)).status).toBe(200);
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(0);
    expect(await prisma.prospect.count({ where: { status: "pool" } })).toBe(3);
  });

  it("moves an Aeterna Overseas lead through its own stages", async () => {
    const c = await prisma.contact.create({ data: { name: "Student", source: "manual" } });
    const lead = await prisma.lead.create({
      data: { contactId: c.id, source: "manual", businessLineId: STUDY, serviceInterest: [] },
    });
    const to = (stage: string) => patch(admin, `/api/leads/${lead.id}`, { stage });
    expect((await to("counselling_booked")).status).toBe(200);
    expect((await to("proposal_sent")).status).toBe(400);
    expect((await to("enrolled")).status).toBe(200);
    expect((await prisma.contact.findUniqueOrThrow({ where: { id: c.id } })).existingClient).toBe(
      true,
    );
  });
});

describe("searches for a team lead", () => {
  it("lets a team lead manage only the searches of their team's lines", async () => {
    const team = await prisma.team.create({ data: { name: "Overseas" } });
    const tl = await member("tl@aeternatechlabs.com", "Lead gen team lead", { teamId: team.id });
    const body = (line: string) => ({
      name: "Coaching",
      businessLineId: line,
      searchTerms: ["coaching centre"],
      categories: ["coaching center"],
      areas: ["Jayanagar, Bengaluru, India"],
      maxPlaces: 20,
    });
    // The team works the default line, Aeterna Overseas.
    expect((await post(tl.agent, "/api/sourcing/searches", body(STUDY))).status).toBe(201);
    expect((await post(tl.agent, "/api/sourcing/searches", body(TECH))).status).toBe(403);
    const tech = (await post(admin, "/api/sourcing/searches", body(TECH))).body as {
      search: { id: string };
    };
    const list = (await tl.agent.get("/api/sourcing/searches")).body as {
      searches: { businessLineId: string }[];
    };
    expect(list.searches.map((x) => x.businessLineId)).toEqual([STUDY]);
    expect((await post(tl.agent, `/api/sourcing/searches/${tech.search.id}/run`)).status).toBe(404);
    // An admin still sees and runs every search.
    const all = (await admin.get("/api/sourcing/searches")).body as { searches: unknown[] };
    expect(all.searches).toHaveLength(2);
  });
});

describe("fixes before handover (2 Dec 2026)", () => {
  it("shows a team lead with no team only their own figures and no team alerts", async () => {
    const tl = await member("tl@aeternatechlabs.com", "Lead gen team lead");
    await member("b@aeternatechlabs.com", "Lead gen agent");
    const body = (await tl.agent.get("/api/team-performance")).body as {
      scope: string;
      rows: { agent: { id: string } }[];
      attention: unknown;
    };
    expect(body.scope).toBe("own");
    expect(body.rows.map((r) => r.agent.id)).toEqual([tl.id]);
    expect(body.attention).toBeNull();
  });

  it("links a prospect callback task to the prospect", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const [pid] = await prospects(1, STUDY, { ownerId: a.id, status: "follow_up" });
    await prisma.task.create({
      data: {
        type: "callback",
        title: "Call back",
        dueAt: new Date(Date.now() + 3_600_000),
        assigneeId: a.id,
        prospectId: pid,
      },
    });
    const tasks = (await a.agent.get("/api/tasks")).body as {
      tasks: { prospect: { id: string } | null }[];
    };
    expect(tasks.tasks[0]?.prospect?.id).toBe(pid);
  });

  it("lets the new owner call a converted lead, and calls it normally once a basis exists", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const b = await member("b@aeternatechlabs.com", "Lead gen agent");
    const [pid] = await prospects(1, STUDY, {
      ownerId: a.id,
      status: "follow_up",
      qualifiedAt: new Date(),
    });
    const res = await post(a.agent, `/api/sourcing/prospects/${pid ?? ""}/convert`);
    expect(res.status).toBe(201);
    const { contactId, leadId } = res.body as { contactId: string; leadId: string };
    await prisma.contact.update({ where: { id: contactId }, data: { ownerId: b.id } });
    await prisma.lead.update({ where: { id: leadId }, data: { ownerId: b.id } });
    const before = await b.agent.get(`/api/dialer/check?contactId=${contactId}`);
    expect(before.status).toBe(200);
    expect((before.body as { block: string }).block).toBe("prospect_calls_off");
    await prisma.consent.create({
      data: {
        contactId,
        leadId,
        channel: "call",
        purpose: "enquiry",
        basis: "enquiry",
        basisStartedAt: new Date(),
        expiresAt: new Date(Date.now() + 6 * 86_400_000),
        wordingVersion: "test",
        wordingText: "test wording",
        source: "website-form",
        grantedAt: new Date(),
      },
    });
    const after = await b.agent.get(`/api/dialer/check?contactId=${contactId}`);
    expect((after.body as { block: string }).block).toBe("real_customers_disabled");
  });

  it("has no way to log a prospect outcome without a call", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const [pid] = await prospects(1, STUDY, { ownerId: a.id, status: "assigned" });
    const res = await post(a.agent, `/api/sourcing/prospects/${pid ?? ""}/outcome`, {
      outcome: "interested",
    });
    expect(res.status).toBe(404);
  });

  it("counts every line's stages in the Home funnel", async () => {
    const home = (await admin.get("/api/home")).body as { funnel: { stage: string }[] };
    expect(home.funnel.map((f) => f.stage)).toEqual(
      expect.arrayContaining(["proposal_sent", "counselling_booked", "enrolled"]),
    );
  });
});

describe("call modes (Phase 8A.1, §11.5 step 11)", () => {
  const meta = () => ({ actorId: adminId, ip: null, userAgent: null });
  const tuesday11 = new Date("2026-12-01T05:30:00Z");
  const nine = new Date("2026-12-01T15:30:00Z");

  async function manualAgent() {
    await setSourcing({ defaultCallMode: "manual" });
    return member("agent@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
  }
  async function owned(ownerId: string, e164 = TESTER) {
    return (
      await prisma.prospect.create({
        data: { businessLineId: TECH, name: "Manual", e164, ownerId, status: "assigned" },
      })
    ).id;
  }
  type Check = { block: string | null; mode: string; e164: string | null };

  it("blocks Manual until the switch is on, then saves an outcome that moves the prospect on", async () => {
    const a = await manualAgent();
    const id = await owned(a.id);
    const off = (await a.agent.get(`/api/sourcing/prospects/${id}/call-check`)).body as Check;
    expect(off).toMatchObject({ mode: "manual", block: "manual_prospect_calls_off" });
    expect(
      (await post(a.agent, `/api/sourcing/prospects/${id}/manual-call`, { outcome: "interested" }))
        .status,
    ).toBe(409);

    await setCompliance({ manualProspectCalls: true });
    const on = (await a.agent.get(`/api/sourcing/prospects/${id}/call-check`)).body as Check;
    expect(on).toMatchObject({ mode: "manual", block: null, e164: TESTER });
    // In Manual, Leadbase places no call.
    const callType = (await prisma.callType.findUniqueOrThrow({ where: { name: "Lead call" } })).id;
    expect(
      (await post(a.agent, `/api/sourcing/prospects/${id}/call`, { callTypeId: callType })).status,
    ).toBe(409);
    const res = await post(a.agent, `/api/sourcing/prospects/${id}/manual-call`, {
      outcome: "interested",
    });
    expect(res.status).toBe(201);
    expect(placed).toEqual([]);
    const p = await prisma.prospect.findUniqueOrThrow({ where: { id } });
    expect(p.status).toBe("follow_up");
    expect(p.qualifiedAt).not.toBeNull();
    const call = await prisma.call.findFirstOrThrow({
      where: { prospectId: id },
      include: { recordings: true },
    });
    expect(call).toMatchObject({
      manual: true,
      channel: "human",
      direction: "outbound",
      agentId: a.id,
      outcome: "interested",
      status: "completed",
      durationSec: null,
    });
    expect(call.recordings).toHaveLength(0);
    // Only the prospect's owner saves an outcome.
    const other = await member("other@aeternatechlabs.com", "Lead gen agent");
    expect(
      (await post(other.agent, `/api/sourcing/prospects/${id}/manual-call`, { outcome: "busy" }))
        .status,
    ).toBe(404);
  });

  it("counts No answer twice toward the attempt limit, and Team performance counts the calls", async () => {
    const a = await manualAgent();
    await setCompliance({ manualProspectCalls: true });
    const id = await owned(a.id);
    for (let i = 0; i < 2; i++)
      expect(
        (await post(a.agent, `/api/sourcing/prospects/${id}/manual-call`, { outcome: "no_answer" }))
          .status,
      ).toBe(201);
    const p = await prisma.prospect.findUniqueOrThrow({ where: { id } });
    expect(p).toMatchObject({ status: "retry", unansweredAttempts: 2 });
    const check = (await a.agent.get(`/api/sourcing/prospects/${id}/call-check`)).body as Check;
    expect(check.block).toBe("attempt_limit");
    expect(
      (await post(a.agent, `/api/sourcing/prospects/${id}/manual-call`, { outcome: "no_answer" }))
        .status,
    ).toBe(409);

    const report = (await admin.get("/api/team-performance")).body as {
      rows: {
        agent: { id: string };
        callsMade: number;
        connected: number;
        noAnswer: number;
        manualCalls: number;
        talkTimeSec: number;
        callOutcomes: Record<string, number>;
      }[];
    };
    expect(report.rows.find((r) => r.agent.id === a.id)).toMatchObject({
      callsMade: 2,
      connected: 0,
      noAnswer: 2,
      manualCalls: 2,
      talkTimeSec: 0,
      callOutcomes: { no_answer: 2 },
    });
    // The Calls list shows the entries, labelled.
    const log = (await a.agent.get("/api/call-log")).body as { calls: { manual: boolean }[] };
    expect(log.calls.map((c) => c.manual)).toEqual([true, true]);
  });

  it("blocks a suppressed number and a call outside the hours", async () => {
    await setSourcing({ defaultCallMode: "manual" });
    await setCompliance({ manualProspectCalls: true });
    const id = await owned(adminId, "+919845012345");
    const me = adminAuth();
    expect((await services.dialer.checkProspect(me, id, tuesday11)).block).toBeNull();
    expect((await services.dialer.checkProspect(me, id, nine)).block).toBe(
      "outside_prospect_hours",
    );
    await expect(
      services.dialer.saveManualProspect(me, id, { outcome: "interested" }, meta(), nine),
    ).rejects.toThrow(/calling hours/);
    await prisma.suppression.create({
      data: { e164: "+919845012345", channels: ["call"], reason: "stop" },
    });
    expect((await services.dialer.checkProspect(me, id, tuesday11)).block).toBe("suppressed");
    expect(await prisma.call.count()).toBe(0);
  });

  it("lets a team lead set an agent in their team, not one outside it or themselves", async () => {
    const team = await prisma.team.create({ data: { name: "Blr" } });
    const lead = await member("lead@aeternatechlabs.com", "Lead gen team lead", {
      teamId: team.id,
    });
    const mine = await member("mine@aeternatechlabs.com", "Lead gen agent", { teamId: team.id });
    const outside = await member("out@aeternatechlabs.com", "Lead gen agent");
    const mgr = await member("mgr@aeternatechlabs.com", "Manager");
    const set = (who: Agent, id: string) =>
      patch(who, `/api/sourcing/agents/${id}`, { callMode: "manual" });

    expect((await set(mine.agent, mine.id)).status).toBe(403);
    expect((await set(lead.agent, mine.id)).status).toBe(200);
    expect((await set(lead.agent, outside.id)).status).toBe(403);
    expect((await set(lead.agent, lead.id)).status).toBe(403);
    expect((await set(mgr.agent, outside.id)).status).toBe(200);
    expect((await set(mgr.agent, mgr.id)).status).toBe(403);
    // Every change is audited.
    const audits = await prisma.auditLog.findMany({
      where: { action: "sourcing.agent_updated", entityId: { in: [mine.id, outside.id] } },
    });
    expect(audits).toHaveLength(2);
    expect(audits[0]?.after).toEqual({ callMode: "manual" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: mine.id } })).callMode).toBe(
      "manual",
    );
  });

  it("greys out Automatic when no calling provider is connected, so everyone is in Manual", async () => {
    const noProvider = createServices(prisma, {
      integrations: { ...integrations, vobiz: null },
      mailer,
      logger: silentLogger,
      webhookBaseUrl: BASE,
      apifyWebhookUrl: apifyWebhookUrl(BASE, SECRET),
    });
    const a = await member("agent@aeternatechlabs.com", "Lead gen agent", {
      callMode: "automatic",
    });
    await expect(
      noProvider.sourcing.updateAgent(adminAuth(), a.id, { callMode: "automatic" }, meta()),
    ).rejects.toThrow("Automatic calling isn't set up on this server.");
    const agents = await noProvider.sourcing.agents(adminAuth());
    expect(agents.find((x) => x.id === a.id)?.effectiveCallMode).toBe("manual");
    const id = await owned(adminId);
    const check = await noProvider.dialer.checkProspect(adminAuth(), id);
    expect(check).toMatchObject({ mode: "manual", automaticAvailable: false });
    // With Vobiz connected, Automatic can be chosen.
    expect(
      ((await admin.get("/api/settings/sourcing")).body as { automaticCalling: boolean })
        .automaticCalling,
    ).toBe(true);
  });

  it("audits Manual prospect calls as management's decision", async () => {
    const c = await services.settings.compliance();
    const token = ((await admin.get("/api/csrf")).body as { token: string }).token;
    const res = await admin
      .put("/api/settings/compliance")
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", token)
      .send({ ...c, manualProspectCalls: true });
    expect(res.status).toBe(200);
    const row = await prisma.auditLog.findFirstOrThrow({
      where: { action: "compliance.manual_prospect_calls" },
    });
    expect(row.after).toMatchObject({ manualProspectCalls: true });
    expect(JSON.stringify(row.after)).toContain("Management decision");
  });
});
