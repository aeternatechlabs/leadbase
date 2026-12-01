import { expect, test, type Page } from "@playwright/test";
import { API, expectAccessible, signInAsAdmin } from "./support";

// Phase 8A done check (MASTER-PLAN §20), offline: Apify is a fake in the e2e server
// (backend/test/fake-integrations.ts) that finishes every run with three places, one with no
// phone. The spec posts Apify's run webhook itself; the server then fetches the run.

/** The e2e API's test-only Apify webhook secret (backend/test/e2e-server.ts). */
const SECRET = "e2e-apify-webhook-secret-0123456789abcdef";
const TECH = "bl_tech_services";

async function csrf(page: Page) {
  const res = await page.request.get(`${API}/api/csrf`);
  return {
    origin: "http://localhost:3000",
    "x-csrf-token": ((await res.json()) as { token: string }).token,
  };
}

test("a search runs, fills the pool, shares it out by line, and calls stay blocked", async ({
  page,
}) => {
  await signInAsAdmin(page);
  const me = (await (await page.request.get(`${API}/api/me`)).json()) as { user: { id: string } };
  // The admin works the Tech Labs line, on duty, with a mobile for the dialer.
  const h = await csrf(page);
  expect(
    (
      await page.request.patch(`${API}/api/users/${me.user.id}`, {
        headers: h,
        data: { mobileE164: "+919676223939" },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await page.request.patch(`${API}/api/sourcing/agents/${me.user.id}`, {
        headers: h,
        data: { businessLineIds: [TECH], onDuty: true },
      })
    ).ok(),
  ).toBe(true);

  // 1. Searches: a new search through the dialog. A unique name keeps the spec repeatable.
  const name = `Koramangala cafes ${Date.now().toString(36)}`;
  await page.goto("/sourcing/searches/");
  await expect(page.getByRole("heading", { name: "Searches", level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "New search" }).first()).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "New search" }).first().click();
  const dialog = page.getByRole("dialog", { name: "New search" });
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByLabel("Business line").click();
  await page.getByRole("option", { name: "Tech Labs services" }).click();
  await dialog.getByLabel("Search terms").fill("cafe");
  await dialog.getByLabel("Google categories").fill("Cafe");
  await dialog.getByLabel("Areas").fill("Koramangala, Bengaluru, India");
  await dialog.getByLabel("Max places per term").fill("20");
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Save search" }).click();
  const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });
  await expect(card).toBeVisible();
  await expect(card.getByText("Schedule off")).toBeVisible();

  // 2. Run now shows the estimate and the cap before the run.
  await card.getByRole("button", { name: "Run now" }).click();
  const run = page.getByRole("dialog", { name: `Run “${name}” now?` });
  await expect(run.getByText("Charge cap for this run")).toBeVisible();
  await expect(run.getByText("$1.00")).toBeVisible();
  await expectAccessible(page);
  await run.getByRole("button", { name: "Run now" }).click();
  await expect(run).toBeHidden();

  // 3. Apify reports the run finished; the server fetches it and imports the places.
  const list = (await (await page.request.get(`${API}/api/sourcing/searches`)).json()) as {
    searches: { lastRun: { providerRunId: string } }[];
  };
  const runId = list.searches[0]?.lastRun.providerRunId ?? "";
  const hook = await page.request.post(`${API}/webhooks/apify/${SECRET}`, {
    data: { eventType: "ACTOR.RUN.SUCCEEDED", eventData: { actorRunId: runId } },
  });
  expect(hook.status()).toBe(200);
  // The import runs in a job after the 200; wait for it before reloading.
  await expect
    .poll(async () => {
      const r = (await (await page.request.get(`${API}/api/sourcing/searches`)).json()) as {
        searches: { name: string; lastRun: { status: string } | null }[];
      };
      return r.searches.find((s) => s.name === name)?.lastRun?.status;
    })
    .toBe("succeeded");
  await page.reload();
  await expect(card.getByText(/3 new, 0 duplicates/)).toBeVisible();

  // 4. The default prospect view shows only places with a phone, shared out to the agent.
  await page.goto("/sourcing/prospects/");
  await expect(page.getByRole("heading", { name: "Prospects", level: 1 })).toBeVisible();
  const table = page.getByRole("table");
  await expect(table.getByRole("link", { name: "Third Wave Coffee" }).first()).toBeVisible();
  await expect(table.getByRole("link", { name: "Koramangala Bakes" }).first()).toBeVisible();
  await expect(table.getByText("No Phone Kitchen")).toHaveCount(0);
  await expect(table.getByText("Untouched").first()).toBeVisible();
  await expectAccessible(page);

  // 5. Calling a prospect is blocked until the 140 number is set and Prospect calls is on.
  await table.getByRole("link", { name: "Third Wave Coffee" }).first().click();
  await expect(page.getByRole("heading", { name: "Third Wave Coffee", level: 1 })).toBeVisible();
  await expect(page.getByRole("status").getByText(/Prospect calls are off/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Call", exact: true })).toBeDisabled();
  await expectAccessible(page);

  // 6. Team performance and Settings → Lead sourcing.
  await page.goto("/team-performance/");
  await expect(page.getByRole("heading", { name: "Team performance", level: 1 })).toBeVisible();
  // Both seeded admins can work prospects; check the signed-in one's progress card.
  const today = page.getByRole("region", { name: "Today" }).getByRole("listitem");
  await expect(today.filter({ hasText: "Ravi M" }).getByText("0 of 20 worked")).toBeVisible();
  await expectAccessible(page);

  await page.goto("/settings/sourcing/");
  await expect(page.getByRole("heading", { name: "Lead sourcing", level: 1 })).toBeVisible();
  await expect(page.getByLabel("Daily limit per agent")).toHaveValue("20");
  // A setting saves from the UI and takes effect: the progress card follows the new limit.
  await page.getByLabel("Daily limit per agent").fill("25");
  await page.getByRole("button", { name: "Save lead sourcing settings" }).click();
  await expect(page.getByText("Lead sourcing settings saved")).toBeVisible();
  await page.goto("/team-performance/");
  await expect(
    page.getByRole("region", { name: "Today" }).getByRole("listitem").filter({ hasText: "Ravi M" }),
  ).toContainText("0 of 25 worked");
  await page.goto("/settings/sourcing/");
  await page.getByLabel("Daily limit per agent").fill("20");
  await page.getByRole("button", { name: "Save lead sourcing settings" }).click();
  await expect(page.getByText("Lead sourcing settings saved")).toBeVisible();
  const lineList = page.getByRole("region", { name: "Business lines and their stages" });
  await expect(lineList.getByText("Study abroad (UniCompass)")).toBeVisible();
  await expect(lineList.getByText(/Counselling booked → Application → Offer → Visa/)).toBeVisible();
  await expectAccessible(page);
});
