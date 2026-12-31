import { createHmac, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { API, expectAccessible, signInAsAdmin } from "./support";

// Phase 4 done check (MASTER-PLAN §20), offline: Sarvam is a fake in the e2e server
// (backend/test/fake-integrations.ts), so this spec posts Sarvam's signed result itself. The
// live check with a real call to the tester is in the runbook.

/** The e2e API's test-only Sarvam token and signing secret (backend/test/e2e-server.ts). */
const TOKEN = "e2e-sarvam-webhook-token-0123456789abcdef";
const SECRET = "whsec_e2e_sarvam_signing_secret_0123";
const FORM_SECRET = "test-website-form-secret-0123456789abcdef";

/** A website enquiry that chose "Phone call", which grants the ai_call consent (§3.5). */
async function enquiry(page: Page, name: string, phone: string) {
  const body = JSON.stringify({
    submissionId: randomUUID(),
    submittedAt: new Date().toISOString(),
    name,
    email: `${randomUUID()}@example.com`,
    phone,
    services: ["crm-solutions"],
    message: "We need a CRM.",
    reply: "phone",
    updates: false,
    wording: {
      version: "2026-11-28",
      notice:
        "Aeterna Tech Labs will contact you about this enquiry by the method you choose. Calls may come from our team or our automated assistant and may be recorded. You can ask us to stop at any time.",
      replyLabel: "Phone call",
      updatesLabel: "Also send me occasional updates from Aeterna Tech Labs by email.",
    },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await page.request.post(`${API}/webhooks/website-form`, {
    headers: {
      "content-type": "application/json",
      "x-leadbase-timestamp": ts,
      "x-leadbase-signature": createHmac("sha256", FORM_SECRET)
        .update(`${ts}.${body}`)
        .digest("hex"),
    },
    data: body,
  });
  expect(res.status()).toBe(200);
}

/** Lists the number as a test number, as an admin does in Settings → Compliance (§3.1). */
async function listTestNumber(page: Page, e164: string) {
  const csrf = (await (await page.request.get(`${API}/api/csrf`)).json()) as { token: string };
  const current = (await (await page.request.get(`${API}/api/settings/compliance`)).json()) as {
    compliance: Record<string, unknown> & { testNumbers: string[] };
  };
  const res = await page.request.put(`${API}/api/settings/compliance`, {
    headers: {
      origin: process.env.LB_ISOLATED ? "http://localhost:3308" : "http://localhost:3000",
      "x-csrf-token": csrf.token,
    },
    data: { ...current.compliance, testNumbers: [e164] },
  });
  expect(res.ok()).toBe(true);
}

/** Sarvam's campaign webhook: the attempt result, HMAC-signed over "<ts>.<raw body>". */
async function sarvamResult(
  page: Page,
  memberId: string,
  providerCampaignId: string,
  e164: string,
  outcome: string,
  said: string,
) {
  const body = JSON.stringify({
    app_id: "agent-e2e",
    app_version: 1,
    attempt_id: randomUUID(),
    campaign_id: providerCampaignId,
    cohort_id: "coh-e2e",
    completion_status: "completed",
    connectivity_status: "connected",
    next_action_status: null,
    failure_reason: null,
    user_identifier: memberId,
    user_phone_number: e164,
    agent_phone_number: "+918000000000",
    duration: 80,
    interaction_id: `20261129/${randomUUID()}`,
    retry_attempt: 0,
    executed_at: new Date().toISOString(),
    start_datetime: new Date().toISOString(),
    end_datetime: new Date().toISOString(),
    initial_agent_variables: { member_id: memberId },
    final_agent_variables: null,
    output_agent_variables: {
      outcome,
      summary: "Runs a 10-person sales team and wants a CRM by January.",
      preferred_time: "Tuesday 4 pm",
    },
    interaction_transcript: [
      { role: "agent", en_text: "Hello, this is the automated assistant from Aeterna Tech Labs." },
      { role: "user", en_text: said },
    ],
    metadata: null,
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = `sha256=${createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex")}`;
  const res = await page.request.post(`${API}/webhooks/sarvam/${TOKEN}/on-end`, {
    headers: {
      "content-type": "application/json",
      "sarvam-signature": sig,
      "sarvam-timestamp": ts,
    },
    data: body,
  });
  expect(res.status()).toBe(200);
}

test("a call list shows rejected rows, launches, and the result lands on the lead; stop calling suppresses", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const suffix = String(Date.now()).slice(-8);
  const tester = `+9196${suffix}`;
  const name = `Tester ${suffix}`;
  await enquiry(page, name, tester);
  await listTestNumber(page, tester);

  // 1. Upload a list: the tester is accepted; a bad number and a stranger are rejected with reasons.
  await page.goto("/ai-calls/");
  await expect(page.getByRole("heading", { name: "AI call campaigns", level: 1 })).toBeVisible();
  await expectAccessible(page);
  // Campaign creation is on demand: open it from the header button.
  await page.getByRole("button", { name: "New campaign" }).click();
  await page.getByLabel("Name").fill(`Demo ${suffix}`);
  await page.getByLabel("Call list").setInputFiles({
    name: "list.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      `name,phone\n${name},${tester}\nBad,12345\nStranger,+919845${suffix.slice(-6)}\n`,
    ),
  });
  await page.getByRole("button", { name: "Check the list" }).click();
  await expect(page.getByText("3 rows: 1 can be called, 2 rejected.")).toBeVisible();
  await expect(page.getByText("Enter a valid Indian (+91) phone number.")).toBeVisible();
  await expect(page.getByText(/No valid AI call consent/)).toBeVisible();
  await expect(page.getByText("Test numbers only")).toBeVisible();
  await expectAccessible(page);

  // 2. Launch. Sarvam (fake) takes the campaign; test numbers ring at any hour, even on Sunday.
  await page.getByRole("button", { name: "Call 1 number" }).click();
  await expect(page.getByText(/Launched .* Sarvam starts/)).toBeVisible();
  const list = (await (await page.request.get(`${API}/api/ai-calls/campaigns`)).json()) as {
    campaigns: { id: string; name: string }[];
  };
  const campaignId = list.campaigns.find((c) => c.name === `Demo ${suffix}`)?.id ?? "";
  const detail = (await (
    await page.request.get(`${API}/api/ai-calls/campaigns/${campaignId}`)
  ).json()) as {
    campaign: {
      providerCampaignId: string;
      members: { id: string; e164: string | null; leadId: string | null }[];
    };
  };
  const member = detail.campaign.members.find((m) => m.e164 === tester);
  expect(member?.leadId).toBeTruthy();

  // 3. The call result shows on the lead: outcome, summary and transcript.
  await sarvamResult(
    page,
    member?.id ?? "",
    detail.campaign.providerCampaignId,
    tester,
    "booked",
    "Tuesday at 4 works for me.",
  );
  await page.goto(`/leads/detail/?id=${member?.leadId ?? ""}`);
  const calls = page.getByRole("region", { name: "AI calls" });
  await expect(calls.getByText("Discovery call requested")).toBeVisible();
  await expect(calls.getByText(/10-person sales team/)).toBeVisible();
  await calls.getByRole("button", { name: "Show transcript" }).click();
  await expect(calls.getByText("Tuesday at 4 works for me.")).toBeVisible();
  await expectAccessible(page);

  // 4. "Stop calling" on a second call suppresses the number on every channel (§3.2).
  await sarvamResult(
    page,
    member?.id ?? "",
    detail.campaign.providerCampaignId,
    tester,
    "not_interested",
    "Please stop calling me.",
  );
  // The result is processed in a job after Sarvam's 200; reload until it has landed.
  await expect(async () => {
    await page.reload();
    await expect(page.getByText("This person asked us to stop. Don't contact them.")).toBeVisible({
      timeout: 2_000,
    });
  }).toPass({ timeout: 15_000 });
  await expect(
    page.getByRole("region", { name: "AI calls" }).getByText("Asked us to stop"),
  ).toBeVisible();
});

test("AI settings and programme form pass axe", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/settings/ai/");
  await expect(page.getByRole("heading", { name: "AI calling programmes" })).toBeVisible();
  await page.getByRole("button", { name: "New programme" }).click();
  await expect(page.getByLabel("Programme name")).toBeVisible();
  await expectAccessible(page);
});

test("the Outreach report passes axe", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/sourcing/outreach/");
  await expect(page.getByRole("heading", { name: "Outreach report", exact: true })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Interested prospects" })).toBeVisible();
  await expectAccessible(page);
  await page.getByText("Costs and prospect breakdown", { exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Cost per interested" })).toBeVisible();
  await expectAccessible(page);
});
