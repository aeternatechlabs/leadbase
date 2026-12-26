import { expect, test, type Page } from "@playwright/test";
import {
  API,
  completeMicrosoft,
  expectAccessible,
  latestEmailTo,
  signInAsAdmin,
  uniqueEmail,
} from "./support";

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
  await page.getByText("Search source approval", { exact: true }).click();
  await page.getByLabel("Source approval reference").fill("Synthetic browser Maps approval");
  await page.getByRole("button", { name: "Save source approval" }).click();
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

    // 6. A legacy saved search becomes a company-search draft with changes listed, and does
    // not start anything.
    const legacyName = `Legacy calendar ${Date.now().toString(36)}`;
    const legacy = await page.request.post(`${API}/api/sourcing/searches`, {
      headers: h,
      data: {
        name: legacyName,
        businessLineId: "bl_tech_services",
        searchTerms: ["bakery"],
        categories: [],
        areas: ["Koramangala, Bengaluru, India"],
        website: "all",
        maxPlaces: 10,
        totalPlaces: 15,
        skipClosed: false,
        minRating: null,
        enrichmentRecords: 2,
        schedule: "off",
        scheduleDay: 1,
        autoRefill: true,
      },
    });
    expect(legacy.status(), await legacy.text()).toBe(201);
    const beforeCount = (
      (await (await page.request.get(`${API}/api/sourcing/searches`)).json()) as {
        searches: unknown[];
      }
    ).searches.length;
    await page.goto("/sourcing/searches/");
    await page.getByText("More search options, schedules and run history").click();
    const legacyCard = page
      .getByRole("listitem")
      .filter({ has: page.getByRole("heading", { name: legacyName }) });
    await legacyCard.getByRole("button", { name: `More actions for ${legacyName}` }).click();
    await page.getByRole("menuitem", { name: "Use as company search" }).click();
    await expect(page.getByLabel("Business type or keywords")).toHaveValue("bakery");
    await expect(page.getByLabel("City or area")).toHaveValue("");
    await expect(page.locator("#cs-state")).toHaveValue("");
    await expect(page.getByRole("status").filter({ hasText: "needs a state check" })).toBeVisible();
    await expect(page.getByLabel("Number of leads")).toHaveValue("15");
    await expect(
      page.getByRole("status").filter({ hasText: "Changes from the legacy search" }),
    ).toBeVisible();
    await expect(page.getByText("Schedule and automatic refill are off")).toBeVisible();
    await expect(page.getByText("Nothing starts until you click Search leads.")).toBeVisible();
    const afterCount = (
      (await (await page.request.get(`${API}/api/sourcing/searches`)).json()) as {
        searches: unknown[];
      }
    ).searches.length;
    expect(afterCount).toBe(beforeCount);
    const syntheticId = ((await legacy.json()) as { search: { id: string } }).search.id;
    expect(
      (
        await page.request.delete(API + "/api/sourcing/searches/" + syntheticId, { headers: h })
      ).ok(),
    ).toBe(true);
    await expectAccessible(page);

    // 7. Settings: capability summary and advanced controls in the main settings page.
    await page.goto("/settings/sourcing/");
    const sourcesTab = page.getByRole("button", { name: "Find leads" });
    await expect(sourcesTab).toBeVisible();
    await sourcesTab.click();
    await expect(
      page.getByRole("switch", { name: "Enable lead search and assignment" }),
    ).toBeChecked();
    await inspect(page, "settings");
    await expect(page.getByText("Advanced sourcing controls")).toBeVisible();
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
      const source = page.getByLabel("What do you want to find?");
      await source.selectOption("b2bsearch");
      await expect(leadLimit).toHaveAttribute("max", "10000");
      await expect(page.getByLabel("Job titles")).toBeVisible();
      await expect(page.getByLabel("PIN code")).toHaveCount(0);
      if (await website.isVisible()) {
        await expect(website).toContainText("Any");
        await website.click();
        await expect(page.getByRole("option", { name: "No website listed" })).toBeDisabled();
        await page.keyboard.press("Escape");
      }
      await expect(page.getByRole("button", { name: "Search leads" })).toBeDisabled();
      await inspect(page, "blocked");
      await source.selectOption("maps");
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

