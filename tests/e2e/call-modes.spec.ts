import { devices, expect, test, type Page } from "@playwright/test";
import {
  API,
  completeMicrosoft,
  expectAccessible,
  latestEmailTo,
  signInAsAdmin,
  uniqueEmail,
} from "./support";

// Phase 8A.1 done check (MASTER-PLAN §20), on a phone-sized screen: an agent in Manual mode calls a
// prospect from their own phone and saves the outcome (§11.5 step 11). Apify is the e2e fake; the
// prospect's number is listed as a test number, so the spec passes at any time of day (§3.1).

const SECRET = "e2e-apify-webhook-secret-0123456789abcdef";
const TECH = "bl_tech_services";
const allDays = [0, 1, 2, 3, 4, 5, 6];

async function csrf(page: Page) {
  const res = await page.request.get(`${API}/api/csrf`);
  return {
    origin: process.env.LB_ISOLATED ? "http://localhost:3308" : "http://localhost:3000",
    "x-csrf-token": ((await res.json()) as { token: string }).token,
  };
}

type Compliance = Record<string, unknown> & { testNumbers: string[] };

async function setCompliance(page: Page, over: Partial<Compliance>) {
  const current = (await (await page.request.get(`${API}/api/settings/compliance`)).json()) as {
    compliance: Compliance;
  };
  const res = await page.request.put(`${API}/api/settings/compliance`, {
    headers: await csrf(page),
    data: { ...current.compliance, ...over },
  });
  expect(res.ok()).toBe(true);
  return current.compliance;
}

