import { expect, test } from "@playwright/test";
import {
  ADMIN,
  API,
  OTHER_TENANT,
  TENANT,
  completeMicrosoft,
  latestEmailTo,
  signIn,
  signInAsAdmin,
  uniqueEmail,
} from "./support";

test("admin invites a colleague, who signs in and sees only what their role allows", async ({
  page,
  browser,
}) => {
  await signInAsAdmin(page);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Ravi");

  // Admin pages live in the Settings area, which opens on Users for admins.
  await page
    .getByRole("banner")
    .getByRole("button", { name: /account menu/i })
    .click();
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Users" })).toBeVisible();
  await page.getByRole("button", { name: "Invite colleague" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite a colleague" });
  const email = uniqueEmail("priya");
  await dialog.getByLabel("Office email").fill(email);
  await dialog.getByLabel("Role").click();
  await page.getByRole("option", { name: "Lead gen agent" }).click();
  await dialog.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText("Invite sent")).toBeVisible();

  const mail = await latestEmailTo(email);
  expect(mail.from).toBe("no-reply@aeternatechlabs.com");
  expect(mail.subject).toBe("Ravi M invited you to Leadbase");
  const link = /http:\/\/localhost:(?:3000|3308)\/invite\/\?token=[\w%-]+/.exec(mail.text)?.[0];
  expect(link).toBeTruthy();

  const context = await browser.newContext();
  const colleague = await context.newPage();
  await colleague.goto(link ?? "");
  await expect(colleague.getByText("Lead gen agent")).toBeVisible();
  await colleague.getByRole("button", { name: "Sign in with Microsoft" }).click();
  await colleague.waitForURL(/127\.0\.0\.1:4456/);
  await expect(colleague.getByLabel("Email")).toHaveValue(email);
  await completeMicrosoft(colleague, { name: "Priya K" });
  await colleague.waitForURL(/localhost:(?:3000|3308)\/home\/$/);

  const nav = colleague.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link", { name: "Home", exact: true })).toBeVisible();
  // A lead gen agent has no settings permission, so the Settings area isn't offered at all.
  await expect(
    colleague.getByRole("banner").getByRole("link", { name: "Settings", exact: true }),
  ).toHaveCount(0);
  await colleague.getByRole("button", { name: /account menu/i }).click();
  await expect(colleague.getByRole("menuitem", { name: "Settings", exact: true })).toHaveCount(0);
  await colleague.keyboard.press("Escape");
  await expect(nav.getByRole("link", { name: "Dialer" })).toBeVisible();

  await colleague.goto("/settings/users/");
  await expect(colleague.getByText("You don't have access to this page")).toBeVisible();
  expect((await colleague.request.get(`${API}/api/users`)).status()).toBe(403);
  expect((await colleague.request.get(`${API}/api/audit`)).status()).toBe(403);
  await context.close();

  await page.goto("/audit/?type=invite");
  const table = page.getByRole("table");
  await expect(table.getByText("Invite accepted").first()).toBeVisible();
  await expect(table.getByText(`email: ${email}`).first()).toBeVisible();
  // The filter lives in the URL and survives a reload.
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Filter events" })).toHaveText("Invites");
});

const refusals = [
  {
    name: "an uninvited company account",
    email: () => uniqueEmail("stranger"),
    tid: TENANT,
    code: "not_invited",
    text: "hasn't been invited",
  },
  {
    name: "a non-company email",
    email: () => uniqueEmail("someone", "gmail.com"),
    tid: TENANT,
    code: "domain_not_allowed",
    text: "Only @aeternatechlabs.com",
  },
  {
    name: "another Microsoft tenant",
    email: () => uniqueEmail("outsider"),
    tid: OTHER_TENANT,
    code: "wrong_tenant",
    text: "Microsoft 365 organisation",
  },
];

for (const r of refusals) {
  test(`refuses ${r.name} and records it in the audit log`, async ({ page, browser }) => {
    const email = r.email();
    await signIn(page, { email, name: "Outside Person", tid: r.tid });
    await page.waitForURL(new RegExp(`/login/\\?error=${r.code}`));
    await expect(page.locator("main").getByRole("alert")).toContainText(r.text);
    expect((await page.request.get(`${API}/api/me`)).status()).toBe(401);

    const context = await browser.newContext();
    const admin = await context.newPage();
    await signInAsAdmin(admin);
    await admin.goto("/audit/?type=auth");
    const row = admin.getByRole("row").filter({ hasText: email });
    await expect(row.getByText("Sign-in refused")).toBeVisible();
    await expect(row).toContainText(`reason: ${r.code}`);
    await context.close();
  });
}

test("marketing sign-in opens Microsoft once and returning members see the dashboard link", async ({
  page,
}) => {
  await page.goto("/");
  await page.locator("header a.signin:visible").first().click();
  await completeMicrosoft(page, { ...ADMIN, tid: TENANT });
  await page.waitForURL("/home/");
  await page.goto("/tour/");
  await expect(page.locator("header a.signin:visible").first()).toHaveText("Open dashboard");
});

test("signing out ends the session", async ({ page }) => {
  await signInAsAdmin(page);
  await page.getByRole("button", { name: /Ravi M Admin|account menu/i }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL("/");
  await expect(page.locator("header a.signin").first()).toHaveText("Sign in");
  await page.goto("/home/");
  await page.waitForURL(/\/login\/$/);
  expect((await page.request.get(`${API}/api/me`)).status()).toBe(401);
});

test("an invalid invite link explains what to do", async ({ page }) => {
  await page.goto("/invite/?token=not-a-real-token-123456789");
  await expect(page.getByRole("heading", { name: "This invite can't be used" })).toBeVisible();
  await expect(page.locator("main").getByRole("alert")).toContainText("Ask an admin for a new one");
});
