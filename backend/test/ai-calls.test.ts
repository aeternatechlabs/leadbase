import { createHmac, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../src/http/app.js";
import type { Integrations } from "../src/integrations/index.js";
import { createMemoryStore } from "../src/integrations/r2.js";
import type {
  SarvamAttempt,
  SarvamClient,
  SarvamCohortUser,
  SarvamSchedule,
} from "../src/integrations/sarvam.js";
import { createInlineQueue } from "../src/lib/queue.js";
import { createAuth } from "../src/modules/auth/auth.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { createServices, jobHandlers } from "../src/services.js";
import { SARVAM_SIGNATURE_HEADER, SARVAM_TIMESTAMP_HEADER } from "../src/webhooks/sarvam.js";
import { APP, csrfToken, post, signInWithMicrosoft, type Agent } from "./auth-flow.js";
import { memoryMailer, resetDatabase, silentLogger, testEnv, testPrisma } from "./helpers.js";
import { startMockIdp, type MockIdp } from "./mock-idp.js";

// AI call integration tests (MASTER-PLAN Â§16 scope): call-list validation, consent and
// suppression checks, hook verification, duplicate events, outcome mapping, attempt limits,
// hours and the budget cap. Sarvam is a fake; nothing leaves the machine.

const TOKEN = "test-sarvam-webhook-token-0123456789abcdef";
const SECRET = "whsec_test_sarvam_signing_secret_0123";
const env = testEnv({ SARVAM_WEBHOOK_TOKEN: TOKEN, SARVAM_WEBHOOK_SECRET: SECRET });
const prisma = testPrisma();
const mailer = memoryMailer();
const auth = createAuth({ env, prisma, logger: silentLogger, mailer });

const TESTER = "+919676223939";
const CUSTOMER = "+919845012345";
/** Monday 30 Nov 2026, 11:00 IST: inside every hours window. */
const MONDAY_11 = new Date("2026-11-30T05:30:00Z");
/** Sunday 29 Nov 2026, 11:00 IST: outbound calls are Mondayâ€“Saturday. */
const SUNDAY_11 = new Date("2026-11-29T05:30:00Z");
const DAY = 24 * 60 * 60 * 1000;

type Cohort = { campaignId: string; name: string; users: SarvamCohortUser[] };
const created: {
  name: string;
  schedule: SarvamSchedule;
  metadata: Record<string, string>;
  caller?: { number: string; connectionId: string };
  agent?: { appId?: string; appVersion?: number };
}[] = [];
const cohorts: Cohort[] = [];
let rejectedRows: { memberId: string; reason: string }[] = [];
let recordingBytes: Buffer | null = Buffer.from("RIFF-wav-bytes");
/** The campaign status the fake Sarvam reports. */
let remoteStatus = "active";
const cancelled: string[] = [];
const fakeSarvam: SarvamClient = {
  appId: "agent-test",
  appVersion: 1,
  agentNumber: "+918000000000",
  connectionId: "test-connection",
  cohortResult: () => Promise.resolve({ status: "completed", rejected: rejectedRows }),
  createCampaign(input) {
    created.push({
      name: input.name,
      schedule: input.schedule,
      metadata: input.metadata,
      caller: input.caller,
      agent: input.agent,
    });
    return Promise.resolve({ campaignId: `sv-${String(created.length)}`, status: "scheduled" });
  },
  streamCohort(campaignId, name, users) {
    cohorts.push({ campaignId, name, users });
    return Promise.resolve({ cohortId: `coh-${String(cohorts.length)}`, status: "processing" });
  },
  cancelCampaign(campaignId) {
    cancelled.push(campaignId);
    return Promise.resolve();
  },
  getCampaignStatus: () => Promise.resolve(remoteStatus),
  getRecording: () => Promise.resolve(recordingBytes),
  getTranscript: () =>
    Promise.resolve([
      { turn_id: 1, role: "assistant", content: "Hello Arun", language_name: "English" },
      { turn_id: 2, role: "user", content: "Hi", language_name: "English" },
    ]),
  health: () => Promise.resolve({ campaigns: 0 }),
};

const store = createMemoryStore("leadbase-files");
const integrations: Integrations = {
  meta: null,
  ai: null,
  sarvam: fakeSarvam,
  vobiz: null,
  tts: null,
  apify: null,
  store,
  configured: { meta: false, gemini: false, sarvam: true, r2: true, vobiz: false },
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
const meta = { actorId: null };

let idp: MockIdp;
let admin: Agent;

/** A contact who chose "Phone call" on the website: call + ai_call consents on the enquiry basis. */
async function enquirer(
  name: string,
  e164: string,
  over: { expiresAt?: Date; source?: string } = {},
) {
  const contact = await prisma.contact.create({
    data: {
      name,
      source: over.source ?? "website",
      phones: { create: { e164, primary: true } },
      leads: { create: { source: over.source ?? "website", serviceInterest: ["crm-solutions"] } },
    },
    include: { leads: true },
  });
  for (const channel of ["call", "ai_call", "whatsapp"]) {
    await prisma.consent.create({
      data: {
        contactId: contact.id,
        leadId: contact.leads[0]?.id ?? null,
        channel,
        purpose: "enquiry",
        basis: "enquiry",
        basisStartedAt: new Date(MONDAY_11.getTime() - DAY),
        expiresAt: over.expiresAt ?? new Date(MONDAY_11.getTime() + 6 * DAY),
        wordingVersion: "test",
        wordingText: "test wording",
        source: "website-form",
        grantedAt: new Date(MONDAY_11.getTime() - DAY),
      },
    });
  }
  return { contactId: contact.id, leadId: contact.leads[0]?.id ?? "" };
}

async function setCompliance(over: { aiCallsToCustomers?: boolean; testNumbers?: string[] }) {
  const value = {
    ordinaryUntil140: true,
    enquiryDays: 7,
    applicationDays: 90,
    stageBasis: { application: ["proposal_sent"], relationship: ["won"] },
    aiCallsToCustomers: over.aiCallsToCustomers ?? false,
    teamCallsToCustomers: false,
    testNumbers: over.testNumbers ?? [TESTER],
  };
  await prisma.setting.upsert({
    where: { key: "compliance" },
    create: { key: "compliance", value },
    update: { value },
  });
}

const csv = (...rows: string[]) => ["name,phone,language", ...rows].join("\n");

async function prepare(content: string, now = MONDAY_11) {
  return services.aiCalls.prepare(
    { source: "upload", name: "Test", fileName: "list.csv", content },
    meta,
    now,
  );
}

/** Sarvam's result for one attempt, as the campaign webhook posts it. */
function attempt(memberId: string, over: Partial<SarvamAttempt> = {}): SarvamAttempt {
  return {
    app_id: "agent-test",
    app_version: 1,
    attempt_id: randomUUID(),
    campaign_id: "sv-1",
    cohort_id: "coh-1",
    completion_status: "completed",
    connectivity_status: "connected",
    next_action_status: null,
    failure_reason: null,
    user_identifier: memberId,
    user_phone_number: TESTER,
    agent_phone_number: "+918000000000",
    duration: 95,
    interaction_id: `20261130/${randomUUID()}`,
    retry_attempt: 0,
    executed_at: SUNDAY_11.toISOString(),
    start_datetime: SUNDAY_11.toISOString(),
    end_datetime: new Date(SUNDAY_11.getTime() + 95_000).toISOString(),
    initial_agent_variables: { member_id: memberId },
    final_agent_variables: null,
    output_agent_variables: {
      outcome: "booked",
      summary: "Wants a CRM for a 12-person sales team.",
      preferred_time: "Tuesday 4 pm",
      timeline: "Within two months",
      language: "English",
    },
    interaction_transcript: [
      { role: "agent", en_text: "Hello, this is the automated assistant." },
      { role: "user", en_text: "Tuesday at 4 works." },
    ],
    metadata: { campaignId: "x" },
    ...over,
  };
}

/** Posts an attempt the way Sarvam does: raw body, HMAC of "<ts>.<body>", token in the path. */
async function deliver(
  body: SarvamAttempt,
  opts: { secret?: string; ts?: number; token?: string } = {},
) {
  const raw = JSON.stringify(body);
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const sig = `sha256=${createHmac("sha256", opts.secret ?? SECRET)
    .update(`${ts}.${raw}`)
    .digest("hex")}`;
  const res = await request(app)
    .post(`/webhooks/sarvam/${opts.token ?? TOKEN}/on-end`)
    .set("content-type", "application/json")
    .set(SARVAM_SIGNATURE_HEADER, sig)
    .set(SARVAM_TIMESTAMP_HEADER, ts)
    .send(raw);
  await queue.drain();
  return res;
}

/** A launched test campaign with one accepted row for the tester. */
async function launchedTesterCampaign() {
  await enquirer("Arun S", TESTER);
  const c = await prepare(csv(`Arun,${TESTER},English`), SUNDAY_11);
  await services.aiCalls.launch(c.id, meta, SUNDAY_11);
  const member = await prisma.campaignMember.findFirstOrThrow({ where: { campaignId: c.id } });
  return { campaignId: c.id, member };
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
  created.length = 0;
  cohorts.length = 0;
  store.objects.clear();
  recordingBytes = Buffer.from("RIFF-wav-bytes");
  remoteStatus = "active";
  rejectedRows = [];
  cancelled.length = 0;
  await setCompliance({});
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

describe("call-list validation (Â§11.3 step 2)", () => {
  it("shows every rejected row with its reason, and accepts the listed test number", async () => {
    await enquirer("Arun S", TESTER);
    await enquirer("Customer One", CUSTOMER);
    await enquirer("Expired", "+919845000001", { expiresAt: new Date(MONDAY_11.getTime() - 1) });
    await enquirer("Scraped", "+919845000002", { source: "apify" });
    const stopped = await enquirer("Stopped", "+919845000003");
    await services.consent.stopAll(stopped.contactId, "test", meta);

    const c = await prepare(
      csv(
        `Arun,${TESTER},English`,
        "Bad,12345,English",
        `Again,${TESTER},English`,
        `Customer,${CUSTOMER},Hindi`,
        "Expired,+919845000001,",
        "Scraped,+919845000002,",
        "Stopped,+919845000003,",
        "Stranger,+919845000004,",
      ),
    );
    const reasons = Object.fromEntries(c.members.map((m) => [m.rowNumber, m.rejectionReason]));
    expect(reasons).toEqual({
      1: null,
      2: "invalid_number",
      3: "duplicate",
      4: "real_customers_disabled",
      5: "no_consent",
      6: "prospect",
      7: "suppressed",
      8: "no_consent",
    });
    expect(c.callList).toMatchObject({ rowCount: 8, acceptedCount: 1, rejectedCount: 7 });
    expect(c.testOnly).toBe(true);
  });

  it("reads an XLSX upload the same way", async () => {
    await enquirer("Arun S", TESTER);
    // A minimal workbook: one sheet, header row plus the tester.
    const { default: writeXlsx } = await import("./xlsx-fixture.js");
    const content = (
      await writeXlsx([
        ["name", "phone"],
        ["Arun", TESTER],
      ])
    ).toString("base64");
    const c = await services.aiCalls.prepare(
      { source: "upload", name: "X", fileName: "list.xlsx", content },
      meta,
      MONDAY_11,
    );
    expect(c.members.map((m) => [m.e164, m.status])).toEqual([[TESTER, "accepted"]]);
  });

  it("holds real customers to the outbound hours; test numbers are exempt (Â§3.1)", async () => {
    await setCompliance({ aiCallsToCustomers: true });
    await enquirer("Arun S", TESTER);
    await enquirer("Customer One", CUSTOMER);
    const sunday = await prepare(csv(`Arun,${TESTER},`, `Customer,${CUSTOMER},`), SUNDAY_11);
    expect(sunday.members.map((m) => m.rejectionReason)).toEqual([null, null]);
    await services.aiCalls.launch(sunday.id, meta, SUNDAY_11);
    const launched = await services.aiCalls.get(sunday.id);
    expect(launched.members.map((m) => m.rejectionReason)).toEqual([null, "outside_hours"]);
    const monday = await prepare(csv(`Customer,${CUSTOMER},`), MONDAY_11);
    expect(monday.members[0]?.status).toBe("accepted");
    expect(monday.testOnly).toBe(false);
  });

  it("adds leads selected from a view, and only leads the caller can see", async () => {
    const lead = await enquirer("Arun S", TESTER);
    const res = await post(admin, "/api/ai-calls/campaigns", {
      source: "view",
      name: "From view",
      leadIds: [lead.leadId],
    });
    expect(res.status).toBe(201);
    const missing = await post(admin, "/api/ai-calls/campaigns", {
      source: "view",
      name: "From view",
      leadIds: ["does-not-exist"],
    });
    expect(missing.status).toBe(404);
  });
});

describe("launch (Â§11.3 step 3)", () => {
  it("sends accepted rows with the agent's input variables, and test-only calls at any hour", async () => {
    const { member } = await launchedTesterCampaign();
    expect(created[0]?.schedule.allowed_days).toHaveLength(7);
    const user = cohorts[0]?.users[0];
    expect(user).toEqual({
      user_phone_number: TESTER,
      user_identifier: member.id,
      app_variables: {
        member_id: member.id,
        lead_id: member.leadId,
        name: "Arun",
        service_interest: "CRM Solutions",
        language: "English",
        whatsapp_consent: "yes",
        transfer_allowed: "no",
      },
      app_overrides: { initial_language_name: "English" },
    });
    expect(member).toMatchObject({ status: "queued", attempts: 1 });
  });

  it("re-checks rows at launch: a number suppressed after preparing is not called", async () => {
    const { contactId } = await enquirer("Arun S", TESTER);
    const c = await prepare(csv(`Arun,${TESTER},`), SUNDAY_11);
    await services.consent.stopAll(contactId, "test", meta);
    await expect(services.aiCalls.launch(c.id, meta, SUNDAY_11)).rejects.toThrow(/No rows/);
    expect(cohorts).toHaveLength(0);
    const m = await prisma.campaignMember.findFirstOrThrow({ where: { campaignId: c.id } });
    expect(m.rejectionReason).toBe("suppressed");
  });

  it("stops at 100% of the daily Sarvam cap (Â§4.1)", async () => {
    await enquirer("Arun S", TESTER);
    const c = await prepare(csv(`Arun,${TESTER},`), SUNDAY_11);
    await services.settings.setBudgets(
      { ...(await services.settings.budgets()), sarvamInrPerDay: 500 },
      meta,
    );
    await services.budget.record("sarvam", 500_000_000, SUNDAY_11);
    await expect(services.aiCalls.launch(c.id, meta, SUNDAY_11)).rejects.toThrow(/budget/i);
    expect(created).toHaveLength(0);
    // The campaign stays a draft, so it can be launched once the cap allows.
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("draft");
    const admins = await prisma.notification.findMany({ where: { kind: "budget_alert" } });
    expect(admins.length).toBeGreaterThan(0);
  });

  it("refuses a launch that could pass the remaining cap", async () => {
    await enquirer("Arun S", TESTER);
    const c = await prepare(csv(`Arun,${TESTER},`), SUNDAY_11);
    await services.settings.setBudgets(
      { ...(await services.settings.budgets()), sarvamInrPerDay: 500 },
      meta,
    );
    await services.budget.record("sarvam", 490_000_000, SUNDAY_11);
    await expect(services.aiCalls.launch(c.id, meta, SUNDAY_11)).rejects.toThrow(/could cost/);
  });
});

describe("cancelling (Â§11.3)", () => {
  it("cancels at Sarvam and closes every open row, so no retry is placed", async () => {
    const { campaignId, member } = await launchedTesterCampaign();
    await services.aiCalls.cancel(campaignId, meta);
    expect(cancelled).toEqual(["sv-1"]);
    const c = await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } });
    expect(c.status).toBe("cancelled");
    const m = await prisma.campaignMember.findUniqueOrThrow({ where: { id: member.id } });
    expect(m).toMatchObject({ status: "not_dialled", nextAttemptAt: null });
  });

  it("closes a campaign already cancelled in Sarvam's dashboard without asking Sarvam again", async () => {
    const { campaignId } = await launchedTesterCampaign();
    remoteStatus = "cancelled";
    await services.aiCalls.cancel(campaignId, meta);
    expect(cancelled).toEqual([]);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).status).toBe(
      "cancelled",
    );
  });

  it("does not place a due retry when Sarvam has finished the campaign", async () => {
    const { campaignId, member } = await launchedTesterCampaign();
    await deliver(
      attempt(member.id, {
        connectivity_status: "no_answer",
        duration: null,
        interaction_id: null,
        output_agent_variables: null,
        interaction_transcript: null,
      }),
    );
    remoteStatus = "cancelled";
    const waiting = await prisma.campaignMember.findUniqueOrThrow({ where: { id: member.id } });
    await services.aiCalls.sweepRetries(
      new Date((waiting.nextAttemptAt ?? new Date()).getTime() + 1),
    );
    expect(cohorts).toHaveLength(1);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).status).toBe(
      "cancelled",
    );
    const m = await prisma.campaignMember.findUniqueOrThrow({ where: { id: member.id } });
    expect(m).toMatchObject({ status: "not_dialled", nextAttemptAt: null });
  });
});

