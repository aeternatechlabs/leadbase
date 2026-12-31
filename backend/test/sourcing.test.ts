import { defaults, initialStrict, istDate } from "@leadbase/shared";
import { defaultRolePermissions, type TeamCallOutcome } from "@leadbase/shared";
import request from "supertest";
import type { AuthContext } from "../src/modules/auth/types.js";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/http/app.js";
import {
  ApifyError,
  type ApifyClient,
  type ApifyPlace,
  type ApifyRunState,
} from "../src/integrations/apify.js";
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
import { createSourcingService } from "../src/modules/sourcing/service.js";
import { createNotificationService } from "../src/modules/notifications/service.js";
import { createAuth } from "../src/modules/auth/auth.js";
import { seedCallTypes } from "../src/modules/dialer/call-types.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { apifyWebhookUrl, createServices, jobHandlers } from "../src/services.js";
import { csrfToken, del, patch, post, signInWithMicrosoft, type Agent } from "./auth-flow.js";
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
  MS_AUTHORITY: "http://127.0.0.1:4457",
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
let dataset: unknown[] = [];
let refuse: string | ApifyError | null = null;
let validationFailure: Error | null = null;
let runN = 0;
/** Apify's real account usage this cycle (GET /users/me/limits); null makes the call fail */
let apifyUsed: number | null = 0;
let apifyLimit = 5;
let apifyPlan = "STARTER";
const fakeApify: ApifyClient = {
  validateInput: () => (validationFailure ? Promise.reject(validationFailure) : Promise.resolve()),
  inputIndustries: () => Promise.resolve(["manufacturing"]),
  startRun({ input, maxTotalChargeUsd, webhookUrl }) {
    if (refuse) return Promise.reject(typeof refuse === "string" ? new Error(refuse) : refuse);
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
  datasetItems: (_, limit, offset = 0) => Promise.resolve(dataset.slice(offset, offset + limit)),
  me: () => Promise.resolve({ username: "test", plan: apifyPlan }),
  limits: () =>
    apifyUsed === null
      ? Promise.reject(new Error("Apify unavailable"))
      : Promise.resolve({
          cycleStart: "2026-12-01T00:00:00.000Z",
          cycleEnd: "2026-12-31T23:59:59.999Z",
          usedUsd: apifyUsed,
          maxUsd: apifyLimit,
        }),
};

// ---------- Fake Vobiz ----------
const placed: { to: string; from?: string }[] = [];
let n = 0;
const fakeVobiz: VobizClient = {
  callerId: "+918064264631",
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

const networkStatus = "active" as const;
let checks = 0;
const integrations: Integrations = {
  network: {
    provider: "fixture",
    supports: (n) => n.startsWith("+91"),
    check: () => {
      checks++;
      return Promise.resolve({ status: networkStatus, chargedMicro: 6000 });
    },
  },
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
    staffShift: { ...current.staffShift, ...(over.days ? { days: over.days } : {}) },
    holidays: over.holidays ?? current.holidays,
  };
  await prisma.setting.upsert({
    where: { key: "hours" },
    create: { key: "hours", value },
    update: { value },
  });
}

function openWorkShift() {
  // Assignment tests exercise a working shift at any time of day. Leave real timers running.
  vi.setSystemTime(new Date(`${istDate(new Date())}T12:00:00+05:30`));
}

async function set140(vobiz140: string | null) {
  await services.settings.setNumbers(
    { ...(await services.settings.numbers()), vobiz140 },
    { actorId: null },
  );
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
  // Keep employee availability aligned with the seven-day test workspace on Sundays too.
  const user = await prisma.user.update({
    where: { email },
    data: { onDuty: true, workingDays: [0, 1, 2, 3, 4, 5, 6], ...data },
  });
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
  idp = await startMockIdp({ port: 4457, clientId: env.MS_CLIENT_ID, tenantId: env.MS_TENANT_ID });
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
  validationFailure = null;
  apifyUsed = 0;
  apifyLimit = 5;
  apifyPlan = "STARTER";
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
  await setSourcing({ defaultCallMode: "automatic", monthlyBudgetUsd: 5 });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("strict campaign reserves once, verifies a named employee and routes by language", async () => {
  const team = await prisma.team.create({ data: { name: "B2B test" } });
  const a = await member("strict.agent@aeternatechlabs.com", "Lead gen agent", {
    teamId: team.id,
    workingLanguages: ["kn"],
    businessLineIds: [TECH],
  });
  await prisma.businessLine.update({ where: { id: TECH }, data: { websiteRule: "any" } });
  const now = new Date("2026-12-16T08:00:00Z");
  const policy = {
    ...defaults,
    enabled: true,
    approval: "Synthetic pilot only",
    release: true,
    outreach: true,
    rateDate: "2026-12-01",
    crafter: { ...defaults.crafter, approved: true },
    territories: [
      {
        id: "blr",
        country: "India",
        state: "Karnataka",
        city: "Bengaluru",
        aliases: ["Bangalore"],
        source: "test",
        languages: ["kn"],
        bilingual: false,
        priority: 1,
        active: true,
        daily: 100,
        monthlyUsd: 5,
        teams: [team.id],
        agentIds: [a.id],
        lines: [TECH],
      },
    ],
  };
  await services.sourcing.configure(policy, { actorId: adminId });
  const created = await post(admin, "/api/sourcing/searches", {
    name: "Pilot",
    businessLineId: TECH,
    strict: {
      ...initialStrict,
      distribution: "00:00",
      team: team.id,
      territories: ["blr"],
      ranges: [{ min: 60, max: 80 }],
    },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const searchId = (created.body as { search: { id: string } }).search.id;
  const preview = await admin.get(`/api/sourcing/searches/${searchId}/estimate`);
  expect(preview.status).toBe(200);
  expect(preview.body).toMatchObject({ apifyUsedUsd: 0 });
  const start = () => services.sourcing.startRun(searchId, "manual", adminId, null, now);
  const run = await start();
  expect(await prisma.searchSegment.count({ where: { leaseRunId: run.id } })).toBe(1);
  expect(await prisma.territoryNode.count({ where: { level: "city", name: "Bengaluru" } })).toBe(1);
  expect(await prisma.agentCoverage.count({ where: { agentId: a.id } })).toBe(1);
  const maps = await prisma.prospect.create({
    data: {
      name: "Synthetic Works",
      placeId: "original",
      domain: "synthetic.example",
      businessLineId: TECH,
      e164: TESTER,
    },
  });
  await expect(start()).rejects.toThrow();
  expect(started).toHaveLength(1);
  expect(started[0]?.input).toMatchObject({ size: ["51-100"], fetch_count: 10 });
  dataset = [
    {
      company_name: "Synthetic Works",
      company_city: "Bangalore",
      company_state: "Karnataka",
      company_country: "India",
      company_domain: "synthetic.example",
      full_name: "Asha Sample",
      job_title: "CEO",
      industry: "Manufacturing",
      company_size: "51-100",
      mobile_number: TESTER,
    },
  ];
  remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.022 };
  await Promise.all([
    services.sourcing.syncRun(remote.id, now),
    services.sourcing.syncRun(remote.id, now),
  ]);
  const rows = await prisma.sourcingCandidate.findMany({ where: { runId: run.id } });
  expect(rows).toHaveLength(1);
  const id = rows[0]?.id ?? "";
  expect(rows[0]?.decision).toBe("REVIEW");
  expect(rows[0]?.reasons).toContain("MAPS_REVIEW");
  expect(await prisma.searchSegment.count({ where: { leaseRunId: run.id } })).toBe(0);
  const url = "/api/sourcing/candidates/" + id;
  expect((await post(a.agent, url, { action: "release" })).status).toBe(403);
  expect((await post(admin, url, { action: "release" })).status).toBe(409);
  const proof = {
    size: 70,
    reference: "Synthetic attestation",
    date: "2026-12-15",
    active: true,
    absent: false,
    employment: true,
    ownership: true,
    role: true,
    city: "Bengaluru",
    state: "Karnataka",
    country: "India",
    locality: "",
    language: "kn",
    founded: null,
  };
  const confirmed = await post(admin, url, { action: "verify", proof });
  expect(confirmed.body).toMatchObject({ decision: "PASS" });
  expect((await post(admin, url, { action: "release" })).status).toBe(200);
  await services.sourcing.distribute(now);
  const prospect = await prisma.prospect.findUniqueOrThrow({ where: { candidateId: id } });
  expect(prospect).toMatchObject({
    name: "Synthetic Works",
    contactName: "Asha Sample",
    sizeLow: 70,
    verified: true,
    ownerId: a.id,
  });
  expect(prospect.id).toBe(maps.id);
  await setSourcing({ defaultCallMode: "manual" });
  await setCompliance({ manualProspectCalls: true });
  const path = "/api/sourcing/prospects/" + prospect.id;
  await prisma.user.update({ where: { id: a.id }, data: { workingLanguages: ["hi"] } });
  expect((await post(a.agent, path + "/manual-start")).status).toBe(409);
  await prisma.user.update({ where: { id: a.id }, data: { workingLanguages: ["kn"] } });
  const attempt = await post(a.agent, path + "/manual-start");
  expect(attempt.status, JSON.stringify(attempt.body)).toBe(201);
  expect((await post(a.agent, path + "/manual-call", { outcome: "interested" })).status).toBe(201);
  expect(placed).toEqual([]);
  const convert = await post(a.agent, "/api/sourcing/prospects/" + prospect.id + "/convert");
  expect(convert.status, JSON.stringify(convert.body)).toBeLessThan(300);
  expect(
    await prisma.contact.findFirst({ where: { name: "Asha Sample" }, include: { company: true } }),
  ).toMatchObject({ jobTitle: "CEO", company: { name: "Synthetic Works" } });
  // Strict B2B automation stays disabled in O3; manual company search above remains available.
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
    refuse = new ApifyError(400, "max-total-charge-usd-below-minimum", "Minimum run cap not met");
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

  it("keeps the run reservation when no definitive response comes back from Apify", async () => {
    refuse = new ApifyError(408, "request-timeout", "Provider did not return a run ID");
    const id = await search();
    expect((await post(admin, `/api/sourcing/searches/${id}/run`)).status).toBe(503);
    expect(await prisma.sourcingRun.findFirst()).toMatchObject({
      status: "uncertain",
      providerRunId: null,
      ledgerMicroUsd: 1_000_000,
      chargedMicroUsd: null,
    });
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
      place(1, { city: "Bengaluru", state: "Karnataka", countryCode: "IN" }),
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
      businessCity: "Bengaluru",
      stateCode: "KA",
      businessCountry: "IN",
    });
    const byState = await admin.get("/api/sourcing/prospects?states=KA&status=review");
    expect(
      (byState.body as { prospects: { id: string }[] }).prospects.some((p) => p.id === p1.id),
    ).toBe(true);
    const dnc = await prisma.prospect.findFirstOrThrow({ where: { placeId: "place-4" } });
    expect(dnc).toMatchObject({ status: "closed", closedReason: "do_not_contact" });

    // A second identical run adds no duplicates.
    await post(admin, `/api/sourcing/searches/${id}/run`);
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.1 };
    await webhook(remote.id);
    expect(await prisma.prospect.count()).toBe(2);
  });

  it("skips an older no-phone prospect in bulk assign (11 Dec 2026)", async () => {
    openWorkShift();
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
  it("distributes 1,000 prospects across ten employees through the API", async () => {
    const team = await prisma.team.create({
      data: { name: "Bengaluru", officeLocation: "Bengaluru", workingDays: [0, 1, 2, 3, 4, 5, 6] },
    });
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "Lead gen agent" } });
    const employees = Array.from({ length: 10 }, (_, index) => ({
      id: `distribution-employee-${String(index)}`,
      name: `Distribution employee ${String(index)}`,
      email: `distribution-employee-${String(index)}@aeternatechlabs.com`,
      teamId: team.id,
      roleId: role.id,
      businessLineIds: [TECH],
    }));
    await prisma.user.createMany({ data: employees });
    await prisma.prospect.createMany({
      data: Array.from({ length: 1_000 }, (_, index) => ({
        businessLineId: TECH,
        name: `Distribution prospect ${String(index)}`,
        e164: `+9198450${String(10000 + index)}`,
        stateCode: "TS",
        district: "Hyderabad",
      })),
    });

    const response = await post(admin, "/api/sourcing/distribute", {});
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ assigned: 1_000 });
    const counts = await prisma.prospect.groupBy({ by: ["ownerId"], _count: true });
    expect(counts).toHaveLength(10);
    expect(counts.every((row) => row._count === 100)).toBe(true);
    expect(await prisma.prospectAssignment.count({ where: { method: "distribution" } })).toBe(
      1_000,
    );
    expect(await prisma.prospectMovement.count({ where: { action: "first_issuance" } })).toBe(
      1_000,
    );
    expect(await prisma.dayPlanItem.count({ where: { kind: "fresh" } })).toBe(1_000);
    const replay = await post(admin, "/api/sourcing/distribute", {});
    expect(replay.body).toEqual({ assigned: 0 });
  }, 45_000);

  it("serializes concurrent distribution without assigning blocked or overlapping phones", async () => {
    openWorkShift();
    const tech = await member("distribution.tech@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    const study = await member("distribution.study@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [STUDY],
    });
    const activePhone = "+919845012001";
    const blockedPhone = "+919845012002";
    const sharedPhone = "+919845012003";
    const emailOnlyPhone = "+919845012004";
    const [followUp] = await prospects(1, STUDY, {
      ownerId: study.id,
      status: "follow_up",
      e164: activePhone,
    });
    await prisma.suppression.createMany({
      data: [
        { e164: blockedPhone, channels: ["call"], reason: "Test call suppression" },
        { e164: emailOnlyPhone, channels: ["email"], reason: "Test email-only suppression" },
      ],
    });
    await prisma.prospect.createMany({
      data: [
        { businessLineId: TECH, name: "Duplicate of follow-up", e164: activePhone },
        { businessLineId: TECH, name: "Call suppressed", e164: blockedPhone },
        { businessLineId: TECH, name: "Shared, Tech", e164: sharedPhone },
        { businessLineId: STUDY, name: "Shared, Study", e164: sharedPhone },
        { businessLineId: TECH, name: "Email only suppressed", e164: emailOnlyPhone },
      ],
    });
    const responses = await Promise.all([
      post(admin, "/api/sourcing/distribute", {}),
      post(admin, "/api/sourcing/distribute", {}),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    expect(
      responses.map((response) => (response.body as { assigned: number }).assigned).sort(),
    ).toEqual([0, 2]);
    const assigned = await prisma.prospect.findMany({ where: { assignedBy: "distribution" } });
    expect(assigned.map((prospect) => prospect.e164).sort()).toEqual([sharedPhone, emailOnlyPhone]);
    expect(assigned.find((prospect) => prospect.e164 === emailOnlyPhone)?.ownerId).toBe(tech.id);
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: followUp } })).toMatchObject({
      status: "follow_up",
      ownerId: study.id,
    });
  });

  it("tops each agent up to their limit with prospects from their lines only", async () => {
    openWorkShift();
    const a = await member("a.tech@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      dailyLimitOverride: 3,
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

  it("assigns eligible employees whether or not their on-duty toggle is set", async () => {
    openWorkShift();
    const a = await member("late@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      dailyLimitOverride: 3,
      onDuty: false,
    });
    await prospects(5);
    await services.sourcing.distribute();
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(3);
    const token = ((await a.agent.get("/api/csrf")).body as { token: string }).token;
    const res = await a.agent
      .put("/api/me/duty")
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", token)
      .send({ onDuty: true });
    expect(res.status).toBe(200);
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(3);
  });

  it("skips paused employees but not eligible employees whose on-duty toggle is off", async () => {
    openWorkShift();
    const off = await member("off@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      onDuty: false,
    });
    const paused = await member("paused@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    // A manager turns automatic sourcing off through the O2 employee profile.
    const csrf = ((await admin.get("/api/csrf")).body as { token: string }).token;
    expect(
      (
        await admin
          .put(`/api/sourcing/employees/${paused.id}/profile`)
          .set("origin", "http://localhost:3000")
          .set("x-csrf-token", csrf)
          .send({ automatic: false })
      ).status,
    ).toBe(200);
    await prospects(3);
    await services.sourcing.distribute();
    expect(await prisma.prospect.count({ where: { ownerId: off.id } })).toBe(3);
    expect(await prisma.prospect.count({ where: { ownerId: paused.id } })).toBe(0);
  });

  it("keeps a retry in the daily allowance and closes as Unreachable", async () => {
    openWorkShift();
    await setSourcing({ unansweredBeforeClose: 2 });
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      dailyLimitOverride: 1,
      workingDays: [0, 1, 2, 3, 4, 5, 6],
    });
    await prospects(3);
    await services.sourcing.distribute();
    const [first] = await prisma.prospect.findMany({ where: { ownerId: a.id } });
    const out = (outcome: string, extra: object = {}) =>
      logOutcome(first?.id, { outcome, ...extra });
    expect((await out("no_answer")).status).toBe(200);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: first?.id } })).status).toBe(
      "retry",
    );
    await services.sourcing.distribute();
    expect(await prisma.prospect.count({ where: { ownerId: a.id, status: "assigned" } })).toBe(0);
    await out("busy");
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: first?.id } })).toMatchObject({
      status: "closed",
      closedReason: "unreachable",
    });
    expect(await services.sourcing.distribute()).toEqual({ assigned: 0 });
    vi.setSystemTime(new Date(Date.now() + 24 * 60 * 60 * 1_000));
    await services.sourcing.distribute();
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
    openWorkShift();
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
    openWorkShift();
    await setSourcing({ recycleDays: 7 });
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      dailyLimitOverride: 1,
    });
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
    await setSourcing({ recycleDays: 3, attentionAgeDays: 3 });
    const a = await member("wd@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      dailyLimitOverride: 5,
    });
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

  it("uses the same daily allowance for Get more and distribution", async () => {
    openWorkShift();
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      dailyLimitOverride: 2,
    });
    await prospects(10);
    expect((await post(a.agent, "/api/sourcing/get-more")).body).toEqual({ assigned: 2 });
    await prisma.prospect.updateMany({ where: { ownerId: a.id }, data: { status: "follow_up" } });
    expect((await post(a.agent, "/api/sourcing/get-more")).status).toBe(409);
    expect(await services.sourcing.distribute()).toEqual({ assigned: 0 });
  });

  it("lets managers bulk reassign, and agents only see their own prospects", async () => {
    openWorkShift();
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
    openWorkShift();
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
    openWorkShift();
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
    const s = await services.settings.numbers();
    const putSourcing = async (vobiz140: string) => {
      const token = ((await admin.get("/api/csrf")).body as { token: string }).token;
      return admin
        .put("/api/settings/numbers")
        .set("origin", "http://localhost:3000")
        .set("x-csrf-token", token)
        .send({ ...s, vobiz140 });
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
    await set140(NUMBER_140);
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
    openWorkShift();
    await set140(NUMBER_140);
    const id = await ownedProspect(TESTER);
    await post(admin, `/api/sourcing/prospects/${id}/call`, { callTypeId: await callType() });
    expect(placed[0]?.from).toBe(NUMBER_140);
  });

  it("blocks Vobiz 140-series prospect calls outside the provider hours even when workspace hours are wider", async () => {
    await set140(NUMBER_140);
    await setCompliance({ prospectCalls: true });
    const hours = await services.settings.hours();
    const meta = { actorId: adminId, ip: null, userAgent: null };
    await services.settings.setHours(
      {
        ...hours,
        outbound: { days: [1, 2, 3, 4, 5, 6], start: "08:30", end: "22:00" },
        staffShift: { days: [1, 2, 3, 4, 5, 6], start: "08:00", end: "22:00" },
      },
      meta,
    );
    const id = await ownedProspect("+919845012345");
    const me = adminAuth();
    const late = new Date("2026-12-01T21:30:00+05:30");
    const check = await services.dialer.checkProspect(me, id, late);
    expect(check.block).toBe("outside_provider_hours");
    expect(check.reason).toContain("Vobiz 140-series");
    await expect(
      services.dialer.placeProspect(
        me,
        { prospectId: id, callTypeId: await callType() },
        meta,
        late,
      ),
    ).rejects.toThrow(/Vobiz 140-series/);
    expect(placed).toHaveLength(0);
    expect(
      (await services.dialer.checkProspect(me, id, new Date("2026-12-01T20:59:00+05:30"))).block,
    ).toBeNull();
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
  it("shows an agent their own row, while Managers with all scope and admins see everyone", async () => {
    openWorkShift();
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
    // Only agents have rows. Managers hold sourcing.manage at all scope and see every employee;
    // team-scoped leads are covered separately by the O2 manager-scope integration test.
    expect(await ids(mgr.agent)).toEqual([a.id, b.id].sort());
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

describe("daily planner", () => {
  const PLAN_DAY = "2026-12-26";
  const PLAN_AT = new Date("2026-12-25T18:31:00+05:30");
  const TOP_UP_AT = new Date("2026-12-26T07:01:00+05:30");
  const clinic = {
    id: "clinic",
    name: "Clinics",
    keywords: ["clinic"],
    categories: [],
  };

  async function setupPlanner(allowance = 2, pool = 0) {
    await prisma.businessLine.update({
      where: { id: TECH },
      data: { websiteRule: "any", industries: [clinic] },
    });
    const team = await prisma.team.create({ data: { name: "Planner team" } });
    const employee = await member("planner@aeternatechlabs.com", "Lead gen agent", {
      teamId: team.id,
      onDuty: false,
      businessLineIds: [TECH],
      lineShares: [
        {
          lineId: TECH,
          share: 100,
          states: [{ code: "KA", districts: ["Bengaluru Urban"] }],
          industryIds: [clinic.id],
          keywords: [],
          website: null,
        },
      ],
      dailyLimitOverride: allowance,
      holdingCapacityOverride: 20,
      workingDays: [0, 1, 2, 3, 4, 5, 6],
    });
    await setSourcing({
      monthlyBudgetUsd: 5,
      runCapUsd: 1,
      defaultMaxPlaces: 20,
      maxParallelRuns: 3,
      planningBufferPercent: 15,
      areaCooldownDays: 90,
      exhaustionPercent: 20,
      exhaustionRestDays: 180,
    });
    await setCompliance({ manualProspectCalls: true, prospectCalls: false });
    if (pool)
      await prospects(pool, TECH, {
        stateCode: "KA",
        district: "Bengaluru Urban",
        industryId: clinic.id,
        domain: null,
      });
    return employee;
  }

  async function plannerRun() {
    return prisma.sourcingRun.findFirstOrThrow({
      where: { planCellId: { not: null } },
      orderBy: { createdAt: "desc" },
    });
  }

  it("reserves $1 for a small scheduled email search including contact scraping", async () => {
    vi.stubEnv("COLD_EMAIL_PASSWORD_1", "mail-test-only");
    await v2Policy();
    await setupPlanner();
    await setSourcing({ runCapUsd: 5, monthlyBudgetUsd: 123.06 });
    apifyLimit = 10;
    apifyUsed = 7.54;
    await prisma.coldEmailSettings.create({ data: { postalAddress: "Test office, Bengaluru" } });
    await prisma.coldMailbox.create({
      data: {
        address: "planner@example.test",
        senderName: "Test",
        smtpHost: "smtp.example.test",
        smtpPort: 465,
        imapHost: "imap.example.test",
        imapPort: 993,
        startedAt: PLAN_AT,
      },
    });
    await prisma.coldCampaign.create({
      data: {
        name: "Clinic email",
        businessLineId: TECH,
        targets: [{ code: "KA", districts: ["Bengaluru Urban"] }],
        industryIds: [clinic.id],
        dailyNew: 5,
        subject: "Clinic enquiry",
        steps: [{ day: 0, body: "Hello {{business_name}}" }],
        status: "active",
      },
    });

    await services.sourcing.planEmailDay(PLAN_DAY, PLAN_AT);
    await services.sourcing.planEmailDay(PLAN_DAY, TOP_UP_AT);
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      cap: 1,
      input: { scrapeContacts: true, website: "withWebsite" },
    });
    expect(await plannerRun()).toMatchObject({
      operation: "email",
      capMicroUsd: 1_000_000,
      ledgerMicroUsd: 1_000_000,
    });
  });

  it("resumes the automatic AI search when the shared Apify balance recovers after top-up", async () => {
    await setupPlanner(1, 10);
    await setSourcing({ runCapUsd: 5 });
    const aiSourcing = createSourcingService(prisma, {
      apify: fakeApify,
      sarvam: { appId: "service-fixture" },
      settings: services.settings,
      notifications: createNotificationService(prisma),
      webhookUrl: apifyWebhookUrl(BASE, SECRET),
      logger: silentLogger,
      automaticAvailable: () => Promise.resolve(false),
    });
    await setCompliance({ aiCallsToCustomers: true });
    await prisma.aiProgramme.create({
      data: {
        name: "Clinic AI",
        businessLineId: TECH,
        targets: [{ code: "KA", districts: ["Bengaluru Urban"] }],
        industryIds: [clinic.id],
        dailyNew: 5,
        active: true,
        appId: "cold-fixture",
        appVersion: 1,
      },
    });
    apifyUsed = 4.8;
    await aiSourcing.planAiDay(PLAN_DAY, TOP_UP_AT);
    expect(await prisma.sourcingPlanCell.count({ where: { operation: "ai" } })).toBe(0);
    await services.settings.setNumbers(
      {
        ...(await services.settings.numbers()),
        sarvam140: "+911401234567",
        sarvam140ConnectionId: "fixture",
      },
      { actorId: adminId },
    );
    await aiSourcing.tick(TOP_UP_AT);
    const cell = await prisma.sourcingPlanCell.findFirstOrThrow({ where: { operation: "ai" } });
    expect(cell.status).toBe("budget_used");
    expect(started).toHaveLength(0);
    await prisma.sourcingPlanCell.update({
      where: { id: cell.id },
      data: { updatedAt: TOP_UP_AT },
    });
    apifyUsed = 0;
    const recovered = new Date(+TOP_UP_AT + 16 * 60_000);
    await aiSourcing.tick(recovered);
    await aiSourcing.tick(recovered);
    expect(started).toHaveLength(1);
    expect(started[0]?.cap).toBe(1);
    expect(await plannerRun()).toMatchObject({ operation: "ai", requested: 10 });
  });

  it("discards a blocked human search when existing stock now fills the day", async () => {
    await setupPlanner();
    await setSourcing({ monthlyBudgetUsd: 0 });
    await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY });
    expect(await prisma.sourcingPlanCell.findFirstOrThrow()).toMatchObject({
      status: "budget_used",
    });
    await prospects(2, TECH, {
      stateCode: "KA",
      district: "Bengaluru Urban",
      industryId: clinic.id,
      domain: null,
    });
    await setSourcing({ monthlyBudgetUsd: 5 });
    await services.sourcing.planHumanDay(TOP_UP_AT, { day: PLAN_DAY });
    expect(await prisma.sourcingPlanCell.count()).toBe(0);
    expect(started).toHaveLength(0);
  });

  it("allows one deeper pass on a later day when a capped search left demand unfilled", async () => {
    await setupPlanner();
    await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY });
    const first = await plannerRun();
    expect(first.requested).toBe(5);
    dataset = Array.from({ length: 5 }, (_, index) =>
      place(910 + index, {
        website: null,
        postalCode: "560034",
        state: "Karnataka",
        ...(index ? { phone: null, phoneUnformatted: null } : {}),
      }),
    );
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.04 };
    await services.sourcing.syncRun(remote.id, PLAN_AT);
    expect(await prisma.sourcingCellHistory.findFirst()).toMatchObject({ nextSearchPlaces: 10 });
    expect(started).toHaveLength(1);

    const nextPlan = new Date("2026-12-26T18:31:00+05:30");
    await services.sourcing.planHumanDay(nextPlan, { day: "2026-12-28" });
    expect(started).toHaveLength(2);
    expect((await plannerRun()).requested).toBe(10);
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.04 };
    await services.sourcing.syncRun(remote.id, nextPlan);
    expect(await prisma.sourcingCellHistory.findFirst()).toMatchObject({ nextSearchPlaces: null });
    await services.sourcing.planHumanDay(nextPlan, { day: "2026-12-29" });
    expect(started).toHaveLength(2);
  });

  it("runs the 18:30 plan step once when the worker ticks twice", async () => {
    await setupPlanner();
    for (const key of ["topup", "distribution", "midday"])
      await prisma.setting.create({
        data: { key: `sourcing.done.${key}`, value: istDate(PLAN_AT) },
      });
    await services.sourcing.tick(PLAN_AT);
    await services.sourcing.tick(PLAN_AT);
    expect(
      await prisma.sourcingDailyPlan.count({
        where: { day: PLAN_DAY, operation: "human" },
      }),
    ).toBe(1);
    expect(
      await prisma.sourcingRun.count({
        where: { planCell: { plan: { day: PLAN_DAY } } },
      }),
    ).toBe(1);
  });

  it("continues a plan after a restart between claiming a cell and starting its run", async () => {
    await setupPlanner();
    await setSourcing({ monthlyBudgetUsd: 0 });
    await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY });
    const cell = await prisma.sourcingPlanCell.findFirstOrThrow();
    await prisma.sourcingPlanCell.update({
      where: { id: cell.id },
      data: { status: "starting", reason: null },
    });
    await setSourcing({ monthlyBudgetUsd: 5 });
    const resumed = await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY });
    expect(resumed.started).toBe(1);
    expect(await prisma.sourcingRun.count({ where: { planCellId: cell.id } })).toBe(1);
    expect(
      await prisma.sourcingPlanCell.findUniqueOrThrow({ where: { id: cell.id } }),
    ).toMatchObject({
      status: "running",
    });
  });

  it("keeps planned targeting for the day when a manager edits the employee profile after planning", async () => {
    const employee = await setupPlanner(1, 1);
    await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY });
    await services.sourcing.updateProfile(
      adminAuth(),
      employee.id,
      {
        lineShares: [
          {
            lineId: TECH,
            share: 100,
            states: [{ code: "KA", districts: ["Mysuru"] }],
            industryIds: [clinic.id],
            keywords: [],
            website: null,
          },
        ],
      },
      { actorId: null },
    );
    await services.sourcing.planHumanDay(TOP_UP_AT, { day: PLAN_DAY, retryFailed: true });
    const at = new Date(`${PLAN_DAY}T09:00:00+05:30`);
    expect(await services.sourcing.distribute(at)).toEqual({ assigned: 1 });
    expect(await prisma.prospect.findFirst()).toMatchObject({
      ownerId: employee.id,
      district: "Bengaluru Urban",
    });
  });

  it("stops planner runs at the monthly budget and reports the shortage reason", async () => {
    const employee = await setupPlanner();
    await prisma.user.update({
      where: { id: employee.id },
      data: {
        lineShares: [
          {
            lineId: TECH,
            share: 100,
            states: [{ code: "KA", districts: ["Bengaluru Urban", "Mysuru"] }],
            industryIds: [clinic.id],
            keywords: [],
            website: null,
          },
        ],
      },
    });
    await setSourcing({ monthlyBudgetUsd: 0 });
    const result = await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY });
    expect(result.started).toBe(0);
    expect(await prisma.sourcingRun.count()).toBe(0);
    const cells = await prisma.sourcingPlanCell.findMany({ select: { status: true } });
    expect(cells).toEqual(
      expect.arrayContaining([{ status: "budget_used" }, { status: "pending" }]),
    );
    const view = await services.sourcing.dailyPlan(adminAuth(), PLAN_DAY);
    expect(view.status).toBe("blocked");
    expect(view.teams[0]?.employees[0]).toMatchObject({
      short: 2,
      shortageReason: "Budget used up",
    });
    await setSourcing({ monthlyBudgetUsd: 5 });
    const recovered = await services.sourcing.planHumanDay(TOP_UP_AT, { day: PLAN_DAY });
    expect(recovered.started).toBeGreaterThan(0);
    expect((await services.sourcing.dailyPlan(adminAuth(), PLAN_DAY)).status).toBe("running");
  });

  it("fails a run stuck for ten minutes, releases its budget hold and alerts admins", async () => {
    await setupPlanner();
    await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY });
    const run = await plannerRun();
    await prisma.sourcingRun.update({
      where: { id: run.id },
      data: { status: "importing", updatedAt: PLAN_AT },
    });
    await services.sourcing.pollRuns(new Date(PLAN_AT.getTime() + 11 * 60 * 1000));
    expect(await prisma.sourcingRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
      status: "failed",
      ledgerMicroUsd: 0,
    });
    expect(
      Number(
        (
          await prisma.budgetLedger.findUniqueOrThrow({
            where: { provider_day: { provider: "apify", day: istDate(PLAN_AT) } },
          })
        ).amount,
      ),
    ).toBe(0);
    expect(
      await prisma.notification.count({
        where: { title: "Daily planner run failed" },
      }),
    ).toBeGreaterThan(0);
  });

  it("retries a failed run once at 07:00 and keeps the step idempotent", async () => {
    await setupPlanner();
    await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY });
    const original = await plannerRun();
    remote = { ...remote, status: "FAILED", usageTotalUsd: 0.1 };
    dataset = [];
    await webhook(remote.id);
    expect(
      await prisma.sourcingRun.findUniqueOrThrow({ where: { id: original.id } }),
    ).toMatchObject({
      status: "failed",
    });
    await services.sourcing.tick(TOP_UP_AT);
    await services.sourcing.tick(TOP_UP_AT);
    const runs = await prisma.sourcingRun.findMany({ orderBy: { createdAt: "asc" } });
    expect(runs).toHaveLength(2);
    expect(runs[1]).toMatchObject({ retryOfId: original.id, retryCount: 1 });
  });

  it("skips an open business already worked by another operation", async () => {
    const searchId = await search(TECH);
    await prisma.prospect.create({
      data: {
        operation: "ai",
        businessLineId: STUDY,
        status: "pool",
        placeId: "place-1",
        name: "AI Cafe",
        e164: "+919845010001",
        website: "https://cafe1.example.in",
        domain: "cafe1.example.in",
      },
    });
    const run = await services.sourcing.startRun(searchId, "manual", adminId, null, PLAN_AT);
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.05 };
    dataset = [place(1)];
    await webhook(remote.id);
    expect(await prisma.prospect.count({ where: { runId: run.id } })).toBe(0);
    expect(await prisma.sourcingRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
      workedByAnotherOperation: 1,
    });
    expect(
      await prisma.sourcingRunPlace.findFirstOrThrow({ where: { runId: run.id } }),
    ).toMatchObject({
      decision: "worked_by_another_operation",
    });
  });

  it("imports planner results into the human pool and assigns them at 09:00", async () => {
    const employee = await setupPlanner(1);
    await prospects(8, TECH, {
      stateCode: "KA",
      district: "Mysuru",
      industryId: clinic.id,
      domain: null,
      createdAt: new Date("2026-12-20T00:00:00.000Z"),
    });
    await setSourcing({ distributionTime: "09:00" });
    await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY });
    const run = await plannerRun();
    dataset = [
      place(901, {
        website: null,
        postalCode: "560034",
        state: "Karnataka",
      }),
    ];
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.04 };
    await webhook(remote.id);
    expect(await prisma.prospect.findFirstOrThrow({ where: { runId: run.id } })).toMatchObject({
      operation: "human",
      status: "pool",
      ownerId: null,
      stateCode: "KA",
      district: "Bengaluru Urban",
      industryId: clinic.id,
    });
    for (const key of ["plan", "topup", "midday"])
      await prisma.setting.upsert({
        where: { key: `sourcing.done.${key}` },
        create: { key: `sourcing.done.${key}`, value: PLAN_DAY },
        update: { value: PLAN_DAY },
      });
    await prisma.setting.deleteMany({ where: { key: "sourcing.done.distribution" } });
    await services.sourcing.tick(new Date(`${PLAN_DAY}T09:01:00+05:30`));
    expect(await prisma.prospect.findFirstOrThrow({ where: { runId: run.id } })).toMatchObject({
      operation: "human",
      status: "assigned",
      ownerId: employee.id,
      assignedBy: "distribution",
      workDay: PLAN_DAY,
    });
  });

  it("fills remaining room with a late, budget-capped import from the employee's targeted district", async () => {
    const employee = await setupPlanner(5);
    await prisma.team.create({
      data: { id: "planner-team", name: "Bengaluru", officeLocation: "Bengaluru" },
    });
    await prisma.user.update({
      where: { id: employee.id },
      data: {
        teamId: "planner-team",
        holdingCapacityOverride: 4,
        workingLanguages: ["te"],
        lineShares: [
          {
            lineId: TECH,
            share: 100,
            states: [{ code: "TS", districts: ["Hyderabad"] }],
            industryIds: [clinic.id],
            keywords: [],
            website: null,
          },
        ],
      },
    });
    await prisma.businessLine.update({ where: { id: TECH }, data: { websiteRule: "without" } });
    const [existing] = await prospects(1, TECH, {
      stateCode: "TS",
      district: "Hyderabad",
      industryId: clinic.id,
    });
    await prospects(1, TECH, {
      stateCode: "TS",
      district: "Hyderabad",
      industryId: clinic.id,
      previousOwnerIds: [employee.id],
    });
    await prospects(2, TECH, { ownerId: employee.id, status: "assigned", workDay: "2026-12-25" });
    await prospects(1, TECH, { ownerId: employee.id, status: "assigned", workDay: PLAN_DAY });
    await setSourcing({ runCapUsd: 5, monthlyBudgetUsd: 123.06 });
    apifyLimit = 10;
    apifyUsed = 7.54;

    expect(await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY })).toMatchObject({
      employees: 1,
      shortage: 0,
      started: 0,
    });
    // Closing one untouched carryover frees that holding slot without refunding today's usage.
    await prisma.prospect.updateMany({
      where: { ownerId: employee.id, workDay: "2026-12-25" },
      data: { status: "closed" },
      limit: 1,
    });
    expect(await services.sourcing.planHumanDay(TOP_UP_AT, { day: PLAN_DAY })).toMatchObject({
      employees: 1,
      shortage: 1,
      started: 1,
    });
    expect(started).toHaveLength(1);
    expect(started[0]).toMatchObject({
      cap: 1,
      input: { searchStringsArray: ["clinic"], locationQuery: "Hyderabad, Telangana, India" },
    });
    const run = await plannerRun();
    expect(run).toMatchObject({ capMicroUsd: 1_000_000, ledgerMicroUsd: 1_000_000 });
    for (const key of ["plan", "topup", "midday"])
      await prisma.setting.create({ data: { key: `sourcing.done.${key}`, value: PLAN_DAY } });

    vi.setSystemTime(new Date(`${PLAN_DAY}T09:01:00+05:30`));
    await services.sourcing.tick(new Date());
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: existing } })).toMatchObject({
      ownerId: employee.id,
      assignedBy: "distribution",
    });
    expect(await prisma.prospect.count({ where: { runId: run.id } })).toBe(0);

    vi.setSystemTime(new Date(`${PLAN_DAY}T10:01:00+05:30`));
    const eligible = place(902, { website: null, postalCode: "500001", state: "Telangana" });
    const suppressed = place(903, { website: null, postalCode: "500001", state: "Telangana" });
    const duplicate = place(904, { website: null, postalCode: "500001", state: "Telangana" });
    await prisma.suppression.create({
      data: { e164: "+919845010903", channels: ["call"], reason: "Test phone suppression" },
    });
    await prisma.prospect.create({
      data: {
        businessLineId: STUDY,
        operation: "ai",
        placeId: duplicate.placeId,
        name: "Already in the AI operation",
      },
    });
    dataset = [eligible, suppressed, duplicate];
    remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.04 };
    expect((await webhook(remote.id)).status).toBe(200);
    await services.sourcing.tick(new Date());
    await services.sourcing.tick(new Date());
    expect(
      await prisma.prospect.findFirstOrThrow({ where: { runId: run.id, status: "assigned" } }),
    ).toMatchObject({ ownerId: employee.id, assignedBy: "distribution", workDay: PLAN_DAY });
    expect(
      await prisma.prospect.count({ where: { ownerId: employee.id, status: "assigned" } }),
    ).toBe(4);
    expect(await prisma.sourcingRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({
      ledgerMicroUsd: 40_000,
      workedByAnotherOperation: 1,
      suppressed: 1,
    });
    expect(placed).toEqual([]);
    expect((await services.settings.sourcing()).runCapUsd).toBe(5);
  });

  it("buys only the dry-run shortage plus buffer", async () => {
    await setupPlanner(3, 2);
    const result = await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY });
    expect(result).toMatchObject({ shortage: 1, started: 1 });
    expect(await prisma.sourcingPlanEmployee.findFirstOrThrow()).toMatchObject({
      allowance: 3,
      filledFromPool: 2,
      shortage: 1,
    });
    expect(await prisma.sourcingPlanCell.aggregate({ _sum: { targetPlaces: true } })).toMatchObject(
      {
        _sum: { targetPlaces: 2 },
      },
    );
    expect(started[0]?.input).toMatchObject({
      searchStringsArray: ["clinic"],
      locationQuery: "Bengaluru Urban, Karnataka, India",
      maxCrawledPlacesPerSearch: 4,
    });
  });

  it("subtracts spillover pool stock from the shortage before buying for an empty line", async () => {
    const employee = await setupPlanner(4, 3);
    await prisma.businessLine.update({
      where: { id: STUDY },
      data: { websiteRule: "any", industries: [clinic] },
    });
    await prisma.user.update({
      where: { id: employee.id },
      data: {
        businessLineIds: [TECH, STUDY],
        lineShares: [TECH, STUDY].map((lineId) => ({
          lineId,
          share: 50,
          states: [{ code: "KA", districts: ["Bengaluru Urban"] }],
          industryIds: [clinic.id],
          keywords: [],
          website: null,
        })),
      },
    });

    expect(await services.sourcing.planHumanDay(PLAN_AT, { day: PLAN_DAY })).toMatchObject({
      employees: 1,
      shortage: 1,
      started: 1,
    });
    expect(await prisma.sourcingPlanEmployee.findFirstOrThrow()).toMatchObject({
      filledFromPool: 3,
      shortage: 1,
    });
    expect(await prisma.sourcingPlanCell.findFirstOrThrow()).toMatchObject({
      businessLineId: STUDY,
      targetPlaces: 2,
    });
  });
});

