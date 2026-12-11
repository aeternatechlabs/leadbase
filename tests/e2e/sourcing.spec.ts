import { expect, test, type Page } from "@playwright/test";
import {
  API,
  completeMicrosoft,
  expectAccessible,
  latestEmailTo,
  signInAsAdmin,
  uniqueEmail,
} from "./support";

// Phase 8A done check (MASTER-PLAN §20), offline: Apify is a fake in the e2e server
// (backend/test/fake-integrations.ts) that finishes every run with three places, one with no
// phone. The spec posts Apify's run webhook itself; the server then fetches the run.
// Only lead-generation agents receive prospects; the admin supervises (owner decision, 2 Dec 2026).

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

type AgentRow = { id: string; email: string };

test("a search fills the pool, only agents receive prospects, and calls stay blocked", async ({
  page,
  browser,
}) => {
  await signInAsAdmin(page);

  // 0. Invite a lead gen agent, who signs in.
  const email = uniqueEmail("asha");
  const agentName = `Asha ${Date.now().toString(36)}`;
  await page.goto("/settings/users/");
  await page.getByRole("button", { name: "Invite colleague" }).click();
  const invite = page.getByRole("dialog", { name: "Invite a colleague" });
  await invite.getByLabel("Office email").fill(email);
  await invite.getByLabel("Role").click();
  await page.getByRole("option", { name: "Lead gen agent" }).click();
  await invite.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText("Invite sent")).toBeVisible();
  const link = /http:\/\/localhost:3000\/invite\/\?token=[\w%-]+/.exec(
    (await latestEmailTo(email)).text,
  )?.[0];
  const context = await browser.newContext();
  const agent = await context.newPage();
  await agent.goto(link ?? "");
  await agent.getByRole("button", { name: "Sign in with Microsoft" }).click();
  await completeMicrosoft(agent, { name: agentName });
  await agent.waitForURL(/localhost:3000\/home\/$/);

  // The admin gives the agent the Tech Labs line and puts them on duty. Agents left by earlier
  // runs on this server are paused, so the new prospects go to this agent.
  const h = await csrf(page);
  const agents = (
    (await (await page.request.get(`${API}/api/sourcing/agents`)).json()) as { agents: AgentRow[] }
  ).agents;
  const me = agents.find((a) => a.email === email);
  expect(me).toBeTruthy();
  for (const a of agents) {
    const res = await page.request.patch(`${API}/api/sourcing/agents/${a.id}`, {
      headers: h,
      data:
        a.id === me?.id
          ? { businessLineIds: [TECH], onDuty: true, sourcingPaused: false }
          : { sourcingPaused: true },
    });
    expect(res.ok()).toBe(true);
  }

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
  // A line with a website rule sets the search's option (owner decision, 11 Dec 2026).
  await expect(
    dialog.getByText("Set by the Tech Labs services rule: Without their own website"),
  ).toBeVisible();
  await dialog.getByLabel("Search terms").fill("cafe");
  // Categories are optional and picked from Google's own list.
  await dialog.getByLabel("Search Google categories").fill("cafe");
  await dialog.getByRole("button", { name: "cafe", exact: true }).click();
  await expect(
    dialog
      .getByRole("list", { name: "Chosen categories" })
      .getByRole("button", { name: "Remove cafe" }),
  ).toBeVisible();
  // Areas is a tag input: type, then Enter.
  await dialog.getByLabel("Areas").fill("Koramangala, Bengaluru, India");
  await dialog.getByLabel("Areas").press("Enter");
  await dialog.getByLabel("Places per run").fill("20");
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Save search" }).click();
  const card = page.getByRole("listitem").filter({ has: page.getByRole("heading", { name }) });
  await expect(card).toBeVisible();
  await expect(card.getByText("Automatic", { exact: true })).toBeVisible();
  await expect(card.getByText("Not run yet")).toBeVisible();

  // 2. Run now shows the estimate and the cap before the run.
  await card.getByRole("button", { name: "Run now" }).click();
  const run = page.getByRole("dialog", { name: `Run “${name}” now?` });
  await expect(run.getByText("Charge cap for this run")).toBeVisible();
  await expect(run.getByText(/\$1\.00/).first()).toBeVisible();
  await expect(run.getByText("Places asked for")).toBeVisible();
  await expectAccessible(page);
  await run.getByRole("button", { name: "Run now" }).click();
  await expect(run).toBeHidden();
  // Run now opens the run's results page, where it waits for review.
  await page.waitForURL(/\/sourcing\/searches\/run\/\?id=/);

  // 3. Apify reports the run finished; the server fetches it and imports the places.
  const list = (await (await page.request.get(`${API}/api/sourcing/searches`)).json()) as {
    searches: { name: string; lastRun: { providerRunId: string; status: string } | null }[];
  };
  const runId = list.searches.find((s) => s.name === name)?.lastRun?.providerRunId ?? "";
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
  // 4. Review: every place and what the import did, then release to the pool.
  await page.reload();
  const review = page.getByRole("region", { name: "Review" });
  await expect(review).toBeVisible();
  // Places with no phone are skipped at import (owner decision, 11 Dec 2026).
  await expect(page.getByRole("heading", { name: "New (2)" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Skipped: no phone (1)" })).toBeVisible();
  await expectAccessible(page);
  await review.getByRole("button", { name: "Release to the pool" }).click();
  await expect(page.getByText("Released to the pool").first()).toBeVisible();
  await page.goto("/sourcing/searches/");
  await expect(card.getByText("Released", { exact: true })).toBeVisible();
  await expect(card.getByLabel(/^Skipped 1: 1 no phone, 0 duplicates/)).toBeVisible();
  await expect(card.getByRole("link", { name: "View 2 prospects" })).toBeVisible();
  await expectAccessible(page);

  // 4. The admin sees every prospect and who owns it, but gets none and has no Get more.
  await page.goto("/sourcing/prospects/");
  await expect(page.getByRole("heading", { name: "Prospects", level: 1 })).toBeVisible();
  const adminRow = page
    .getByRole("table")
    .getByRole("row")
    .filter({ hasText: "Third Wave Coffee" })
    .filter({ hasText: agentName });
  await expect(adminRow.first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Get more" })).toHaveCount(0);
  await expectAccessible(page);

  // 5. The agent's default view shows only their prospects with a phone.
  await agent.goto("/sourcing/prospects/");
  await expect(agent.getByRole("heading", { name: "Prospects", level: 1 })).toBeVisible();
  const table = agent.getByRole("table");
  await expect(table.getByRole("link", { name: "Third Wave Coffee" })).toBeVisible();
  await expect(table.getByRole("link", { name: "Koramangala Bakes" })).toBeVisible();
  await expect(table.getByText("No Phone Kitchen")).toHaveCount(0);
  await expect(table.getByText("Untouched").first()).toBeVisible();
  // Work tabs with counts (owner decision, 5 Dec 2026).
  const work = agent.getByRole("tablist", { name: "Work" });
  await expect(work.getByRole("tab", { name: /To call/ })).toContainText("2");
  await expect(agent.getByRole("button", { name: "Get more" })).toBeVisible();
  await expectAccessible(agent);

  // 6. Agents start in Manual (Phase 8A.1): calling is blocked until Manual prospect calls is on.
  await table.getByRole("link", { name: "Third Wave Coffee" }).click();
  await expect(agent.getByRole("heading", { name: "Third Wave Coffee", level: 1 })).toBeVisible();
  await expect(agent.getByRole("status").getByText(/Manual prospect calls are off/)).toBeVisible();
  await expect(agent.getByRole("button", { name: "Call", exact: true })).toBeDisabled();
  await expectAccessible(agent);
  await context.close();

  // 7. Team performance lists agents only; the admin supervises.
  await page.goto("/team-performance/");
  await expect(page.getByRole("heading", { name: "Team performance", level: 1 })).toBeVisible();
  const today = page.getByRole("region", { name: "Today" }).getByRole("listitem");
  // Worked today and the hold limit are shown apart (owner decision, 11 Dec 2026).
  await expect(today.filter({ hasText: agentName })).toContainText("0 worked today");
  await expect(today.filter({ hasText: agentName })).toContainText("2 of 20 held");
  await expect(today.filter({ hasText: "Ravi M" })).toHaveCount(0);
  // Pending now is live: the agent holds two untouched prospects with a phone.
  const pendingNow = page.getByRole("region", { name: "Pending now" });
  await expect(pendingNow.getByRole("link", { name: `${agentName}, Untouched: 2` })).toBeVisible();
  await expect(page.getByRole("region", { name: "Results" })).toBeVisible();
  await expect(page.getByRole("region", { name: "Calls" })).toBeVisible();
  await expectAccessible(page);

  // 8. Settings → Lead sourcing: a setting saves from the UI and takes effect.
  await page.goto("/settings/sourcing/");
  await expect(page.getByRole("heading", { name: "Lead sourcing", level: 1 })).toBeVisible();
  const limit = page.getByLabel("Prospects held at once (agents)");
  await expect(limit).toHaveValue("20");
  await limit.fill("25");
  await page.getByRole("button", { name: "Save lead sourcing settings" }).click();
  await expect(page.getByText("Lead sourcing settings saved")).toBeVisible();
  await page.goto("/team-performance/");
  await expect(
    page
      .getByRole("region", { name: "Today" })
      .getByRole("listitem")
      .filter({ hasText: agentName }),
  ).toContainText("2 of 25 held");
  await page.goto("/settings/sourcing/");
  await page.getByLabel("Prospects held at once (agents)").fill("20");
  await page.getByRole("button", { name: "Save lead sourcing settings" }).click();
  await expect(page.getByText("Lead sourcing settings saved")).toBeVisible();
  const lineList = page.getByRole("region", { name: "Business lines and their stages" });
  await expect(lineList.getByText("Aeterna Overseas")).toBeVisible();
  await expect(lineList.getByText(/Counselling booked → Application → Offer → Visa/)).toBeVisible();
  await expectAccessible(page);
});
