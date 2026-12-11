import { expect, test, type Page } from "@playwright/test";
import { API, signInAsAdmin } from "./support";

// Owner decision, 11 Dec 2026 (docs D3): a line chip filters only by line, so its count equals
// the rows it shows. The spec fills the Tech Labs pool itself through the fake Apify run.

const SECRET = "e2e-apify-webhook-secret-0123456789abcdef";
const TECH = "bl_tech_services";

async function csrf(page: Page) {
  const res = await page.request.get(`${API}/api/csrf`);
  return {
    origin: "http://localhost:3000",
    "x-csrf-token": ((await res.json()) as { token: string }).token,
  };
}

/** The number at the end of a chip's text, e.g. "Tech Labs services 12" → 12. */
const countOf = (text: string) => Number(/([\d,]+)\s*$/.exec(text.trim())?.[1]?.replace(/,/g, ""));

test("a line chip's count equals the rows it shows", async ({ page }) => {
  // Wide enough for the line buttons; narrower bars show the line select instead.
  await page.setViewportSize({ width: 1600, height: 900 });
  await signInAsAdmin(page);
  const h = await csrf(page);

  // A released run puts the fake places in the Tech Labs pool.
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

  await page.goto("/sourcing/prospects/");
  await expect(page.getByRole("heading", { name: "Prospects", level: 1 })).toBeVisible();
  const lines = page.getByRole("group", { name: "Business line" });
  const pager = page.getByRole("navigation", { name: "Pages" });

  for (const chipName of [/^Tech Labs services/, /^All lines/]) {
    const chip = lines.getByRole("button", { name: chipName });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    // The counts load with the list; wait for the chip to show its number.
    await expect(chip).toHaveText(/\d\s*$/);
    const count = countOf(await chip.innerText());
    expect(count).toBeGreaterThan(0);
    // The list's total for this chip is the chip's own number.
    await expect(pager).toContainText(new RegExp(`of ${String(count)}(?!\\d)`));
  }
});