describe("team performance daily limit", () => {
  it("allows the full daily allowance alongside earlier retries and callbacks", async () => {
    openWorkShift();
    const agent = await member("capacity@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [STUDY],
      dailyLimitOverride: 2,
      holdingCapacityOverride: 4,
    });
    const yesterday = new Date(Date.now() - 86400000);
    const [retry] = await prospects(1, STUDY, {
      ownerId: agent.id,
      status: "retry",
      assignedAt: yesterday,
      workDay: istDate(yesterday),
    });
    const [followUp] = await prospects(1, STUDY, {
      ownerId: agent.id,
      status: "follow_up",
      assignedAt: yesterday,
      workDay: istDate(yesterday),
    });
    await prisma.prospectEvent.createMany({
      data: [retry!, followUp!].map((prospectId) => ({
        prospectId,
        userId: agent.id,
        kind: "outcome",
        detail: "callback",
        createdAt: new Date(),
      })),
    });
    const capacity = () => admin.get(`/api/sourcing/agents/${agent.id}/assignment-capacity`);
    expect((await capacity()).body).toMatchObject({ limit: 2, open: 2, used: 0, room: 2 });
    const ids = await prospects(3, STUDY);
    expect(
      (await post(admin, "/api/sourcing/prospects/assign", { ids, ownerId: agent.id })).body,
    ).toMatchObject({ updated: 2, skipped: 1 });
    expect((await capacity()).body).toMatchObject({ open: 4, used: 2, room: 0 });
    const report = (await admin.get("/api/team-performance")).body as {
      rows: { agent: { id: string }; today: { worked: number; slotsUsed: number } }[];
    };
    expect(report.rows.find((row) => row.agent.id === agent.id)?.today).toMatchObject({
      worked: 2,
      slotsUsed: 2,
    });
  });

  it("shows a team lead's own limit, and an override, as distribution uses them", async () => {
    const lead = await member("lead@aeternatechlabs.com", "Lead gen team lead", {
      dailyLimitOverride: 10,
    });
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", {
      dailyLimitOverride: 20,
    });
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

describe("removed prospect upload", () => {
  it("returns 404 for the hidden CSV prospect upload", async () => {
    const response = await post(admin, "/api/sourcing/prospects/upload", {
      fileName: "prospects.csv",
      content: "Company,Phone\nExample,9845010001",
      businessLineId: STUDY,
      assignment: "pool",
    });
    expect(response.status).toBe(404);
  });
});

describe("team lead and default line", () => {
  it("gives new employees their team's default allowance, including team leads", async () => {
    openWorkShift();
    const team = await prisma.team.create({
      data: { name: "Default capacity", dailyAllowance: 20 },
    });
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { teamId: team.id });
    const tl = await member("tl@aeternatechlabs.com", "Lead gen team lead", { teamId: team.id });
    await prospects(40, STUDY);
    await services.sourcing.distribute();
    expect(await prisma.prospect.count({ where: { ownerId: a.id } })).toBe(20);
    expect(await prisma.prospect.count({ where: { ownerId: tl.id } })).toBe(20);
  });

  it("lets a team lead see and assign only within their team and its lines", async () => {
    openWorkShift();
    const team = await prisma.team.create({ data: { name: "Overseas" } });
    const tl = await member("tl@aeternatechlabs.com", "Lead gen team lead", {
      teamId: team.id,
      workingDays: [0, 1, 2, 3, 4, 5, 6],
    });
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
    const forLead = await prospects(1, STUDY);
    const self = await post(tl.agent, "/api/sourcing/prospects/assign", {
      ids: forLead,
      ownerId: tl.id,
      workDay: "next",
    });
    expect(self.body).toMatchObject({ updated: 1 });
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: forLead[0] } })).toMatchObject({
      ownerId: tl.id,
      workDay: expect.any(String),
    });
    const no = await post(tl.agent, "/api/sourcing/prospects/assign", {
      ids: pool,
      ownerId: other.id,
    });
    expect(no.status).toBe(400);
    expect(
      (await patch(tl.agent, `/api/sourcing/agents/${mine.id}`, { onDuty: false })).status,
    ).toBe(200);
    const outside = await patch(tl.agent, `/api/sourcing/agents/${other.id}`, {
      onDuty: false,
    });
    expect(outside.status).toBe(403);
  });

  it("keeps a team lead's personal queue separate from team inventory", async () => {
    const team = await prisma.team.create({ data: { name: "Player coaches" } });
    const lead = await member("player-coach@aeternatechlabs.com", "Lead gen team lead", {
      teamId: team.id,
      businessLineIds: [TECH],
    });
    const teammate = await member("player-coach-agent@aeternatechlabs.com", "Lead gen agent", {
      teamId: team.id,
      businessLineIds: [TECH],
    });
    const outside = await member("outside-player-coach@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    const mine = await prospects(1, TECH, { ownerId: lead.id, status: "assigned" });
    const mineClosed = await prospects(1, TECH, { ownerId: lead.id, status: "closed" });
    const theirs = await prospects(1, TECH, { ownerId: teammate.id, status: "assigned" });
    const outsideId = await prospects(1, TECH, { ownerId: outside.id, status: "assigned" });

    const personal = (await lead.agent.get("/api/sourcing/prospects?view=mine")).body as {
      prospects: { id: string }[];
    };
    expect(personal.prospects.map((p) => p.id)).toEqual(
      expect.arrayContaining([...mine, ...mineClosed]),
    );
    expect(personal.prospects.map((p) => p.id)).not.toContain(theirs[0]);

    const work = (await lead.agent.get("/api/sourcing/prospects?tab=my_work")).body as {
      prospects: { id: string }[];
    };
    expect(work.prospects.map((p) => p.id)).toContain(mine[0]);
    expect(work.prospects.map((p) => p.id)).not.toContain(theirs[0]);

    const teamView = (await lead.agent.get("/api/sourcing/prospects?view=team")).body as {
      prospects: { id: string }[];
    };
    expect(teamView.prospects.map((p) => p.id)).toEqual(
      expect.arrayContaining([...mine, ...theirs]),
    );
    expect(teamView.prospects.map((p) => p.id)).not.toContain(outsideId[0]);

    expect((await outside.agent.get("/api/sourcing/prospects?view=team")).status).toBe(403);
  });

  it("limits a team lead's manual distribution to their own team", async () => {
    const ownTeam = await prisma.team.create({ data: { name: "Own team" } });
    const otherTeam = await prisma.team.create({ data: { name: "Other team" } });
    const lead = await member("lead@aeternatechlabs.com", "Lead gen team lead", {
      teamId: ownTeam.id,
      businessLineIds: [TECH],
    });
    const ownAgent = await member("own@aeternatechlabs.com", "Lead gen agent", {
      teamId: ownTeam.id,
      businessLineIds: [TECH],
    });
    const otherAgent = await member("other@aeternatechlabs.com", "Lead gen agent", {
      teamId: otherTeam.id,
      businessLineIds: [TECH],
    });
    await prospects(3, TECH);

    const result = await post(lead.agent, "/api/sourcing/distribute", {});
    expect(result.status, JSON.stringify(result.body)).toBe(200);
    const owned = await prisma.prospect.findMany({
      where: { status: "assigned" },
      select: { ownerId: true },
    });
    expect(owned.length).toBeGreaterThan(0);
    expect(owned.every((row) => row.ownerId === lead.id || row.ownerId === ownAgent.id)).toBe(true);
    expect(owned.some((row) => row.ownerId === otherAgent.id)).toBe(false);
  });

  it("runs scheduled distribution without the retired advanced-rollout gate", async () => {
    await setSourcing({ distributionTime: "00:00" });
    const team = await prisma.team.create({ data: { name: "Scheduled distribution team" } });
    const agent = await member("schedule@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      teamId: team.id,
    });
    const [prospectId] = await prospects(1, TECH);
    const morning = new Date("2026-12-22T05:00:00Z");

    await services.sourcing.tick(morning);
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id: prospectId } })).toMatchObject({
      ownerId: agent.id,
      status: "assigned",
    });
  });

  it("refills within the next slot using existing stock and never issues a returned retry as fresh", async () => {
    await setSourcing({ distributionTime: "09:00" });
    const team = await prisma.team.create({ data: { name: "Refill team" } });
    const agent = await member("refill@aeternatechlabs.com", "Lead gen agent", {
      teamId: team.id,
      businessLineIds: [TECH],
      dailyLimitOverride: 2,
    });
    const unteamed = await member("test-pool@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
    });
    const [first] = await prospects(1, TECH, { e164: "+919845011101" });
    const morning = new Date("2026-12-22T09:00:30+05:30");
    await services.sourcing.tick(morning);
    const [oldRetry] = await prospects(1, TECH, {
      e164: "+919845011102",
      recycled: true,
      lastOutcome: "no_answer",
    });
    const [expired] = await prospects(1, TECH, {
      e164: "+919845011103",
      expiresAt: new Date(+morning - 1),
    });
    const [fresh] = await prospects(1, TECH, { e164: "+919845011104" });
    const [surplus] = await prospects(1, TECH, { e164: "+919845011105" });
    const refill = new Date(+morning + 15 * 60_000);
    await services.sourcing.tick(refill);
    await services.sourcing.tick(new Date(+refill + 60_000));
    expect(await prisma.sourcingRun.count()).toBe(0);
    expect(await prisma.prospect.count({ where: { ownerId: unteamed.id } })).toBe(0);
    expect(
      await prisma.prospect.count({ where: { id: { in: [oldRetry!, expired!] }, ownerId: null } }),
    ).toBe(2);
    expect(
      await prisma.prospect.count({ where: { id: { in: [fresh!, surplus!] }, ownerId: agent.id } }),
    ).toBe(1);
    expect(await prisma.prospect.findUnique({ where: { id: first! } })).toMatchObject({
      ownerId: agent.id,
    });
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

  it("counts a connected AI call toward the human prospect call limit", async () => {
    await setSourcing({ defaultCallMode: "manual" });
    await setCompliance({ manualProspectCalls: true });
    const e164 = "+919845012346";
    const id = await owned(adminId, e164);
    const me = adminAuth();
    const call = await prisma.call.create({
      data: {
        channel: "ai",
        direction: "outbound",
        providerCallId: "ai-same-day-fixture",
        e164,
        status: "voicemail",
        outcome: "voicemail",
        startedAt: tuesday11,
      },
    });
    expect((await services.dialer.checkProspect(me, id, tuesday11)).block).toBeNull();
    await prisma.call.update({
      where: { id: call.id },
      data: { status: "connected", outcome: "not_interested", answeredAt: tuesday11 },
    });
    expect((await services.dialer.checkProspect(me, id, tuesday11)).block).toBe("called_today");
    expect(
      (await services.dialer.checkProspect(me, id, new Date(tuesday11.getTime() + 86_400_000)))
        .block,
    ).toBeNull();
  });

  it("uses updated hours for manual prospect checks and attempts", async () => {
    await setSourcing({ defaultCallMode: "manual" });
    await setCompliance({ manualProspectCalls: true });
    const id = await owned(adminId, "+919845012345");
    const me = adminAuth();
    const late = new Date("2026-12-01T21:30:00+05:30");
    expect((await services.dialer.checkProspect(me, id, late)).block).toBe(
      "outside_prospect_hours",
    );
    const hours = await services.settings.hours();
    await services.settings.setHours(
      {
        ...hours,
        outbound: { days: [1, 2, 3, 4, 5, 6], start: "08:30", end: "22:00" },
        staffShift: { days: [1, 2, 3, 4, 5, 6], start: "08:00", end: "22:00" },
      },
      meta(),
    );
    expect((await services.dialer.checkProspect(me, id, late)).block).toBeNull();
    const closed = new Date("2026-12-01T22:00:00+05:30");
    const check = await services.dialer.checkProspect(me, id, closed);
    expect(check.block).toBe("outside_prospect_hours");
    expect(check.reason).toContain("08:30–22:00 IST");
    await expect(services.dialer.startManualProspect(me, id, closed)).rejects.toThrow(
      /calling hours/,
    );
    await expect(services.dialer.startManualProspect(me, id, late)).resolves.toHaveProperty(
      "attempt",
    );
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
  // Tuesday 1 Dec 2026, IST: 16:58 is inside the calling shift, 17:02 is after it.
  const tap = new Date("2026-12-01T11:28:00Z");
  const late = new Date("2026-12-01T11:32:00Z");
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
    await setSourcing({ distributionTime: "00:00" });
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
    expect(
      await prisma.prospect.count({ where: { runId: r1, status: "assigned", ownerId: a.id } }),
    ).toBe(2);
    expect((await services.sourcing.distribute(new Date(), { force: true })).assigned).toBe(0);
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
    const a = await member("room.agent@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      dailyLimitOverride: 3,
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

  it("keeps the human ledger separate and checks Apify's real usage against the combined budget", async () => {
    const id = await search();
    apifyUsed = 4.8;
    const withinSharedCap = (await admin.get(`/api/sourcing/searches/${id}/estimate`)).body as {
      block: string | null;
      spentUsd: number;
      apifyUsedUsd: number;
    };
    expect(withinSharedCap).toMatchObject({ block: null, spentUsd: 0, apifyUsedUsd: 4.8 });
    apifyUsed = 34.8;
    const est = (await admin.get(`/api/sourcing/searches/${id}/estimate`)).body as {
      block: string | null;
      apifyUsedUsd: number;
    };
    expect(est).toMatchObject({ block: "cap_exceeds_budget", apifyUsedUsd: 34.8 });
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
    openWorkShift();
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
  // Tuesday 1 Dec 2026, 16:58 IST: inside the calling shift.
  const tap = new Date("2026-12-01T11:28:00Z");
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
      firstCallAt?: Date | null;
      stateCode?: string | null;
      district?: string | null;
      pincode?: string | null;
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
    openWorkShift();
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", { businessLineIds: [TECH] });
    const own = await make({ domain: "cafe.example.in", website: "https://cafe.example.in" });
    const social = await make({ domain: null, website: "https://facebook.com/cafe" });
    await services.sourcing.distribute();
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: social } })).ownerId).toBe(a.id);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: own } })).ownerId).toBeNull();
    const res = await post(admin, "/api/sourcing/prospects/assign", { ids: [own], ownerId: a.id });
    expect((res.body as { updated: number }).updated).toBe(1);
  });

  it("applies the website rule to Get more and Rebalance", async () => {
    openWorkShift();
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH],
      onDuty: false,
    });
    await make({ domain: "x.example.in" });
    const plain = await make({ domain: null });
    const more = await post(a.agent, "/api/sourcing/get-more");
    expect((more.body as { assigned: number }).assigned).toBe(1);
    expect((await prisma.prospect.findUniqueOrThrow({ where: { id: plain } })).ownerId).toBe(a.id);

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
    openWorkShift();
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
      status: "retry",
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
    openWorkShift();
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
    const p = await make({
      ownerId: adminId,
      status: "closed",
      closedReason: "not_interested",
      stateCode: "KA",
      district: "Bengaluru Urban",
      pincode: "560001",
      firstCallAt: new Date("2026-12-20T10:00:00+05:30"),
    });
    const first = await post(admin, `/api/sourcing/prospects/${p}/refer`, { toLineId: STUDY });
    expect(first.status).toBe(201);
    const made = first.body as { prospectId: string; created: boolean };
    expect(made.created).toBe(true);
    const copy = await prisma.prospect.findUniqueOrThrow({ where: { id: made.prospectId } });
    expect(copy).toMatchObject({
      businessLineId: STUDY,
      status: "pool",
      ownerId: null,
      stateCode: "KA",
      district: "Bengaluru Urban",
      pincode: "560001",
      firstCallAt: new Date("2026-12-20T10:00:00+05:30"),
    });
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

  it("keeps owned prospects when a manager changes the employee's profile lines", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent", {
      businessLineIds: [TECH, STUDY],
    });
    const untouched = await make({ businessLineId: STUDY, ownerId: a.id, status: "assigned" });
    const retry = await make({ businessLineId: STUDY, ownerId: a.id, status: "retry" });
    const follow = await make({ businessLineId: STUDY, ownerId: a.id, status: "follow_up" });
    const res = await admin
      .put(`/api/sourcing/employees/${a.id}/profile`)
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", ((await admin.get("/api/csrf")).body as { token: string }).token)
      .send({
        lineShares: [
          {
            lineId: TECH,
            share: 100,
            states: [],
            industryIds: [],
            keywords: [],
            website: null,
          },
        ],
      });
    expect(res.status).toBe(200);
    for (const id of [untouched, retry, follow])
      expect(await prisma.prospect.findUniqueOrThrow({ where: { id } })).toMatchObject({
        ownerId: a.id,
      });
    const list = (await admin.get(`/api/sourcing/prospects?owner=${a.id}`)).body as {
      prospects: { id: string; notTheirLine: boolean }[];
    };
    expect(list.prospects.find((x) => x.id === follow)?.notTheirLine).toBe(true);

    // The legacy settings endpoint no longer accepts profile fields.
    expect(
      (await patch(admin, `/api/sourcing/agents/${a.id}`, { businessLineIds: [STUDY] })).status,
    ).toBe(400);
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
    expect(res.tabs).toEqual({
      all: 7,
      to_call: 2,
      my_work: 5,
      unassigned: 0,
      awaiting: 2,
      retry: 1,
      follow_ups: 2,
      converted: 1,
      closed: 1,
      history: 2,
    });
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
    const b = await member("b@aeternatechlabs.com", "Lead gen agent");
    const now = Date.now();
    await make({ ownerId: a.id, status: "assigned", assignedAt: new Date(now - 10 * 86_400_000) });
    await make({ ownerId: a.id, status: "retry", assignedAt: new Date(now) });

    // A retry that is recycled and reissued must keep its status. Existing assigned rows with an
    // unanswered outcome are repaired when they are transferred as well.
    const recycledRetry = await make({
      ownerId: a.id,
      status: "retry",
      lastOutcome: "busy",
      unansweredAttempts: 1,
    });
    await services.unified.transitions.transition({
      prospectId: recycledRetry,
      action: "recycle",
      actorId: null,
      occurredAt: new Date(now),
    });
    await services.unified.transitions.transition({
      prospectId: recycledRetry,
      action: "assign",
      actorId: adminId,
      toOwnerId: b.id,
      method: "distribution",
      occurredAt: new Date(now),
    });
    const staleAssignedRetry = await make({
      ownerId: a.id,
      status: "assigned",
      assignedAt: new Date(now),
    });
    await prisma.prospectEvent.create({
      data: {
        prospectId: staleAssignedRetry,
        kind: "outcome",
        detail: "no_answer",
        result: "retry",
      },
    });
    await services.unified.transitions.transition({
      prospectId: staleAssignedRetry,
      action: "transfer",
      actorId: adminId,
      toOwnerId: b.id,
      occurredAt: new Date(now),
    });
    expect(
      await prisma.prospect.findMany({
        where: { id: { in: [recycledRetry, staleAssignedRetry] } },
        select: { status: true, lastOutcome: true },
      }),
    ).toEqual(
      expect.arrayContaining([
        { status: "retry", lastOutcome: "busy" },
        { status: "retry", lastOutcome: null },
      ]),
    );

    const due = await make({ ownerId: a.id, status: "retry", assignedAt: new Date(now) });
    await task(due, a.id, new Date(now - 30 * 3_600_000));
    const later = await make({ ownerId: a.id, status: "follow_up", assignedAt: new Date(now) });
    await task(later, a.id, new Date(now + 2 * 86_400_000));
    const gone = await make({ status: "pool" });
    await prisma.prospectEvent.create({
      data: { prospectId: gone, userId: a.id, kind: "recycled" },
    });
    const report = (await admin.get("/api/team-performance")).body as {
      rows: {
        agent: { id: string };
        pending: Record<string, number>;
        today: { untouched: number };
      }[];
      attention: { oldUntouched: number; recycledThisWeek: number; overdueFollowUps: number };
    };
    const row = report.rows.find((r) => r.agent.id === a.id);
    expect(row?.pending).toEqual({
      untouched: 1,
      retry: 1,
      overdue: 1,
      today: 0,
      due: 1,
      later: 1,
      total: 4,
    });
    expect(row?.today.untouched).toBe(1);
    expect(report.rows.find((r) => r.agent.id === b.id)?.pending).toEqual({
      untouched: 0,
      retry: 2,
      overdue: 0,
      today: 0,
      due: 0,
      later: 0,
      total: 2,
    });
    expect(report.rows.find((r) => r.agent.id === b.id)?.today.untouched).toBe(0);
    const retryList = (await admin.get("/api/sourcing/prospects?tab=retry")).body as {
      total: number;
    };
    const untouchedList = (await admin.get("/api/sourcing/prospects?tab=awaiting")).body as {
      total: number;
    };
    expect(retryList.total).toBe(3);
    expect(untouchedList.total).toBe(1);
    const followList = await admin.get("/api/sourcing/prospects?tab=follow_ups");
    expect(followList.body.total).toBe(2);
    const followLink = await admin.get(
      `/api/sourcing/prospects?pending=follow_up&pendingBy=${a.id}`,
    );
    expect(followLink.body.total).toBe(2);
    const inventory = await services.unified.inventory(adminAuth());
    expect(inventory.counts).toMatchObject({
      awaiting_first_action: 1,
      retry: 3,
      follow_up: 2,
      activeOwned: 6,
    });
    for (const [group, n] of Object.entries(row?.pending ?? {})) {
      const list = (await admin.get(`/api/sourcing/prospects?pending=${group}&pendingBy=${a.id}`))
        .body as { total: number };
      expect(list.total, group).toBe(n);
    }
    expect(report.attention).toMatchObject({
      oldUntouched: 1,
      recycledThisWeek: 2,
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

  it("restores retry after returning worked prospects that have no outcome metadata", async () => {
    const a = await member("a@aeternatechlabs.com", "Lead gen agent");
    const b = await member("b@aeternatechlabs.com", "Lead gen agent");
    const id = await make({ ownerId: a.id, status: "retry", assignedAt: new Date() });
    await services.unified.transitions.transition({
      prospectId: id,
      actorId: adminId,
      action: "remove",
    });
    await services.unified.transitions.transition({
      prospectId: id,
      actorId: adminId,
      action: "assign",
      toOwnerId: b.id,
    });
    expect(await prisma.prospect.findUniqueOrThrow({ where: { id } })).toMatchObject({
      status: "retry",
      ownerId: b.id,
    });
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

it("strict combined discovery, domain corroboration, suppression and charge settlement", async () => {
  const team = await prisma.team.create({ data: { name: "Industrial pilot" } });
  await member("industrial.test@aeternatechlabs.com", "Lead gen agent", {
    teamId: team.id,
    workingLanguages: ["kn", "en"],
    businessLineIds: [TECH],
  });
  await prisma.businessLine.update({ where: { id: TECH }, data: { websiteRule: "any" } });
  const now = new Date("2026-12-16T08:00:00Z");
  const policy = {
    ...defaults,
    enabled: true,
    approval: "Synthetic comparison only",
    release: true,
    rateDate: "2026-12-01",
    b2bsearch: { ...defaults.b2bsearch, approved: true },
    territories: [
      {
        id: "city",
        country: "India",
        state: "Karnataka",
        city: "Bengaluru",
        aliases: [],
        source: "test",
        languages: ["kn", "en"],
        bilingual: true,
        priority: 1,
        active: true,
        daily: 100,
        monthlyUsd: 5,
        teams: [team.id],
        lines: [TECH],
      },
    ],
  };
  await services.sourcing.configure({ ...policy, inr: 1 }, { actorId: adminId });
  const created = await post(admin, "/api/sourcing/searches", {
    name: "Matched accounts",
    businessLineId: TECH,
    strict: {
      ...initialStrict,
      combined: true,
      provider: "b2bsearch",
      team: team.id,
      territories: ["city"],
      confirmed: false,
      activeRequired: false,
    },
  });
  const searchId = (created.body as { search: { id: string } }).search.id;
  const start = () => services.sourcing.startRun(searchId, "manual", adminId, null, now);
  await expect(start()).rejects.toThrow(/budget/);
  expect(started).toHaveLength(0);
  await services.sourcing.configure(policy, { actorId: adminId });
  const both = await Promise.allSettled([start(), start()]);
  expect(both.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  dataset = [
    {
      title: "Synthetic Metal",
      city: "Bengaluru",
      website: "https://www.synthetic.example",
      placeId: "pl1",
      phone: TESTER,
    },
  ];
  remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.01 };
  const maps = remote.id;
  await services.sourcing.syncRun(maps, now);
  expect(await prisma.prospect.count()).toBe(0);
  expect(started[1]?.input).toMatchObject({
    companyDomains: ["synthetic.example"],
    phoneRequired: true,
    maxPerCompany: 1,
    companySizeMin: 11,
    companySizeMax: 50,
  });
  expect(started[1]?.input).not.toHaveProperty("cities");
  await prisma.suppression.create({ data: { e164: TESTER, channels: ["call"], reason: "Test" } });
  dataset = [
    {
      companyName: "Synthetic Metal",
      companyDomain: "synthetic.example",
      companyIndustry: "manufacturing",
      companySize: 25,
      companyCity: "Bengaluru",
      companyCountry: "IN",
      companyRegion: "Karnataka",
      fullName: "Asha Sample",
      jobTitle: "CEO",
      phone: TESTER,
    },
  ];
  remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.02 };
  await services.sourcing.syncRun(remote.id, now);
  await services.sourcing.syncRun(maps, now);
  const runs = await prisma.sourcingRun.findMany();
  expect(runs).toHaveLength(2);
  expect(runs[0]?.batchId).toBe(runs[1]?.batchId);
  expect(runs.reduce((a, r) => a + r.ledgerMicroUsd, 0)).toBe(30000);
  expect(await prisma.sourcingCandidate.count({ where: { state: "suppressed" } })).toBe(1);
  expect(await prisma.prospect.count()).toBe(0);
  const report = await admin.get("/api/sourcing/b2b/comparison");
  expect(report.body).toMatchObject([
    { combined: true, suppressed: 1, cost: 0.03, returned: 1, perUsable: null },
  ]);
});

it("strict pages remain quarantined after failure and ambiguous submissions keep the cap", async () => {
  const team = await prisma.team.create({ data: { name: "Page test" } });
  await member("pages.test@aeternatechlabs.com", "Lead gen agent", {
    teamId: team.id,
    workingLanguages: ["kn"],
    businessLineIds: [TECH],
  });
  await prisma.businessLine.update({ where: { id: TECH }, data: { websiteRule: "any" } });
  const now = new Date("2026-12-16T08:00:00Z");
  const policy = {
    ...defaults,
    pilot: false,
    enabled: true,
    approval: "Offline fixture",
    release: true,
    rateDate: "2026-12-01",
    crafter: { ...defaults.crafter, approved: true },
    territories: [
      {
        id: "city",
        country: "India",
        state: "Karnataka",
        city: "Bengaluru",
        aliases: [],
        source: "test",
        languages: ["kn"],
        bilingual: false,
        priority: 1,
        active: true,
        daily: 200,
        monthlyUsd: 5,
        teams: [team.id],
        lines: [TECH],
      },
    ],
  };
  await services.sourcing.configure(policy, { actorId: adminId });
  const created = await post(admin, "/api/sourcing/searches", {
    name: "Pages",
    businessLineId: TECH,
    strict: {
      ...initialStrict,
      limit: 51,
      bandQuota: 51,
      team: team.id,
      territories: ["city"],
      confirmed: false,
      activeRequired: false,
    },
  });
  const searchId = (created.body as { search: { id: string } }).search.id;
  const start = () => services.sourcing.startRun(searchId, "manual", adminId, null, now);
  const run = await start();
  dataset = Array.from({ length: 51 }, (_, i) => ({
    company_name: "Sample " + String(i),
    company_domain: "company" + String(i) + ".example",
    industry: "manufacturing",
    company_size: "11-20",
    company_city: "Bengaluru",
    company_state: "Karnataka",
    company_country: "India",
    full_name: "Asha Sample",
    job_title: "CEO",
    mobile_number: TESTER,
  }));
  remote = { ...remote, status: "ABORTED", usageTotalUsd: 0.105 };
  await services.sourcing.syncRun(remote.id, now);
  await services.sourcing.syncRun(remote.id, now);
  expect(await prisma.sourcingCandidate.count({ where: { runId: run.id } })).toBe(51);
  const row = await prisma.sourcingCandidate.findFirstOrThrow({ where: { runId: run.id, row: 0 } });
  expect(
    (await post(admin, "/api/sourcing/candidates/" + row.id, { action: "release" })).status,
  ).toBe(409);
  expect(await prisma.prospect.count()).toBe(0);
  refuse = "ambiguous";
  await expect(start()).rejects.toThrow(/uncertain/);
  const uncertain = await prisma.sourcingRun.findFirstOrThrow({ where: { status: "uncertain" } });
  expect(await prisma.searchSegment.count({ where: { leaseRunId: uncertain.id } })).toBe(1);
  expect(uncertain.ledgerMicroUsd).toBe(uncertain.capMicroUsd);
  await expect(start()).rejects.toThrow(/progress/);
  await services.sourcing.reconcile(
    uncertain.id,
    { chargeUsd: 0, reference: "Synthetic billing" },
    { actorId: adminId },
  );
  expect(
    (await prisma.sourcingRun.findUniqueOrThrow({ where: { id: uncertain.id } })).ledgerMicroUsd,
  ).toBe(0);
  expect(await prisma.searchSegment.count({ where: { leaseRunId: uncertain.id } })).toBe(0);
});

async function submissionFixture() {
  const team = await prisma.team.create({ data: { name: "B2B test" } });
  const a = await member("strict.agent@aeternatechlabs.com", "Lead gen agent", {
    teamId: team.id,
    workingLanguages: ["kn"],
    businessLineIds: [TECH],
  });
  await prisma.businessLine.update({ where: { id: TECH }, data: { websiteRule: "any" } });
  const now = new Date("2026-12-16T08:00:00Z");
  const policy = {
    ...defaults,
    enabled: true,
    approval: "Synthetic pilot only",
    release: true,
    outreach: true,
    rateDate: "2026-12-01",
    crafter: { ...defaults.crafter, approved: true },
    territories: [
      {
        id: "blr",
        country: "India",
        state: "Karnataka",
        city: "Bengaluru",
        aliases: ["Bangalore"],
        source: "test",
        languages: ["kn"],
        bilingual: false,
        priority: 1,
        active: true,
        daily: 100,
        monthlyUsd: 5,
        teams: [team.id],
        agentIds: [a.id],
        lines: [TECH],
      },
    ],
  };
  await services.sourcing.configure(policy, { actorId: adminId });
  const created = await post(admin, "/api/sourcing/searches", {
    name: "Pilot",
    businessLineId: TECH,
    strict: {
      ...initialStrict,
      distribution: "00:00",
      team: team.id,
      territories: ["blr"],
      ranges: [{ min: 60, max: 80 }],
    },
  });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const searchId = (created.body as { search: { id: string } }).search.id;
  const preview = await admin.get(`/api/sourcing/searches/${searchId}/estimate`);
  expect(preview.status).toBe(200);
  expect(preview.body).toMatchObject({ apifyUsedUsd: 0 });

  return { searchId, now };
}

it.each([400, 401, 403, 429, 408, 500])(
  "strict submission preserves HTTP %i errors and settles only definite rejections",
  async (status) => {
    const { searchId, now } = await submissionFixture();
    refuse = new ApifyError(status, "synthetic-rejection", "Synthetic provider reason");
    await expect(
      services.sourcing.startRun(searchId, "manual", adminId, null, now),
    ).rejects.toThrow(/Synthetic provider reason/);
    const run = await prisma.sourcingRun.findFirstOrThrow({ where: { searchId } });
    const definite = status < 500 && status !== 408;
    expect(run.status).toBe(definite ? "refused" : "uncertain");
    expect(run.error).toContain("synthetic-rejection");
    expect(run.ledgerMicroUsd).toBe(definite ? 0 : run.capMicroUsd);
    expect(await prisma.searchSegment.count({ where: { leaseRunId: run.id } })).toBe(
      definite ? 0 : 1,
    );
    const rows = await prisma.budgetLedger.findMany({ where: { provider: "apify" } });
    expect(rows.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(
      definite ? 0 : run.capMicroUsd,
    );
    const detail = await admin.get("/api/sourcing/runs/" + run.id);
    expect(detail.body.run.error).toContain("Synthetic provider reason");
    if (definite) {
      refuse = null;
      await prisma.searchSegment.updateMany({
        where: { versionId: run.versionId ?? "" },
        data: { paused: false, due: null },
      });
      const retried = await services.sourcing.startRun(
        searchId,
        "manual",
        adminId,
        null,
        new Date(+now + 61000),
      );
      expect(retried.status).toBe("running");
    }
  },
);
it("strict input validation blocks preview without a reservation and refuses safely before submission", async () => {
  const { searchId, now } = await submissionFixture();
  validationFailure = new ApifyError(400, "invalid-input", "Unsupported manufacturing industry");
  const preview = await admin.get("/api/sourcing/searches/" + searchId + "/estimate");
  expect(preview.body.reason).toContain("Unsupported manufacturing industry");
  expect(await prisma.sourcingRun.count({ where: { searchId } })).toBe(0);
  expect((await admin.get("/api/sourcing/b2b/providers/crafter/industries")).body).toEqual({
    industries: ["manufacturing"],
  });
  await expect(services.sourcing.startRun(searchId, "manual", adminId, null, now)).rejects.toThrow(
    /Unsupported manufacturing/,
  );
  const run = await prisma.sourcingRun.findFirstOrThrow({ where: { searchId } });
  expect(run.status).toBe("refused");
  expect(run.ledgerMicroUsd).toBe(0);
  expect(started).toHaveLength(0);
  expect(await prisma.searchSegment.count({ where: { leaseRunId: run.id } })).toBe(0);
});

it("strict accepted submission recovers a failed local status write without another paid request", async () => {
  const { searchId, now } = await submissionFixture();
  const update = vi
    .spyOn(prisma.sourcingRun, "update")
    .mockRejectedValueOnce(new Error("Synthetic database interruption"));
  try {
    const run = await services.sourcing.startRun(searchId, "manual", adminId, null, now);
    expect(run.status).toBe("running");
    expect(run.providerRunId).toBe(remote.id);
    expect(started).toHaveLength(1);
    const persisted = await prisma.sourcingRun.findUniqueOrThrow({ where: { id: run.id } });
    expect(persisted.ledgerMicroUsd).toBe(persisted.capMicroUsd);
    await expect(
      services.sourcing.startRun(searchId, "manual", adminId, null, now),
    ).rejects.toThrow(/progress/);
  } finally {
    update.mockRestore();
  }
});

it("strict provider error output settles the actual charge and pauses the segment without import retries", async () => {
  const { searchId, now } = await submissionFixture();
  const created = await services.sourcing.startRun(searchId, "manual", adminId, null, now);
  dataset = [
    {
      error:
        "Users on the free Apify plan can run the actor through the UI and not via other methods.",
    },
  ];
  remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.02 };
  await services.sourcing.syncRun(remote.id, now);
  const run = await prisma.sourcingRun.findUniqueOrThrow({ where: { id: created.id } });
  expect(run).toMatchObject({
    status: "failed",
    chargedMicroUsd: 20000,
    ledgerMicroUsd: 20000,
    failures: 0,
  });
  expect(run.error).toContain("free Apify plan");
  expect(await prisma.sourcingCandidate.count({ where: { runId: run.id } })).toBe(0);
  expect(await prisma.prospect.count({ where: { runId: run.id } })).toBe(0);
  const segment = await prisma.searchSegment.findUniqueOrThrow({ where: { id: run.segmentId! } });
  expect(segment.paused).toBe(true);
  expect(segment.leaseRunId).toBeNull();
  expect(segment.reason).toContain("free Apify plan");
  await services.sourcing.syncRun(remote.id, now);
  const ledger = await prisma.budgetLedger.findMany({ where: { provider: "apify" } });
  expect(ledger.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(20000);
  const detail = await admin.get("/api/sourcing/runs/" + run.id);
  expect(detail.body.run.error).toContain("free Apify plan");
});

it("strict zero-contact envelope finishes as completed with no contacts and releases the lease", async () => {
  const { searchId, now } = await submissionFixture();
  const created = await services.sourcing.startRun(searchId, "manual", adminId, null, now);
  dataset = [
    {
      _status: "skipped_no_contact",
      _input: { secret: "never echoed" },
      _note: "113 people matched but none had a verified mobile or email",
    },
  ];
  remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.0002 };
  const before = started.length;
  const stored = await prisma.sourcingRun.findUniqueOrThrow({ where: { id: created.id } });
  const expected = {
    runId: stored.id,
    fingerprint: stored.fingerprint!,
    datasetId: remote.datasetId!,
    chargedMicroUsd: 200,
    status: "SUCCEEDED",
  };
  for (const mismatch of [
    { fingerprint: "different" },
    { datasetId: "different" },
    { chargedMicroUsd: 0 },
    { status: "FAILED" },
  ]) {
    await expect(
      services.sourcing.syncRun(remote.id, now, { ...expected, ...mismatch }),
    ).rejects.toThrow();
  }
  await Promise.all([
    services.sourcing.syncRun(remote.id, now, expected),
    services.sourcing.syncRun(remote.id, now),
  ]);
  expect(started).toHaveLength(before);
  const run = await prisma.sourcingRun.findUniqueOrThrow({ where: { id: created.id } });
  expect(run).toMatchObject({
    status: "succeeded",
    outcome: "no_contacts",
    outcomeNote: "113 people matched. None met the source’s phone and email requirements.",
    chargedMicroUsd: 200,
    ledgerMicroUsd: 200,
    diagnosticRows: 1,
    deliveredRows: 0,
  });
  expect(run.error).toBeNull();
  expect(await prisma.sourcingCandidate.count({ where: { runId: run.id } })).toBe(0);
  const segment = await prisma.searchSegment.findUniqueOrThrow({ where: { id: run.segmentId! } });
  expect(segment.leaseRunId).toBeNull();
  expect(segment.paused).toBe(true);
  const ledger = await prisma.budgetLedger.findMany({ where: { provider: "apify" } });
  expect(ledger.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(200);
  // Replaying the same run never charges or imports twice.
  await services.sourcing.syncRun(created.providerRunId ?? remote.id, now);
  const ledger2 = await prisma.budgetLedger.findMany({ where: { provider: "apify" } });
  expect(ledger2.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(200);
});

it("strict rejected-input envelope fails once, settles the charge and never retries the import", async () => {
  const { searchId, now } = await submissionFixture();
  const created = await services.sourcing.startRun(searchId, "manual", adminId, null, now);
  dataset = [
    {
      _status: "input_problem",
      _input: { secret: "never echoed" },
      _error: "Invalid country code",
    },
  ];
  remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.0002 };
  await services.sourcing.syncRun(created.providerRunId ?? remote.id, now);
  const run = await prisma.sourcingRun.findUniqueOrThrow({ where: { id: created.id } });
  expect(run).toMatchObject({
    status: "failed",
    outcome: "input_rejected",
    outcomeNote: "The source rejected the country format. Review the location.",
    chargedMicroUsd: 200,
    ledgerMicroUsd: 200,
    failures: 0,
  });
  expect(await prisma.sourcingCandidate.count({ where: { runId: run.id } })).toBe(0);
  const segment = await prisma.searchSegment.findUniqueOrThrow({ where: { id: run.segmentId! } });
  expect(segment.paused).toBe(true);
  expect(segment.leaseRunId).toBeNull();
});

// ---------- Company search v2 (blueprint 17 Dec 2026) ----------
const fixtureRights = {
  approval: "Synthetic rights",
  maps: true,
  directory: "fixture",
  network: true,
  structured: true,
  networkBudgetMicro: 100000,
  retentionDays: 30,
  rateDate: new Date().toISOString().slice(0, 10),
};
const v2Draft = {
  businessLineId: TECH,
  terms: ["cafe"],
  locations: [{ country: "IN", state: "Karnataka", city: "Bengaluru" }],
  companyLimit: 6,
  filters: { website: "without" },
};

async function setRollout(value: {
  autoAssign?: boolean;
  refill?: boolean;
  manualAssignment?: boolean;
  discovery: boolean;
  enrichment: boolean;
  release: boolean;
}) {
  await prisma.setting.upsert({
    where: { key: "sourcing.v2.rights" },
    create: { key: "sourcing.v2.rights", value: fixtureRights },
    update: { value: fixtureRights },
  });
  await prisma.setting.upsert({
    where: { key: "sourcing.v2.rollout" },
    create: { key: "sourcing.v2.rollout", value },
    update: { value },
  });
}

async function v2Policy() {
  await prisma.businessLine.update({ where: { id: TECH }, data: { websiteRule: "any" } });
  await services.sourcing.configure(
    {
      ...defaults,
      enabled: true,
      approval: "Synthetic pilot only",
      release: true,
      outreach: true,
      rateDate: "2026-12-01",
      territories: [],
    },
    { actorId: adminId },
  );
}

it("keeps Leadbase and Apify monthly balances separate when quoting a search", async () => {
  await v2Policy();
  await setRollout({ discovery: true, manualAssignment: true, release: false, enrichment: false });
  await services.sourcing.configure(
    {
      ...defaults,
      enabled: true,
      approval: "Synthetic pilot only",
      release: true,
      outreach: true,
      rateDate: "2026-12-01",
      territories: [],
      inr: 20_000,
    },
    { actorId: adminId },
  );
  await setSourcing({ monthlyBudgetUsd: 100, runCapUsd: 5 });
  apifyLimit = 10;
  apifyUsed = 5.68;
  await prisma.budgetLedger.create({
    data: {
      provider: "apify",
      day: new Date().toISOString().slice(0, 10),
      amount: 88_730_000n,
    },
  });

  const settings = await admin.get("/api/settings/sourcing");
  expect(settings.body.capabilities.spending).toMatchObject({
    monthlyBudgetUsd: 100,
    providerLimitUsd: 10,
    providerUsedUsd: 5.68,
    availableMicroUsd: 4_320_000,
  });

  const preview = await post(admin, "/api/sourcing/company-searches/preview", v2Draft);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body).toMatchObject({ blockers: [], availableMicroUsd: 4_320_000 });
  const startedSearch = await post(admin, "/api/sourcing/company-searches", {
    ...v2Draft,
    quoteFingerprint: (preview.body as { quoteFingerprint: string }).quoteFingerprint,
    idempotencyKey: "separate-monthly-balances",
  });
  expect(startedSearch.status, JSON.stringify(startedSearch.body)).toBe(202);
});

it("submits a manual Maps search without a CRM budget or an Apify usage response", async () => {
  await v2Policy();
  await setRollout({ discovery: true, manualAssignment: true, release: false, enrichment: false });
  await setSourcing({ monthlyBudgetUsd: 0, runCapUsd: 0.5 });
  apifyUsed = null;
  await prisma.setting.update({
    where: { key: "sourcing.v2.rights" },
    data: { value: { ...fixtureRights, rateDate: "2026-10-01" } },
  });
  const path = "/api/sourcing/company-searches";
  const draft = {
    ...v2Draft,
    locations: [{ country: "IN", state: "Karnataka" }],
    terms: ["Kindergarten", "Play School", "Preschool"],
    companyLimit: 600,
    source: "auto",
    policyVersion: 3,
  };
  const preview = await post(admin, path + "/preview", draft);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body).toMatchObject({
    provider: "maps",
    blockers: [],
    effectiveLimit: 600,
    maximumMicroUsd: 3_010_000,
    maximumInr: null,
  });
  const created = await post(admin, path, {
    ...draft,
    quoteFingerprint: (preview.body as { quoteFingerprint: string }).quoteFingerprint,
    idempotencyKey: "manual-maps-no-budget-precheck",
  });
  expect(created.status, JSON.stringify(created.body)).toBe(202);
  expect(started).toHaveLength(1);
  expect(started[0]?.input).toMatchObject({
    locationQuery: "Karnataka, IN",
    searchStringsArray: ["kindergarten", "play school", "preschool"],
    maxCrawledPlacesPerSearch: 200,
  });
});

it("routes a Free-plan search only to a compatible approved actor without starting a paid run", async () => {
  await v2Policy();
  await setRollout({ discovery: true, manualAssignment: true, release: false, enrichment: false });
  await prisma.setting.update({
    where: { key: "sourcing.v2.rights" },
    data: { value: { ...fixtureRights, discoverySources: ["crafter", "b2bsearch"] } },
  });
  await services.sourcing.configure(
    {
      ...defaults,
      enabled: true,
      approval: "Synthetic account",
      rateDate: new Date().toISOString().slice(0, 10),
      crafter: { ...defaults.crafter, approved: true },
      b2bsearch: { ...defaults.b2bsearch, approved: true },
    },
    { actorId: adminId },
  );
  apifyPlan = "FREE";
  const path = "/api/sourcing/company-searches/preview";
  const input = {
    ...v2Draft,
    filters: { website: "any" },
    source: "auto",
    policyVersion: 3,
    companyLimit: 50,
  };
  expect((await post(admin, path, input)).body).toMatchObject({ provider: "maps", blockers: [] });
  const b2b = await post(admin, path, { ...input, geography: "hq" });
  expect(b2b.body).toMatchObject({ provider: "b2bsearch", effectiveLimit: 25, blockers: [] });
  const blocked = await post(admin, path, { ...input, source: "crafter", geography: "hq" });
  expect(blocked.body).toMatchObject({
    blockers: ["Leads Finder needs a paid Apify plan for CRM searches."],
  });
  expect(started).toHaveLength(0);
});

it("approves a structured source in one settings update and quotes a larger manual search", async () => {
  await v2Policy();
  await setRollout({ discovery: true, manualAssignment: true, release: false, enrichment: false });
  await setSourcing({ monthlyBudgetUsd: 0, runCapUsd: 0.5 });
  apifyUsed = null;
  const approved = await services.sourcing.setSourceApproval(
    {
      approval: "Synthetic provider approval",
      rateDate: new Date().toISOString().slice(0, 10),
      retentionDays: 30,
      maps: true,
      discoverySources: ["b2bsearch", "crafter"],
      rates: { crafter: defaults.crafter, b2bsearch: defaults.b2bsearch },
      allowCalls: true,
    },
    { actorId: adminId },
  );
  expect(approved.sourceApproval.discoverySources).toEqual(["b2bsearch", "crafter"]);
  const path = "/api/sourcing/company-searches";
  const draft = {
    ...v2Draft,
    policyVersion: 3,
    source: "b2bsearch",
    geography: "hq",
    terms: ["Education", "Financial Services", "Construction"],
    locations: [
      { country: "IN", state: "Karnataka" },
      { country: "IN", state: "Tamil Nadu" },
    ],
    companyLimit: 500,
    filters: { website: "any" },
  };
  const preview = await post(admin, path + "/preview", draft);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body).toMatchObject({
    provider: "b2bsearch",
    effectiveLimit: 500,
    blockers: [],
    maximumMicroUsd: 3_260_000,
  });
  const b2bActorCap = await post(admin, path + "/preview", {
    ...draft,
    companyLimit: 20_000,
  });
  expect(b2bActorCap.body).toMatchObject({
    provider: "b2bsearch",
    effectiveLimit: 10_000,
    blockers: [],
  });
  expect((b2bActorCap.body.warnings as string[]).join(" ")).toContain(
    "allows 10000 of the requested 20000",
  );
  const crafterActorCap = await post(admin, path + "/preview", {
    ...draft,
    source: "crafter",
    companyLimit: 100_000,
  });
  expect(crafterActorCap.body).toMatchObject({
    provider: "crafter",
    effectiveLimit: 100_000,
    blockers: [],
  });
  const result = await post(admin, path, {
    ...draft,
    quoteFingerprint: preview.body.quoteFingerprint,
    idempotencyKey: "manual-structured-source-500",
  });
  expect(result.status, JSON.stringify(result.body)).toBe(202);
  expect(started).toHaveLength(1);
  expect(started[0]?.input).toMatchObject({
    cities: ["Karnataka", "Tamil Nadu"],
    industries: ["education", "financial services", "construction"],
    maxResults: 500,
  });
  const agent = await member("structured.agent@aeternatechlabs.com", "Lead gen agent", {
    businessLineIds: [TECH],
  });
  dataset = [
    {
      fullName: "Sample Director",
      jobTitle: "Director",
      phone: "+919845010019",
      companyName: "Example Education",
      companyDomain: "education.example",
      companyCity: "Bengaluru",
      companyRegion: "Karnataka",
      companyCountry: "IN",
      companyIndustry: "Education",
    },
  ];
  remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.01 };
  await webhook(remote.id);
  const runId = result.body.rootRunId as string;
  const found = await admin.get(`/api/sourcing/runs/${runId}/companies`);
  expect(found.body.rows).toHaveLength(1);
  const row = found.body.rows[0];
  expect(row).toMatchObject({
    eligible: true,
    phones: [{ permitted: true, attribution: "person", verification: "reported" }],
  });
  const release = await post(admin, `/api/sourcing/runs/${runId}/release-companies`, {
    items: [{ resultId: row.id, phoneId: row.phones[0].id, revision: row.revision }],
    assignment: { key: "03af4d35-8280-4540-9d34-8d69c2371869", agentId: agent.id },
  });
  expect(release.status, JSON.stringify(release.body)).toBe(200);
  expect(release.body.outcomes).toMatchObject([{ status: "added", assigned: true }]);
  expect(await prisma.prospect.findFirst({ where: { e164: "+919845010019" } })).toMatchObject({
    ownerId: agent.id,
    contactName: "Sample Director",
    status: "assigned",
  });
});

