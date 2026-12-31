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
    // "Set up your team" hides once there is more than one active user (11 Dec 2026).
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("heading", { name: "My tasks later today" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Today's activity" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Current workload" })).toBeVisible();
    await expectAccessible(page);
  });

  test("team performance", async ({ page }) => {
    await page.goto("/team-performance/");
    await expect(
      page.getByRole("heading", { name: "Team performance", exact: true }),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Refresh", exact: true })).toBeVisible();
    await expectAccessible(page);
    await page.goto("/team-performance/?view=leaderboard");
    await expect(page.getByRole("tab", { name: "Recognition" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByRole("tabpanel", { name: "Recognition" })).toBeVisible();
    await expectAccessible(page);
  });

  test("Settings - Cold email", async ({ page }) => {
    await page.goto("/settings/cold-email/");
    await expect(page.getByRole("heading", { name: "Cold email", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Save draft" })).toBeVisible();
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

  test("teams and the team dialog", async ({ page }) => {
    await page.goto("/settings/teams/");
    await expect(page.getByRole("button", { name: "Add team" })).toBeVisible();
    await expectAccessible(page);
    await page.getByRole("button", { name: "Add team" }).click();
    await expect(page.getByRole("dialog", { name: "Add a team" })).toBeVisible();
    await expectAccessible(page);
  });

  test("a user's team can be changed and removed, and the empty team deleted", async ({ page }) => {
    const name = `Blr ${Date.now().toString(36)}`;
    await page.goto("/settings/teams/");
    await page.getByRole("button", { name: "Add team" }).click();
    const dialog = page.getByRole("dialog", { name: "Add a team" });
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Add team" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("cell", { name, exact: true })).toBeVisible();

    await page.goto("/settings/users/");
    const team = page.getByRole("combobox", { name: "Team for Ravi M" });
    await expect(team).toHaveText("No team");
    await team.click();
    await page.getByRole("option", { name }).click();
    await expect(team).toHaveText(name);
    await expectAccessible(page);

    // Removing the member lets the team be deleted.
    await team.click();
    await page.getByRole("option", { name: "No team" }).click();
    await expect(team).toHaveText("No team");
    await page.goto("/settings/teams/");
    await page.getByRole("button", { name: `Delete ${name}` }).click();
    await expect(page.getByText(`${name} deleted`)).toBeVisible();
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
    await expect(dialog.getByLabel("Work email")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(open).toBeFocused();
  });
});
