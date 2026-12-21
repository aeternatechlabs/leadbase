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
import { applyProspectOutcome, callOutcomeSchema } from "../src/modules/sourcing/outcomes.js";
import { createAuth } from "../src/modules/auth/auth.js";
import { seedCallTypes } from "../src/modules/dialer/call-types.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { apifyWebhookUrl, createServices, jobHandlers } from "../src/services.js";
import { del, patch, post, signInWithMicrosoft, type Agent } from "./auth-flow.js";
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
/** Apify's real account usage this cycle (GET /users/me/limits); null makes the call fail */
let apifyUsed: number | null = 0;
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
  limits: () =>
    apifyUsed === null
      ? Promise.reject(new Error("Apify unavailable"))
      : Promise.resolve({
          cycleStart: "2026-12-01T00:00:00.000Z",
          cycleEnd: "2026-12-31T23:59:59.999Z",
          usedUsd: apifyUsed,
          maxUsd: 5,
        }),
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
  queue: () => queue,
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

async function setHours(over: { days?: number[]; holidays?: string[] } = {}) {
  const current = await services.settings.hours();
  const value = {
    ...current,
    outbound: { ...current.outbound, ...(over.days ? { days: over.days } : {}) },
    holidays: over.holidays ?? current.holidays,
  };
  await prisma.setting.upsert({
    where: { key: "hours" },
    create: { key: "hours", value },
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
  // A line's website rule now locks the search's option and filters the import (owner decision,
  // 11 Dec 2026). These tests keep every place, so the line takes any; the rule is tested apart.
  await prisma.businessLine.update({ where: { id: line }, data: { websiteRule: "any" } });
  const res = await post(admin, "/api/sourcing/searches", {
    name: "Cafes",
    businessLineId: line,
    searchTerms: ["cafe", "bakery"],
    categories: ["Cafe"],
    areas: ["Koramangala, Bengaluru, India", "Indiranagar, Bengaluru, India"],
    maxPlaces: 20,
    // Explicit, so these tests keep every place; the line's default is tested on its own.
    website: "all",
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
  apifyUsed = 0;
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
  // Hand-out runs on working days only (11 Dec 2026). Every day is one here, so the tests don't
  // depend on the day they run; the working-day tests set the days they need.
  await setHours({ days: [0, 1, 2, 3, 4, 5, 6], holidays: [] });
  // These tests exercise the dialer (Automatic); Vobiz is connected here, so it can be the
  // default. The call mode tests set Manual where they need it.
  await setSourcing({ defaultCallMode: "automatic" });
});

describe("runs: charge cap and monthly budget (§11.5 step 2)", () => {
  it("starts every run with the per-run cap and the ad-hoc webhook, using the next area", async () => {
    const id = await search();
    const est = await admin.get(`/api/sourcing/searches/${id}/estimate`);
    // 2 terms × 20 places × ($4 + $1 × 1 filter: category; skip closed is off) ÷ 1,000 = $0.20,
    // plus Apify's $0.007 start fee, rounded to the cent (11 Dec 2026)
    expect(est.body).toMatchObject({ estimateUsd: 0.21, capUsd: 1, block: null });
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
    // A refused run never started, so it is not waiting for review.
    expect(await prisma.sourcingRun.findFirstOrThrow()).toMatchObject({
      status: "refused",
      review: null,
    });
    const list = await admin.get("/api/sourcing/searches");
    const card = (list.body as { searches: { id: string; waiting: { runs: number } }[] }).searches;
    expect(card.find((c) => c.id === id)?.waiting.runs).toBe(0);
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
    // The place with no phone is counted and recorded, but not stored (owner decision, 11 Dec 2026).
    expect(run).toMatchObject({
      placesFound: 6,
      created: 2,
      closedDropped: 1,
      existingContact: 1,
      duplicates: 1,
      suppressed: 1,
      noPhone: 1,
    });
    expect(await prisma.prospect.count({ where: { placeId: "place-5" } })).toBe(0);
    expect(
      await prisma.sourcingRunPlace.findFirstOrThrow({ where: { placeId: "place-5" } }),
    ).toMatchObject({ decision: "no_phone" });
    const p1 = await prisma.prospect.findFirstOrThrow({ where: { placeId: "place-1" } });
    expect(p1).toMatchObject({
      e164: "+919845010001",
      domain: "cafe1.example.in",
      pincode: "560034",
    });
    const dnc = await prisma.prospect.findFirstOrThrow({ where: { placeId: "place-4" } });
    expect(dnc).toMatchObject({ status: "closed", closedReason: "do_not_contact" });

    // A second identical run adds no duplicates.
    await post(admin, `/api/sourcing/searches/${id}/run`);
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.1 };
    await webhook(remote.id);
    expect(await prisma.prospect.count()).toBe(2);
  });

  it("skips an older no-phone prospect in bulk assign (11 Dec 2026)", async () => {
    const a = await member("np.agent@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    const [withPhone] = await prospects(1);
    const old = await prisma.prospect.create({ data: { businessLineId: TECH, name: "No phone" } });
    const res = await post(admin, "/api/sourcing/prospects/assign", {
      ids: [withPhone, old.id],
      ownerId: a.id,
    });
    expect(res.body).toMatchObject({ updated: 1, skipped: 1, skippedBy: { no_phone: 1 } });
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: old.id } })).ownerId).toBeNull();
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
    // The top-up runs after the reply, so wait for it.
    await expect.poll(() => prisma.prospect.count({ where: { ownerId: a.id } })).toBe(3);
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

  it("refuses a callback time in the past, such as the wrong year", () => {
    const past = callOutcomeSchema.safeParse({
      outcome: "callback",
      callbackAt: "2026-01-01T05:30:00.000Z",
    });
    expect(past.success).toBe(false);
    expect(past.error?.issues[0]?.message).toBe("Choose a time in the future.");
    // A form left open a minute is still fine.
    const justNow = callOutcomeSchema.safeParse({
      outcome: "callback",
      callbackAt: new Date(Date.now() - 60_000).toISOString(),
    });
    expect(justNow.success).toBe(true);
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

  it("hands out and recycles on working days only (11 Dec 2026)", async () => {
    await setHours({ days: [1, 2, 3, 4, 5, 6], holidays: ["2026-12-25"] });
    await setSourcing({ dailyLimit: 5, recycleDays: 3, attentionAgeDays: 3 });
    const a = await member("wd@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    await prospects(2);
    // Sunday 13 Dec 2026, 10:00 IST: no hand-out, unless a manager forces it.
    const sunday = new Date("2026-12-13T04:30:00Z");
    expect(await services.sourcing.distribute(sunday)).toEqual({ assigned: 0 });
    // Christmas is a holiday.
    expect(await services.sourcing.distribute(new Date("2026-12-25T04:30:00Z"))).toEqual({
      assigned: 0,
    });
    expect(await services.sourcing.distribute(sunday, { force: true })).toEqual({ assigned: 2 });

    // The Sunday tick marks its jobs done without running them.
    await prisma.prospect.updateMany({
      where: { ownerId: a.id },
      data: { ownerId: null, status: "pool" },
    });
    await services.sourcing.tick(new Date("2026-12-13T06:30:00Z"));
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(0);

    // Assigned Friday 11 Dec; Monday 14 Dec is 2 working days later (Saturday, Monday), so with
    // 3 days it is neither recycled nor "old".
    const friday = new Date("2026-12-11T05:00:00Z");
    const monday = new Date("2026-12-14T12:00:00Z");
    const [id] = await prospects(1, TECH, {
      ownerId: a.id,
      status: "assigned",
      assignedAt: friday,
      lastActivityAt: friday,
    });
    expect((await services.sourcing.recycle(monday)).recycled).toBe(0);
    expect((await services.sourcing.needsAttention(null, monday)).oldUntouched).toBe(0);
    // Thursday 17 Dec is 5 working days later: recycled and old.
    const thursday = new Date("2026-12-17T12:00:00Z");
    expect((await services.sourcing.needsAttention(null, thursday)).oldUntouched).toBe(1);
    expect((await services.sourcing.recycle(thursday)).recycled).toBe(1);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id } })).status).toBe("pool");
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

  it("leaves out a first call made before a reassign from the minutes to first call", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const reportDay = "2026-12-15";
    const calledAt = new Date(`${reportDay}T10:00:00+05:30`);
    // Keep the call and reassignment on the date queried by the report.
    const [id] = await prospects(1, STUDY, {
      ownerId: a.id,
      status: "retry",
      assignedAt: new Date(`${reportDay}T10:50:00+05:30`),
      firstCallAt: calledAt,
    });
    await prisma.call.create({
      data: {
        channel: "human",
        direction: "outbound",
        agentId: a.id,
        prospectId: id ?? "",
        providerCallId: "before-reassign",
        e164: "+919845012345",
        status: "no_answer",
        createdAt: calledAt,
      },
    });
    const rows = (
      (await admin.get(`/api/team-performance?to=${reportDay}`)).body as {
        rows: { agent: { id: string }; callsMade: number; avgFirstCallMin: number | null }[];
      }
    ).rows;
    const row = rows.find((r) => r.agent.id === a.id);
    expect(row?.callsMade).toBe(1);
    expect(row?.avgFirstCallMin).toBeNull();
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

  it("shows each line's own stages in the Home pipeline", async () => {
    const home = (await admin.get("/api/home")).body as {
      pipelines: { lineId: string; stages: { key: string }[] }[];
    };
    const keys = (id: string) =>
      home.pipelines.find((p) => p.lineId === id)?.stages.map((st) => st.key) ?? [];
    expect(keys(TECH)).toContain("proposal_sent");
    expect(keys(TECH)).not.toContain("counselling_booked");
    expect(keys(STUDY)).toEqual(expect.arrayContaining(["counselling_booked", "enrolled"]));
  });

  it("gives Home lead-gen figures that equal the lists they open (11 Dec 2026)", async () => {
    const a = await member("home.agent@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    const now = Date.now();
    await prospects(2, TECH, { ownerId: a.id, status: "assigned" });
    await prospects(1, TECH, { ownerId: a.id, status: "retry" });
    const [due, late] = await prospects(2, TECH, { ownerId: a.id, status: "follow_up" });
    for (const [pid, at] of [
      [due, new Date(now + 60_000)],
      [late, new Date(now - 3 * 24 * 3_600_000)],
    ] as const)
      await prisma.task.create({
        data: {
          type: "callback",
          title: "Call back",
          dueAt: at,
          assigneeId: a.id,
          prospectId: pid,
        },
      });
    const home = (await a.agent.get("/api/home/sourcing")).body as Record<string, number>;
    const total = async (qs: string) =>
      ((await a.agent.get(`/api/sourcing/prospects?${qs}`)).body as { total: number }).total;
    expect(home.toCall).toBe(2);
    expect(home.toCall).toBe(await total("view=mine&tab=to_call"));
    expect(home.retry).toBe(await total("view=mine&tab=retry"));
    expect(home.overdue).toBe(1);
    expect(home.overdue).toBe(await total("view=mine&next=overdue"));
    expect(home.dueToday).toBe(await total("view=mine&next=today"));
    // Only people who work prospects get the figures.
    const viewer = await member("home.viewer@aeternatechlabs.com", "Viewer");
    expect((await viewer.agent.get("/api/home/sourcing")).status).toBe(403);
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

describe("sourcing and calling flow (owner decisions, 4 Dec 2026)", () => {
  const meta = () => ({ actorId: adminId, ip: null, userAgent: null });
  // Tuesday 1 Dec 2026, IST: 18:58 is inside the calling hours, 19:02 is after them.
  const tap = new Date("2026-12-01T13:28:00Z");
  const late = new Date("2026-12-01T13:32:00Z");
  const REAL = "+919845012345";

  async function mine(status = "assigned", e164 = REAL, name = "Mine") {
    return (
      await prisma.prospect.create({
        data: { businessLineId: TECH, name, e164, ownerId: adminId, status },
      })
    ).id;
  }
  const openTasks = (prospectId: string) =>
    prisma.task.findMany({ where: { prospectId, status: "open" } });

  it("saves a Manual call on the attempt from the tap: after the hours, once, never elsewhere", async () => {
    await setSourcing({ defaultCallMode: "manual" });
    await setCompliance({ manualProspectCalls: true });
    const p1 = await mine();
    const p2 = await mine("assigned", "+919845012346", "Other");
    const { attempt } = await services.dialer.startManualProspect(adminAuth(), p1, tap);
    // Tapping again gives the same attempt; another prospect waits for this one.
    expect((await services.dialer.startManualProspect(adminAuth(), p1, tap)).attempt.id).toBe(
      attempt.id,
    );
    await expect(services.dialer.startManualProspect(adminAuth(), p2, tap)).rejects.toThrow(
      /Save the outcome of your call to Mine/,
    );
    // An unsaved attempt is not a call yet.
    expect(((await admin.get("/api/call-log")).body as { calls: unknown[] }).calls).toHaveLength(0);
    // Without the attempt, a save after 19:00 would be refused; with it, the tap time counts.
    await expect(
      services.dialer.saveManualProspect(adminAuth(), p2, { outcome: "busy" }, meta(), late),
    ).rejects.toThrow(/Outside the calling hours/);
    const input = {
      outcome: "interested" as const,
      nextStep: "send_info" as const,
      channel: "email" as const,
      notes: "Owner asked for the brochure",
      attemptId: attempt.id,
    };
    const first = await services.dialer.saveManualProspect(adminAuth(), p1, input, meta(), late);
    const again = await services.dialer.saveManualProspect(adminAuth(), p1, input, meta(), late);
    expect(again.callId).toBe(first.callId);
    expect(await prisma.call.count({ where: { prospectId: p1 } })).toBe(1);
    expect(await prisma.call.findUniqueOrThrow({ where: { id: first.callId } })).toMatchObject({
      status: "completed",
      outcome: "interested",
      nextStep: "send_info",
      notes: "Owner asked for the brochure",
      startedAt: tap,
    });
    const tasks = await openTasks(p1);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ type: "send_info", assigneeId: adminId });
    expect(tasks[0]?.title).toContain("Email");
    // The attempt cannot be used for another prospect.
    await expect(
      services.dialer.saveManualProspect(
        adminAuth(),
        p2,
        { outcome: "busy", attemptId: attempt.id },
        meta(),
        tap,
      ),
    ).rejects.toThrow("Call not found");
  });

  it("lets the agent cancel an attempt, and refuses a save after the 2-hour window", async () => {
    await setSourcing({ defaultCallMode: "manual" });
    await setCompliance({ manualProspectCalls: true });
    const p1 = await mine();
    const p2 = await mine("assigned", "+919845012346", "Other");
    const a1 = (await services.dialer.startManualProspect(adminAuth(), p1, tap)).attempt;
    expect((await del(admin, `/api/sourcing/manual-attempt/${a1.id}`)).status).toBe(204);
    const a2 = (await services.dialer.startManualProspect(adminAuth(), p2, tap)).attempt;
    await expect(
      services.dialer.saveManualProspect(
        adminAuth(),
        p2,
        { outcome: "no_answer", attemptId: a2.id },
        meta(),
        new Date(tap.getTime() + 2 * 60 * 60 * 1000 + 60_000),
      ),
    ).rejects.toThrow(/more than 2 hours ago/);
    expect(
      await services.dialer.expireManualAttempts(new Date(tap.getTime() + 3 * 3_600_000)),
    ).toBe(1);
  });

  it("keeps one next step per prospect and never recycles a follow-up with a task", async () => {
    const id = await mine();
    const s = await services.settings.sourcing();
    const apply = (outcome: TeamCallOutcome, extra: Record<string, unknown> = {}) =>
      prisma.$transaction((tx) =>
        applyProspectOutcome(tx, {
          prospectId: id,
          outcome,
          actorId: adminId,
          unansweredBeforeClose: s.unansweredBeforeClose,
          ...extra,
        }),
      );
    // An older CRM tab sends Interested with no next step: it still gets a call back.
    await apply("interested");
    expect((await openTasks(id)).map((t) => t.type)).toEqual(["callback"]);
    const later = new Date(Date.now() + 2 * 24 * 3_600_000);
    await apply("callback", { callbackAt: later });
    const tasks = await openTasks(id);
    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.dueAt.getTime()).toBe(later.getTime());
    // An unanswered retry keeps the next step and the follow-up.
    await apply("no_answer");
    expect(await openTasks(id)).toHaveLength(1);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id } })).status).toBe("follow_up");
    // Overdue and idle for weeks: it stays with its agent.
    await prisma.task.updateMany({
      where: { prospectId: id },
      data: { dueAt: new Date(Date.now() - 20 * 24 * 3_600_000) },
    });
    await prisma.prospect.update({
      where: { id },
      data: { lastActivityAt: new Date(Date.now() - 30 * 24 * 3_600_000) },
    });
    await services.sourcing.recycle();
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "follow_up",
      ownerId: adminId,
    });
    // Not interested closes it with its reason and finishes the next step.
    await apply("not_interested", { reason: "Uses another product" });
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "closed",
      lostReason: "Uses another product",
    });
    expect(await openTasks(id)).toHaveLength(0);
  });

  it("finishes Send info in Tasks with a call back, and a call back only by saving an outcome", async () => {
    const id = await mine();
    const s = await services.settings.sourcing();
    await prisma.$transaction((tx) =>
      applyProspectOutcome(tx, {
        prospectId: id,
        outcome: "send_info",
        channel: "whatsapp",
        actorId: adminId,
        unansweredBeforeClose: s.unansweredBeforeClose,
      }),
    );
    const info = (await openTasks(id))[0];
    expect(info?.title).toContain("WhatsApp");
    expect((await patch(admin, `/api/tasks/${info?.id ?? ""}`, { status: "done" })).status).toBe(
      200,
    );
    const next = await openTasks(id);
    expect(next.map((t) => t.type)).toEqual(["callback"]);
    expect((await patch(admin, `/api/tasks/${next[0]?.id ?? ""}`, { status: "done" })).status).toBe(
      409,
    );
  });

  it("puts due next steps first and keeps later callbacks out of the queue until due", async () => {
    const later = await mine("follow_up", "+919845012347", "Later");
    const due = await mine("follow_up", "+919845012348", "Due");
    const fresh = await mine("assigned", "+919845012349", "Fresh");
    await prisma.task.createMany({
      data: [
        {
          type: "callback",
          title: "Later",
          dueAt: new Date(Date.now() + 86_400_000),
          assigneeId: adminId,
          prospectId: later,
        },
        {
          type: "callback",
          title: "Due",
          dueAt: new Date(Date.now() - 3_600_000),
          assigneeId: adminId,
          prospectId: due,
        },
      ],
    });
    const queue = await services.dialer.prospectQueue(adminAuth());
    expect(queue.map((q) => q.id)).toEqual([due, fresh]);
  });

  it("holds a Run now for review: release, assign or discard, and never buys a discarded place again", async () => {
    const a = await member("agent@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    const id = await search();
    const run = async (places: ApifyPlace[]) => {
      const res = await post(admin, `/api/sourcing/searches/${id}/run`);
      dataset = places;
      remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.1 };
      await webhook(remote.id);
      return (res.body as { run: { id: string } }).run.id;
    };
    // Tech Labs hands out only places without their own website (owner decision, 5 Dec 2026).
    const site = { website: null };
    const r1 = await run([place(1, site), place(2, site)]);
    expect(await prisma.prospect.count({ where: { status: "review" } })).toBe(2);
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(0);
    // Waiting places stay out of the prospect list.
    expect(((await admin.get("/api/sourcing/prospects")).body as { total: number }).total).toBe(0);
    const detail = (await admin.get(`/api/sourcing/runs/${r1}`)).body as {
      review: string;
      places: { decision: string }[];
    };
    expect(detail.review).toBe("pending");
    expect(detail.places.map((p) => p.decision)).toEqual(["created", "created"]);
    expect(
      (await post(admin, `/api/sourcing/runs/${r1}/review`, { action: "release" })).status,
    ).toBe(200);
    expect(await prisma.prospect.count({ where: { ownerId: a.id, status: "assigned" } })).toBe(2);
    expect(
      (await post(admin, `/api/sourcing/runs/${r1}/review`, { action: "release" })).status,
    ).toBe(409);

    const r2 = await run([place(3, site)]);
    await post(admin, `/api/sourcing/runs/${r2}/review`, { action: "discard" });
    expect((await prisma.prospect.findFirstOrThrow({ where: { placeId: "place-3" } })).status).toBe(
      "discarded",
    );
    const r3 = await run([place(3, site), place(1, site)]);
    expect(await prisma.sourcingRun.findUniqueOrThrow({ where: { id: r3 } })).toMatchObject({
      created: 0,
      duplicates: 2,
    });
    const dup = (await admin.get(`/api/sourcing/runs/${r3}`)).body as {
      places: { decision: string; matchedOn: string; existing: { owner: { id: string } } | null }[];
    };
    expect(dup.places.find((p) => p.existing?.owner.id === a.id)).toMatchObject({
      decision: "duplicate",
      matchedOn: "place",
    });
  });

  it("review assign hands out only prospects that match the line rule (11 Dec 2026)", async () => {
    const a = await member("rule.agent@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    // Imported while the line took any place; the rule changes before the review.
    await prisma.businessLine.update({ where: { id: TECH }, data: { websiteRule: "any" } });
    const id = await search();
    const res = await post(admin, `/api/sourcing/searches/${id}/run`);
    dataset = [place(1), place(2, { website: null })];
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.1 };
    await webhook(remote.id);
    await prisma.businessLine.update({ where: { id: TECH }, data: { websiteRule: "without" } });
    const runId = (res.body as { run: { id: string } }).run.id;
    await post(admin, `/api/sourcing/runs/${runId}/review`, { action: "assign", ownerId: a.id });
    const byPlace = async (placeId: string) =>
      prisma.prospect.findFirstOrThrow({ where: { placeId } });
    expect(await byPlace("place-2")).toMatchObject({ ownerId: a.id, status: "assigned" });
    expect(await byPlace("place-1")).toMatchObject({ ownerId: null, status: "pool" });
    // The list shows the rule breaker with its badge flag, under its own line too.
    const list = (await admin.get(`/api/sourcing/prospects?line=${TECH}`)).body as {
      prospects: { name: string; outsideRule: boolean }[];
    };
    expect(list.prospects.find((p) => p.name === "Cafe 1")?.outsideRule).toBe(true);
    expect(list.prospects.find((p) => p.name === "Cafe 2")?.outsideRule).toBe(false);
  });

  it("review assign stops at the person's room and sends the rest to the pool", async () => {
    await setSourcing({ dailyLimit: 3 });
    const a = await member("room.agent@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      onDuty: false,
    });
    // Already holds one untouched prospect, so there is room for two more.
    await prospects(1, TECH, { ownerId: a.id, status: "assigned", assignedAt: new Date() });
    const id = await search();
    const res = await post(admin, `/api/sourcing/searches/${id}/run`);
    dataset = [1, 2, 3, 4].map((n) => place(n, { website: null }));
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.1 };
    await webhook(remote.id);
    const runId = (res.body as { run: { id: string } }).run.id;
    const review = await post(admin, `/api/sourcing/runs/${runId}/review`, {
      action: "assign",
      ownerId: a.id,
    });
    expect(review.status).toBe(200);
    expect(review.body).toMatchObject({
      prospects: 4,
      assigned: 2,
      pooled: 2,
      owner: { limit: 3 },
    });
    expect(await prisma.prospect.count({ where: { ownerId: a.id, status: "assigned" } })).toBe(3);
    expect(await prisma.prospect.count({ where: { runId, status: "pool", ownerId: null } })).toBe(
      2,
    );
  });

  it("counts a search's prospects exactly as its list does (11 Dec 2026)", async () => {
    const id = await search();
    for (const status of ["pool", "assigned", "closed", "converted", "review", "discarded"])
      await prospects(1, TECH, { searchId: id, status });
    const card = (
      (await admin.get("/api/sourcing/searches")).body as {
        searches: { id: string; prospects: number }[];
      }
    ).searches.find((s) => s.id === id);
    const list = (await admin.get(`/api/sourcing/prospects?search=${id}`)).body as {
      total: number;
      lines: Record<string, number>;
      linesTotal: number;
      tabs: { all: number };
    };
    // Waiting for review and discarded are not in the list, so not in the count either.
    expect(card?.prospects).toBe(4);
    expect(list.total).toBe(4);
    expect(list.tabs.all).toBe(4);
    expect(list.lines[TECH]).toBe(4);
    expect(list.linesTotal).toBe(4);
  });

  it("locks a search's website option to its line's rule (11 Dec 2026)", async () => {
    const res = await post(admin, "/api/sourcing/searches", {
      name: "All places on Tech Labs",
      businessLineId: TECH,
      searchTerms: ["cafe"],
      areas: ["Koramangala, Bengaluru, India"],
      website: "all",
    });
    expect((res.body as { search: { website: string } }).search.website).toBe("without");
    const study = await post(admin, "/api/sourcing/searches", {
      name: "Study abroad",
      businessLineId: STUDY,
      searchTerms: ["cafe"],
      areas: ["Koramangala, Bengaluru, India"],
      website: "with",
    });
    expect((study.body as { search: { website: string } }).search.website).toBe("with");
  });

  it("drops places that fail the website filter, and allows the same place in another line", async () => {
    await prisma.prospect.create({
      data: { businessLineId: STUDY, name: "Cafe 1", placeId: "place-1", e164: "+919845010001" },
    });
    const res = await post(admin, "/api/sourcing/searches", {
      name: "No website",
      businessLineId: TECH,
      searchTerms: ["cafe"],
      areas: ["Koramangala, Bengaluru, India"],
      website: "without",
      totalPlaces: 20,
    });
    expect(res.status).toBe(201);
    const id = (res.body as { search: { id: string; categories: string[] } }).search.id;
    expect((res.body as { search: { categories: string[] } }).search.categories).toEqual([]);
    await post(admin, `/api/sourcing/searches/${id}/run`);
    dataset = [place(1, { website: null }), place(2)];
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.05 };
    await webhook(remote.id);
    expect(await prisma.sourcingRun.findFirstOrThrow()).toMatchObject({
      created: 1,
      websiteDropped: 1,
      duplicates: 0,
    });
    const p = await prisma.prospect.findFirstOrThrow({
      where: { businessLineId: TECH, placeId: "place-1" },
    });
    expect(p.phoneType).toBe("mobile");
    const got = (await admin.get(`/api/sourcing/prospects/${p.id}`)).body as {
      prospect: { otherLines: { businessLine: { name: string } }[] };
    };
    expect(got.prospect.otherLines.map((o) => o.businessLine.name)).toEqual(["Aeterna Overseas"]);
  });

  it("checks the budget against Apify's real usage, and falls back to the ledger", async () => {
    const id = await search();
    apifyUsed = 4.8;
    const est = (await admin.get(`/api/sourcing/searches/${id}/estimate`)).body as {
      block: string | null;
      apifyUsedUsd: number;
    };
    expect(est).toMatchObject({ block: "cap_exceeds_budget", apifyUsedUsd: 4.8 });
    expect((await post(admin, `/api/sourcing/searches/${id}/run`)).status).toBe(409);
    apifyUsed = null;
    const fallback = (await admin.get(`/api/sourcing/searches/${id}/estimate`)).body as {
      block: string | null;
      apifyUsedUsd: number | null;
    };
    expect(fallback).toMatchObject({ block: null, apifyUsedUsd: null });
  });

  it("hands follow-ups to the team lead when an agent is deactivated, untouched ones to the pool", async () => {
    const team = await prisma.team.create({ data: { name: "North" } });
    const a = await member("agent@aeternatechlabs.com", "Lead gen agent", { teamId: team.id });
    // The team lead takes a follow-up only in a line they have (owner decision, 5 Dec 2026).
    const lead = await member("lead@aeternatechlabs.com", "Lead gen team lead", {
      teamId: team.id,
      businessLineIds: [TECH],
    });
    const follow = (
      await prisma.prospect.create({
        data: {
          businessLineId: TECH,
          name: "Warm",
          e164: REAL,
          ownerId: a.id,
          status: "follow_up",
        },
      })
    ).id;
    const otherLine = (
      await prisma.prospect.create({
        data: {
          businessLineId: STUDY,
          name: "Warm abroad",
          e164: "+919845077777",
          ownerId: a.id,
          status: "follow_up",
        },
      })
    ).id;
    await prisma.task.create({
      data: {
        type: "callback",
        title: "Call back Warm",
        dueAt: new Date(Date.now() + 86_400_000),
        assigneeId: a.id,
        prospectId: follow,
      },
    });
    const [fresh] = await prospects(1, TECH, { ownerId: a.id, status: "assigned" });
    expect((await post(admin, `/api/users/${a.id}/deactivate`)).status).toBe(200);
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: follow } })).toMatchObject({
      ownerId: lead.id,
      status: "follow_up",
    });
    expect((await openTasks(follow)).map((t) => t.assigneeId)).toEqual([lead.id]);
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: fresh ?? "" } })).toMatchObject({
      ownerId: null,
      status: "pool",
    });
    // Nobody in the team has Aeterna Overseas, so that follow-up goes to the pool.
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: otherLine } })).toMatchObject({
      ownerId: null,
      status: "pool",
    });
  });

  it("rebalances untouched prospects to a new person, leaving the donor half", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    await prospects(10, TECH, { ownerId: a.id, status: "assigned", assignedAt: new Date() });
    const b = await member("b@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    const res = await post(admin, "/api/sourcing/rebalance", { userId: b.id });
    expect(res.body).toEqual({ moved: 5, inCall: 0 });
    expect(await prisma.prospect.count({ where: { ownerId: b.id } })).toBe(5);
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(5);
  });

  it("gives a person the business lines chosen on their invite", async () => {
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "Lead gen agent" } });
    const email = "lines@aeternatechlabs.com";
    expect(
      (await post(admin, "/api/invites", { email, roleId: role.id, businessLineIds: [STUDY] }))
        .status,
    ).toBe(201);
    const token = /token=([\w-]+)/.exec(mailer.sent.at(-1)?.text ?? "")?.[1] ?? "";
    await signInWithMicrosoft(
      app,
      idp,
      { email, name: "Lines", tid: env.MS_TENANT_ID },
      { inviteToken: token },
    );
    expect((await prisma.user.findUniqueOrThrow({ where: { email } })).businessLineIds).toEqual([
      STUDY,
    ]);
  });

  it("saves a line's reasons for Not interested", async () => {
    const line = await prisma.businessLine.findUniqueOrThrow({ where: { id: TECH } });
    const token = ((await admin.get("/api/csrf")).body as { token: string }).token;
    const res = await admin
      .put(`/api/business-lines/${TECH}`)
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", token)
      .send({
        name: line.name,
        stages: line.stages,
        active: true,
        lostReasons: ["Already uses PagarBook", "Too small"],
      });
    expect(res.status).toBe(200);
    expect(
      (await prisma.businessLine.findUniqueOrThrow({ where: { id: TECH } })).lostReasons,
    ).toEqual(["Already uses PagarBook", "Too small"]);
  });

  it("fills in the phone type of prospects imported before it existed", async () => {
    const [mobile] = await prospects(1);
    const landline = (
      await prisma.prospect.create({
        data: { businessLineId: TECH, name: "Office", e164: "+918041234567" },
      })
    ).id;
    expect(await services.sourcing.backfillPhoneTypes()).toBe(2);
    expect(
      (await prisma.prospect.findUniqueOrThrow({ where: { id: mobile ?? "" } })).phoneType,
    ).toBe("mobile");
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: landline } })).phoneType).toBe(
      "landline",
    );
    expect(await services.sourcing.backfillPhoneTypes()).toBe(0);
  });

  it("gives a dialer call to an open prospect the prospect outcomes", async () => {
    const id = await mine();
    const call = await prisma.call.create({
      data: {
        channel: "human",
        direction: "outbound",
        agentId: adminId,
        prospectId: id,
        providerCallId: "auto-1",
        e164: REAL,
        status: "completed",
        answeredAt: new Date(),
        endedAt: new Date(),
      },
    });
    const live = await services.dialer.get(adminAuth(), call.id);
    expect(live.prospect?.lostReasons).toContain("Uses another product");
    await services.dialer.setOutcome(
      adminAuth(),
      call.id,
      { outcome: "not_interested", reason: "Price" },
      meta(),
    );
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "closed",
      lostReason: "Price",
    });
  });

  it("counts each prospect once in Team performance, matching the list it links to", async () => {
    const a = await member("agent@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    const [p] = await prospects(1, TECH, { ownerId: a.id, status: "follow_up" });
    await prisma.prospectEvent.createMany({
      data: [1, 2].map(() => ({
        prospectId: p ?? "",
        userId: a.id,
        kind: "outcome",
        detail: "interested",
        result: "follow_up",
      })),
    });
    const report = (await admin.get("/api/team-performance")).body as {
      from: string;
      to: string;
      rows: { agent: { id: string }; interested: number; worked: number }[];
    };
    expect(report.rows.find((r) => r.agent.id === a.id)).toMatchObject({
      interested: 1,
      worked: 1,
    });
    const list = (
      await admin.get(
        `/api/sourcing/prospects?act=interested&actBy=${a.id}&actFrom=${report.from}&actTo=${report.to}`,
      )
    ).body as { total: number };
    expect(list.total).toBe(1);
  });
});