it("company search v2 previews, starts once, stores company rows and releases a permitted number", async () => {
  openWorkShift();
  await v2Policy();
  const team = await prisma.team.create({ data: { name: "V2 team" } });
  const agent = await member("v2.agent@aeternatechlabs.com", "Lead gen agent", {
    teamId: team.id,
    businessLineIds: [TECH],
  });
  // The caller does not name a team: the server resolves it from the signed-in user.
  await prisma.user.update({ where: { id: adminId }, data: { teamId: team.id } });
  const draft = { ...v2Draft };
  await setRollout({ discovery: true, enrichment: false, release: false });
  // The rollout route is admin-only and audited.
  const token = await csrfToken(admin);
  const put = await admin
    .put("/api/sourcing/v2/rollout")
    .set("origin", "http://localhost:3000")
    .set("x-csrf-token", token)
    .send({ discovery: true, enrichment: false, release: false });
  expect(put.status, JSON.stringify(put.body)).toBe(200);

  // Preview: no purchase, no reservation, one total limit.
  const preview = await post(admin, "/api/sourcing/company-searches/preview", draft);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  const pv = preview.body as {
    blockers: string[];
    effectiveLimit: number;
    maximumMicroUsd: number;
    quoteFingerprint: string;
    filters: string[];
  };
  expect(pv.blockers).toEqual([]);
  expect(pv.effectiveLimit).toBe(6);
  expect(pv.maximumMicroUsd).toBe(500_000);
  expect(pv.filters.join(" ")).toContain("No website listed");
  expect(started).toHaveLength(0);
  expect(await prisma.sourcingRun.count()).toBe(0);

  // Start: one deliberate action, idempotent on the same key.
  const body = {
    ...draft,
    quoteFingerprint: pv.quoteFingerprint,
    idempotencyKey: "v2-test-key-0001",
  };
  const created = await post(admin, "/api/sourcing/company-searches", body);
  expect(created.status, JSON.stringify(created.body)).toBe(202);
  const c = created.body as {
    searchId: string;
    batchId: string;
    rootRunId: string;
    runs: { id: string; providerRunId: string; capMicroUsd: number }[];
  };
  expect(c.runs).toHaveLength(1);
  expect(started).toHaveLength(1);
  expect(started[0]?.input).toMatchObject({
    searchStringsArray: ["cafe"],
    locationQuery: "Bengaluru, Karnataka, IN",
    maxCrawledPlacesPerSearch: 6,
    website: "withoutWebsite",
  });
  expect(started[0]?.cap).toBe(0.5);
  const again = await post(admin, "/api/sourcing/company-searches", body);
  expect(again.status).toBe(202);
  expect((again.body as { batchId: string }).batchId).toBe(c.batchId);
  expect(started).toHaveLength(1);

  // Duplicate, three distinct companies with phones, a closed listing and a website mismatch.
  dataset = [
    place(1, { website: null }),
    place(1, { website: null }),
    place(2, { website: null }),
    place(3, { website: null }),
    place(4, { website: null, permanentlyClosed: true }),
    place(5),
  ].map((r) => ({ ...r, countryCode: "IN", state: "Karnataka", city: "Bengaluru" }));
  remote = {
    id: c.runs[0]?.providerRunId ?? "",
    status: "SUCCEEDED",
    datasetId: remote.datasetId,
    usageTotalUsd: 0.02,
  };
  await services.sourcing.syncRun(remote.id, new Date());
  const run = await prisma.sourcingRun.findUniqueOrThrow({ where: { id: c.rootRunId } });
  expect(run).toMatchObject({
    kind: "company_v2",
    status: "succeeded",
    outcome: "completed",
    chargedMicroUsd: 20000,
    ledgerMicroUsd: 20000,
    excluded: 2,
  });
  const detail = await admin.get(`/api/sourcing/runs/${c.rootRunId}/companies`);
  expect(detail.status, JSON.stringify(detail.body)).toBe(200);
  const d = detail.body as {
    counts: { companies: number; withPhone: number; withNamedPhone: number; needsReview: number };
    rows: {
      id: string;
      name: string;
      revision: number;
      phones: { id: string; attribution: string; personName: string | null }[];
    }[];
    batch: { state: string };
  };
  expect(d.counts).toMatchObject({
    companies: 3,
    physical: 6,
    duplicates: 1,
    withPhone: 3,
    withNamedPhone: 0,
    needsReview: 0,
    eligible: 0,
  });
  expect(d.rows).toHaveLength(3);
  const a = d.rows.find((r) => r.name === "Cafe 1");
  if (!a) throw Error("Missing first fixture");
  const b = d.rows.find((r) => r.name === "Cafe 2");
  expect(a.phones).toHaveLength(1);
  expect(a.phones[0]).toMatchObject({ attribution: "company", personName: null });
  expect(b?.phones).toHaveLength(1);
  expect(d.batch.state).toBe("completed");
  // The same view is served by the run endpoint.
  const runViewRes = await admin.get(`/api/sourcing/runs/${c.rootRunId}`);
  expect(runViewRes.body).toMatchObject({ counts: { companies: 3 } });

  // A dated correction moves a company to review, and a second one restores it.
  const fix = await post(admin, `/api/sourcing/runs/${c.rootRunId}/companies/${b?.id}/evidence`, {
    target: "website",
    evidence: "Business owner \u00b7 2026-12-22",
    effective: "own_site_listed",
    revision: b?.revision,
  });
  expect(fix.status, JSON.stringify(fix.body)).toBe(200);
  expect(fix.body).toMatchObject({ company: { state: "review" } });
  const afterFix = await admin.get(`/api/sourcing/runs/${c.rootRunId}/companies`);
  expect(afterFix.body).toMatchObject({ counts: { companies: 2, needsReview: 1 } });
  const restored = await post(
    admin,
    `/api/sourcing/runs/${c.rootRunId}/companies/${b?.id}/evidence`,
    {
      target: "website",
      evidence: "Google Business Profile \u00b7 2026-12-22",
      effective: "no_own_site_listed",
      revision: (b?.revision ?? 1) + 1,
    },
  );
  expect(restored.body).toMatchObject({ company: { state: "match" } });
  const staleFix = await post(
    admin,
    `/api/sourcing/runs/${c.rootRunId}/companies/${b?.id}/evidence`,
    {
      target: "website",
      evidence: "Business website \u00b7 2026-12-22",
      effective: "own_site_listed",
      revision: b?.revision,
    },
  );
  expect(staleFix.status).toBe(409);

  // Release is off by default: results stay saved, nothing enters Prospects.
  const off = await post(admin, `/api/sourcing/runs/${c.rootRunId}/release-companies`, {
    items: [{ resultId: a.id, revision: a.revision }],
  });
  expect(off.status, JSON.stringify(off.body)).toBe(200);
  expect(off.body).toMatchObject({
    released: 0,
    outcomes: [{ status: "blocked", reason: expect.stringContaining("disabled") }],
  });
  expect(await prisma.prospect.count()).toBe(0);

  const input = { phoneId: a.phones[0]?.id, revision: a.revision };
  const endpoint = "/api/sourcing/runs/" + c.rootRunId + "/network";
  const q = await post(admin, endpoint, input);
  expect(q.status, JSON.stringify(q.body)).toBe(200);
  const check = { ...input, quoteFingerprint: q.body.quoteFingerprint };
  const before = checks;
  expect((await post(admin, endpoint, check)).body.status).toBe("active");
  expect((await post(admin, endpoint, check)).status).toBe(409);
  expect(checks - before).toBe(1);
  const confirmed = await post(
    admin,
    "/api/sourcing/runs/" + c.rootRunId + "/companies/" + a.id + "/evidence",
    {
      target: "phone",
      targetId: input.phoneId,
      evidence: "Synthetic association record \u00b7 2026-12-22",
      effective: "confirmed",
      revision: a.revision + 1,
    },
  );
  expect(confirmed.status).toBe(200);
  a.revision += 2;
  // Turn release on. Only A has independently confirmed business association.
  await setRollout({ discovery: true, enrichment: false, release: true });
  const rel = await post(admin, `/api/sourcing/runs/${c.rootRunId}/release-companies`, {
    items: [
      { resultId: a.id, revision: a.revision },
      { resultId: b?.id, revision: (b?.revision ?? 1) + 2 },
    ],
  });
  expect(rel.status, JSON.stringify(rel.body)).toBe(200);
  expect(rel.body).toMatchObject({
    released: 1,
    outcomes: [
      { status: "added" },
      { status: "blocked", reason: expect.stringContaining("No permitted phone") },
    ],
  });
  const prospect = await prisma.prospect.findFirstOrThrow();
  expect(prospect).toMatchObject({
    name: "Cafe 1",
    e164: "+919845010001",
    phoneType: "mobile",
    contactName: null,
    jobTitle: null,
    businessLineId: TECH,
    status: "pool",
  });
  expect(prospect.candidateId).toBeTruthy();
  const candidate = await prisma.sourcingCandidate.findUniqueOrThrow({
    where: { id: prospect.candidateId ?? "" },
  });
  expect(candidate).toMatchObject({ state: "released", decision: "PASS", resultId: a.id });
  const repeat = await post(admin, `/api/sourcing/runs/${c.rootRunId}/release-companies`, {
    items: [{ resultId: a.id, revision: a.revision }],
  });
  expect(repeat.body).toMatchObject({ released: 0, outcomes: [{ status: "existing" }] });
  expect(await prisma.prospect.count()).toBe(1);

  // Downstream: the company-only prospect passes assignment and calling eligibility, and
  // converts to an organisation contact named "Cafe 1 · Main office".
  const assigned = await post(admin, "/api/sourcing/prospects/assign", {
    ids: [prospect.id],
    ownerId: agent.id,
  });
  expect(assigned.status, JSON.stringify(assigned.body)).toBe(200);
  const owned = await prisma.prospect.findUniqueOrThrow({ where: { id: prospect.id } });
  expect(owned.ownerId).toBe(agent.id);
  expect(owned.status).toBe("assigned");
  expect(owned.strictTeamId).toBe(team.id);
  expect(await logOutcome(prospect.id, { outcome: "interested" })).toEqual({ status: 200 });
  const conv = await post(agent.agent, `/api/sourcing/prospects/${prospect.id}/convert`);
  expect(conv.status, JSON.stringify(conv.body)).toBe(201);
  const contact = await prisma.contact.findFirstOrThrow({ include: { company: true } });
  expect(contact).toMatchObject({
    name: "Cafe 1 · Main office",
    isOrganization: true,
    jobTitle: null,
  });
  expect(contact.company?.name).toBe("Cafe 1");
  expect(
    await prisma.sourcingCandidate.findUniqueOrThrow({ where: { id: prospect.candidateId ?? "" } }),
  ).toMatchObject({ state: "released" });
  const converted = await prisma.prospect.findUniqueOrThrow({ where: { id: prospect.id } });
  expect(converted.status).toBe("converted");
  expect(converted.convertedContactId).toBe(contact.id);
  expect(converted.convertedLeadId).toBeTruthy();
  const report = await admin.get(`/api/sourcing/runs/${c.rootRunId}/companies`);
  expect(report.body).toMatchObject({
    counts: { released: 1 },
    quality: {
      connections: 1,
      interested: 1,
      conversions: 1,
      perCorrectBusiness: null,
      attribution: expect.arrayContaining([
        expect.objectContaining({
          stage: "verification",
          chargedMicro: 6000,
          heldMicro: 0,
          territory: expect.stringMatching(/\S/),
        }),
      ]),
    },
  });
});

