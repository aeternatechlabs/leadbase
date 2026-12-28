import { expect, test } from "@playwright/test";
import { expectAccessible, signInAsAdmin } from "./support";

test.beforeEach(async ({ page }) => {
  await signInAsAdmin(page);
});

test("the shell reports loading while waiting for the session", async ({ page }) => {
  let resume!: () => void;
  const waiting = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route("**/api/me", async (route) => {
    await waiting;
    await route.continue();
  });
  try {
    await page.goto("/leads/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("status").filter({ hasText: "Loading Leadbase" })).toBeAttached();
    await expectAccessible(page);
  } finally {
    resume();
  }
  await expect(page.getByRole("heading", { name: "Leads", exact: true })).toBeVisible();
});

test("single-key shortcuts can be disabled in the account menu and stay off after reload", async ({
  page,
}) => {
  await page.goto("/leads/");
  const search = page.locator("#global-search");
  await expect(search).toBeVisible();
  await page.keyboard.press("/");
  await expect(search).toBeFocused();
  await page.getByRole("button", { name: /account menu/i }).click();
  await page.getByRole("menuitemcheckbox", { name: "Single-key shortcuts" }).click();
  await page.reload();
  await expect(search).toBeVisible();
  await page.keyboard.press("/");
  await expect(search).not.toBeFocused();
});

test("New lead brings the first error into view and returns focus on Escape", async ({ page }) => {
  await page.goto("/leads/");
  // Hold the first animation frame while checking opacity, focus and contrast.
  await page.addStyleTag({
    content:
      '[data-slot="dialog-content"][data-state="open"] { animation-delay: 30s; animation-fill-mode: backwards; }',
  });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const opener = page.getByRole("button", { name: "New lead", exact: true });
    await opener.press("Enter");
    const dialog = page.getByRole("dialog", { name: "New lead" });
    await expect(dialog).toHaveCSS("opacity", "1");
    await dialog.getByRole("button", { name: "Add lead" }).click();
    const name = dialog.getByRole("textbox", { name: "Name", exact: true });
    await expect(name).toBeFocused();
    await expect(name).toBeInViewport();
    await expect(name).toHaveAccessibleDescription("Enter a name.");
    await expectAccessible(page);
    await page.keyboard.press("Escape");
    await expect(opener).toBeFocused();
  }
});

test("lead results keep the next action in view and support compact sorting", async ({ page }) => {
  const now = new Date().toISOString();
  await page.route("**/api/leads{,?*}", (route) =>
    route.fulfill({
      json: {
        total: 1,
        leads: [
          {
            id: "demo",
            stage: "qualified",
            source: "website",
            serviceInterest: [],
            nextActionAt: now,
            owner: { id: "owner", name: "Sales team" },
            contact: {
              name: "Example Customer",
              phone: null,
              email: null,
              company: null,
              tags: [],
            },
            createdAt: now,
            updatedAt: now,
          },
        ],
      },
    }),
  );
  await page.goto("/leads/");
  for (const width of [320, 390, 640, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const name = page.getByRole("link", { name: "Example Customer" });
    await expect(name).toBeVisible();
    if (width < 640) {
      await expect(page.getByRole("list", { name: "Leads" })).toBeVisible();
      await expect.poll(async () => (await name.boundingBox())?.y).toBeLessThan(350);
      await expect(page.getByRole("combobox", { name: "Sort leads" })).toBeVisible();
    } else {
      await expect(page.getByRole("columnheader", { name: /Next action/ })).toBeInViewport({
        ratio: 1,
      });
    }
    expect(await page.locator("html").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  }
  await page.setViewportSize({ width: 390, height: 800 });
  await page.getByRole("button", { name: "View options" }).click();
  await expect(page.getByRole("button", { name: "Views", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Columns" })).toHaveCount(0);
  await page.getByRole("combobox", { name: "Sort leads" }).click();
  await page.getByRole("option", { name: /Name Z/ }).click();
  await expect(page).toHaveURL(/sort=-name/);
  await page.setViewportSize({ width: 1440, height: 800 });
  await expect(page.getByRole("columnheader", { name: /Sort by Name/ })).toHaveAttribute(
    "aria-sort",
    "descending",
  );
  await page.getByRole("button", { name: "Sort by Stage" }).click();
  await expect(page).toHaveURL(/sort=stage/);
  await page.getByRole("button", { name: "Clear Stage sort" }).click();
  await expect(page).toHaveURL(/sort=-createdAt/);
});

test("Tasks and People keep their view controls available on a narrow phone", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/tasks/");
  const views = page.getByRole("combobox", { name: "Show tasks" });
  await expect(views).toBeInViewport();
  await views.press("Enter");
  await page.getByRole("option", { name: "Done", exact: true }).click();
  await expect(page).toHaveURL(/status=done/);
  await expect(views).toContainText("Done");

  await page.goto("/settings/users/");
  const search = page.getByRole("search", { name: "Filter people" });
  const filters = search.getByRole("button", { name: /^Filters(?: \(\d+\))?$/ });
  const status = search.getByLabel("Status", { exact: true });
  await expect(filters).toHaveAttribute("aria-expanded", "false");
  await expect(status).not.toBeInViewport();
  await filters.press("Enter");
  await status.selectOption("deactivated");
  await filters.press("Enter");
  await expect(filters).toHaveAccessibleName("Filters (1)");
  await expect(filters).toBeFocused();
});
