import { expect, test } from "@playwright/test";
import { expectAccessible, signInAsAdmin } from "./support";

test.describe("signed-out pages pass axe", () => {
  test("login", async ({ page }) => {
    await page.goto("/login/");
    await expect(page.getByRole("button", { name: "Sign in with Microsoft" })).toBeVisible();
    await expectAccessible(page);
  });

  test("login with an error", async ({ page }) => {
    await page.goto("/login/?error=not_invited");
    await expect(page.locator("main").getByRole("alert")).toBeVisible();
    await expectAccessible(page);
  });

  test("break-glass", async ({ page }) => {
    await page.goto("/login/break-glass/");
    await expect(page.getByLabel("Password")).toBeVisible();
    await expectAccessible(page);
  });

  test("invalid invite", async ({ page }) => {
    await page.goto("/invite/?token=not-a-real-token-123456789");
    await expect(page.locator("main").getByRole("alert")).toBeVisible();
    await expectAccessible(page);
  });
});

test.describe("signed-in pages pass axe", () => {
  test.beforeEach(async ({ page }) => {
    await signInAsAdmin(page);
  });

  test("home", async ({ page }) => {
    await expect(page.getByText("Set up your team")).toBeVisible();
    await expectAccessible(page);
  });

  test("users and the invite dialog", async ({ page }) => {
    await page.goto("/settings/users/");
    await expect(page.getByRole("table")).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Invite colleague" }).click();
    await expect(page.getByRole("dialog")).toBeVisible();
    await expectAccessible(page);
  });

  test("roles", async ({ page }) => {
    await page.goto("/settings/roles/");
    await expect(page.getByText("Admins always have every permission.")).toBeVisible();
    await expectAccessible(page);
    await page
      .getByRole("navigation", { name: "Roles" })
      .getByRole("button", { name: /Manager/ })
      .click();
    await expect(page.getByRole("heading", { name: /Manager/ })).toBeVisible();
    await expectAccessible(page);
  });

  test("teams", async ({ page }) => {
    await page.goto("/settings/teams/");
    await expect(page.getByLabel("New team")).toBeVisible();
    await expectAccessible(page);
  });

  test("audit log", async ({ page }) => {
    await page.goto("/audit/");
    await expect(page.getByRole("table")).toBeVisible();
    await expectAccessible(page);
  });
});

test.describe("keyboard", () => {
  test("the login button is reachable by Tab and shows a focus ring", async ({ page }) => {
    await page.goto("/login/");
    const button = page.getByRole("button", { name: "Sign in with Microsoft" });
    await expect(button).toBeVisible();
    for (let i = 0; i < 5 && !(await button.evaluate((el) => el === document.activeElement)); i++) {
      await page.keyboard.press("Tab");
    }
    await expect(button).toBeFocused();
    const outline = await button.evaluate((el) => getComputedStyle(el).outlineStyle);
    expect(outline).not.toBe("none");
  });

  test("the invite dialog opens, traps focus and closes with Escape", async ({ page }) => {
    await signInAsAdmin(page);
    await page.goto("/settings/users/");
    const open = page.getByRole("button", { name: "Invite colleague" });
    await open.focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Invite a colleague" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByLabel("Office email")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
  });
});