it("company search v2 blocks unsupported filters and stays off until enabled", async () => {
  await v2Policy();
  const off = await post(admin, "/api/sourcing/company-searches/preview", v2Draft);
  expect(off.status).toBe(200);
  expect((off.body as { blockers: string[] }).blockers).toContain(
    "Company search is not enabled yet.",
  );
  await setRollout({ discovery: true, enrichment: false, release: false });
  const size = await post(admin, "/api/sourcing/company-searches/preview", {
    ...v2Draft,
    policyVersion: 3,
    geography: "hq",
    filters: { website: "any", employeeRanges: [{ min: 51, max: 200 }] },
  });
  expect((size.body as { blockers: string[] }).blockers).toContain(
    "No company search service is enabled for these filters. Ask an admin to enable one.",
  );
  // A line that requires no website overrides the draft and shows it.
  await prisma.businessLine.update({ where: { id: TECH }, data: { websiteRule: "without" } });
  const line = await post(admin, "/api/sourcing/company-searches/preview", {
    ...v2Draft,
    filters: { website: "listed" },
  });
  expect((line.body as { blockers: string[] }).blockers.join(" ")).toContain(
    "requires searches without a website",
  );
  const ok = await post(admin, "/api/sourcing/company-searches/preview", {
    ...v2Draft,
    filters: { website: "any" },
  });
  expect((ok.body as { blockers: string[] }).blockers).toEqual([]);
  expect((ok.body as { filters: string[] }).filters.join(" ")).toContain("required by line");
  // A stale quote is refused with a fresh preview.
  const stale = await post(admin, "/api/sourcing/company-searches", {
    ...v2Draft,
    filters: { website: "any" },
    quoteFingerprint: "0".repeat(64),
    idempotencyKey: "v2-test-key-0002",
  });
  expect(stale.status).toBe(409);
  expect(started).toHaveLength(0);
});

