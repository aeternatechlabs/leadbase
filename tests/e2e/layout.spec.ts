import { expect, test } from "@playwright/test";
import { signInAsAdmin, expectAccessible } from "./support";

test("account and settings are accessible from the header on desktop and phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 700 });
  await signInAsAdmin(page);

  const header = page.getByRole("banner");
  const account = header.getByRole("button", { name: /account menu/i });
  await expect(account).toBeVisible();
  await expect(header.getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Main" }).getByText("Settings")).toHaveCount(0);
  await account.press("Enter");
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();

  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/home/");
  await expect(header.getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
  await account.press("Enter");
  await page.getByRole("menuitem", { name: "Settings", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Users", level: 1 })).toBeVisible();
  await expect(
    page.locator("html").evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).resolves.toBe(true);
});

test("select and menu filters share the same default border", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await signInAsAdmin(page);
  await page.goto("/sourcing/prospects/");

  const filters = [
    page.getByRole("combobox", { name: "Source", exact: true }),
    page.getByRole("button", { name: "Category", exact: true }),
    page.getByRole("button", { name: "Filters", exact: true }),
  ];
  const borders = await Promise.all(
    filters.map((filter) =>
      filter.evaluate((el) => {
        const style = getComputedStyle(el);
        return `${style.borderTopWidth} ${style.borderTopStyle} ${style.borderTopColor}`;
      }),
    ),
  );
  expect(new Set(borders).size).toBe(1);
  expect(borders[0]).toMatch(/^1px solid /);
});

test("campaigns opens on plans and run history keeps its own filter state", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/sourcing/campaigns/");

  await expect(page.getByRole("tab", { name: "Campaign plans" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByRole("button", { name: "New campaign plan" })).toBeVisible();
  await page.goto("/sourcing/campaigns/?search=layout-check");
  await expect(page.getByRole("tab", { name: "Run history" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await page.getByRole("button", { name: "Clear filters" }).first().click();
  await expect(page).toHaveURL(/tab=runs$/);
  await expect(page.getByLabel("Search by name")).toBeEmpty();
});

test("mobile lead filters stay available while their controls are collapsed", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await signInAsAdmin(page);
  await page.goto("/leads/");

  const toggle = page.getByRole("button", { name: "Filters", exact: true });
  const filters = page.getByRole("group", { name: "Filters", exact: true });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.press("Enter");
  await expect(filters).toBeVisible();
  await toggle.press("Enter");
  const panelId = await toggle.getAttribute("aria-controls");
  const panel = page.locator(`[id=${JSON.stringify(panelId)}]`);
  await expect(panel).toHaveAttribute("inert", "");
  await expect
    .poll(() => panel.evaluate((el) => getComputedStyle(el).gridTemplateRows))
    .toBe("0px");
  await expect(toggle).toBeFocused();
});

test("prospect controls fit narrow screens and the last filter stays reachable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 720 });
  await signInAsAdmin(page);
  await page.goto("/sourcing/prospects/");
  await expect(page.getByRole("combobox", { name: "Work queue" })).toBeVisible();
  await page.getByRole("button", { name: "View options", exact: true }).click();
  await expect(page.getByRole("button", { name: "Columns" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Columns" })).toBeInViewport();
  await page.getByRole("button", { name: "Filters", exact: true }).click();
  const panel = page.locator('[data-slot="popover-content"]').filter({ hasText: "More filters" });
  const state = panel.getByLabel("Andhra Pradesh");
  await state.click();
  await expect(page).toHaveURL(/states=AP/);
  await expect(state).toBeChecked();
  const last = panel.getByRole("combobox").last();
  await last.scrollIntoViewIfNeeded();
  await expect(last).toBeInViewport();
  await expect(
    page.locator("html").evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).resolves.toBe(true);
});

test("company search choices stay separate, keyboard operable and readable", async ({ page }) => {
  await signInAsAdmin(page);
  await page.goto("/sourcing/searches/");
  await page.getByRole("button", { name: /Advanced filters/ }).click();
  const options = page.getByRole("group", { name: "Employee count" }).getByRole("checkbox");
  await expect(options).toHaveCount(7);
  for (const width of [320, 390, 768, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const dimensions = await options.evaluateAll((boxes) =>
      boxes.map((box) => {
        const row = box.closest("label")!;
        const rect = row.getBoundingClientRect();
        return {
          height: rect.height,
          fits: rect.left >= 0 && rect.right <= innerWidth && row.scrollWidth <= row.clientWidth,
        };
      }),
    );
    expect(dimensions.every((d) => d.height >= 44 && d.fits)).toBe(true);
    expect(await page.locator("html").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
      true,
    );
  }
  await options.first().press("Space");
  await expect(options.first()).toBeChecked();
  await expect(options.nth(1)).not.toBeChecked();
  await expectAccessible(page);
});

test("Settings navigation scrolls independently and the Work clock matches the current schedule", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 460 });
  await signInAsAdmin(page);
  const clockResponse = page.waitForResponse(
    (response) => response.url().endsWith("/api/unified/clock") && response.ok(),
  );
  await page.goto("/settings/sourcing/");
  const data = await (await clockResponse).json();
  const clock = page.getByRole("region", { name: "Work clock" });
  await expect(clock).toContainText(`${data.shift.start}–${data.shift.end}`);
  await expect(clock).toContainText(
    data.effectiveStartMinutes < data.effectiveEndMinutes
      ? `${data.effectiveStart}–${data.effectiveEnd}`
      : "None scheduled",
  );
  await expect(clock).toContainText(
    data.open
      ? "Open now"
      : data.holiday
        ? "Holiday"
        : !data.workingDay
          ? "Non-working day"
          : data.effectiveStartMinutes < data.effectiveEndMinutes
            ? "Closed now"
            : "No calling window",
  );
  await expect(clock.getByRole("link", { name: "Business hours" })).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Settings", exact: true });
  const before = await nav.evaluate((el) => ({ top: el.scrollTop, page: window.scrollY }));
  expect(await nav.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await nav.hover();
  await page.mouse.wheel(0, 1000);
  await expect.poll(() => nav.evaluate((el) => el.scrollTop)).toBeGreaterThan(before.top);
  expect(await page.evaluate(() => window.scrollY)).toBe(before.page);
  const integrations = nav.getByRole("link", { name: "Integrations", exact: true });
  await expect(integrations).toBeInViewport();
  await integrations.click();
  await expect(page.getByRole("heading", { name: "Integrations", level: 1 })).toBeVisible();
});