describe("Sarvam hooks (Â§4.3)", () => {
  it("on-start needs the path token and a known member, and returns the call's context", async () => {
    const { member } = await launchedTesterCampaign();
    // The hook checks consent against the real clock, not the test's fixed dates.
    await prisma.consent.updateMany({ data: { expiresAt: new Date(Date.now() + 6 * DAY) } });
    const wrong = await request(app)
      .post("/webhooks/sarvam/not-the-token/on-start")
      .send({ member_id: member.id });
    expect(wrong.status).toBe(404);
    const unknown = await request(app)
      .post(`/webhooks/sarvam/${TOKEN}/on-start`)
      .send({ member_id: "nobody" });
    expect(unknown.status).toBe(404);
    const ok = await request(app)
      .post(`/webhooks/sarvam/${TOKEN}/on-start`)
      .send({ member_id: member.id, lead_id: member.leadId });
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ name: "Arun", whatsapp_consent: "yes", transfer_allowed: "no" });
  });

  it("on-end rejects a wrong token, a bad signature and a stale timestamp, storing nothing", async () => {
    const { member } = await launchedTesterCampaign();
    const body = attempt(member.id);
    expect((await deliver(body, { token: "wrong-token-0000000000000000000000" })).status).toBe(404);
    expect((await deliver(body, { secret: "whsec_wrong_secret_000000000" })).status).toBe(401);
    expect((await deliver(body, { ts: Math.floor(Date.now() / 1000) - 600 })).status).toBe(401);
    expect(await prisma.webhookEvent.count()).toBe(0);
    expect(await prisma.call.count()).toBe(0);
  });

  it("processes a retried delivery once", async () => {
    const { member } = await launchedTesterCampaign();
    const body = attempt(member.id);
    expect((await deliver(body)).body).toEqual({ status: "accepted" });
    expect((await deliver(body)).body).toEqual({ status: "duplicate" });
    expect(await prisma.call.count()).toBe(1);
    expect(await prisma.task.count()).toBe(1);
  });
});