it("company search v2 optional contact lookup adds a person phone without removing the company", async () => {
  await prisma.businessLine.update({ where: { id: TECH }, data: { websiteRule: "any" } });
  await services.sourcing.configure(
    {
      ...defaults,
      enabled: true,
      approval: "Synthetic pilot only",
      release: true,
      outreach: true,
      rateDate: "2026-12-01",
      b2bsearch: { ...defaults.b2bsearch, approved: true },
      territories: [],
    },
    { actorId: adminId },
  );
  await setRollout({ discovery: true, enrichment: false, release: false });
  const draft = { ...v2Draft, companyLimit: 2, filters: { website: "any" } };
  const preview = await post(admin, "/api/sourcing/company-searches/preview", draft);
  const pv = preview.body as { quoteFingerprint: string; blockers: string[] };
  expect(pv.blockers).toEqual([]);
  const created = await post(admin, "/api/sourcing/company-searches", {
    ...draft,
    quoteFingerprint: pv.quoteFingerprint,
    idempotencyKey: "v2-enrich-key-0001",
  });
  expect(created.status, JSON.stringify(created.body)).toBe(202);
  const c = created.body as { rootRunId: string; runs: { providerRunId: string }[] };
  dataset = [place(7), place(8, { phone: null, website: null })].map((r) => ({
    ...r,
    countryCode: "IN",
    state: "Karnataka",
    city: "Bengaluru",
  }));
  remote = {
    id: c.runs[0]?.providerRunId ?? "",
    status: "SUCCEEDED",
    datasetId: remote.datasetId,
    usageTotalUsd: 0.02,
  };
  await services.sourcing.syncRun(remote.id, new Date());

  // Lookup off by default: preview explains the block and starts nothing.
  const off = await post(admin, `/api/sourcing/runs/${c.rootRunId}/enrichment/preview`, {});
  expect(off.status, JSON.stringify(off.body)).toBe(200);
  expect((off.body as { blockers: string[] }).blockers.join(" ")).toContain(
    "Contact lookup is not enabled yet",
  );
  expect((off.body as { domains: string[] }).domains).toEqual(["cafe7.example.in"]);
  const caps = await admin.get("/api/settings/sourcing");
  expect(caps.body).toMatchObject({
    capabilities: {
      sources: { companyDirectory: "ready" },
      rollout: { discovery: true, enrichment: false, release: false },
      spending: { monthlyBudgetUsd: expect.any(Number) },
    },
  });

  await setRollout({ discovery: true, enrichment: true, release: false });
  const ready = await post(admin, `/api/sourcing/runs/${c.rootRunId}/enrichment/preview`, {});
  const rp = ready.body as {
    blockers: string[];
    domains: string[];
    maxResults: number;
    maximumMicroUsd: number;
    quoteFingerprint: string;
  };
  expect(rp.blockers).toEqual([]);
  expect(rp).toMatchObject({ domains: ["cafe7.example.in"], maxResults: 2 });
  expect(rp.maximumMicroUsd).toBeGreaterThan(0);
  const startedEnrich = await post(admin, `/api/sourcing/runs/${c.rootRunId}/enrichment`, {
    quoteFingerprint: rp.quoteFingerprint,
    idempotencyKey: "enrich-run-0001",
  });
  expect(startedEnrich.status, JSON.stringify(startedEnrich.body)).toBe(202);
  const child = (startedEnrich.body as { run: { id: string; providerRunId: string } }).run;
  expect(started[1]?.input).toMatchObject({
    companyDomains: ["cafe7.example.in"],
    phoneRequired: true,
    includeSocialLinks: false,
    maxPerCompany: 2,
    maxResults: 2,
  });
  // A second lookup for the same search is refused, not bought twice.
  const twice = await post(admin, `/api/sourcing/runs/${c.rootRunId}/enrichment`, {
    quoteFingerprint: rp.quoteFingerprint,
    idempotencyKey: "enrich-run-0002",
  });
  expect(twice.status).toBe(409);

  dataset = [
    {
      companyName: "Cafe 7",
      companyDomain: "cafe7.example.in",
      currentEmployment: true,
      fullName: "Asha Sample",
      jobTitle: "Director",
      phone: "+919845070007",
      phones: [{ number: "+919845070008" }],
    },
  ];
  remote = {
    id: child.providerRunId,
    status: "SUCCEEDED",
    datasetId: remote.datasetId,
    usageTotalUsd: 0.001,
  };
  await services.sourcing.syncRun(remote.id, new Date());
  const detail = await admin.get(`/api/sourcing/runs/${c.rootRunId}/companies`);
  const d = detail.body as {
    counts: { companies: number; withPhone: number; withNamedPhone: number };
    rows: {
      name: string;
      phones: { attribution: string; personName: string | null; personRole: string | null }[];
    }[];
  };
  expect(d.counts).toMatchObject({ companies: 1, withPhone: 1, withNamedPhone: 1 });
  const row = d.rows.find((r) => r.name === "Cafe 7");
  expect(row?.phones.map((p) => p.attribution).sort()).toEqual(["company", "person", "person"]);
  const personPhones = row?.phones.filter((p) => p.attribution === "person") ?? [];
  expect(personPhones).toHaveLength(2);
  expect(personPhones[0]).toMatchObject({ personName: "Asha Sample", personRole: "Director" });
});