test("an agent in Manual calls a prospect from their phone and saves the outcome", async ({
  page,
  browser,
}) => {
  await signInAsAdmin(page);

  // An agent is invited and signs in on a phone.
  const email = uniqueEmail("meera");
  const agentName = `Meera ${Date.now().toString(36)}`;
  await page.goto("/settings/users/");
  await page.getByRole("button", { name: "Invite colleague" }).click();
  const invite = page.getByRole("dialog", { name: "Invite a colleague" });
  await invite.getByLabel("Work email").fill(email);
  await invite.getByLabel("Role").click();
  await page.getByRole("option", { name: "Lead gen agent" }).click();
  await invite.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText("Invite sent")).toBeVisible();
  const link = /http:\/\/localhost:(?:3000|3308)\/invite\/\?token=[\w%-]+/.exec(
    (await latestEmailTo(email)).text,
  )?.[0];
  const phone = await browser.newContext({ ...devices["Pixel 7"] });
  const agent = await phone.newPage();
  await agent.goto(link ?? "");
  await agent.getByRole("button", { name: "Sign in with Microsoft" }).click();
  await completeMicrosoft(agent, { name: agentName });
  await agent.waitForURL(/localhost:(?:3000|3308)\/home\/$/);

  // The new agent takes the next prospects; earlier agents on this server are paused.
  const h = await csrf(page);
  const agents = (
    (await (await page.request.get(`${API}/api/sourcing/agents`)).json()) as {
      agents: { id: string; email: string }[];
    }
  ).agents;
  const me = agents.find((a) => a.email === email);
  if (!me) throw new Error("The invited agent is missing from the sourcing directory.");
  for (const a of agents) {
    const duty = await page.request.patch(`${API}/api/sourcing/agents/${a.id}`, {
      headers: h,
      data: { onDuty: a.id === me?.id },
    });
    expect(duty.ok()).toBe(true);
    const profile = await page.request.put(`${API}/api/sourcing/employees/${a.id}/profile`, {
      headers: h,
      data:
        a.id === me?.id
          ? {
              lineShares: [
                {
                  lineId: TECH,
                  share: 100,
                  states: [],
                  industryIds: [],
                  keywords: [],
                  website: null,
                },
              ],
              automatic: true,
              workingDays: allDays,
              shiftStart: "08:00",
              shiftEnd: "22:00",
            }
          : { automatic: false },
    });
    expect(profile.ok()).toBe(true);
  }

  // A run imports three places, and the agent receives the two with a phone.
  const search = await page.request.post(`${API}/api/sourcing/searches`, {
    headers: h,
    data: {
      name: `Manual calls ${Date.now().toString(36)}`,
      businessLineId: TECH,
      searchTerms: ["cafe"],
      autoRefill: false,
      areas: ["Koramangala, Bengaluru, India"],
      totalPlaces: 20,
    },
  });
  const searchId = ((await search.json()) as { search: { id: string } }).search.id;
  const run = await page.request.post(`${API}/api/sourcing/searches/${searchId}/run`, {
    headers: h,
  });
  const started = ((await run.json()) as { run: { id: string; providerRunId: string } }).run;
  await page.request.post(`${API}/webhooks/apify/${SECRET}`, {
    data: { eventType: "ACTOR.RUN.SUCCEEDED", eventData: { actorRunId: started.providerRunId } },
  });
  // Assign the reviewed run explicitly so the call test can start before scheduled distribution.
  await expect
    .poll(async () => {
      const r = await page.request.post(`${API}/api/sourcing/runs/${started.id}/review`, {
        headers: h,
        data: { action: "assign", ownerId: me.id },
      });
      return r.status();
    })
    .toBe(200);
  type Row = { id: string; name: string; e164: string };
  let mine: Row[] = [];
  await expect
    .poll(async () => {
      const r = (await (
        await agent.request.get(`${API}/api/sourcing/prospects?view=mine`)
      ).json()) as { prospects: Row[] };
      mine = r.prospects;
      return mine.length;
    })
    .toBeGreaterThan(0);
  const prospect = mine[0] as Row;
  const before = await setCompliance(page, {
    manualProspectCalls: false,
    testNumbers: [prospect.e164],
  });
  const beforeHours = (await (await page.request.get(`${API}/api/settings/hours`)).json()).hours;
  // Leave the compliance settings as they were for the other specs, even if a step fails.
  try {
    expect(
      (
        await page.request.put(`${API}/api/settings/hours`, {
          headers: await csrf(page),
          data: {
            ...beforeHours,
            outbound: { days: allDays, start: "08:30", end: "22:00" },
            staffShift: { days: allDays, start: "08:00", end: "22:00" },
            holidays: [],
          },
        })
      ).ok(),
    ).toBe(true);
    // 1. With Manual prospect calls off, the prospect cannot be called.
    await agent.goto(`/sourcing/prospects/detail/?id=${prospect.id}`);
    await expect(agent.getByRole("heading", { name: prospect.name, level: 1 })).toBeVisible();
    await expect(
      agent.getByRole("status").getByText(/Manual prospect calls are off/),
    ).toBeVisible();
    await expect(agent.getByRole("button", { name: "Call", exact: true })).toBeDisabled();

    // 2. Turned on, Call opens the phone's dialer with the prospect's number.
    await setCompliance(page, { manualProspectCalls: true });
    await agent.reload();
    const call = agent.getByRole("link", { name: "Call", exact: true });
    await expect(call).toHaveAttribute("href", `tel:${prospect.e164}`);
    await expect(agent.getByText(/Saved as “Manual, not recorded”/)).toBeVisible();
    await expectAccessible(agent);
    // The test browser cannot open a dialer app; keep the page and let the click through to React.
    await agent.evaluate(() =>
      document.addEventListener(
        "click",
        (e) => {
          if ((e.target as Element).closest('a[href^="tel:"]')) e.preventDefault();
        },
        true,
      ),
    );
    await call.click();

    // 3. After the call the agent picks the outcome, its next step and when, and taps Save &
    //    next; Leadbase opens the next prospect in the queue.
    const form = agent.getByRole("region", { name: "Outcome of your call" });
    await expect(form).toBeVisible();
    await expectAccessible(agent);
    await form.getByRole("radio", { name: "Interested", exact: true }).check();
    await form.getByRole("radio", { name: "Call back", exact: true }).check();
    await form.getByRole("button", { name: "Tomorrow 08:30", exact: true }).click();
    await expect(form.getByLabel("Or pick a date and time")).toHaveValue(/T08:30$/);
    await form.getByLabel("Notes").fill("Owner wants a demo next week");
    // Let the primary-button colour transition settle before the contrast check.
    await agent.waitForTimeout(200);
    await expectAccessible(agent);
    await form.getByRole("button", { name: "Save & next" }).click();
    await expect(agent.getByText("Saved: Interested")).toBeVisible();
    await agent.waitForURL(/\/dialer\/\?queue=prospects/);
    await expect(
      agent.getByRole("heading", { name: /Next prospect|No prospects to call/ }),
    ).toBeVisible();

    // 4. The saved prospect is a follow-up with its next step and the call's notes.
    await agent.goto(`/sourcing/prospects/detail/?id=${prospect.id}`);
    await expect(agent.getByText("Follow-up").first()).toBeVisible();
    await expect(agent.getByRole("button", { name: "Convert to lead" })).toBeVisible();
    await expect(agent.getByRole("heading", { name: "Next step" })).toBeVisible();
    const calls = agent.getByRole("region", { name: "Calls" });
    await expect(calls.getByText(/Manual, not recorded/)).toBeVisible();
    await expect(calls.getByText("Owner wants a demo next week")).toBeVisible();
    await expectAccessible(agent);

    await agent.goto("/home/");
    const worked = agent.getByRole("link", { name: /Worked today/ });
    await expect(worked).toContainText("1");
    const drillDown = agent.waitForRequest(
      (request) =>
        request.url().includes("/api/sourcing/prospects?") && request.url().includes("act=worked"),
    );
    await worked.click();
    const url = new URL((await drillDown).url());
    expect(url.searchParams.has("tab")).toBe(false);
    expect(url.searchParams.has("view")).toBe(false);
    await expect(agent.getByRole("link", { name: prospect.name, exact: true })).toBeVisible();
  } finally {
    await phone.close();
    expect(
      (
        await page.request.put(`${API}/api/settings/hours`, {
          headers: await csrf(page),
          data: beforeHours,
        })
      ).ok(),
    ).toBe(true);
    await setCompliance(page, {
      manualProspectCalls: false,
      testNumbers: before.testNumbers,
    });
  }
});
