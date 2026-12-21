import { createHmac, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { API, expectAccessible, signInAsAdmin } from "./support";

// Phase 3 done check (MASTER-PLAN §20), offline: Meta and Gemini are fakes in the e2e server
// (backend/test/fake-integrations.ts). The live check with real WhatsApp is in the runbook.

/** The e2e API's test-only Meta app secret (backend/test/e2e-server.ts), never a real one. */
const META_SECRET = "e2e-meta-app-secret-0123456789";

/** Posts an inbound WhatsApp message exactly as Meta does: raw JSON signed with the app secret. */
async function whatsapp(page: Page, from: string, text: string, name = "Priya Shah") {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: "1", display_phone_number: "15550000000" },
              contacts: [{ wa_id: from, profile: { name } }],
              messages: [
                {
                  from,
                  id: `wamid.e2e.in.${randomUUID()}`,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: "text",
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const sig = `sha256=${createHmac("sha256", META_SECRET).update(body).digest("hex")}`;
  const res = await page.request.post(`${API}/webhooks/meta`, {
    headers: { "content-type": "application/json", "x-hub-signature-256": sig },
    data: body,
  });
  expect(res.status()).toBe(200);
}

async function goOnDuty(page: Page) {
  await page.goto("/home/");
  const duty = page.getByRole("switch", { name: "On duty" });
  await expect(duty).toBeVisible();
  if ((await duty.getAttribute("aria-checked")) !== "true") {
    await duty.click();
    await expect(duty).toHaveAttribute("aria-checked", "true");
  }
}

test("a customer gets an AI reply, a price question hands off live, and STOP stops everything", async ({
  page,
}) => {
  await signInAsAdmin(page);
  await goOnDuty(page);
  const from = `9198${String(Date.now()).slice(-8)}`;
  const name = `Priya ${Date.now().toString(36)}`;

  // 1. The AI answers and the inbox shows both sides.
  await whatsapp(page, from, "Hi, do you build CRMs?", name);
  await page.goto("/inbox/");
  await page.getByRole("button", { name: new RegExp(name) }).click();
  const thread = page.getByRole("list", { name: "Messages" });
  await expect(thread.getByText("Hi, do you build CRMs?")).toBeVisible();
  await expect(thread.getByText(/automated assistant/)).toBeVisible();
  await expect(page.getByText(/Window closes in 2\d h/)).toBeVisible();

  // 2. A price question goes to the on-duty user with an in-app alert, without a reload.
  await whatsapp(page, from, "How much does a CRM cost?", name);
  // Over 9 the bell reads "9+ unread"; earlier specs can leave that many.
  await expect(page.getByRole("button", { name: /Notifications, \d+\+? unread/ })).toBeVisible();
  await expect(page.getByText(/Handed to the team: Price question/)).toBeVisible();
  await expect(thread.getByText(/A member of our team will reply/)).toBeVisible();
  await page.getByRole("button", { name: "Accept" }).click();
  await expect(page.getByText(/is handling it/)).toBeVisible();

  // 3. A person replies inside the window.
  await page.getByLabel(`Reply to ${name}`).fill("Hi, Ravi here. I'll send the scope today.");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(thread.getByText("Hi, Ravi here. I'll send the scope today.")).toBeVisible();

  // 4. STOP suppresses the contact on every channel, confirms, and blocks any further send.
  await whatsapp(page, from, "STOP", name);
  await expect(thread.getByText(/won't get any more messages/)).toBeVisible();
  await expect(
    page.getByText("This contact asked us to stop. Nothing can be sent to them."),
  ).toBeVisible();
  await expect(page.getByLabel(`Reply to ${name}`)).toHaveCount(0);
  // On a narrower window the contact rail opens from the Contact button.
  const contactButton = page.getByRole("button", { name: "Contact", exact: true });
  if (await contactButton.isVisible()) await contactButton.click();
  const consent = page.getByRole("list", { name: "Consent by channel" });
  await expect(consent.getByText(/WhatsApp: (Stopped|Withdrawn|No consent)/)).toBeVisible();

  // 5. The API refuses a free-form send too, not just the UI.
  const csrf = (await (await page.request.get(`${API}/api/csrf`)).json()) as { token: string };
  const id = new URL(page.url()).searchParams.get("c") ?? "";
  const res = await page.request.post(`${API}/api/inbox/${id}/messages`, {
    headers: {
      origin: process.env.LB_ISOLATED ? "http://localhost:3308" : "http://localhost:3000",
      "x-csrf-token": csrf.token,
    },
    data: { body: "Are you still there?" },
  });
  expect(res.status()).toBe(409);
});

test("the inbox, templates, knowledge base and AI settings pass axe", async ({ page }) => {
  await signInAsAdmin(page);
  await whatsapp(page, `9197${String(Date.now()).slice(-8)}`, "Hello", "Axe Check");

  await page.goto("/inbox/");
  await page.getByRole("button", { name: /Axe Check/ }).click();
  await expect(
    page.getByRole("list", { name: "Messages" }).getByText("Hello", { exact: true }),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Template", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expectAccessible(page);
  await page.keyboard.press("Escape");

  await page.goto("/templates/");
  await expect(page.getByRole("table")).toBeVisible();
  await expect(page.getByText("enquiry_whatsapp_reply").first()).toBeVisible();
  await expectAccessible(page);

  await page.goto("/knowledge/");
  await expect(page.getByLabel(/Version 1 content/)).toBeVisible();
  await page.getByRole("button", { name: "Test the AI" }).click();
  await page.getByLabel("Customer message").fill("Do you build mobile apps?");
  await page.getByRole("button", { name: "Ask the AI" }).click();
  await expect(page.getByText("Would send")).toBeVisible();
  await expectAccessible(page);

  await page.goto("/settings/ai/");
  await expect(page.getByRole("button", { name: "Save AI settings" })).toBeVisible();
  await expectAccessible(page);

  await page.goto("/settings/integrations/");
  await page.getByRole("button", { name: "Test" }).first().click();
  await expect(page.getByText(/Working:/)).toBeVisible();
  await expectAccessible(page);
});
