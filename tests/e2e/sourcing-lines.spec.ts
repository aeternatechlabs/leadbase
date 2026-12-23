import { expect, test, type Page } from "@playwright/test";
import { API, signInAsAdmin } from "./support";

// Owner decision, 11 Dec 2026 (docs D3): a line chip filters only by line, so its count equals
// the rows it shows. The spec fills the Tech Labs pool itself through the fake Apify run.

const SECRET = "e2e-apify-webhook-secret-0123456789abcdef";
const TECH = "bl_tech_services";

async function csrf(page: Page) {
  const res = await page.request.get(`${API}/api/csrf`);
  return {
    origin: process.env.LB_ISOLATED ? "http://localhost:3308" : "http://localhost:3000",
    "x-csrf-token": ((await res.json()) as { token: string }).token,
  };
}

/** The number at the end of a chip's text, e.g. "Tech Labs services 12" → 12. */
const countOf = (text: string) => Number(/([\d,]+)\s*$/.exec(text.trim())?.[1]?.replace(/,/g, ""));

/** A released run puts the fake places (no website) in the Tech Labs pool. */
let fixtureIds: string[] = [];
test.afterEach(async ({ page }) => {
  if (!fixtureIds.length) return;
  const res = await page.request.post(API + "/api/sourcing/prospects/change-line", {
    headers: await csrf(page),
    data: { mode: "pool", ids: fixtureIds, toLineId: "bl_study_abroad" },
  });
  expect(res.ok()).toBe(true);
  fixtureIds = [];
});
async function fillTechPool(page: Page) {
  const h = await csrf(page);
  const name = `Line chips ${Date.now().toString(36)}`;
  const created = await page.request.post(`${API}/api/sourcing/searches`, {
    headers: h,
    data: {
      name,
      businessLineId: TECH,
      searchTerms: ["cafe"],
      categories: [],
      areas: ["Koramangala, Bengaluru, India"],
      website: "without",
      maxPlaces: 20,
      totalPlaces: 20,
      skipClosed: false,
      minRating: null,
      enrichmentRecords: 0,
      schedule: "off",
      scheduleDay: 1,
      autoRefill: false,
    },
  });
  expect(created.ok()).toBe(true);
  const searchId = ((await created.json()) as { search: { id: string } }).search.id;
  const started = await page.request.post(`${API}/api/sourcing/searches/${searchId}/run`, {
    headers: h,
  });
  expect(started.ok()).toBe(true);
  const runId = ((await started.json()) as { run: { id: string } }).run.id;
  const lastRun = async () => {
    const r = (await (await page.request.get(`${API}/api/sourcing/searches`)).json()) as {
      searches: { id: string; lastRun: { providerRunId: string; status: string } | null }[];
    };
    return r.searches.find((s) => s.id === searchId)?.lastRun;
  };
  const hook = await page.request.post(`${API}/webhooks/apify/${SECRET}`, {
    data: {
      eventType: "ACTOR.RUN.SUCCEEDED",
      eventData: { actorRunId: (await lastRun())?.providerRunId ?? "" },
    },
  });
  expect(hook.status()).toBe(200);
  await expect.poll(async () => (await lastRun())?.status).toBe("succeeded");
  const released = await page.request.post(`${API}/api/sourcing/runs/${runId}/review`, {
    headers: h,
    data: { action: "release" },
  });
  expect(released.ok()).toBe(true);
  const details = await page.request.get(API + "/api/sourcing/runs/" + runId);
  fixtureIds = ((await details.json()) as { prospects: { id: string }[] }).prospects.map(
    (p) => p.id,
  );
}

test("a line chip's count equals the rows it shows", async ({ page }) => {
  await signInAsAdmin(page);
  await fillTechPool(page);

  await page.goto("/sourcing/prospects/");
  await expect(page.getByRole("heading", { name: "Prospects", level: 1 })).toBeVisible();
  const lines = page.getByRole("combobox", { name: "Business line" });
  const pager = page.getByRole("navigation", { name: "Pages" });

  for (const lineName of [/^Tech Labs services/, /^All lines/]) {
    await lines.click();
    await page.getByRole("option", { name: lineName }).click();
    // The counts load with the list; wait for the select to show its number, e.g. "(12)".
    await expect(lines).toHaveText(lineName);
    await expect(lines).toHaveText(/\(\d[\d,]*\)\s*$/);
    const count = countOf((await lines.innerText()).replace(/[()]/g, ""));
    expect(count).toBeGreaterThan(0);
    // The list's total for this chip is the chip's own number.
    await expect(pager).toContainText(new RegExp(`of ${String(count)}(?!\\d)`));
  }
});

// Owner decision, 11 Dec 2026: a list keeps its filters for the browser tab when the user opens
// a record and comes back by its back link or the sidebar; a link with its own filters wins.
test("prospect filters survive opening a prospect and coming back", async ({ page }) => {
  await signInAsAdmin(page);
  await fillTechPool(page);

  await page.goto("/sourcing/prospects/");
  const line = page.getByRole("combobox", { name: "Business line" });
  await line.click();
  await page.getByRole("option", { name: /^Tech Labs services/ }).click();
  await page.getByRole("combobox", { name: "Own website" }).click();
  await page.getByRole("option", { name: "No" }).click();
  await expect(page).toHaveURL(/line=bl_tech_services/);
  await expect(page).toHaveURL(/website=no/);

  const chip = page.getByRole("list", { name: "Active filters" }).getByText("Own website: No");
  const expectFiltersKept = async () => {
    await expect(page).toHaveURL(/line=bl_tech_services/);
    await expect(page).toHaveURL(/website=no/);
    await expect(line).toHaveText(/^Tech Labs services/);
    await expect(chip).toBeVisible();
  };

  // The prospect page's back link.
  await page.getByRole("table").getByRole("link").first().click();
  await expect(page).toHaveURL(/\/sourcing\/prospects\/detail\//);
  await page.getByRole("main").getByRole("link", { name: "Prospects", exact: true }).click();
  await expectFiltersKept();

  // Away through the sidebar and back.
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Leads", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Leads", level: 1 })).toBeVisible();
  await nav.getByRole("link", { name: "Prospects", exact: true }).click();
  await expectFiltersKept();

  // A link that carries its own filters wins, and becomes the one remembered.
  await page.goto("/sourcing/prospects/?tab=to_call&states=KA,unknown");
  await expect(
    page.getByRole("list", { name: "Active filters" }).getByText("Karnataka, Unknown state"),
  ).toBeVisible();
  await expect(chip).toHaveCount(0);
  await page.goto("/sourcing/prospects/");
  await expect(page).toHaveURL(/tab=to_call/);
  await expect(page).toHaveURL(/states=KA(?:%2C|,)unknown/);
  await expect(page).not.toHaveURL(/website=no/);

  // Clearing the filters is remembered too.
  await page.goto("/sourcing/prospects/?website=no");
  await page.getByRole("button", { name: "Clear all" }).click();
  await expect(chip).toHaveCount(0);
  await page.goto("/sourcing/prospects/");
  await expect(page.getByRole("heading", { name: "Prospects", level: 1 })).toBeVisible();
  await expect(chip).toHaveCount(0);
  await expect(page).not.toHaveURL(/website=/);
});