describe("outcome mapping (Â§11.3 steps 6â€“7)", () => {
  it("a discovery-call request puts the summary on the lead and a confirm task with the owner", async () => {
    const { member } = await launchedTesterCampaign();
    await deliver(attempt(member.id));
    const call = await prisma.call.findFirstOrThrow({ include: { transcript: true } });
    expect(call).toMatchObject({
      status: "connected",
      outcome: "booked",
      preferredTime: "Tuesday 4 pm",
      leadId: member.leadId,
      recordingDecision: "record",
    });
    expect(call.transcript?.text).toContain("Tuesday at 4 works.");
    const task = await prisma.task.findFirstOrThrow();
    expect(task).toMatchObject({ type: "meeting", leadId: member.leadId });
    expect(task.title).toContain("Confirm discovery call");
    const note = await prisma.note.findFirstOrThrow();
    expect(note.body).toContain("Wants a CRM");
    // Staff confirm the time (Â§11.6), so the lead is not moved to "Discovery booked".
    const lead = await prisma.lead.findUniqueOrThrow({ where: { id: member.leadId ?? "" } });
    expect(lead.stage).toBe("contacted");
    // A 95-second call: 2 minutes and 4 pulses.
    const ledger = await prisma.budgetLedger.findFirstOrThrow({ where: { provider: "sarvam" } });
    expect(Number(ledger.amount)).toBe(2 * 3_500_000 + 4 * 200_000);
  });

  it("'stop calling' suppresses the number on every channel (Â§3.2)", async () => {
    const { member } = await launchedTesterCampaign();
    await deliver(
      attempt(member.id, {
        output_agent_variables: { outcome: "not_interested", summary: "Not interested." },
        interaction_transcript: [{ role: "user", en_text: "Please stop calling me." }],
      }),
    );
    const call = await prisma.call.findFirstOrThrow();
    expect(call.outcome).toBe("opted_out");
    const s = await prisma.suppression.findFirstOrThrow({ where: { e164: TESTER } });
    expect(s.channels.sort()).toEqual(["ai_call", "call", "email", "whatsapp"]);
    expect(await prisma.consent.count({ where: { withdrawnAt: null } })).toBe(0);
    // Not even a listed test number is called again.
    const again = await prepare(csv(`Arun,${TESTER},`), new Date(SUNDAY_11.getTime() + 2 * DAY));
    expect(again.members[0]?.rejectionReason).toBe("suppressed");
  });

  it("retries an unanswered call once, 24 hours later, and never a third time (Â§3.1)", async () => {
    const { campaignId, member } = await launchedTesterCampaign();
    await deliver(
      attempt(member.id, {
        connectivity_status: "no_answer",
        duration: null,
        interaction_id: null,
        output_agent_variables: null,
        interaction_transcript: null,
      }),
    );
    const waiting = await prisma.campaignMember.findUniqueOrThrow({ where: { id: member.id } });
    expect(waiting.status).toBe("retry_wait");
    const lastAttempt = waiting.lastAttemptAt ?? new Date();
    const ledger = await prisma.budgetLedger.findFirstOrThrow({ where: { provider: "sarvam" } });
    expect(ledger).toMatchObject({ amount: 0n, heldAmount: 0n });

    // The gap runs from the first dial: 23 hours later nothing is dialled.
    expect(waiting.nextAttemptAt).toEqual(new Date(lastAttempt.getTime() + DAY));
    await services.aiCalls.sweepRetries(new Date(lastAttempt.getTime() + 23 * 60 * 60 * 1000));
    expect(cohorts).toHaveLength(1);
    // 24 hours after the first dial the second attempt goes out.
    const at = new Date(lastAttempt.getTime() + DAY);
    await services.aiCalls.sweepRetries(at);
    expect(cohorts).toHaveLength(2);
    expect(cohorts[1]?.users[0]?.user_identifier).toBe(member.id);
    const second = await prisma.campaignMember.findUniqueOrThrow({ where: { id: member.id } });
    expect(second).toMatchObject({ status: "queued", attempts: 2 });

    // The second attempt also goes unanswered: no third attempt, and the campaign ends.
    await deliver(
      attempt(member.id, {
        connectivity_status: "no_answer",
        duration: null,
        interaction_id: null,
        output_agent_variables: null,
        interaction_transcript: null,
      }),
    );
    const done = await prisma.campaignMember.findUniqueOrThrow({ where: { id: member.id } });
    expect(done).toMatchObject({ status: "failed", nextAttemptAt: null });
    await services.aiCalls.sweepRetries(new Date(at.getTime() + 2 * DAY));
    expect(cohorts).toHaveLength(2);
    expect((await prisma.campaign.findUniqueOrThrow({ where: { id: campaignId } })).status).toBe(
      "ended",
    );
  });
});

