import { createHmac, randomInt, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { API, expectAccessible, signInAsAdmin } from "./support";

// Phase 5 done check (MASTER-PLAN §20), offline: Vobiz is a fake in the e2e server
// (backend/test/fake-integrations.ts), so this spec posts Vobiz's signed callbacks itself, the
// way Vobiz does: form body, X-Vobiz-Signature (V1) and X-Vobiz-Signature-V3 with a nonce. The
// live checks with real phones are in the runbook.

/** The e2e API's test-only Vobiz token and public base (backend/test/e2e-server.ts). */
const TOKEN = "e2e-vobiz-auth-token-0123456789abcdef";
const BASE = "https://dev-api.e2e.example";
const FORM_SECRET = "test-website-form-secret-0123456789abcdef";

async function csrf(page: Page) {
  const res = await page.request.get(`${API}/api/csrf`);
  return {
    origin: process.env.LB_ISOLATED ? "http://localhost:3308" : "http://localhost:3000",
    "x-csrf-token": ((await res.json()) as { token: string }).token,
  };
}

/** Posts one Vobiz callback, signed with V1 (over the params) and V3 (over a fresh nonce). */
async function vobiz(page: Page, path: string, params: Record<string, string>) {
  const url = `${BASE}${path}`;
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k] ?? ""}`)
    .join("&");
  const nonce = Array.from({ length: 20 }, () => String(randomInt(10))).join("");
  const res = await page.request.post(`${API}${path}`, {
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-vobiz-signature": createHmac("sha1", TOKEN)
        .update(url.split("?")[0] + sorted)
        .digest("base64"),
      "x-vobiz-signature-v3": createHmac("sha256", TOKEN)
        .update(`${url.split("?")[0] ?? ""}.${nonce}`)
        .digest("base64"),
      "x-vobiz-signature-v3-nonce": nonce,
    },
    data: new URLSearchParams(params).toString(),
  });
  expect(res.status()).toBe(200);
  return res.text();
}

/** A website enquiry that chose "Phone call", which grants the team call consent (§3.5). */
async function enquiry(page: Page, name: string, phone: string) {
  const body = JSON.stringify({
    submissionId: randomUUID(),
    submittedAt: new Date().toISOString(),
    name,
    email: `${randomUUID()}@example.com`,
    phone,
    services: ["crm-solutions"],
    message: "We need a CRM for our sales team.",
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

/** The signed-in admin as an on-duty agent with a mobile, and the tester as a test number. */
async function setUp(page: Page, tester: string) {
  const me = (await (await page.request.get(`${API}/api/me`)).json()) as { user: { id: string } };
  const h = await csrf(page);
  const user = await page.request.patch(`${API}/api/users/${me.user.id}`, {
    headers: h,
    data: { mobileE164: "+919676223939", onDuty: true },
  });
  expect(user.ok()).toBe(true);
  const current = (await (await page.request.get(`${API}/api/settings/compliance`)).json()) as {
    compliance: Record<string, unknown>;
  };
  const res = await page.request.put(`${API}/api/settings/compliance`, {
    headers: h,
    data: { ...current.compliance, testNumbers: [tester] },
  });
  expect(res.ok()).toBe(true);
}

test("an administrator can configure the website enquiry email follow-up threshold", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const { dialer } = await (await page.request.get(`${API}/api/settings/dialer`)).json();
  try {
    await page.goto("/settings/calls/");
    const threshold = page.getByLabel("Email follow-up after unanswered calls");
    await expect(threshold).toHaveValue(String(dialer.emailFollowUpAfterUnanswered));
    await threshold.fill("3");
    await page.getByRole("button", { name: "Save dialer settings" }).click();
    await expect(page.getByText("Dialer settings saved")).toBeVisible();
    const updated = await (await page.request.get(`${API}/api/settings/dialer`)).json();
    expect(updated.dialer.emailFollowUpAfterUnanswered).toBe(3);
  } finally {
    expect(
      (
        await page.request.put(`${API}/api/settings/dialer`, {
          headers: await csrf(page),
          data: dialer,
        })
      ).ok(),
    ).toBe(true);
  }
});

test("click-to-call rings the agent, records, needs an outcome, and the playback is audited; a cold lead is blocked", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const suffix = String(Date.now()).slice(-8);
  const tester = `+9196${suffix}`;
  const name = `Dial Tester ${suffix}`;
  await enquiry(page, name, tester);
  await setUp(page, tester);

  // 1. A cold prospect is blocked in the queue, with the reason shown (§3.1).
  await page.goto("/dialer/");
  await expect(page.getByRole("heading", { name: "Dialer", level: 1 })).toBeVisible();
  const blocked = page.getByRole("region", { name: "Blocked leads" });
  await expect(blocked.getByText("Scraped Prospect Co")).toBeVisible();
  await expect(blocked.getByText(/140-series number/).first()).toBeVisible();
  await expectAccessible(page);

  // 2. The agent clicks Call on the lead. Their own phone rings first.
  const leads = (await (
    await page.request.get(`${API}/api/leads?q=${encodeURIComponent(name)}`)
  ).json()) as {
    leads: { id: string }[];
  };
  await page.goto(`/leads/detail/?id=${leads.leads[0]?.id ?? ""}`);
  const callSection = page.getByRole("region", { name: "Call", exact: true });
  await expect(callSection.getByRole("combobox", { name: "Call type" })).toHaveText(/Lead call/);
  await callSection.getByRole("button", { name: "Call", exact: true }).click();
  const panel = page.getByRole("region", { name: "Current call" });
  await expect(panel.getByText("Ringing your phone")).toBeVisible();

  // 3. Vobiz: the agent answers, our XML dials the customer from the company number with the
  // notice; the customer answers, recording starts (Lead call = Always); then the call ends.
  const live = (await (await page.request.get(`${API}/api/dialer/current`)).json()) as {
    call: { providerCallId: string };
  };
  const uuid = live.call.providerCallId;
  const xml = await vobiz(page, "/webhooks/vobiz/answer", {
    CallUUID: uuid,
    Direction: "outbound",
    Event: "StartApp",
  });
  expect(xml).toContain('callerId="+918064264631"');
  expect(xml).toContain(`<Number>${tester}</Number>`);
  expect(xml).toContain("confirmSound=");
  await vobiz(page, "/webhooks/vobiz/status", {
    Event: "DialAnswer",
    CallUUID: uuid,
    DialALegUUID: uuid,
    DialBLegUUID: `${uuid}-b`,
  });
  await expect(panel.getByText("Connected")).toBeVisible();
  await expect(panel.getByText("Recording", { exact: true })).toBeVisible();
  await expectAccessible(page);
  await vobiz(page, "/webhooks/vobiz/hangup", {
    CallUUID: uuid,
    Event: "Hangup",
    Direction: "outbound",
  });
  await vobiz(page, "/webhooks/vobiz/recording", {
    recording_id: `rec-${uuid}`,
    record_url: "https://media.vobiz.test/r.mp3",
    call_uuid: uuid,
    recording_duration: "64",
  });

  // 4. The outcome is mandatory before the next call (§11.4 step 7).
  await expect(panel.getByText("Outcome (required)")).toBeVisible();
  await panel.getByLabel("Interested", { exact: true }).check();
  await panel.getByRole("button", { name: "Save outcome" }).click();
  await expect(page.getByText("Saved: Interested")).toBeVisible();

  // 5. Calls and recordings: the recording plays in the CRM and the playback is audited (§3.4).
  await page.goto("/calls/?channel=human");
  await expect(page.getByRole("heading", { name: "Call history", level: 1 })).toBeVisible();
  const row = page.getByRole("row", { name: new RegExp(name) });
  await expect(row.getByText("Recorded")).toBeVisible();
  await expectAccessible(page);
  await row.getByRole("button").first().click();
  await page.getByRole("button", { name: "Play" }).click();
  await expect(page.getByLabel(/Recording of the call/)).toBeVisible();
  await expect(page.getByRole("group", { name: "Playback speed" })).toBeVisible();
  const audit = (await (
    await page.request.get(`${API}/api/audit?action=recording.played`)
  ).json()) as {
    entries: { action: string }[];
  };
  expect(audit.entries.length).toBeGreaterThan(0);
  await expectAccessible(page);

  // 6. Settings: call types and their rules, the notice in three languages, retention.
  await page.goto("/settings/calls/");
  await expect(page.getByRole("heading", { name: "Calls and dialer", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Notice (Kannada)")).toHaveValue(/ರೆಕಾರ್ಡ್/);
  await expect(page.getByLabel("Keep recordings (days)")).toHaveValue("90");
  // Numbers (OUTREACH-BLUEPRINT §2.1): one row per provider, 140 number and promotional cap.
  await expect(page.getByRole("table", { name: "Calling numbers by provider" })).toBeVisible();
  await expect(page.getByLabel("Vobiz promotional calls a day")).toHaveValue("200");
  await expectAccessible(page);

  // Compliance: the admin-only "Use ordinary number until 140 is ready" switch, off by default.
  await page.goto("/settings/compliance/");
  await expect(page.getByRole("heading", { name: "Compliance", level: 1 })).toBeVisible();
  await expect(
    page.getByRole("switch", { name: "Use ordinary number until 140 is ready" }),
  ).not.toBeChecked();
  await expectAccessible(page);
});

test("an inbound call rings the on-duty agent, and a missed one creates a callback task", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const suffix = String(Date.now()).slice(-8);
  await setUp(page, `+9196${suffix}`);
  const caller = `9198${suffix}`;
  const uuid = `in-${suffix}`;

  const xml = await vobiz(page, "/webhooks/vobiz/answer", {
    CallUUID: uuid,
    Direction: "inbound",
    From: caller,
    To: "918064264631",
  });
  expect(xml).toContain("<Number>+919676223939</Number>");
  await vobiz(page, "/webhooks/vobiz/status?step=1", {
    CallUUID: uuid,
    DialALegUUID: uuid,
    DialStatus: "no-answer",
  });
  await vobiz(page, "/webhooks/vobiz/hangup", { CallUUID: uuid, Direction: "inbound" });

  // Hangup is processed by the test queue after the webhook acknowledgement.
  await expect(async () => {
    await page.goto("/tasks/?assignee=any&q=" + caller);
    await expect(page.getByText(`Missed call: call back Caller +${caller}`)).toBeVisible({
      timeout: 2000,
    });
  }).toPass({ timeout: 15000 });
  await page.goto("/calls/?direction=inbound");
  await expect(
    page.getByRole("row", { name: new RegExp(`Caller \\+${caller}`) }).getByText("Missed"),
  ).toBeVisible();
});
