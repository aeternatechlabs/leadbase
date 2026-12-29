import { readdirSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectAccessible, signInAsAdmin } from "./support";

// The static app uses query parameters for record details. A bare URL exercises
// their "choose a record" states. The workflow specs exercise populated records.
const routes = readdirSync("frontend/src/app", { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => file.endsWith("/page.tsx"))
  .map((file) => file.slice(0, -"page.tsx".length));

test("Cold email keeps its controls inside the cards and opens the saved campaign", async ({
  page,
}) => {
  await signInAsAdmin(page);
  await page.route("**/api/settings/cold-email", (route) =>
    route.fulfill({
      json: {
        admin: true,
        config: null,
        boxes: [],
        campaigns: [
          {
            id: "saved-draft",
            name: "Existing sequence",
            businessLineId: "services",
            targets: [],
            industryIds: [],
            dailyNew: 10,
            subject: "Existing subject",
            steps: [{ day: 0, body: "Existing message" }],
            status: "draft",
          },
        ],
        lines: [{ id: "services", name: "Services", industries: [] }],
        usage: { usedUsd: 0, limitUsd: 10 },
      },
    }),
  );
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto("/settings/cold-email/");
  await expect(page.getByLabel("Campaign name")).toHaveValue("Existing sequence");
  const formCard = page
    .locator('[data-slot="settings-card"]')
    .filter({ hasText: "Sending and sourcing" });
  const inset = await formCard
    .getByLabel("Company postal address")
    .evaluate(
      (input) =>
        input.getBoundingClientRect().left - input.closest("section")!.getBoundingClientRect().left,
    );
  expect(inset).toBeGreaterThanOrEqual(16);
  await formCard.getByLabel("Company postal address").fill("Example business address");
  const update = page.waitForRequest(
    (request) =>
      request.method() === "PUT" && new URL(request.url()).pathname === "/api/settings/cold-email",
  );
  await formCard.getByRole("button", { name: "Save settings" }).click();
  expect((await update).postDataJSON()).toMatchObject({
    postalAddress: "Example business address",
  });
  await page.getByRole("combobox", { name: "Campaign", exact: true }).selectOption("");
  await expect(page.getByLabel("Campaign name")).toHaveValue("");
  await expectAccessible(page);
});

for (const group of ["(app)", "(auth)"]) {
  test(`shared layout reflows on every ${group} entry page`, async ({ page }) => {
    test.setTimeout(360_000);
    await page.emulateMedia({ reducedMotion: "reduce" });
    if (group === "(app)") await signInAsAdmin(page);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(`${page.url()} ${error.message}`));
    for (const file of routes.filter((path) => path.startsWith(group))) {
      const route = file.slice(group.length);
      await test.step(route, async () => {
        await page.goto(route);
        await page.locator("main").waitFor();
        await expect(page.locator('main [aria-busy="true"]')).toHaveCount(0);
        if (route === "/sourcing/prospects/detail/") {
          await expect(page.getByRole("link", { name: "View prospects" })).toHaveAttribute(
            "href",
            "/sourcing/prospects/",
          );
        }
        if (route === "/sourcing/searches/run/") {
          await expect(page.getByRole("link", { name: "View run history" })).toHaveAttribute(
            "href",
            "/sourcing/searches/?tab=runs",
          );
        }
        for (const width of [320, 390, 640, 768, 1024, 1280, 1440]) {
          await page.setViewportSize({ width, height: 800 });
          await page.evaluate(
            () =>
              new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
              ),
          );
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect.soft(overflow, `${route} at ${width}px`).toBeLessThanOrEqual(0);
          if (width === 390 || width === 1440) {
            try {
              await expectAccessible(page);
            } catch (error) {
              errors.push(`${route} at ${width}px ${String(error)}`);
            }
          }
        }
      });
    }
    expect(errors).toEqual([]);
  });
}