it("company search v2 stages scoped directory branches, shared offices and expiry without CRM writes", async () => {
  await v2Policy();
  await setRollout({ discovery: true, release: true, enrichment: false });
  const team = await prisma.team.create({ data: { name: "Directory fixture" } });
  const draft = {
    ...v2Draft,
    teamId: team.id,
    terms: ["machinery manufacturers"],
    rawLimit: 8,
    filters: { website: "without", employeeRanges: [{ min: 51, max: 200 }] },
  };
  const factory = {
    title: "Fixture Works",
    placeId: "factory",
    categoryName: "Machinery OEM",
    city: "Bangalore",
    state: "Karnataka",
    country: "IN",
    scope: "local",
    legalId: "SYNTHETIC001",
    address: "Industrial park 1",
    size: { min: 85, max: 85 },
    website: null,
    phone: "080 4000 0001",
    observedAt: new Date().toISOString(),
  };
  const body = {
    source: "fixture",
    draft,
    rows: [
      { ...factory, observedAt: new Date(Date.parse(factory.observedAt) - 86400000).toISOString() },
      factory,
      { ...factory, placeId: "branch", address: "Industrial park 2" },
      { ...factory, placeId: "shop", categoryName: "Machinery dealer" },
      {
        ...factory,
        placeId: "other",
        title: "Fixture Other",
        legalId: "SYNTHETIC002",
        address: "Industrial park 3",
      },
      {
        ...factory,
        placeId: "missing",
        title: "Unknown",
        legalId: "SYNTHETIC003",
        website: undefined,
        phone: "080 4000 0002",
      },
    ],
  };
  const path = "/api/sourcing/company-directory";
  expect((await post(admin, path, { ...body, source: "unauthorized" })).status).toBe(409);
  expect(
    (await post(admin, path, { ...body, rows: [{ ...factory, badColumn: true }] })).status,
  ).toBe(400);
  const preview = await post(admin, path, body);
  expect(preview.status, JSON.stringify(preview.body)).toBe(200);
  expect(preview.body).toMatchObject({ excluded: 1, retention: 30 });
  expect(await prisma.sourcingCompanyResult.count()).toBe(0);
  const apply = {
    ...body,
    quoteFingerprint: (preview.body as { quoteFingerprint: string }).quoteFingerprint,
  };
  const applied = await post(admin, path, apply);
  expect(applied.status, JSON.stringify(applied.body)).toBe(200);
  const run = (applied.body as { rootRunId: string }).rootRunId;
  expect((await post(admin, path, apply)).body).toMatchObject({ duplicate: true, rootRunId: run });
  const url = "/api/sourcing/runs/" + run + "/companies";
  const result = await admin.get(url);
  expect(result.body).toMatchObject({
    counts: { physical: 6, duplicates: 2, unique: 3, needsReview: 1, excluded: 1, eligible: 0 },
  });
  const rows = (
    result.body as {
      rows: { name: string; locations: string[]; phones: { attribution: string }[] }[];
    }
  ).rows;
  expect(rows.find((x) => x.name === factory.title)?.locations).toHaveLength(2);
  const merged = await prisma.sourcingCompanyResult.findFirstOrThrow({
    where: { displayName: factory.title },
  });
  expect(+merged.expiresAt).toBe(Date.parse(factory.observedAt) + 29 * 86400000);
  expect(rows.filter((x) => x.phones[0]?.attribution === "shared")).toHaveLength(2);
  expect(await prisma.lead.count()).toBe(0);
  expect(await prisma.prospect.count()).toBe(0);
  expect(started).toHaveLength(0);
  await prisma.sourcingCompanyResult.updateMany({ data: { expiresAt: new Date(0) } });
  expect((await admin.get(url)).body).toMatchObject({ rows: [] });
  // The O3 sourcing tick no longer drives disabled company-search automation or retention.
  expect(await prisma.lead.count()).toBe(0);
  expect(await prisma.prospect.count()).toBe(0);
  expect(await prisma.sourcingRun.count()).toBe(1);
});
it("company search v2 recovers once, drops misses, keeps an office and refuses an unrelated director", async () => {
  await v2Policy();
  await services.sourcing.configure(
    {
      ...defaults,
      enabled: true,
      approval: "Offline only",
      rateDate: fixtureRights.rateDate,
      b2bsearch: { ...defaults.b2bsearch, approved: true },
    },
    { actorId: adminId },
  );
  await setRollout({ discovery: true, release: false, enrichment: true });
  const draft = { ...v2Draft, filters: { website: "any" } };
  const path = "/api/sourcing/company-searches";
  const pv = await post(admin, path + "/preview", draft);
  const start = await post(admin, path, {
    ...draft,
    quoteFingerprint: (pv.body as { quoteFingerprint: string }).quoteFingerprint,
    idempotencyKey: "recovery-fixture",
  });
  const run = (start.body as { rootRunId: string }).rootRunId;
  dataset = [place(10, { phone: null }), place(11)].map((row) => ({
    ...row,
    city: "Bengaluru",
    state: "Karnataka",
    countryCode: "IN",
  }));
  remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.01 };
  await services.sourcing.syncRun(remote.id);
  const base = "/api/sourcing/runs/" + run;
  const ids = (await prisma.sourcingCompanyResult.findMany()).map((r) => r.id);
  expect(ids).toHaveLength(2);
  const preview = await post(admin, base + "/enrichment/preview", { resultIds: ids });
  const input = {
    resultIds: ids,
    quoteFingerprint: (preview.body as { quoteFingerprint: string }).quoteFingerprint,
    idempotencyKey: "recovery-lookup",
  };
  expect((await post(admin, base + "/enrichment", input)).status).toBe(202);
  dataset = [
    {
      companyName: "Cafe 10",
      companyDomain: "unrelated.example",
      fullName: "Synthetic Director",
      jobTitle: "Director",
      mobile_number: place(12).phone,
    },
    {
      companyName: "Cafe 11",
      companyDomain: "cafe11.example.in",
      company_phone: "080 4000 0003",
      fullName: "Synthetic Director",
      jobTitle: "Director",
    },
  ];
  remote = { ...remote, status: "SUCCEEDED", usageTotalUsd: 0.0002 };
  await Promise.all([services.sourcing.syncRun(remote.id), services.sourcing.syncRun(remote.id)]);
  expect(await prisma.sourcingCompanyResult.count()).toBe(1);
  expect(await prisma.sourcingPhone.count({ where: { personId: { not: null } } })).toBe(0);
  expect(await prisma.sourcingPhone.count({ where: { attribution: "company" } })).toBe(2);
  expect(await prisma.sourcingPerson.count()).toBe(0);
  await post(admin, base + "/enrichment", input);
  expect(started).toHaveLength(2);
  expect(await prisma.sourcingPurchase.count()).toBe(2);
});