describe("recordings and transcripts (Â§11.3 steps 7â€“8)", () => {
  it("copies the recording and transcript to file storage, and playback is audited", async () => {
    const { member } = await launchedTesterCampaign();
    await deliver(attempt(member.id));
    const call = await prisma.call.findFirstOrThrow();
    await services.aiCalls.fetchMedia(call.id);
    const done = await prisma.call.findUniqueOrThrow({
      where: { id: call.id },
      include: { recordings: { include: { file: true } }, transcript: true },
    });
    expect(done.mediaStatus).toBe("done");
    expect(done.recordings[0]?.file?.key).toMatch(/^recordings\/ai\//);
    expect(store.objects.has(done.recordings[0]?.file?.key ?? "")).toBe(true);
    expect(done.transcript?.source).toBe("analytics");

    const play = await admin.get(`/api/calls/${call.id}/recording`);
    expect(play.status).toBe(200);
    expect(play.headers["content-type"]).toBe("audio/wav");
    expect(await prisma.auditLog.count({ where: { action: "recording.played" } })).toBe(1);
  });

  it("with 'Store AI call recordings' off, keeps the transcript and outcome but no recording", async () => {
    await services.settings.setAiCalls(
      {
        storeRecordings: false,
        transferNumber: null,
        maxAttempts: 2,
        hoursBetweenAttempts: 24,
        retentionDays: 90,
      },
      meta,
    );
    const { member } = await launchedTesterCampaign();
    await deliver(attempt(member.id));
    const call = await prisma.call.findFirstOrThrow();
    expect(call.recordingDecision).toBe("skip");
    await services.aiCalls.fetchMedia(call.id);
    expect(await prisma.callRecording.count()).toBe(0);
    expect(await prisma.callTranscript.count()).toBe(1);
    expect((await admin.get(`/api/calls/${call.id}/recording`)).status).toBe(404);
    const list = await admin.get(`/api/calls?leadId=${member.leadId ?? ""}`);
    expect(list.body.calls[0]).toMatchObject({ outcome: "booked", hasRecording: false });
  });

  it("retries a recording that is not ready yet", async () => {
    const { member } = await launchedTesterCampaign();
    await deliver(attempt(member.id));
    const call = await prisma.call.findFirstOrThrow();
    recordingBytes = null;
    await services.aiCalls.fetchMedia(call.id);
    expect((await prisma.call.findUniqueOrThrow({ where: { id: call.id } })).mediaStatus).toBe(
      "pending",
    );
    recordingBytes = Buffer.from("RIFF");
    await services.aiCalls.fetchMedia(call.id);
    expect((await prisma.call.findUniqueOrThrow({ where: { id: call.id } })).mediaStatus).toBe(
      "done",
    );
  });
});

async function aiProgramme() {
  await prisma.setting.create({
    data: {
      key: "numbers",
      value: { sarvam140: "+911401234567", sarvam140ConnectionId: "test-promotional" },
    },
  });
  const line = await prisma.businessLine.findUniqueOrThrow({ where: { id: "bl_tech_services" } });
  const programme = await services.aiCalls.saveProgramme(
    null,
    {
      name: "AI programme fixture",
      lineId: line.id,
      states: [],
      industryIds: [],
      website: "any",
      dailyNew: 5,
      startingLanguage: "ta",
      allowedLanguages: ["ta", "en"],
      appId: "cold-agent-test",
      appVersion: 3,
      active: true,
    },
    meta,
  );
  const owner = await prisma.user.findFirstOrThrow({ where: { onDuty: true } });
  await prisma.salesRoutingRule.upsert({
    where: { businessLineId: line.id },
    create: { businessLineId: line.id, mode: "one_person", userIds: [owner.id] },
    update: { mode: "one_person", userIds: [owner.id] },
  });
  const prospect = await prisma.prospect.create({
    data: { businessLineId: line.id, operation: "ai", name: "Programme prospect", e164: TESTER },
  });
  return { programme, prospect, owner };
}

describe("O6 programme calling and accounting", () => {
  it("defaults the Sarvam fallback off, audits admin changes, and preserves it for older clients", async () => {
    const save = async (fallback: boolean | undefined) => {
      const token = await csrfToken(admin);
      return admin
        .put("/api/settings/compliance")
        .set("origin", APP)
        .set("x-csrf-token", token)
        .send({ ...(await services.settings.compliance()), sarvamOrdinaryUntil140: fallback });
    };

    const initial = await admin.get("/api/settings/compliance");
    expect(initial.status).toBe(200);
    expect(initial.body.compliance).toMatchObject({
      ordinaryUntil140: true,
      sarvamOrdinaryUntil140: false,
    });
    const enabled = await save(true);
    expect(enabled.status).toBe(200);
    expect(
      await prisma.auditLog.findFirst({ where: { action: "settings.updated" } }),
    ).toMatchObject({
      actorId: expect.any(String),
      entityId: "compliance",
      before: { sarvamOrdinaryUntil140: false },
      after: { sarvamOrdinaryUntil140: true },
    });
    expect((await save(undefined)).status).toBe(200);
    expect((await services.settings.compliance()).sarvamOrdinaryUntil140).toBe(true);

    const role = await prisma.role.create({
      data: {
        name: "Compliance delegate",
        permissions: { create: { permission: "compliance.manage", scope: "all" } },
      },
    });
    await prisma.user.update({
      where: { email: "arun.s@aeternatechlabs.com" },
      data: { roleId: role.id },
    });
    expect((await admin.get("/api/settings/compliance")).status).toBe(200);
    const denied = await save(false);
    expect(denied.status).toBe(403);
    expect(denied.body.error).toMatchObject({
      code: "forbidden",
      message: "Only an admin can change Allow ordinary number for Sarvam cold AI calls.",
    });
    expect((await services.settings.compliance()).sarvamOrdinaryUntil140).toBe(true);
  });

  it.each([false, true])(
    "uses the expected Sarvam caller with a 140 route present: %s",
    async (has140) => {
      const { programme } = await aiProgramme();
      if (!has140) await prisma.setting.delete({ where: { key: "numbers" } });
      await setCompliance({ aiCallsToCustomers: true, testNumbers: [] });
      const compliance = await services.settings.compliance();
      await services.settings.setCompliance(
        { ...compliance, sarvamOrdinaryUntil140: true },
        meta,
        true,
      );

      await services.aiCalls.prepareProgrammes(MONDAY_11);
      await services.aiCalls.sweepLaunches(MONDAY_11);
      const campaign = await prisma.campaign.findFirstOrThrow({
        where: { programmeId: programme.id },
      });
      const caller = has140
        ? { number: "+911401234567", connectionId: "test-promotional" }
        : { number: fakeSarvam.agentNumber, connectionId: fakeSarvam.connectionId };
      expect(created[0]?.caller).toEqual(caller);
      expect(campaign).toMatchObject({
        callerId: caller.number,
        numberSeries: has140 ? "140" : "ordinary",
        purpose: "promotional",
        status: "running",
      });
      expect(cohorts).toHaveLength(1);

      await services.settings.setCompliance(
        { ...compliance, sarvamOrdinaryUntil140: false },
        meta,
        true,
      );
      await services.aiCalls.sweepRetries(MONDAY_11);
      expect(cancelled).toEqual(has140 ? [] : [campaign.providerCampaignId]);
      expect(
        await prisma.campaignMember.findFirst({ where: { campaignId: campaign.id } }),
      ).toMatchObject({
        status: has140 ? "queued" : "not_dialled",
      });
    },
  );

  it("applies the existing ordinary promotional cap to Sarvam fallback calls", async () => {
    const { programme } = await aiProgramme();
    await services.settings.setCompliance(
      { ...(await services.settings.compliance()), sarvamOrdinaryUntil140: true },
      meta,
      true,
    );
    await services.settings.setNumbers(
      {
        sarvam140: null,
        sarvam140ConnectionId: null,
        vobiz140: null,
        plivo140: null,
        caps: { vobiz: 200, plivo: 200, sarvam: 0 },
      },
      meta,
    );

    await services.aiCalls.prepareProgrammes(MONDAY_11);
    await services.aiCalls.sweepLaunches(MONDAY_11);
    expect(cohorts).toHaveLength(0);
    expect(
      await prisma.campaignMember.findFirst({ where: { campaign: { programmeId: programme.id } } }),
    ).toMatchObject({
      status: "rejected",
      rejectionReason: "promotional_cap",
    });
  });

  it("waits for a designated promotional route and can prepare after late stock arrives", async () => {
    const { programme, prospect } = await aiProgramme();
    await prisma.setting.delete({ where: { key: "numbers" } });
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    expect(await prisma.campaign.count({ where: { programmeId: programme.id } })).toBe(0);
    await prisma.setting.create({
      data: {
        key: "numbers",
        value: { sarvam140: "+911401234567", sarvam140ConnectionId: "test-promotional" },
      },
    });
    await prisma.prospect.update({ where: { id: prospect.id }, data: { status: "closed" } });
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    expect(await prisma.campaign.count({ where: { programmeId: programme.id } })).toBe(0);
    await prisma.prospect.update({ where: { id: prospect.id }, data: { status: "pool" } });
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    expect(await prisma.campaign.count({ where: { programmeId: programme.id } })).toBe(1);
  });
  it("records the requested callback basis for the follow-up salesperson", async () => {
    const { prospect } = await aiProgramme();
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    await services.aiCalls.sweepLaunches(MONDAY_11);
    const member = await prisma.campaignMember.findFirstOrThrow({
      where: { prospectId: prospect.id },
    });
    const at = MONDAY_11.toISOString();
    await deliver(
      attempt(member.id, {
        executed_at: at,
        start_datetime: at,
        end_datetime: at,
        interaction_transcript: [
          { role: "agent", en_text: "Would you like our team to call you back?" },
          { role: "user", en_text: "Yes, tomorrow please." },
        ],
        output_agent_variables: {
          outcome: "callback",
          summary: "Asked for a callback",
          customer_evidence: "Yes, tomorrow please.",
        },
      }),
    );
    const lead = await prisma.lead.findFirstOrThrow({ where: { source: "ai_call" } });
    expect(await prisma.consent.findFirst({ where: { leadId: lead.id } })).toMatchObject({
      basis: "enquiry",
      channel: "call",
      source: "ai_call_callback",
    });
    expect(await prisma.task.findFirst({ where: { leadId: lead.id } })).toMatchObject({
      type: "callback",
      assigneeId: lead.ownerId,
    });
  });

  it("logs a false callback as incomplete without a lead, task or consent", async () => {
    const { prospect } = await aiProgramme();
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    await services.aiCalls.sweepLaunches(MONDAY_11);
    const member = await prisma.campaignMember.findFirstOrThrow({
      where: { prospectId: prospect.id },
    });
    await deliver(
      attempt(member.id, {
        interaction_transcript: [
          { role: "agent", en_text: "You asked us to call you back. Is now a good time?" },
          { role: "user", en_text: "Yes, I can speak now." },
        ],
        output_agent_variables: { outcome: "callback", customer_evidence: "Yes, I can speak now." },
      }),
    );
    const call = await prisma.call.findFirstOrThrow({ where: { memberId: member.id } });
    expect(call).toMatchObject({ status: "connected", outcome: "incomplete", leadId: null });
    expect(await prisma.consent.count({ where: { source: "ai_call_callback" } })).toBe(0);
    expect(await prisma.task.count({ where: { type: "callback" } })).toBe(0);
  });

  it("does not prepare campaigns for a legacy programme using the service agent", async () => {
    const { programme } = await aiProgramme();
    await prisma.aiProgramme.update({
      where: { id: programme.id },
      data: { appId: null, appVersion: null },
    });
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    expect(await prisma.campaign.count({ where: { programmeId: programme.id } })).toBe(0);
    expect(created).toHaveLength(0);
  });

  it("cancels provider work and releases queued holds when its programme is switched off", async () => {
    const { programme } = await aiProgramme();
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    await services.aiCalls.sweepLaunches(MONDAY_11);
    const campaign = await prisma.campaign.findFirstOrThrow({
      where: { programmeId: programme.id },
    });
    const member = await prisma.campaignMember.findFirstOrThrow({
      where: { campaignId: campaign.id },
    });
    expect(member).toMatchObject({ status: "queued" });
    expect(member.budgetHeldDay).not.toBeNull();

    await prisma.aiProgramme.update({ where: { id: programme.id }, data: { active: false } });
    await services.aiCalls.sweepRetries(MONDAY_11);
    expect(cancelled).toEqual([campaign.providerCampaignId]);
    expect(await prisma.campaignMember.findUnique({ where: { id: member.id } })).toMatchObject({
      status: "not_dialled",
      budgetHeldDay: null,
    });
  });

  it("prepares the 10:00 list once across concurrent sweeps", async () => {
    const { programme, prospect } = await aiProgramme();
    const ten = new Date("2026-11-30T04:30:00Z");
    await services.aiCalls.prepareProgrammes(new Date(ten.getTime() - 60_000));
    expect(await prisma.campaign.count()).toBe(0);
    await Promise.all([
      services.aiCalls.prepareProgrammes(ten),
      services.aiCalls.prepareProgrammes(ten),
    ]);
    expect(await prisma.campaign.count({ where: { programmeId: programme.id } })).toBe(1);
    const member = await prisma.campaignMember.findFirstOrThrow();
    expect(member).toMatchObject({ prospectId: prospect.id, language: "ta", status: "accepted" });
    await services.aiCalls.sweepLaunches(ten);
    expect(cohorts).toHaveLength(1);
    expect(cohorts[0]?.users[0]?.app_overrides?.initial_language_name).toBe("Tamil");
    expect(cohorts[0]?.users[0]?.app_variables.allowed_languages).toBe("Tamil, English");
  });

  it("uses the cold agent contract even for a single-language programme", async () => {
    const { programme } = await aiProgramme();
    await prisma.aiProgramme.update({
      where: { id: programme.id },
      data: { allowedLanguages: ["ta"] },
    });
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    await services.aiCalls.sweepLaunches(MONDAY_11);
    expect(cohorts).toHaveLength(1);
    const user = cohorts[0]?.users[0];
    expect(user?.app_overrides?.initial_language_name).toBe("Tamil");
    expect(user?.app_variables.language).toBe("Tamil");
    expect(user?.app_variables).toEqual({
      business_name: "Programme prospect",
      language: "Tamil",
      allowed_languages: "Tamil",
    });
    expect(created[0]?.agent).toEqual({ appId: "cold-agent-test", appVersion: 3 });
  });

  it("uses the fresh quota on eligible numbers when older stock was suppressed", async () => {
    const { programme, prospect } = await aiProgramme();
    await prisma.aiProgramme.update({ where: { id: programme.id }, data: { dailyNew: 1 } });
    const phone = "+919845019991";
    const blocked = await prisma.prospect.create({
      data: {
        businessLineId: prospect.businessLineId,
        operation: "ai",
        name: "Suppressed clinic",
        stateCode: prospect.stateCode,
        district: prospect.district,
        industryId: prospect.industryId,
        domain: prospect.domain,
        e164: phone,
        createdAt: new Date(+prospect.createdAt - 60_000),
      },
    });
    await setCompliance({ aiCallsToCustomers: true });
    await prisma.suppression.create({
      data: { e164: phone, channels: ["ai_call"], reason: "test" },
    });
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    const members = await prisma.campaignMember.findMany({
      where: { campaign: { programmeId: programme.id } },
      select: { prospectId: true },
    });
    expect(members).toEqual([{ prospectId: prospect.id }]);
    expect(members).not.toContainEqual({ prospectId: blocked.id });
  });

  it("counts ledger holds under concurrent launches", async () => {
    await setCompliance({ testNumbers: [TESTER, CUSTOMER] });
    await enquirer("First test contact", TESTER);
    await enquirer("Second test contact", CUSTOMER);
    await services.settings.setBudgets(
      { ...(await services.settings.budgets()), sarvamInrPerDay: 20 },
      meta,
    );
    const first = await prepare(csv(`First,${TESTER},`));
    const second = await prepare(csv(`Second,${CUSTOMER},`));
    await Promise.allSettled([
      services.aiCalls.launch(first.id, meta, MONDAY_11),
      services.aiCalls.launch(second.id, meta, MONDAY_11),
    ]);
    expect(cohorts.flatMap((cohort) => cohort.users)).toHaveLength(1);
    expect(await prisma.campaignMember.count({ where: { budgetHeldDay: { not: null } } })).toBe(1);
    expect(await prisma.budgetLedger.findFirst({ where: { provider: "sarvam" } })).toMatchObject({
      heldAmount: 19_500_000n,
    });
  });

  it("allows only one campaign to queue the same number", async () => {
    await enquirer("Shared tester", TESTER);
    const first = await prepare(csv(`Shared,${TESTER},`));
    const second = await prepare(csv(`Shared,${TESTER},`));
    await Promise.allSettled([
      services.aiCalls.launch(first.id, meta, MONDAY_11),
      services.aiCalls.launch(second.id, meta, MONDAY_11),
    ]);
    expect(cohorts.flatMap((cohort) => cohort.users)).toHaveLength(1);
    const rejected = await prisma.campaignMember.findFirst({ where: { status: "rejected" } });
    expect(rejected?.rejectionReason).toBe("duplicate");
  });

  it("exposes a provider-rejected row and releases its hold", async () => {
    const { member } = await launchedTesterCampaign();
    rejectedRows = [{ memberId: member.id, reason: "Unsupported row variable" }];
    await services.aiCalls.sweepCohorts(SUNDAY_11);
    expect(await prisma.campaignMember.findUnique({ where: { id: member.id } })).toMatchObject({
      status: "rejected",
      providerRejection: "Unsupported row variable",
      budgetHeldDay: null,
    });
    expect(await prisma.budgetLedger.findFirst({ where: { provider: "sarvam" } })).toMatchObject({
      heldAmount: 0n,
    });
  });

  it("replays a signed opt-out after the suppression transaction fails", async () => {
    const { member } = await launchedTesterCampaign();
    const stop = vi
      .spyOn(services.consent, "stopAll")
      .mockRejectedValueOnce(new Error("Injected suppression failure"));
    try {
      const body = attempt(member.id, { output_agent_variables: { outcome: "opted_out" } });
      expect((await deliver(body)).status).toBe(200);
      expect(await prisma.call.count()).toBe(0);
      expect(await prisma.webhookEvent.findFirst({ where: { provider: "sarvam" } })).toMatchObject({
        status: "failed",
      });
      await services.aiCalls.sweepEvents();
      await services.aiCalls.sweepEvents();
      expect(await prisma.call.count()).toBe(1);
      expect(await prisma.suppression.findFirst({ where: { e164: TESTER } })).toMatchObject({
        channels: expect.arrayContaining(["ai_call", "call", "email", "whatsapp"]),
      });
      expect(await prisma.webhookEvent.findFirst({ where: { provider: "sarvam" } })).toMatchObject({
        status: "processed",
      });
    } finally {
      stop.mockRestore();
    }
  });

  it("routes an interested prospect through conversion and reports the known cost", async () => {
    const { prospect, owner } = await aiProgramme();
    const line = await prisma.businessLine.findUniqueOrThrow({
      where: { id: prospect.businessLineId },
    });
    const stages = line.stages as { key: string; label: string; kind: string }[];
    await prisma.businessLine.update({
      where: { id: line.id },
      data: {
        stages: stages.map((stage) =>
          stage.key === "discovery_booked" ? { ...stage, key: "booked" } : stage,
        ),
      },
    });
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    await services.aiCalls.sweepLaunches(MONDAY_11);
    const member = await prisma.campaignMember.findFirstOrThrow({
      where: { prospectId: prospect.id },
    });
    const at = new Date();
    const day = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      dateStyle: "short",
    }).format(at);
    await deliver(
      attempt(member.id, {
        executed_at: at.toISOString(),
        start_datetime: at.toISOString(),
        end_datetime: at.toISOString(),
        interaction_transcript: [
          { role: "agent", en_text: "May I book a discovery meeting for tomorrow at 3 PM?" },
          { role: "user", en_text: "Yes, that works." },
        ],
        output_agent_variables: {
          outcome: "booked",
          summary: "Interested in a discovery call",
          customer_evidence: "Yes, that works.",
        },
      }),
    );
    const converted = await prisma.prospect.findUniqueOrThrow({ where: { id: prospect.id } });
    expect(converted.status).toBe("converted");
    const lead = await prisma.lead.findUniqueOrThrow({
      where: { id: converted.convertedLeadId ?? "" },
    });
    expect(lead).toMatchObject({ source: "ai_call", ownerId: owner.id, stage: "booked" });
    expect(await prisma.task.findFirst({ where: { leadId: lead.id } })).toMatchObject({
      assigneeId: owner.id,
      type: "meeting",
    });
    const report = await admin.get("/api/unified/outreach").query({ from: day, to: day });
    expect(report.status).toBe(200);
    const result = report.body as { rows: { operation: string; lineId: string }[] };
    expect(
      result.rows.find((r) => r.operation === "ai" && r.lineId === prospect.businessLineId),
    ).toMatchObject({
      interested: 1,
      converted: 1,
      connected: 1,
      promotionalOrdinary: 0,
      channelInr: 7.8,
      costPerInterestedInr: 7.8,
    });
    expect(await prisma.call.findFirst({ where: { prospectId: prospect.id } })).toMatchObject({
      purpose: "promotional",
      numberSeries: "140",
    });
  });

  it("closes not-interested in its own line only", async () => {
    const { prospect } = await aiProgramme();
    const other = await prisma.businessLine.findFirstOrThrow({
      where: { id: { not: prospect.businessLineId } },
    });
    const otherProspect = await prisma.prospect.create({
      data: {
        businessLineId: other.id,
        operation: "human",
        e164: prospect.e164,
        name: prospect.name,
      },
    });
    await services.aiCalls.prepareProgrammes(MONDAY_11);
    await services.aiCalls.sweepLaunches(MONDAY_11);
    const member = await prisma.campaignMember.findFirstOrThrow({
      where: { prospectId: prospect.id },
    });
    const at = MONDAY_11.toISOString();
    await deliver(
      attempt(member.id, {
        start_datetime: at,
        end_datetime: at,
        interaction_transcript: [{ role: "user", en_text: "No thanks, we are not interested." }],
        output_agent_variables: {
          outcome: "not_interested",
          customer_evidence: "No thanks, we are not interested.",
        },
      }),
    );
    expect(await prisma.prospect.findUnique({ where: { id: prospect.id } })).toMatchObject({
      status: "closed",
      closedReason: "not_interested",
    });
    expect(await prisma.prospect.findUnique({ where: { id: otherProspect.id } })).toMatchObject({
      status: "pool",
    });
  });
});
