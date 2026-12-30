import { expect, test } from "@playwright/test";
import {
  ADMIN,
  API,
  OTHER_TENANT,
  TENANT,
  completeMicrosoft,
  expectAccessible,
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
  await dialog.getByLabel("Work email").fill(email);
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

test("admin can copy and privately share a company invite link", async ({ page, browser }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInAsAdmin(page);
  await page.goto("/settings/users/");
  await page.getByRole("button", { name: "Invite colleague" }).click();
  const form = page.getByRole("dialog", { name: "Invite a colleague" });
  await form.getByLabel("Invite as a Microsoft guest").check();
  await expect(form.getByRole("button", { name: "Create invite link" })).toHaveCount(0);
  await form.getByLabel("Invite as a Microsoft guest").uncheck();
  const email = uniqueEmail("copy-link");
  await form.getByLabel("Work email").fill(email);
  await form.getByLabel("Role").click();
  await page.getByRole("option", { name: "Lead gen agent" }).click();
  await form.getByRole("button", { name: "Create invite link" }).click();

  const result = page.getByRole("dialog", { name: "Invite link created" });
  const input = result.getByLabel("Activation link");
  await expect(input).toBeFocused();
  const link = await input.inputValue();
  expect(new URL(link).pathname).toBe("/invite/");
  await expectAccessible(page);

  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await result.getByRole("button", { name: "Copy link" }).click();
  await expect(result.getByRole("status")).toHaveText("Link copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "writeText", {
      value: () => Promise.reject(new Error("Clipboard blocked")),
    });
  });
  await result.getByRole("button", { name: "Copy link" }).click();
  await expect(result.getByRole("status")).toContainText("Copy the selected link manually.");
  await expect(input).toBeFocused();
  expect(
    await input.evaluate((field: HTMLInputElement) =>
      field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0),
    ),
  ).toBe(link);

  await result.getByRole("button", { name: "Done" }).click();
  await expect(input).toHaveCount(0);
  await page.getByRole("button", { name: "Invite colleague" }).click();
  await expect(form.getByLabel("Work email")).toHaveValue("");
  await expect(input).toHaveCount(0);

  const colleague = await browser.newPage();
  try {
    await colleague.goto(link);
    await expect(colleague.getByRole("heading", { name: "Accept your invite" })).toBeVisible();
    await colleague.getByRole("button", { name: "Sign in with Microsoft" }).click();
    await colleague.waitForURL(/127\.0\.0\.1:4456/);
    await expect(colleague.getByLabel("Email")).toHaveValue(email);
    await completeMicrosoft(colleague, { name: "Belagavi Agent" });
    await colleague.waitForURL(/\/home\/$/);
  } finally {
    await colleague.close();
  }
});

test("invites an Entra guest through the existing user screen", async ({ page, browser }) => {
  await signInAsAdmin(page);
  await page.goto("/settings/users/");
  await page.getByRole("button", { name: "Invite colleague" }).click();
  const dialog = page.getByRole("dialog", { name: "Invite a colleague" });
  const email = uniqueEmail("guest", "partner.example");
  await dialog.getByLabel("Work email").fill(email);
  await dialog.getByLabel("Invite as a Microsoft guest").check();
  await dialog.getByLabel("Role").click();
  await page.getByRole("option", { name: "Viewer" }).click();
  await dialog.getByRole("combobox").nth(1).click();
  await page.getByRole("option", { name: "Partner CRM team" }).click();
  await dialog.getByRole("button", { name: "Aeterna Overseas" }).click();
  await dialog.getByRole("button", { name: "Tech Labs services" }).click();
  await dialog.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText("Invite sent")).toBeVisible();
  const mail = await latestEmailTo(email);
  const link = /http:\/\/127\.0\.0\.1:4456\/redeem\?id=[\w-]+/.exec(mail.text)?.[0];
  if (!link) throw new Error("Missing guest redemption link");

  const context = await browser.newContext();
  const guest = await context.newPage();
  await guest.goto(link);
  await expect(guest.getByRole("heading", { name: "Accept your invite" })).toBeVisible();
  await guest.getByRole("button", { name: "Sign in with Microsoft" }).click();
  await completeMicrosoft(guest, { name: "Partner Agent" });
  await guest.waitForURL(/\/home\/$/);
  await expect(guest.getByRole("heading", { level: 1 })).toContainText("Partner");
  const response = await guest.request.get(API + "/api/me");
  expect(response.status()).toBe(200);
  expect((await response.json()).user).toMatchObject({
    email,
    isGuest: true,
    businessLineIds: expect.arrayContaining(["bl_study_abroad", "bl_tech_services"]),
  });
  expect((await guest.request.get(API + "/api/leads/export")).status()).toBe(403);
  await expect(guest.getByRole("link", { name: "Find leads", exact: true })).toHaveCount(0);
  expect((await guest.request.get(API + "/api/sourcing/searches")).status()).toBe(403);
  const roles = (await (await page.request.get(API + "/api/roles")).json()).roles as {
    id: string;
    name: string;
  }[];
  const leadRole = roles.find((role) => role.name === "Lead gen team lead");
  if (!leadRole) throw new Error("Lead gen team lead role missing");
  const userId = (await response.json()).user.id as string;
  const csrf = (await (await page.request.get(API + "/api/csrf")).json()).token as string;
  const updated = await page.request.patch(API + "/api/users/" + userId, {
    headers: { origin: new URL(page.url()).origin, "x-csrf-token": csrf },
    data: { roleId: leadRole.id },
  });
  expect(updated.status()).toBe(200);
  await guest.reload();
  await guest.getByRole("link", { name: "Find leads", exact: true }).click();
  await expect(guest.getByRole("heading", { name: "Find leads", exact: true })).toBeVisible();
  expect((await guest.request.get(API + "/api/unified/campaigns")).status()).toBe(200);
  await guest.getByRole("link", { name: "Dialer", exact: true }).click();
  await expect(guest.getByRole("button", { name: "My leads" })).toBeVisible();
  await expect(guest.getByRole("button", { name: "My prospects" })).toBeVisible();
  await context.close();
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
    text: "an invited Microsoft guest account",
  },
  {
    name: "another Microsoft tenant",
    email: () => uniqueEmail("outsider"),
    tid: OTHER_TENANT,
    code: "wrong_tenant",
    text: "redeem your Microsoft guest invitation",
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