describe("business lines, queues and phone rules (owner decisions, 5 Dec 2026)", () => {
  const meta = () => ({ actorId: adminId, ip: null, userAgent: null });
  // Tuesday 1 Dec 2026, 18:58 IST: inside the calling hours.
  const tap = new Date("2026-12-01T13:28:00Z");
  const REAL = "+919845012345";
  let k = 0;
  async function make(
    over: {
      businessLineId?: string;
      e164?: string | null;
      domain?: string | null;
      website?: string | null;
      ownerId?: string | null;
      status?: string;
      placeId?: string;
      closedReason?: string;
      lastOutcome?: string;
      qualifiedAt?: Date;
      assignedAt?: Date;
      lastActivityAt?: Date;
      unansweredAttempts?: number;
    } = {},
  ) {
    const p = await prisma.prospect.create({
      data: {
        businessLineId: TECH,
        name: `P${String(++k)}`,
        e164: `+9198451${String(20000 + k)}`,
        ...over,
      },
    });
    return p.id;
  }
  const task = (prospectId: string, assigneeId: string, dueAt: Date) =>
    prisma.task.create({
      data: { type: "callback", title: "Call back", dueAt, assigneeId, prospectId },
    });
  const liveCall = (agentId: string, prospectId: string | null, status = "connected") =>
    prisma.call.create({
      data: {
        channel: "human",
        direction: "outbound",
        agentId,
        prospectId,
        providerCallId: `live-${String(++k)}`,
        e164: REAL,
        status,
        manual: status === "manual_pending",
        startedAt: new Date(),
      },
    });

  it("hands out only prospects matching the line's website rule; a manager can still assign them", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    const own = await make({ domain: "cafe.example.in", website: "https://cafe.example.in" });
    const social = await make({ domain: null, website: "https://facebook.com/cafe" });
    await services.sourcing.distribute();
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: social } })).ownerId).toBe(a.id);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: own } })).ownerId).toBeNull();
    const res = await post(admin, "/api/sourcing/prospects/assign", { ids: [own], ownerId: a.id });
    expect((res.body as { updated: number }).updated).toBe(1);
  });

  it("applies the website rule to Get more, the refill count and Rebalance", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      onDuty: false,
    });
    await make({ domain: "x.example.in" });
    const plain = await make({ domain: null });
    const more = await post(a.agent, "/api/sourcing/get-more");
    expect((more.body as { assigned: number }).assigned).toBe(1);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: plain } })).ownerId).toBe(a.id);

    // Refill: pool prospects with their own website do not count toward Tech Labs supply.
    await prisma.prospect.deleteMany();
    for (let i = 0; i < 40; i++) await make({ domain: `s${String(i)}.example.in` });
    const s = await post(admin, "/api/sourcing/searches", {
      name: "Tech refill",
      businessLineId: TECH,
      searchTerms: ["cafe"],
      areas: ["Koramangala, Bengaluru, India"],
      maxPlaces: 20,
    });
    expect(s.status).toBe(201);
    await setSourcing({ callerId140: NUMBER_140 });
    await setCompliance({ prospectCalls: true });
    expect((await services.sourcing.refill()).started).toBe(1);

    // Rebalance moves only prospects matching the target's line rule.
    await prisma.prospect.deleteMany();
    const donor = await member("d@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    for (const domain of ["a.in", "b.in", null, null])
      await make({ ownerId: donor.id, status: "assigned", domain });
    // One that would move is in a call now: it stays and is reported (rule 11).
    const busy = await make({ ownerId: donor.id, status: "assigned", domain: null });
    await liveCall(donor.id, busy);
    const r = await post(admin, "/api/sourcing/rebalance", { userId: a.id });
    expect(r.body).toMatchObject({ moved: 1, inCall: 1 });
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: busy } })).ownerId).toBe(
      donor.id,
    );
    const got = await prisma.prospect.findMany({ where: { ownerId: a.id } });
    expect(got.every((x) => x.domain === null)).toBe(true);
  });

  it("starts a new search with its line's rule, and admins edit the rule", async () => {
    const create = (businessLineId: string) =>
      post(admin, "/api/sourcing/searches", {
        name: "Default",
        businessLineId,
        searchTerms: ["cafe"],
        areas: ["Koramangala, Bengaluru, India"],
      });
    const site = async (line: string) =>
      ((await create(line)).body as { search: { website: string } }).search.website;
    expect(await site(TECH)).toBe("without");
    expect(await site(STUDY)).toBe("all");
    const line = await prisma.businessLine.findUniqueOrThrow({ where: { id: STUDY } });
    const token = ((await admin.get("/api/csrf")).body as { token: string }).token;
    const put = await admin
      .put(`/api/business-lines/${STUDY}`)
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", token)
      .send({ name: line.name, stages: line.stages, active: true, websiteRule: "with" });
    expect(put.status).toBe(200);
    expect(await site(STUDY)).toBe("with");
  });

  it("gives a shared host no domain: not a duplicate, and no own website at import", async () => {
    const s = await post(admin, "/api/sourcing/searches", {
      name: "No website",
      businessLineId: TECH,
      searchTerms: ["cafe"],
      areas: ["Koramangala, Bengaluru, India"],
      maxPlaces: 20,
    });
    const id = (s.body as { search: { id: string } }).search.id;
    await post(admin, `/api/sourcing/searches/${id}/run`);
    dataset = [
      place(1, { website: "https://www.facebook.com/cafe1" }),
      place(2, { website: "https://facebook.com/cafe2" }),
      place(3),
    ];
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.1 };
    await webhook(remote.id);
    expect(await prisma.sourcingRun.findFirstOrThrow()).toMatchObject({
      created: 2,
      duplicates: 0,
      websiteDropped: 1,
    });
    const rows = await prisma.prospect.findMany({ orderBy: { placeId: "asc" } });
    expect(rows.map((r) => r.domain)).toEqual([null, null]);
    expect(rows[0]?.website).toBe("https://www.facebook.com/cafe1");
  });

  it("changes the line of prospects: skips with reasons, resets them and splits round-robin", async () => {
    const b = await member("b@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [STUDY] });
    const c = await member("c@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [STUDY] });
    const worked = await make({
      ownerId: adminId,
      status: "follow_up",
      lastOutcome: "callback",
      qualifiedAt: new Date(),
      unansweredAttempts: 2,
    });
    await task(worked, adminId, new Date(Date.now() + 86_400_000));
    const other = await make();
    const closed = await make({ status: "closed", closedReason: "not_interested" });
    const dup = await make({ e164: "+919845099999" });
    await make({ businessLineId: STUDY, e164: "+919845099999", status: "closed" });
    const noPhone = await make({ e164: null });
    const inCall = await make({ ownerId: adminId, status: "assigned" });
    await liveCall(adminId, inCall, "manual_pending");
    const res = await post(admin, "/api/sourcing/prospects/change-line", {
      mode: "split",
      ids: [worked, other, closed, dup, noPhone, inCall],
      toLineId: STUDY,
      memberIds: [b.id, c.id],
    });
    expect(res.status).toBe(200);
    const body = res.body as {
      moved: number;
      assigned: { id: string; count: number }[];
      skipped: Record<string, number>;
    };
    expect(body.moved).toBe(3);
    expect(body.skipped).toEqual({ closed: 1, duplicate: 1, in_call: 1 });
    // Split evenly: one each.
    expect(body.assigned.map((x) => x.count).sort()).toEqual([1, 1]);
    const moved = await prisma.prospect.findUniqueOrThrow({ where: { id: worked } });
    expect(moved).toMatchObject({
      businessLineId: STUDY,
      status: "assigned",
      lastOutcome: null,
      qualifiedAt: null,
      firstCallAt: null,
      unansweredAttempts: 2,
    });
    expect([b.id, c.id]).toContain(moved.ownerId);
    expect(await prisma.task.count({ where: { prospectId: worked, status: "open" } })).toBe(0);
    const ev = await prisma.prospectEvent.findFirstOrThrow({
      where: { prospectId: worked, kind: "line_changed" },
    });
    expect(ev.data).toMatchObject({ fromLineId: TECH, toLineId: STUDY, tasksClosed: 1 });
    // No phone: it moves but stays in the pool.
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: noPhone } })).toMatchObject({
      businessLineId: STUDY,
      status: "pool",
      ownerId: null,
    });
    expect(
      await prisma.notification.count({
        where: { userId: { in: [b.id, c.id] }, kind: "sourcing" },
      }),
    ).toBe(2);
    expect(await prisma.auditLog.count({ where: { action: "sourcing.line_changed" } })).toBe(1);

    // Kept in the pool for a line whose rule blocks it: reported, not handed out.
    const site = await make({ businessLineId: STUDY, domain: "own.example.in" });
    const toTech = await post(admin, "/api/sourcing/prospects/change-line", {
      mode: "pool",
      ids: [site],
      toLineId: TECH,
    });
    expect(toTech.body).toMatchObject({ moved: 1, websiteBlocked: 1, websiteRule: "without" });
  });

  it("lets a team lead move only to lines their team works", async () => {
    const team = await prisma.team.create({ data: { name: "Overseas" } });
    const tl = await member("tl@aeternatechlabs.com", "Lead gen team lead", {
      teamId: team.id,
      businessLineIds: [STUDY],
    });
    const p = await make({ businessLineId: STUDY, ownerId: tl.id, status: "assigned" });
    const res = await post(tl.agent, "/api/sourcing/prospects/change-line", {
      mode: "pool",
      ids: [p],
      toLineId: TECH,
    });
    expect(res.status).toBe(403);
  });

  it("checks the line on Assign and skips a prospect in a call now", async () => {
    const b = await member("b@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [STUDY] });
    const tech = await make();
    const study = await make({ businessLineId: STUDY, ownerId: adminId, status: "assigned" });
    await liveCall(adminId, study);
    const res = await post(admin, "/api/sourcing/prospects/assign", {
      ids: [tech, study],
      ownerId: b.id,
    });
    expect(res.body).toMatchObject({
      updated: 0,
      skippedBy: { not_their_line: 1, in_call: 1 },
    });
  });

  it("refers a prospect to another line, or notes the one already there", async () => {
    const p = await make({ ownerId: adminId, status: "closed", closedReason: "not_interested" });
    const first = await post(admin, `/api/sourcing/prospects/${p}/refer`, { toLineId: STUDY });
    expect(first.status).toBe(201);
    const made = first.body as { prospectId: string; created: boolean };
    expect(made.created).toBe(true);
    const copy = await prisma.prospect.findUniqueOrThrow({ where: { id: made.prospectId } });
    expect(copy).toMatchObject({ businessLineId: STUDY, status: "pool", ownerId: null });
    // The original keeps its status.
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: p } })).status).toBe("closed");
    const kinds = async (prospectId: string, kind: string) =>
      prisma.prospectEvent.count({ where: { prospectId, kind } });
    expect(await kinds(p, "referred_to")).toBe(1);
    expect(await kinds(copy.id, "referred_from")).toBe(1);
    const again = await post(admin, `/api/sourcing/prospects/${p}/refer`, { toLineId: STUDY });
    expect(again.body).toMatchObject({ prospectId: copy.id, created: false });
    expect(await kinds(copy.id, "note")).toBe(1);
    const wrong = await make({ ownerId: adminId, status: "closed", closedReason: "wrong_number" });
    const refused = await post(admin, `/api/sourcing/prospects/${wrong}/refer`, {
      toLineId: STUDY,
    });
    expect(refused.status).toBe(409);
  });

  it("closes the phone in every line on Wrong number, with an event and its tasks closed", async () => {
    const p = await make({ ownerId: adminId, status: "assigned", e164: REAL });
    const there = await make({
      businessLineId: STUDY,
      ownerId: adminId,
      status: "follow_up",
      e164: REAL,
    });
    await task(there, adminId, new Date(Date.now() + 86_400_000));
    await logOutcome(p, { outcome: "wrong_number" });
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: there } })).toMatchObject({
      status: "closed",
      closedReason: "wrong_number",
    });
    expect(await prisma.task.count({ where: { prospectId: there, status: "open" } })).toBe(0);
    expect(await prisma.prospectEvent.count({ where: { prospectId: there, kind: "closed" } })).toBe(
      1,
    );
  });

  it("closes the phone in every line when the operator blocks it for DND", async () => {
    const p = await make({ ownerId: adminId, status: "assigned", e164: TESTER });
    const there = await make({ businessLineId: STUDY, status: "pool", e164: TESTER });
    const type = await prisma.callType.findUniqueOrThrow({ where: { name: "Lead call" } });
    expect(
      (await post(admin, `/api/sourcing/prospects/${p}/call`, { callTypeId: type.id })).status,
    ).toBe(201);
    const call = await prisma.call.findFirstOrThrow({ where: { prospectId: p } });
    await prisma.call.update({ where: { id: call.id }, data: { status: "dialing_customer" } });
    await vobizPost("/webhooks/vobiz/hangup", {
      CallUUID: call.providerCallId,
      Event: "Hangup",
      Direction: "outbound",
      HangupCause: "DND_BLOCKED",
    });
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: there } })).toMatchObject({
      status: "closed",
      closedReason: "dnd_blocked",
    });
  });

  it("allows one connected call per phone per day across lines", async () => {
    await setSourcing({ defaultCallMode: "manual" });
    await setCompliance({ manualProspectCalls: true });
    const ravi = await member("ravi@aeternatechlabs.com", "Lead gen agent");
    const mine = await make({ ownerId: adminId, status: "assigned", e164: REAL });
    const theirs = await make({
      businessLineId: STUDY,
      ownerId: ravi.id,
      status: "assigned",
      e164: REAL,
    });
    const call = await prisma.call.create({
      data: {
        channel: "human",
        direction: "outbound",
        agentId: ravi.id,
        prospectId: theirs,
        providerCallId: "ravi-1",
        e164: REAL,
        status: "completed",
        manual: true,
        startedAt: new Date(tap.getTime() - 30 * 60_000),
        answeredAt: new Date(tap.getTime() - 30 * 60_000),
        endedAt: new Date(tap.getTime() - 29 * 60_000),
      },
    });
    const reason = "Called today for Aeterna Overseas by ravi";
    await expect(services.dialer.startManualProspect(adminAuth(), mine, tap)).rejects.toThrow(
      reason,
    );
    expect(await services.dialer.checkProspect(adminAuth(), mine, tap)).toMatchObject({
      block: "called_today",
      reason,
    });
    // A connected call in the same line is allowed.
    await prisma.call.update({
      where: { id: call.id },
      data: { prospectId: await make({ e164: REAL }) },
    });
    const started = await services.dialer.startManualProspect(adminAuth(), mine, tap);
    expect(started.attempt.prospectId).toBe(mine);
    // A listed test number is exempt.
    await prisma.call.deleteMany();
    const test = await make({ ownerId: adminId, status: "assigned", e164: TESTER });
    await prisma.call.create({
      data: {
        channel: "human",
        direction: "outbound",
        agentId: ravi.id,
        prospectId: await make({ businessLineId: STUDY, e164: TESTER }),
        providerCallId: "ravi-2",
        e164: TESTER,
        status: "completed",
        answeredAt: new Date(tap.getTime() - 60_000),
      },
    });
    expect((await services.dialer.checkProspect(adminAuth(), test, tap)).block).toBeNull();
  });

  it("treats Declined like Busy and counts it toward the attempt limit", async () => {
    await setSourcing({ defaultCallMode: "manual" });
    await setCompliance({ manualProspectCalls: true });
    const p = await make({ ownerId: adminId, status: "assigned", e164: REAL });
    const saved = await services.dialer.saveManualProspect(
      adminAuth(),
      p,
      { outcome: "declined" },
      meta(),
      tap,
    );
    expect((await prisma.call.findUniqueOrThrow({ where: { id: saved.callId } })).status).toBe(
      "declined",
    );
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: p } })).toMatchObject({
      status: "retry",
      unansweredAttempts: 1,
    });
    await prisma.call.create({
      data: {
        channel: "human",
        direction: "outbound",
        agentId: adminId,
        prospectId: p,
        providerCallId: "declined-2",
        e164: REAL,
        status: "declined",
        manual: true,
        createdAt: new Date(tap.getTime() - 60 * 60_000),
      },
    });
    await expect(services.dialer.startManualProspect(adminAuth(), p, tap)).rejects.toThrow(
      /attempt limit/,
    );
  });

  it("converts onto a contact who already has the phone, linking their open lead in the line", async () => {
    const known = await prisma.contact.create({
      data: {
        name: "Known",
        source: "website",
        phones: { create: { e164: REAL, primary: true } },
        leads: { create: { source: "website", serviceInterest: [], businessLineId: TECH } },
      },
      include: { leads: true },
    });
    const p = await make({
      ownerId: adminId,
      status: "follow_up",
      e164: REAL,
      qualifiedAt: new Date(),
    });
    const res = await post(admin, `/api/sourcing/prospects/${p}/convert`);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      contactId: known.id,
      leadId: known.leads[0]?.id,
      linkedToOpenLead: true,
    });
    expect(await prisma.lead.count()).toBe(1);
    // No open lead in the prospect's line: a new lead on the same contact.
    const q = await make({
      businessLineId: STUDY,
      ownerId: adminId,
      status: "follow_up",
      e164: REAL,
      qualifiedAt: new Date(),
    });
    const second = (await post(admin, `/api/sourcing/prospects/${q}/convert`)).body as {
      contactId: string;
      leadId: string;
    };
    expect(second.contactId).toBe(known.id);
    expect(await prisma.lead.findUniqueOrThrow({ where: { id: second.leadId } })).toMatchObject({
      businessLineId: STUDY,
      source: "apify",
      ownerId: adminId,
    });
    expect(await prisma.contact.count()).toBe(1);
  });

  it("tells an agent when the convert linked someone else's lead or contact, instead of refusing the page", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    // The admin's contact, with an open lead in Tech Labs services only.
    const known = await prisma.contact.create({
      data: {
        name: "Known",
        source: "whatsapp",
        ownerId: adminId,
        phones: { create: { e164: REAL, primary: true } },
        leads: {
          create: {
            source: "whatsapp",
            serviceInterest: [],
            businessLineId: TECH,
            ownerId: adminId,
          },
        },
      },
    });
    const adminName = (await prisma.user.findUniqueOrThrow({ where: { id: adminId } })).name;
    const p = await make({
      ownerId: a.id,
      status: "follow_up",
      e164: REAL,
      qualifiedAt: new Date(),
    });
    // Linked onto the admin's lead: the agent can't open it, so the response says whose it is.
    const res = await post(a.agent, `/api/sourcing/prospects/${p}/convert`);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      linkedToOpenLead: true,
      canOpenLead: false,
      leadOwner: { name: adminName },
    });
    expect(
      (await a.agent.get(`/api/leads/${(res.body as { leadId: string }).leadId}`)).status,
    ).toBe(403);
    // The prospect page stays readable and carries the same answer for "Open the lead".
    const page = await a.agent.get(`/api/sourcing/prospects/${p}`);
    expect(page.status).toBe(200);
    expect((page.body as { prospect: { convertedLead: unknown } }).prospect.convertedLead).toEqual({
      canOpen: false,
      owner: { name: adminName },
    });
    // No open lead in Study abroad: a new lead for the agent on the admin's contact. The lead
    // opens, and says the contact is not theirs, so the page skips what it can't read.
    const q = await make({
      businessLineId: STUDY,
      ownerId: a.id,
      status: "follow_up",
      e164: REAL,
      qualifiedAt: new Date(),
    });
    const second = await post(a.agent, `/api/sourcing/prospects/${q}/convert`);
    expect(second.body).toMatchObject({ linkedToOpenLead: false, canOpenLead: true });
    const lead = await a.agent.get(`/api/leads/${(second.body as { leadId: string }).leadId}`);
    expect(lead.status).toBe(200);
    expect((lead.body as { lead: { contactAccess: unknown } }).lead.contactAccess).toEqual({
      canRead: false,
      owner: { name: adminName },
    });
    expect((await a.agent.get(`/api/contacts/${known.id}`)).status).toBe(403);
    // The admin reads both, as before.
    const own = await admin.get(`/api/leads/${(second.body as { leadId: string }).leadId}`);
    expect(
      (own.body as { lead: { contactAccess: { canRead: boolean } } }).lead.contactAccess.canRead,
    ).toBe(true);
  });

  it("matches an inbound call to an open prospect with an owner first and lists every line", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const recent = new Date();
    await make({ status: "closed", e164: REAL, lastActivityAt: recent, placeId: "c1" });
    await make({
      businessLineId: STUDY,
      status: "pool",
      e164: REAL,
      lastActivityAt: recent,
      placeId: "s1",
    });
    const owned = await make({
      status: "follow_up",
      ownerId: a.id,
      e164: REAL,
      lastActivityAt: new Date(Date.now() - 86_400_000),
      placeId: "owned",
    });
    await make({ status: "discarded", e164: REAL, lastActivityAt: recent, placeId: "gone" });
    await vobizPost("/webhooks/vobiz/answer", {
      CallUUID: "in-5dec",
      Direction: "inbound",
      From: REAL,
    });
    const call = await prisma.call.findUniqueOrThrow({ where: { providerCallId: "in-5dec" } });
    expect(call.prospectId).toBe(owned);
    const live = await services.dialer.get(adminAuth(), call.id);
    expect(live.prospectLines.map((x) => x.line).sort()).toEqual([
      "Aeterna Overseas",
      "Tech Labs services",
      "Tech Labs services",
    ]);
  });

  it("refuses to deactivate someone on a live call, and cancels their open Manual attempt", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const live = await liveCall(a.id, null);
    const refused = await post(admin, `/api/users/${a.id}/deactivate`);
    expect(refused.status).toBe(409);
    expect((refused.body as { error: { message: string } }).error.message).toBe(
      "Wait until their call ends.",
    );
    await prisma.call.delete({ where: { id: live.id } });
    await liveCall(a.id, await make({ ownerId: a.id, status: "assigned" }), "manual_pending");
    expect((await post(admin, `/api/users/${a.id}/deactivate`)).status).toBe(200);
    expect(await prisma.call.count({ where: { agentId: a.id } })).toBe(0);
  });

  it("returns untouched prospects and retries in a removed line; follow-ups stay, badged", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH, STUDY],
    });
    const untouched = await make({ businessLineId: STUDY, ownerId: a.id, status: "assigned" });
    const retry = await make({ businessLineId: STUDY, ownerId: a.id, status: "retry" });
    const follow = await make({ businessLineId: STUDY, ownerId: a.id, status: "follow_up" });
    const res = await patch(admin, `/api/sourcing/agents/${a.id}`, { businessLineIds: [TECH] });
    expect(res.status).toBe(200);
    for (const id of [untouched, retry])
      expect(await prisma.prospect.findUniqueOrThrow({ where: { id } })).toMatchObject({
        ownerId: null,
        status: "pool",
      });
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: follow } })).ownerId).toBe(a.id);
    const list = (await admin.get(`/api/sourcing/prospects?owner=${a.id}`)).body as {
      prospects: { id: string; notTheirLine: boolean }[];
    };
    expect(list.prospects.find((x) => x.id === follow)?.notTheirLine).toBe(true);
  });

  it("counts the tabs and sorts follow-ups by their next step", async () => {
    await make({ ownerId: adminId, status: "assigned" });
    await make({ ownerId: adminId, status: "assigned" });
    await make({ ownerId: adminId, status: "retry" });
    const later = await make({ ownerId: adminId, status: "follow_up" });
    const sooner = await make({ ownerId: adminId, status: "follow_up" });
    await task(later, adminId, new Date(Date.now() + 2 * 86_400_000));
    await task(sooner, adminId, new Date(Date.now() + 3_600_000));
    await make({ status: "closed" });
    await make({ status: "converted" });
    const res = (await admin.get("/api/sourcing/prospects?tab=follow_ups")).body as {
      total: number;
      tabs: Record<string, number>;
      prospects: { id: string; nextStep: { type: string } | null }[];
    };
    expect(res.tabs).toEqual({ all: 7, to_call: 2, retry: 1, follow_ups: 2, closed: 2 });
    expect(res.total).toBe(2);
    expect(res.prospects.map((x) => x.id)).toEqual([sooner, later]);
    expect(res.prospects[0]?.nextStep?.type).toBe("callback");
  });

  it("loads due next steps first in the queue, with the one-call-a-day reason", async () => {
    await setSourcing({ defaultCallMode: "manual" });
    await setCompliance({ manualProspectCalls: true });
    await prisma.prospect.createMany({
      data: Array.from({ length: 210 }, (_, i) => ({
        businessLineId: TECH,
        name: `U${String(i)}`,
        e164: `+91984${String(5_100_000 + i)}`,
        ownerId: adminId,
        status: "assigned",
        assignedAt: new Date(tap.getTime() - 86_400_000 - i * 1000),
      })),
    });
    const due = await make({ ownerId: adminId, status: "follow_up", e164: REAL, assignedAt: tap });
    await task(due, adminId, new Date(tap.getTime() - 3_600_000));
    const ravi = await member("ravi@aeternatechlabs.com", "Lead gen agent");
    await prisma.call.create({
      data: {
        channel: "human",
        direction: "outbound",
        agentId: ravi.id,
        prospectId: await make({ businessLineId: STUDY, e164: REAL }),
        providerCallId: "ravi-q",
        e164: REAL,
        status: "completed",
        answeredAt: new Date(tap.getTime() - 30 * 60_000),
      },
    });
    const queue = await services.dialer.prospectQueue(adminAuth(), tap);
    expect(queue[0]?.id).toBe(due);
    expect(queue[0]?.reason).toBe("Called today for Aeterna Overseas by ravi");
    expect(queue).toHaveLength(25);
  });

  it("shows Pending now and Needs attention numbers that equal the lists they open", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const now = Date.now();
    await make({ ownerId: a.id, status: "assigned", assignedAt: new Date(now - 10 * 86_400_000) });
    await make({ ownerId: a.id, status: "retry" });
    const due = await make({ ownerId: a.id, status: "follow_up" });
    await task(due, a.id, new Date(now - 30 * 3_600_000));
    const later = await make({ ownerId: a.id, status: "follow_up" });
    await task(later, a.id, new Date(now + 2 * 86_400_000));
    const gone = await make({ status: "pool" });
    await prisma.prospectEvent.create({
      data: { prospectId: gone, userId: a.id, kind: "recycled" },
    });
    const report = (await admin.get("/api/team-performance")).body as {
      rows: { agent: { id: string }; pending: Record<string, number> }[];
      attention: { oldUntouched: number; recycledThisWeek: number; overdueFollowUps: number };
    };
    const row = report.rows.find((r) => r.agent.id === a.id);
    expect(row?.pending).toEqual({ untouched: 1, retry: 1, due: 1, later: 1, total: 4 });
    for (const [group, n] of Object.entries(row?.pending ?? {})) {
      const list = (await admin.get(`/api/sourcing/prospects?pending=${group}&pendingBy=${a.id}`))
        .body as { total: number };
      expect(list.total, group).toBe(n);
    }
    expect(report.attention).toMatchObject({
      oldUntouched: 1,
      recycledThisWeek: 1,
      overdueFollowUps: 1,
    });
    const items = [
      ["old_untouched", report.attention.oldUntouched],
      ["recycled", report.attention.recycledThisWeek],
      ["overdue", report.attention.overdueFollowUps],
    ] as const;
    for (const [kind, n] of items) {
      const list = (await admin.get(`/api/sourcing/prospects?attention=${kind}`)).body as {
        total: number;
      };
      expect(list.total, kind).toBe(n);
    }
  });

  it("narrows Needs attention to the chosen line, like the list it opens", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const past = new Date(Date.now() - 30 * 3_600_000);
    const tech = await make({ ownerId: a.id, status: "follow_up" });
    await task(tech, a.id, past);
    const study = await make({ ownerId: a.id, status: "follow_up", businessLineId: STUDY });
    await task(study, a.id, past);
    const att = async (q: string) =>
      (
        (await admin.get(`/api/team-performance${q}`)).body as {
          attention: { overdueFollowUps: number };
        }
      ).attention.overdueFollowUps;
    expect(await att("")).toBe(2);
    expect(await att(`?line=${STUDY}`)).toBe(1);
    const list = (await admin.get(`/api/sourcing/prospects?attention=overdue&line=${STUDY}`))
      .body as { total: number };
    expect(list.total).toBe(1);
  });

  it("checks the report dates and counts each recycled prospect once", async () => {
    const reversed = await admin.get("/api/team-performance?from=2026-12-08&to=2026-12-07");
    expect(reversed.status).toBe(400);
    expect(reversed.body.error.message).toBe("The start date is after the end date.");
    expect((await admin.get("/api/team-performance?to=2999-01-01")).status).toBe(400);
    const oneDay = (await admin.get("/api/team-performance?to=2026-12-07")).body as {
      from: string;
      to: string;
    };
    expect(oneDay).toMatchObject({ from: "2026-12-07", to: "2026-12-07" });

    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const p = await make({ status: "pool" });
    for (let i = 0; i < 2; i++)
      await prisma.prospectEvent.create({
        data: { prospectId: p, userId: a.id, kind: "recycled" },
      });
    const report = (await admin.get("/api/team-performance")).body as {
      rows: { agent: { id: string }; lostToRecycling: number }[];
    };
    expect(report.rows.find((r) => r.agent.id === a.id)?.lostToRecycling).toBe(1);
  });

  it("counts Declined, Connected and DND blocked calls as the calls list shows them", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const p = await make({ ownerId: a.id, status: "retry" });
    const kinds = [
      ["no_answer", false],
      ["declined", false],
      ["completed", true],
      ["dnd_blocked", false],
    ] as const;
    for (const [status, answered] of kinds)
      await prisma.call.create({
        data: {
          channel: "human",
          direction: "outbound",
          agentId: a.id,
          prospectId: p,
          providerCallId: `perf-${status}`,
          e164: REAL,
          status,
          answeredAt: answered ? new Date() : null,
          endedAt: new Date(),
        },
      });
    const report = (await admin.get("/api/team-performance")).body as {
      from: string;
      to: string;
      rows: { agent: { id: string }; declined: number; connected: number; dndBlocked: number }[];
    };
    const row = report.rows.find((r) => r.agent.id === a.id);
    expect(row).toMatchObject({ declined: 1, connected: 1, dndBlocked: 1 });
    const base = `/api/call-log?agent=${a.id}&channel=human&direction=outbound&prospects=yes&from=${report.from}&to=${report.to}`;
    const total = async (q: string) =>
      ((await admin.get(`${base}&${q}`)).body as { total: number }).total;
    expect(await total("status=declined")).toBe(1);
    expect(await total("status=dnd_blocked")).toBe(1);
    expect(await total("connected=yes")).toBe(1);
  });
});
