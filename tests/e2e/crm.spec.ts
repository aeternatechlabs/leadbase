import { createHmac, randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { API, expectAccessible, signInAsAdmin } from "./support";

// Phase 2 done check (MASTER-PLAN §20): a signed website form creates a contact, lead and
// consents and notifies the assignee; filters and saved views survive a reload; bulk assign and
// export are audited; and every new page passes axe.

/** The e2e API uses the test-only secret from backend/test/helpers.ts, never a real one. */
const FORM_SECRET = "test-website-form-secret-0123456789abcdef";

const wording = {
  version: "2026-11-28",
  notice:
    "Aeterna Tech Labs will contact you about this enquiry by the method you choose. Calls may come from our team or our automated assistant and may be recorded. You can ask us to stop at any time.",
  replyLabel: "Phone call",
  updatesLabel: "Also send me occasional updates from Aeterna Tech Labs by email.",
};

let counter = 0;

/** Posts a form exactly as the website's Server Action does: raw JSON, timestamp and HMAC. */
async function sendWebsiteForm(page: Page, name: string) {
  counter += 1;
  const body = JSON.stringify({
    submissionId: randomUUID(),
    submittedAt: new Date().toISOString(),
    name,
    email: `${name.toLowerCase().replace(/\s+/g, ".")}.${Date.now()}${counter}@example.com`,
    phone: `98${String(Date.now()).slice(-6)}${String(counter).padStart(2, "0")}`,
    services: ["crm-solutions"],
    message: "We need a CRM for our clinic.",
    reply: "phone",
    updates: true,
    wording,
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", FORM_SECRET).update(`${ts}.${body}`).digest("hex");
  const res = await page.request.post(`${API}/webhooks/website-form`, {
    headers: {
      "content-type": "application/json",
      "x-leadbase-timestamp": ts,
      "x-leadbase-signature": signature,
    },
    data: body,
  });
  expect(res.status()).toBe(200);
  expect(((await res.json()) as { status: string }).status).toBe("accepted");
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

test("a signed website enquiry creates a lead with consents and notifies the assignee", async ({
  page,
}) => {
  await signInAsAdmin(page);
  await goOnDuty(page);

  const name = `Meera Rao ${Date.now()}`;
  await sendWebsiteForm(page, name);

  // The assignee is told live, without a reload. Wait for this enquiry's own notification,
  // because older unread notifications can show the badge before the worker processes the form.
  await expect(page.getByText(`New website enquiry: ${name}`).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Notifications, \d+ unread/ })).toBeVisible();
  await page.getByRole("button", { name: /Notifications/ }).click();
  await expect(
    page.getByRole("menuitem", { name: new RegExp(`New website enquiry: ${name}`) }),
  ).toBeVisible();
  await page.getByRole("menuitem", { name: new RegExp(`New website enquiry: ${name}`) }).click();

  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
  await expect(page.getByText("Website form")).toBeVisible();
  await expect(page.getByText("Phone call", { exact: true })).toBeVisible();
  const consent = page.getByRole("list", { name: "Consent by channel" });
  await expect(consent.getByText("Team call: Allowed")).toBeVisible();
  await expect(consent.getByText("AI call: Allowed")).toBeVisible();
  await expect(consent.getByText("WhatsApp: No consent")).toBeVisible();

  // The contact page keeps the exact wording and version as evidence (§3.1).
  await page.getByRole("link", { name: "Open contact" }).click();
  await expect(page.getByText(`wording ${wording.version}`).first()).toBeVisible();
  await page.getByText("Wording shown").first().click();
  await expect(page.getByText(wording.notice, { exact: false }).first()).toBeVisible();
});

test("filters and a saved view survive a reload", async ({ page }) => {
  await signInAsAdmin(page);
  await sendWebsiteForm(page, `Filter Person ${Date.now()}`);

  await page.goto("/leads/");
  await page.getByRole("button", { name: "Stage" }).click();
  await page.getByRole("menuitemcheckbox", { name: "New" }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/stage=new/);
  await page.getByRole("button", { name: "Source" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Website form" }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/source=website/);

  const viewName = `New website ${Date.now()}`;
  await page.getByRole("button", { name: "Views" }).click();
  await page.getByRole("menuitem", { name: "Save current filters…" }).click();
  const dialog = page.getByRole("dialog", { name: "Save this view" });
  await dialog.getByLabel("Name").fill(viewName);
  await dialog.getByRole("button", { name: "Save view" }).click();
  await expect(page.getByRole("button", { name: viewName })).toBeVisible();

  await page.reload();
  await expect(page).toHaveURL(/stage=new/);
  await expect(page).toHaveURL(/source=website/);
  await expect(page.getByRole("button", { name: "Stage, 1 selected" })).toBeVisible();
  await expect(page.getByRole("button", { name: viewName })).toBeVisible();

  // Applying the view from a clean list restores the same filters. A bare /leads/ would bring
  // back the tab's last filters, so clear them first.
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).not.toHaveURL(/stage=/);
  await page.getByRole("button", { name: "Views" }).click();
  await page.getByRole("menuitem", { name: viewName }).click();
  await expect(page).toHaveURL(/stage=new/);
  await expect(page).toHaveURL(/source=website/);
});

test("bulk assign and export are recorded in the audit log", async ({ page }) => {
  await signInAsAdmin(page);
  const name = `Bulk Person ${Date.now()}`;
  await sendWebsiteForm(page, name);

  await page.goto(`/leads/?q=${encodeURIComponent(name)}`);
  await expect(page.getByRole("link", { name })).toBeVisible();
  await page.getByRole("checkbox", { name: `Select ${name}` }).click();
  const bulk = page.getByRole("region", { name: "Bulk actions" });
  await expect(bulk.getByText("1 selected")).toBeVisible();
  await bulk.getByRole("button", { name: "Assign" }).click();
  await page.getByRole("menuitem", { name: "Unassigned" }).click();
  await expect(page.getByText(/Unassigned 1 leads/)).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^leadbase-leads-.*\.csv$/);

  await page.goto("/audit/?type=lead");
  const table = page.getByRole("table");
  await expect(table.getByText("Lead assigned").first()).toBeVisible();
  await expect(table.getByText("Leads exported").first()).toBeVisible();
});

test.describe("phase 2 pages pass axe", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("home with data", async ({ page }) => {
    await sendWebsiteForm(page, `Home Person ${Date.now()}`);
    await page.goto("/home/");
    await expect(page.getByRole("heading", { name: "Pipeline" })).toBeVisible();
    await expectAccessible(page);
  });

  test("leads table, board and the new lead dialog", async ({ page }) => {
    await sendWebsiteForm(page, `Axe Person ${Date.now()}`);
    await page.goto("/leads/");
    await expect(page.getByRole("table")).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Board" }).click();
    await expect(page.getByRole("button", { name: "Board" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByRole("heading", { name: "Proposal sent" })).toBeVisible();
    await expectAccessible(page);
    await page.goto("/leads/");
    await page.getByRole("button", { name: "New lead" }).click();
    await expect(page.getByRole("dialog", { name: "New lead" })).toBeVisible();
    await expectAccessible(page);
  });

  test("lead and contact pages", async ({ page }) => {
    const name = `Detail Person ${Date.now()}`;
    await sendWebsiteForm(page, name);
    await page.goto(`/leads/?q=${encodeURIComponent(name)}`);
    await page.getByRole("link", { name }).click();
    await expect(page.getByRole("heading", { name: "Stage history" })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("link", { name: "Open contact" }).click();
    await expect(page.getByRole("heading", { name: "Phones" })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Stop all contact" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectAccessible(page);
  });

  test("contacts, tasks and import", async ({ page }) => {
    await page.goto("/contacts/");
    await expect(page.getByRole("heading", { level: 1, name: "Contacts" })).toBeVisible();
    await expectAccessible(page);
    await page.goto("/tasks/");
    await expect(page.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible();
    await expectAccessible(page);
    await page.goto("/import/");
    await expect(page.getByLabel("CSV file")).toBeVisible();
    await expectAccessible(page);
  });

  test("hours, tags and compliance settings", async ({ page }) => {
    await page.goto("/settings/hours/");
    await expect(page.getByRole("group", { name: "Support hours days" })).toBeVisible();
    await expectAccessible(page);
    await page.goto("/settings/sales-routing/");
    await expect(page.getByRole("heading", { name: "Sales routing" })).toBeVisible();
    await page
      .getByRole("button", { name: /^Save / })
      .first()
      .click();
    // Axe measures the rendered colour. Wait for the success toast to finish fading in.
    await expect(
      page.locator("[data-sonner-toast]").filter({ hasText: /routing saved/ }),
    ).toHaveCSS("opacity", "1");
    await expectAccessible(page);
    await page.goto("/settings/tags/");
    await expect(page.getByText("priority")).toBeVisible();
    await expectAccessible(page);
    await page.goto("/settings/compliance/");
    await expect(page.getByLabel("AI calls to real customers")).toBeVisible();
    await expectAccessible(page);
  });
});

/** A browser-like API write from the signed-in page: CRM origin plus the CSRF header. */
async function apiPost(page: Page, path: string, data: object) {
  const csrf = (await (await page.request.get(`${API}/api/csrf`)).json()) as { token: string };
  const res = await page.request.post(`${API}${path}`, {
    headers: {
      origin: process.env.LB_ISOLATED ? "http://localhost:3308" : "http://localhost:3000",
      "x-csrf-token": csrf.token,
    },
    data,
  });
  expect(res.ok()).toBe(true);
  return res.json() as Promise<Record<string, unknown>>;
}

test("contacts: column picker survives a reload; bulk tag and export are audited", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const name = `Contacts Person ${Date.now()}`;
  await sendWebsiteForm(page, name);

  await page.goto(`/contacts/?q=${encodeURIComponent(name)}`);
  await expect(page.getByRole("link", { name })).toBeVisible();

  await page.getByRole("button", { name: "Columns" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Email" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("columnheader", { name: "Email" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("link", { name })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Email" })).toHaveCount(0);

  await page.getByRole("checkbox", { name: `Select ${name}` }).click();
  const bulk = page.getByRole("region", { name: "Bulk actions" });
  await expect(bulk.getByText("1 contact selected")).toBeVisible();
  await expectAccessible(page);
  await bulk.getByRole("button", { name: "Add tag" }).click();
  await page.getByRole("menuitem", { name: "priority" }).click();
  await expect(page.getByText(/Tagged priority: 1 contacts/)).toBeVisible();

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^leadbase-contacts-.*\.csv$/);

  await page.goto("/audit/?type=contact");
  const table = page.getByRole("table");
  await expect(table.getByText("Contact tagged").first()).toBeVisible();
  await expect(table.getByText("Contacts exported").first()).toBeVisible();
});

test("companies: the list links to a company page with its contacts and leads", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const company = `Acme Clinics ${Date.now()}`;
  const person = `Company Person ${Date.now()}`;
  await apiPost(page, "/api/leads", {
    name: person,
    phone: `97${String(Date.now()).slice(-8)}`,
    companyName: company,
    serviceInterest: ["crm-solutions"],
    consent: { channels: ["call"], evidence: "Asked for a callback at the clinic expo." },
  });

  await page.goto(`/companies/?q=${encodeURIComponent(company)}`);
  await expect(page.getByRole("link", { name: company })).toBeVisible();
  await expectAccessible(page);

  await page.getByRole("link", { name: company }).click();
  await expect(page.getByRole("heading", { level: 1, name: company })).toBeVisible();
  const contacts = page.getByRole("table", { name: `Contacts at ${company}` });
  await expect(contacts.getByRole("link", { name: person })).toBeVisible();
  const leads = page.getByRole("table", { name: `Leads at ${company}` });
  await expect(leads.getByRole("link", { name: person })).toBeVisible();
  await expect(leads.getByText("CRM Solutions")).toBeVisible();
  await expectAccessible(page);

  // The contact page links back to its company.
  await contacts.getByRole("link", { name: person }).click();
  await expect(page.getByRole("heading", { level: 1, name: person })).toBeVisible();
});

test("tasks: built-in views, filters and a saved view; bulk complete and export are audited", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const stamp = String(Date.now());
  const lead = await apiPost(page, "/api/leads", {
    name: `Task Person ${stamp}`,
    phone: `96${stamp.slice(-8)}`,
    consent: { channels: ["call"], evidence: "Asked for a callback at the clinic expo." },
  });
  const contactId = lead.contactId as string;
  const overdue = `Overdue call ${stamp}`;
  const later = `Later meeting ${stamp}`;
  await apiPost(page, "/api/tasks", {
    contactId,
    type: "callback",
    title: overdue,
    dueAt: new Date(Date.now() - 30 * 60_000).toISOString(),
  });
  await apiPost(page, "/api/tasks", {
    contactId,
    type: "meeting",
    title: later,
    dueAt: new Date(Date.now() + 2 * 24 * 60 * 60_000).toISOString(),
  });

  // The five fixed views are built-in saved views: a click sets the URL query.
  await page.goto("/tasks/");
  // The saved-views button also shows the current view name, so look inside the view switch.
  const overdueView = page
    .getByRole("group", { name: "Show tasks" })
    .getByRole("button", { name: "Overdue", exact: true });
  await overdueView.click();
  await expect(page).toHaveURL(/due=overdue/);
  await expect(overdueView).toHaveAttribute("aria-pressed", "true");

  await page.goto(`/tasks/?due=overdue&q=${stamp}`);
  await expect(page.getByText(overdue)).toBeVisible();
  await expect(page.getByText(later)).toHaveCount(0);

  // Type filter, then save it as a view that survives a reload.
  await page.goto(`/tasks/?q=${stamp}`);
  await page.getByRole("button", { name: "Type" }).click();
  await page.getByRole("menuitemcheckbox", { name: "Meeting" }).click();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/type=meeting/);
  await expect(page.getByText(later)).toBeVisible();
  await expect(page.getByText(overdue)).toHaveCount(0);
  const viewName = `Meetings ${stamp}`;
  await page.getByRole("button", { name: "Views" }).click();
  await page.getByRole("menuitem", { name: "Save current filters…" }).click();
  const dialog = page.getByRole("dialog", { name: "Save this view" });
  await dialog.getByLabel("Name").fill(viewName);
  await dialog.getByRole("button", { name: "Save view" }).click();
  // The dialog closes only after the view is stored; reloading earlier can beat the request.
  await expect(dialog).toBeHidden();
  await page.reload();
  await expect(page).toHaveURL(/type=meeting/);
  await expect(page.getByRole("button", { name: viewName })).toBeVisible();

  // Bulk complete, then export.
  await page.goto(`/tasks/?q=${stamp}`);
  await page.getByRole("checkbox", { name: `Select ${overdue}` }).click();
  const bulk = page.getByRole("region", { name: "Bulk actions" });
  await expect(bulk.getByText("1 task selected")).toBeVisible();
  await expectAccessible(page);
  await bulk.getByRole("button", { name: "Mark done" }).click();
  await expect(page.getByText(/Completed 1 tasks/)).toBeVisible();
  await expect(page.getByText(overdue)).toHaveCount(0);

  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Export CSV" }).click();
  expect((await download).suggestedFilename()).toMatch(/^leadbase-tasks-.*\.csv$/);

  await page.goto("/audit/?type=task");
  const table = page.getByRole("table");
  await expect(table.getByText("Task completed").first()).toBeVisible();
  await expect(table.getByText("Tasks exported").first()).toBeVisible();
});