test("a v2 company moves from release to assignment, a human call outcome and conversion", async ({
  page,
  browser,
}) => {
  test.setTimeout(180000);
  await signInAsAdmin(page);
  const h = await csrf(page);
  const me = (await (await page.request.get(`${API}/api/me`)).json()) as { user: { id: string } };
  const complianceBefore = (
    (await (await page.request.get(`${API}/api/settings/compliance`)).json()) as {
      compliance: Record<string, unknown>;
    }
  ).compliance;
  const policyBefore = (await (await page.request.get(`${API}/api/sourcing/b2b`)).json()) as Record<
    string,
    unknown
  >;
  const today = new Date().toISOString().slice(0, 10);
  const teamName = `V2 team ${Date.now().toString(36)}`;
  const team = (
    (await (
      await page.request.post(`${API}/api/teams`, { headers: h, data: { name: teamName } })
    ).json()) as { team: { id: string } }
  ).team;
  expect(
    (
      await page.request.patch(`${API}/api/users/${me.user.id}`, {
        headers: h,
        data: { teamId: team.id },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await page.request.put(`${API}/api/sourcing/b2b`, {
        headers: h,
        data: {
          ...policyBefore,
          enabled: true,
          release: false,
          outreach: true,
          approval: "Offline fixture only",
          rateDate: today,
        },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await page.request.put(`${API}/api/settings/compliance`, {
        headers: h,
        data: { ...complianceBefore, manualProspectCalls: true },
      })
    ).ok(),
  ).toBe(true);
  await page.request.put(`${API}/api/sourcing/v2/rollout`, {
    headers: h,
    data: { discovery: true, enrichment: false, release: false, manualAssignment: true },
  });

  // Invite an agent on the same team and line, and pause everyone else.
  const email = uniqueEmail("v2agent");
  const agentName = `V2 Agent ${Date.now().toString(36)}`;
  await page.goto("/settings/users/");
  await page.getByRole("button", { name: "Invite colleague" }).click();
  const invite = page.getByRole("dialog", { name: "Invite a colleague" });
  await invite.getByLabel("Office email").fill(email);
  await invite.getByLabel("Role").click();
  await page.getByRole("option", { name: "Lead gen agent" }).click();
  await invite.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText("Invite sent")).toBeVisible();
  const link = /http:\/\/localhost:(?:3000|3308)\/invite\/\?token=[\w%-]+/.exec(
    (await latestEmailTo(email)).text,
  )?.[0];
  const context = await browser.newContext();
  const agent = await context.newPage();
  await agent.goto(link ?? "");
  await agent.getByRole("button", { name: "Sign in with Microsoft" }).click();
  await completeMicrosoft(agent, { name: agentName });
  await agent.waitForURL(/localhost:(?:3000|3308)\/home\/$/);
  const list = (await (await page.request.get(`${API}/api/sourcing/agents`)).json()) as {
    agents: { id: string; email: string }[];
  };
  const meAgent = list.agents.find((a) => a.email === email);
  expect(meAgent).toBeTruthy();
  for (const a of list.agents) {
    const duty = await page.request.patch(`${API}/api/sourcing/agents/${a.id}`, {
      headers: h,
      data: { onDuty: a.id === meAgent?.id },
    });
    expect(duty.ok()).toBe(true);
    const profile = await page.request.put(`${API}/api/sourcing/employees/${a.id}/profile`, {
      headers: h,
      data:
        a.id === meAgent?.id
          ? {
              lineShares: [
                {
                  lineId: "bl_tech_services",
                  share: 100,
                  states: [],
                  industryIds: [],
                  keywords: [],
                  website: null,
                },
              ],
              automatic: true,
            }
          : { automatic: false },
    });
    expect(profile.ok()).toBe(true);
  }
  expect(
    (
      await page.request.patch(`${API}/api/users/${meAgent?.id ?? ""}`, {
        headers: h,
        data: { teamId: team.id },
      })
    ).ok(),
  ).toBe(true);

  try {
    // Discovery through the form.
    await page.goto("/sourcing/searches/");
    await page.getByLabel("Business type or keywords").fill("bakery");
    await page.locator("#cs-state").selectOption({ label: "Karnataka" });
    await page.getByLabel("City or area").fill("Bengaluru");
    await page.getByLabel("Number of leads").fill("5");
    await expect(page.getByText("Maximum charge")).toBeVisible();
    await page.getByRole("button", { name: "Search leads" }).click();
    await page.waitForURL(/\/sourcing\/searches\/run\/\?id=/);
    const runId = new URL(page.url()).searchParams.get("id") ?? "";
    const detail = (await (
      await page.request.get(`${API}/api/sourcing/runs/${runId}/companies`)
    ).json()) as { search: { businessLineId: string } };
    // The company search uses the workspace default line. Give the agent that same line.
    expect(
      (
        await page.request.put(`${API}/api/sourcing/employees/${meAgent?.id ?? ""}/profile`, {
          headers: h,
          data: {
            lineShares: [
              {
                lineId: detail.search.businessLineId,
                share: 100,
                states: [],
                industryIds: [],
                keywords: [],
                website: null,
              },
            ],
            automatic: true,
          },
        })
      ).ok(),
    ).toBe(true);
    await finishRootRun(page, runId);

    // Release one company with a phone.
    await page.reload();
    await page.getByRole("button", { name: /Koramangala Bakes/ }).press("Enter");
    const resultRow = page.getByRole("listitem").filter({ hasText: "Koramangala Bakes" });
    await resultRow.getByText("Source and review details", { exact: true }).click();
    await resultRow.getByRole("button", { name: "Preview mobile check" }).click();
    await resultRow.getByRole("button", { name: /Check with Fixture/ }).click();
    await expect(resultRow.getByText(/reachable/).first()).toBeVisible();
    await resultRow
      .getByLabel("Evidence source", { exact: true })
      .fill("Synthetic independent record");
    await resultRow.getByLabel("Date checked", { exact: true }).first().fill(today);
    await resultRow.getByRole("button", { name: "Confirm association" }).click();
    expect(
      (
        await page.request.put(`${API}/api/sourcing/b2b`, {
          headers: h,
          data: { ...policyBefore, enabled: false, release: false, outreach: false },
        })
      ).ok(),
    ).toBe(true);
    await page.reload();
    await page.getByRole("checkbox", { name: "Select Koramangala Bakes" }).check();
    await page.getByRole("button", { name: "Add and assign", exact: true }).click();
    await inspect(page, "assignment");
    await page.getByRole("dialog").getByRole("button", { name: "Add and assign" }).click();
    await expect(page.getByText(/1 added to Prospects/)).toBeVisible();
    const distributed = await page.request.post(API + "/api/sourcing/distribute", { headers: h });
    const distributedText = await distributed.text();
    expect(distributed.ok(), distributedText).toBeTruthy();
    const prospects = (await (await page.request.get(`${API}/api/sourcing/prospects`)).json()) as {
      prospects?: {
        id: string;
        name?: string;
        contactName?: string | null;
        e164?: string | null;
      }[];
      rows?: { id: string; name?: string; contactName?: string | null; e164?: string | null }[];
    };
    const rows = prospects.prospects ?? prospects.rows ?? [];
    const target = rows.find((r) => (r.name ?? r.contactName ?? "").includes("Koramangala Bakes"));
    expect(target?.id).toBeTruthy();
    expect(distributedText).toContain('"assigned":0');
    // Assignment works with strict collection disabled. Calling uses its separate approvals.
    expect(await (await page.request.get(`${API}/api/sourcing/b2b`)).json()).toMatchObject({
      enabled: false,
    });
    expect(
      (
        await page.request.put(`${API}/api/sourcing/b2b`, {
          headers: h,
          data: {
            ...policyBefore,
            enabled: true,
            release: false,
            outreach: true,
            approval: "Offline fixture only",
            rateDate: today,
          },
        })
      ).ok(),
    ).toBe(true);
    // The fixture phone changes per run. List it as a test number so the call works at any hour.
    expect(target?.e164).toBeTruthy();
    expect(
      (
        await page.request.put(`${API}/api/settings/compliance`, {
          headers: h,
          data: {
            ...complianceBefore,
            manualProspectCalls: true,
            testNumbers: [
              ...((complianceBefore.testNumbers as string[] | undefined) ?? []),
              target?.e164,
            ],
          },
        })
      ).ok(),
    ).toBe(true);

    // The agent sees the assigned prospect, calls it, logs Interested and converts it.
    const agentList = await (await agent.request.get(`${API}/api/sourcing/prospects`)).text();
    expect(agentList).toContain("Koramangala Bakes");
    await agent.goto(`/sourcing/prospects/detail/?id=${target?.id ?? ""}`);
    await expect(agent.getByRole("heading", { name: "Koramangala Bakes", level: 1 })).toBeVisible();
    await agent.getByRole("button", { name: "Call", exact: true }).click();
    const outcome = agent.getByRole("region", { name: "Outcome of your call" });
    await outcome.getByRole("radio", { name: "Interested", exact: true }).check();
    await outcome.getByRole("radio", { name: "Call back", exact: true }).check();
    await outcome.getByRole("button", { name: "Tomorrow" }).click();
    await outcome.getByRole("button", { name: "Save & next" }).click();
    await expect(agent.getByText("Saved: Interested")).toBeVisible();
    await agent.goto(`/sourcing/prospects/detail/?id=${target?.id ?? ""}`);
    await agent.getByRole("button", { name: "Convert to lead" }).click();
    await agent.waitForURL(/\/leads\/detail\/\?id=/);
    await expect(
      agent.getByRole("heading", { name: /Koramangala Bakes.*Main office/, level: 1 }),
    ).toBeVisible();
  } finally {
    await context.close();
    await page.request.put(`${API}/api/sourcing/v2/rollout`, {
      headers: h,
      data: { discovery: false, enrichment: false, release: false },
    });
    await page.request.put(`${API}/api/settings/compliance`, {
      headers: h,
      data: complianceBefore,
    });
    await page.request.put(`${API}/api/sourcing/b2b`, { headers: h, data: policyBefore });
    await page.request.patch(`${API}/api/users/${me.user.id}`, {
      headers: h,
      data: { teamId: null },
    });
  }
});
