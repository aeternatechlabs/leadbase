import { expect, test, type Page } from "@playwright/test";
import { API, expectAccessible, signInAsAdmin } from "./support";

// Company search v2 (blueprint 17 Dec 2026), offline. The e2e server fakes Apify: every Maps
// run finishes with three Koramangala places (Third Wave Coffee, Koramangala Bakes, No Phone
// Kitchen). The spec posts the Apify webhook itself, as in sourcing.spec.ts.

async function inspect(page: Page, view: string) {
  if (!process.env.LB_ISOLATED) return;
  const old = page.viewportSize();
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate(() => document.fonts.ready.then(() => true));
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
    if (view === "blocked")
      await page
        .getByRole("button", { name: "Search leads" })
        .evaluate((el) => el.scrollIntoView({ block: "center" }));
    if (view === "review" || view === "results")
      expect(
        await page
          .getByRole("button", { name: /Koramangala Bakes/ })
          .first()
          .evaluate((el) => el.clientWidth),
      ).toBeGreaterThan(145);
    await page.screenshot({
      path: ".outbox/visual/" + view + "-" + String(width) + ".png",
      animations: "disabled",
    });
  }
  if (old) await page.setViewportSize(old);
}
const SECRET = "e2e-apify-webhook-secret-0123456789abcdef";

async function csrf(page: Page) {
  const res = await page.request.get(`${API}/api/csrf`);
  return {
    origin: process.env.LB_ISOLATED ? "http://localhost:3308" : "http://localhost:3000",
    "x-csrf-token": ((await res.json()) as { token: string }).token,
  };
}

/** Wait for the run to reach Apify, post its webhook, and wait for the batch to finish. */
async function finishRootRun(page: Page, runId: string) {
  let apifyRunId = "";
  await expect
    .poll(async () => {
      const r = (await (
        await page.request.get(`${API}/api/sourcing/runs/${runId}/companies`)
      ).json()) as { runs: { providerRunId: string | null }[] };
      apifyRunId = r.runs.find((x) => x.providerRunId)?.providerRunId ?? "";
      return apifyRunId;
    })
    .not.toBe("");
  const hook = await page.request.post(`${API}/webhooks/apify/${SECRET}`, {
    data: { eventType: "ACTOR.RUN.SUCCEEDED", eventData: { actorRunId: apifyRunId } },
  });
  expect(hook.status()).toBe(200);
  await expect
    .poll(async () => {
      const r = (await (
        await page.request.get(`${API}/api/sourcing/runs/${runId}/companies`)
      ).json()) as { batch: { state: string } };
      return r.batch.state;
    })
    .toBe("completed");
}