it("company search v2 serializes competing reservations and rejects a changed rate card", async () => {
  await v2Policy();
  await setRollout({ discovery: true, enrichment: false, release: false });
  apifyUsed = 4.5;
  const path = "/api/sourcing/company-searches";
  const draft = {
    ...v2Draft,
    rawLimit: 10,
    filters: { website: "without", categories: ["cafe"], minimumRating: 4 },
  };
  const summary = await post(admin, path + "/preview", draft);
  expect(summary.body).toMatchObject({
    effectiveLimit: 10,
    requestedLimit: 6,
    maximumMicroUsd: 500000,
    estimateMicroUsd: 70200,
    availableMicroUsd: 500000,
  });
  const input = {
    ...draft,
    quoteFingerprint: (summary.body as { quoteFingerprint: string }).quoteFingerprint,
  };
  await setSourcing({ pricePer1000Usd: 5 });
  expect((await post(admin, path, { ...input, idempotencyKey: "fixture-price" })).status).toBe(409);
  await setSourcing({ pricePer1000Usd: 4 });
  const attempts = await Promise.all(
    ["fixture-first", "fixture-second"].map((idempotencyKey) =>
      post(admin, path, { ...input, idempotencyKey }),
    ),
  );
  expect(attempts.map((x) => x.status).sort()).toEqual([202, 409]);
  expect(started).toHaveLength(1);
  const first = attempts.findIndex((x) => x.status === 202);
  expect(
    (
      await post(admin, path, {
        ...input,
        idempotencyKey: first ? "fixture-second" : "fixture-first",
      })
    ).status,
  ).toBe(202);
  expect(started).toHaveLength(1);
});
it("company search v2 releases one office under a race and holds DNC before assignment", async () => {
  await v2Policy();
  await setRollout({ discovery: true, release: true, enrichment: false });
  const team = await prisma.team.create({ data: { name: "Release fixture" } });
  const draft = { ...v2Draft, teamId: team.id };
  const path = "/api/sourcing/company-directory";
  const file = {
    source: "fixture",
    draft,
    rows: [
      {
        placeId: "synthetic-cafe",
        title: "Fixture Cafe",
        categoryName: "Cafe",
        city: "Bangalore",
        state: "Karnataka",
        country: "IN",
        scope: "local",
        website: null,
        phone: "080 4000 0004",
        observedAt: new Date().toISOString(),
      },
    ],
  };
  const preview = await post(admin, path, file);
  const applied = await post(admin, path, {
    ...file,
    quoteFingerprint: (preview.body as { quoteFingerprint: string }).quoteFingerprint,
  });
  const run = (applied.body as { rootRunId: string }).rootRunId;
  const base = "/api/sourcing/runs/" + run;
  const phone = await prisma.sourcingPhone.findFirstOrThrow();
  const fix = await post(admin, base + "/companies/" + phone.resultId + "/evidence", {
    target: "phone",
    targetId: phone.id,
    revision: 1,
    evidence: "Synthetic office association \u00b7 2026-12-22",
    effective: "confirmed",
  });
  expect(fix.status).toBe(200);
  const body = { items: [{ resultId: phone.resultId, revision: 2, phoneId: phone.id }] };
  const responses = await Promise.all([
    post(admin, base + "/release-companies", body),
    post(admin, base + "/release-companies", body),
  ]);
  expect(responses.map((x) => (x.body as { released: number }).released).sort()).toEqual([0, 1]);
  expect(await prisma.prospect.count()).toBe(1);
  expect((await services.sourcing.distribute(new Date(), { force: true })).assigned).toBe(0);
  await prisma.suppression.create({
    data: { e164: phone.e164, channels: ["call"], reason: "Synthetic DNC" },
  });
  await member("fixture.agent@aeternatechlabs.com", "Lead gen agent", {
    teamId: team.id,
    businessLineIds: [TECH],
  });
  expect((await services.sourcing.distribute(new Date(), { force: true })).assigned).toBe(0);
  expect((await admin.get(base + "/companies")).body).toMatchObject({ rows: [] });
});

