import { createHmac, randomUUID } from "node:crypto";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
import { post, signInWithMicrosoft, type Agent } from "./auth-flow.js";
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
const created: { name: string; schedule: SarvamSchedule; metadata: Record<string, string> }[] = [];
const cohorts: Cohort[] = [];
let recordingBytes: Buffer | null = Buffer.from("RIFF-wav-bytes");
/** The campaign status the fake Sarvam reports. */
let remoteStatus = "active";
const cancelled: string[] = [];
const fakeSarvam: SarvamClient = {
  appId: "agent-test",
  createCampaign(input) {
    created.push({ name: input.name, schedule: input.schedule, metadata: input.metadata });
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
    executed_at: new Date().toISOString(),
    start_datetime: new Date().toISOString(),
    end_datetime: new Date().toISOString(),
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
    expect(sunday.members.map((m) => m.rejectionReason)).toEqual([null, "outside_hours"]);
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
    expect(m).toMatchObject({ status: "done", nextAttemptAt: null });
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
    expect(m).toMatchObject({ status: "done", nextAttemptAt: null });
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
    const again = await prepare(csv(`Arun,${TESTER},`), SUNDAY_11);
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
    expect(await prisma.budgetLedger.count({ where: { provider: "sarvam" } })).toBe(0);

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