test("company search finds companies, corrects evidence and keeps settings readable", async ({
  page,
}) => {
  test.setTimeout(120000);
  await signInAsAdmin(page);
  const h = await csrf(page);
  const rollout = await page.request.put(`${API}/api/sourcing/v2/rollout`, {
    headers: h,
    data: { discovery: false, manualAssignment: false, enrichment: false, release: false },
  });
  expect(rollout.status(), await rollout.text()).toBe(200);
  await page.goto("/settings/sourcing/?section=sources");
  await page.getByRole("button", { name: "Edit approval" }).click();
  await page.getByLabel("Approval reference").fill("Synthetic browser Maps approval");
  await page.getByRole("button", { name: "Save approval" }).click();
  await expect(page.getByText("Search source approval saved")).toBeVisible();
  const enableSearch = page.getByRole("switch", { name: "Enable lead search and assignment" });
  await expect(enableSearch).not.toBeChecked();
  await enableSearch.click();
  await expect(enableSearch).toBeChecked();

  {
    // The default line's rule decides which website option applies.
    const draft = {
      terms: ["cafe"],
      locations: [{ country: "IN", state: "Karnataka", city: "Bengaluru" }],
      companyLimit: 5,
      filters: {
        website: "any",
        employeeRanges: [],
        industries: [],
        exclude: [],
        minimumRating: null,
        categories: [],
      },
    };
    const pv = (await (
      await page.request.post(`${API}/api/sourcing/company-searches/preview`, {
        headers: h,
        data: draft,
      })
    ).json()) as { line?: { websiteRule?: string } };
    const rule = pv.line?.websiteRule ?? "any";

    // 1. One compact form above the list.
    await page.goto("/sourcing/searches/");
    await expect(page.getByRole("heading", { name: "Find leads" })).toBeVisible();
    const searchForm = page.getByRole("region", { name: "Business search" });
    await expect(searchForm.getByRole("alert")).toHaveCount(0);
    await expect(searchForm.getByRole("button", { name: /More filters/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    await expectAccessible(page);
    await inspect(page, "empty");
    await page.getByLabel("Business type or keywords").fill("cafe");
    await page.locator("#cs-state").focus();
    await page.locator("#cs-state").blur();
    await expect(page.locator("#cs-state-error")).toBeVisible();
    await page.locator("#cs-state").selectOption({ label: "Karnataka" });
    await expect(page.locator("#cs-state-error")).toHaveCount(0);
    await page.getByLabel("City or area").fill("Bengaluru");
    await page.getByLabel("Number of leads").fill("5");
    if (rule === "any") {
      await searchForm.getByRole("button", { name: /More filters/ }).click();
      await page.getByRole("combobox", { name: "Website" }).click();
      await page.getByRole("option", { name: "No website listed" }).click();
    }
    await expect(page.getByText("Maximum charge")).toBeVisible();
    await expect(page.getByText(/Search service: Google Maps/)).toBeVisible();
    const findButton = page.getByRole("button", { name: "Search leads" });
    await expect(findButton).toBeEnabled();
    if (
      (await page.getByRole("button", { name: /More filters/ }).getAttribute("aria-expanded")) ===
      "true"
    )
      await page.getByRole("button", { name: /More filters/ }).click();
    await inspect(page, "search");
    await findButton.click();
    await page.waitForURL(/\/sourcing\/searches\/run\/\?id=/);
    const runId = new URL(page.url()).searchParams.get("id") ?? "";

    // 2. Apify finishes; the server imports the company rows.
    await finishRootRun(page, runId);

    // 3. Results: three companies, two with a phone, one without.
    await page.reload();
    await page.getByRole("button", { name: "All results" }).click();
    await expect(page.getByText("2 companies", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Third Wave Coffee").first()).toBeVisible();
    await expect(page.getByText("Koramangala Bakes").first()).toBeVisible();
    await expect(page.getByText("No Phone Kitchen")).toHaveCount(0);
    await inspect(page, "results");
    await expectAccessible(page);

    // 4. A dated website correction that conflicts with the search moves the company to review.
    const conflict = rule === "with" ? "No website listed" : "Website listed";
    const restore = rule === "with" ? "Website listed" : "No website listed";
    const resultRow = page.getByRole("listitem").filter({ hasText: "Koramangala Bakes" });
    await resultRow.getByRole("button", { name: /Koramangala Bakes/ }).click();
    await resultRow.getByText("Source and review details", { exact: true }).click();
    await resultRow.getByLabel("Source", { exact: true }).fill("Business owner");
    await resultRow.getByLabel("Date checked", { exact: true }).last().fill("2026-12-22");
    await page.getByRole("button", { name: conflict, exact: true }).click();
    await page.getByRole("button", { name: "Needs review" }).click();
    await expect(page.getByRole("heading", { name: /Needs confirmation \(1\)/ })).toBeVisible();
    await inspect(page, "review");
    // 5. A second correction restores it. It stays saved after reload.
    const reviewSection = page
      .locator("section")
      .filter({ has: page.getByRole("heading", { name: /Needs confirmation/ }) });
    const reviewRow = reviewSection.getByRole("listitem").filter({ hasText: "Koramangala Bakes" });
    await reviewRow.getByRole("button", { name: /Koramangala Bakes/ }).click();
    await reviewRow.getByText("Source and review details", { exact: true }).click();
    await reviewRow.getByLabel("Source", { exact: true }).fill("Google Business Profile");
    await reviewRow.getByLabel("Date checked", { exact: true }).last().fill("2026-12-22");
    await page.getByRole("button", { name: restore, exact: true }).click();
    await expect(page.getByRole("heading", { name: /Needs confirmation \(1\)/ })).toBeHidden();
    await page.reload();
    await expect(page.getByRole("heading", { name: /Needs confirmation \(1\)/ })).toBeHidden();
    await page.getByRole("button", { name: "All results" }).click();
    await expect(page.getByText("2 companies", { exact: true }).first()).toBeVisible();

    // 6. Settings: the retained Maps controls stay readable and accessible.
    await page.goto("/settings/sourcing/");
    const sourcesTab = page.getByRole("button", { name: "Google Maps" });
    await expect(sourcesTab).toBeVisible();
    await sourcesTab.click();
    await expect(
      page.getByRole("switch", { name: "Enable lead search and assignment" }),
    ).toBeChecked();
    await inspect(page, "settings");
    await expect(page.getByText("Daily planner & budget", { exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Legacy automation administration" })).toHaveCount(
      0,
    );
    await expectAccessible(page);
    await page.goto("/settings/sourcing/legacy/");
    await expect(page).toHaveURL(/\/settings\/sourcing\/\?section=sources/);
  }
});

for (const width of [390, 768, 1280]) {
  test(`company search form fits at ${String(width)} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await signInAsAdmin(page);
    const h = await csrf(page);
    await page.request.put(`${API}/api/sourcing/v2/rollout`, {
      headers: h,
      data: { discovery: true, enrichment: false, release: false },
    });
    await page.goto("/sourcing/searches/");
    await expect(page.getByRole("heading", { name: "Find leads" })).toBeVisible();
    await page.getByRole("button", { name: "More filters" }).press("Enter");
    await expect(page.getByLabel("Raw row ceiling")).toHaveCount(0);
    await page.getByLabel("Business type or keywords").fill("machinery manufacturers");
    await page.locator("#cs-state").selectOption({ label: "Karnataka" });
    await page.getByLabel("City or area").fill("Bengaluru");
    const leadLimit = page.getByLabel("Number of leads");
    await expect(leadLimit).toHaveAttribute("max", "100000");
    await leadLimit.fill("5");
    await expect(page.getByText("Maximum charge")).toBeVisible();
    await expect(page.getByRole("button", { name: "Search leads" })).toBeEnabled();
    if (width === 390) {
      const website = page.getByRole("combobox", { name: "Website" });
      if (await website.isVisible()) {
        await website.click();
        await page.getByRole("option", { name: "No website listed" }).click();
      }
      await expect(page.getByLabel("What do you want to find?")).toHaveCount(0);
      await expect(page.getByLabel("PIN code")).toBeVisible();
      await inspect(page, "maps-mobile");
      await expect(page.getByRole("button", { name: "Search leads" })).toBeEnabled();
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
    ).toBe(true);
    // Review the whole form from the top; a scrolled-down target can be clipped in axe's size check.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expectAccessible(page);
  });
}