it.each([
  [100, 85],
  [50, 6],
  [5, 1],
])(
  "phone-first import with %i listings keeps %i businesses without recovery records",
  async (count, keep) => {
    await v2Policy();
    await setRollout({ discovery: true, enrichment: true, release: false, manualAssignment: true });
    await setSourcing({ runCapUsd: 2 });
    const path = "/api/sourcing/company-searches";
    const draft = { ...v2Draft, policyVersion: 3, companyLimit: count };
    const preview = await post(admin, path + "/preview", draft);
    const plan = preview.body as {
      blockers: string[];
      quoteFingerprint: string;
      effectiveLimit: number;
    };
    expect(plan.blockers).toEqual([]);
    expect(plan.effectiveLimit).toBe(count);
    const res = await post(admin, path, {
      ...draft,
      quoteFingerprint: plan.quoteFingerprint,
      idempotencyKey: "phone-first-" + String(count),
    });
    expect(res.status).toBe(202);
    const run = (res.body as { runs: { providerRunId: string }[] }).runs[0]!;
    dataset = Array.from({ length: count }, (_, i) => ({
      ...place(i),
      countryCode: "IN",
      state: "KA",
      city: "Bangalore",
      title: i === 0 ? undefined : "Works " + String(i),
      website: i >= keep ? "https://discard.example" : count === 100 ? null : undefined,
      phone: i < keep ? place(i).phone : null,
    }));
    remote = {
      id: run.providerRunId,
      status: "SUCCEEDED",
      datasetId: remote.datasetId,
      usageTotalUsd: 0.2,
    };
    const start = Date.now();
    if (count === 50) {
      await Promise.all([
        services.sourcing.pollRuns(new Date(start + 6000)),
        services.sourcing.pollRuns(new Date(start + 6000)),
      ]);
    } else await services.sourcing.syncRun(remote.id);
    const root = (res.body as { rootRunId: string }).rootRunId;
    const view = await admin.get("/api/sourcing/runs/" + root + "/companies");
    expect(view.status).toBe(200);
    const latency = Date.now() - start + (count === 50 ? 6000 : 0);
    process.stdout.write(
      "Synthetic sync to results (" + String(count) + "): " + String(latency) + " ms\n",
    );
    expect(latency).toBeLessThan(count === 50 ? 20000 : 10000);
    if (count === 5) {
      await prisma.setting.update({
        where: { key: "sourcing.v2.rights" },
        data: { value: { ...fixtureRights, maps: false } },
      });
      const revoked = await admin.get("/api/sourcing/runs/" + root + "/companies");
      expect(revoked.body).toMatchObject({ rows: [] });
    }
    expect(await prisma.sourcingCompanyResult.count()).toBe(keep);
    expect(
      await prisma.sourcingCompanyResult.count({
        where: { matchState: count === 100 ? "match" : "review", stateCode: "KA" },
      }),
    ).toBe(keep);
    expect(await prisma.sourcingObservation.count()).toBe(keep);
    expect(await prisma.sourcingPhone.count()).toBe(keep);
    expect(await prisma.sourcingPerson.count()).toBe(0);
    expect(await prisma.sourcingPurchase.count()).toBe(0);
    expect(await prisma.prospect.count()).toBe(0);
    expect(started).toHaveLength(1);
  },
  30000,
);

it("phone-first checks one mobile under the quote then archives only untouched data", async () => {
  await v2Policy();
  await setRollout({ discovery: true, enrichment: false, release: false, manualAssignment: true });
  const path = "/api/sourcing/company-searches";
  const draft = { ...v2Draft, policyVersion: 3, verifyMobiles: true, companyLimit: 2 };
  const beforeChecks = checks;
  const preview = await post(admin, path + "/preview", draft);
  const plan = preview.body as {
    blockers: string[];
    quoteFingerprint: string;
    verification: { maximum: number };
  };
  expect(plan.blockers).toEqual([]);
  expect(plan.verification.maximum).toBe(14000);
  const res = await post(admin, path, {
    ...draft,
    quoteFingerprint: plan.quoteFingerprint,
    idempotencyKey: "phone-checks-1",
  });
  expect(res.status).toBe(202);
  const order = res.body as {
    searchId: string;
    batchId: string;
    runs: { providerRunId: string }[];
  };
  dataset = [
    place(111, { website: null }),
    place(112, { website: null, phone: "080 4000 0004" }),
  ].map((r) => ({ ...r, countryCode: "IN", state: "KA", city: "Bangalore" }));
  remote = {
    id: order.runs[0]!.providerRunId,
    status: "SUCCEEDED",
    datasetId: remote.datasetId,
    usageTotalUsd: 0.01,
  };
  await services.sourcing.syncRun(remote.id);
  expect(checks).toBe(beforeChecks);
  await services.sourcing.checkNextMobile();
  await services.sourcing.checkNextMobile();
  expect(checks).toBe(beforeChecks + 1);
  expect(
    await prisma.sourcingRun.count({ where: { stage: "verification", chargedMicroUsd: 6000 } }),
  ).toBe(1);
  const archive = "/api/sourcing/searches/" + order.searchId + "/archive";
  expect((await admin.get(archive)).body).toMatchObject({ pending: 0, removable: 2, protected: 0 });
  expect((await post(admin, archive, {})).status).toBe(200);
  expect((await post(admin, archive, {})).status).toBe(200);
  expect(await prisma.sourcingPhone.count()).toBe(0);
  expect(await prisma.sourcingRun.count()).toBe(2);
  expect(await prisma.sourcingObservation.count()).toBe(0);
});

describe("campaign history (GET /api/sourcing/runs)", () => {
  it("lists runs newest first, filters before paging and labels unknown cost as null", async () => {
    const techSearch = await search(TECH);
    const studySearch = await search(STUDY);
    const mkRun = (
      searchId: string,
      status: string,
      createdAt: string,
      extra: Record<string, unknown> = {},
    ) =>
      prisma.sourcingRun.create({
        data: {
          searchId,
          area: "Koramangala, Bengaluru, India",
          trigger: "manual",
          status,
          estimateMicroUsd: 50000,
          capMicroUsd: 100000,
          chargedMicroUsd: status === "succeeded" ? 50000 : null,
          createdAt: new Date(createdAt),
          ...extra,
        },
        select: { id: true },
      });
    const older = await mkRun(techSearch, "succeeded", "2026-12-01T10:00:00Z");
    const failed = await mkRun(techSearch, "failed", "2026-12-02T10:00:00Z");
    const otherLine = await mkRun(studySearch, "succeeded", "2026-12-03T10:00:00Z");
    type Page = {
      total: number;
      pages: number;
      runs: { id: string; searchName: string; status: string; chargedUsd: number | null }[];
    };
    const ids = (r: { body: unknown }) => (r.body as Page).runs.map((x) => x.id);

    const all = await admin.get("/api/sourcing/runs");
    expect(all.status).toBe(200);
    expect((all.body as Page).total).toBe(3);
    expect(ids(all)).toEqual([otherLine.id, failed.id, older.id]);
    expect((all.body as Page).runs[2]).toMatchObject({
      searchName: "Cafes",
      status: "succeeded",
      chargedUsd: 0.05,
    });
    // A run with no stored charge reports null, never zero.
    expect((all.body as Page).runs[1]?.chargedUsd).toBeNull();

    // Each filter runs on the server before paging.
    expect(ids(await admin.get("/api/sourcing/runs?status=failed"))).toEqual([failed.id]);
    expect(ids(await admin.get(`/api/sourcing/runs?line=${STUDY}`))).toEqual([otherLine.id]);
    expect(
      ids(await admin.get("/api/sourcing/runs?from=2026-12-02T00:00:00Z&to=2026-12-02T23:59:59Z")),
    ).toEqual([failed.id]);
    expect(ids(await admin.get("/api/sourcing/runs?search=cafe"))).toHaveLength(3);
    expect(ids(await admin.get("/api/sourcing/runs?search=nomatch"))).toEqual([]);

    // One row per page keeps the newest-first order; the total counts every match.
    const p1 = await admin.get("/api/sourcing/runs?pageSize=1&page=1");
    expect(ids(p1)).toEqual([otherLine.id]);
    expect(p1.body).toMatchObject({ total: 3, pages: 3, page: 1, pageSize: 1 });
    expect(ids(await admin.get("/api/sourcing/runs?pageSize=1&page=2"))).toEqual([failed.id]);
    expect(ids(await admin.get("/api/sourcing/runs?pageSize=1&page=3"))).toEqual([older.id]);

    // An agent without the manage permission is refused.
    const a = await member("history.agent@aeternatechlabs.com", "Lead gen agent");
    expect((await a.agent.get("/api/sourcing/runs")).status).toBe(403);
  }, 30000);
});
