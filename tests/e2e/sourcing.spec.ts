import { expect, test, type Page } from "@playwright/test";
import {
  API,
  completeMicrosoft,
  expectAccessible,
  latestEmailTo,
  signInAsAdmin,
  uniqueEmail,
} from "./support";

// Phase O3 done check (OUTREACH-BLUEPRINT §3.2–3.9): the team/profile flow remains intact and
// Lead sourcing → Daily plan passes axe. Planner rules and mocked Apify behavior are covered by
// the O3 unit and integration tests.

const TECH = "bl_tech_services";

async function csrf(page: Page) {
  const res = await page.request.get(`${API}/api/csrf`);
  return {
    origin: process.env.LB_ISOLATED ? "http://localhost:3308" : "http://localhost:3000",
    "x-csrf-token": ((await res.json()) as { token: string }).token,
  };
}

test("teams, employee profiles, targeting and change requests", async ({ page, browser }) => {
  test.setTimeout(120_000);
  await signInAsAdmin(page);

  // Settings → Teams: create an active team with the O2 defaults and check the page and dialog.
  const teamName = `Lead Gen Bengaluru ${Date.now().toString(36)}`;
  await page.goto("/settings/teams/");
  await expect(page.getByRole("heading", { name: "Teams", level: 1 })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Add team" }).click();
  const teamDialog = page.getByRole("dialog", { name: "Add a team" });
  await expect(teamDialog).toBeVisible();
  await expectAccessible(page);
  await teamDialog.getByLabel("Name").fill(teamName);
  await teamDialog.getByLabel("Office location").fill("Bengaluru");
  await teamDialog.getByRole("button", { name: "Add team" }).click();
  await expect(teamDialog).toBeHidden();
  await expect(page.getByText(teamName, { exact: true })).toBeVisible();

  const teams = (await (await page.request.get(`${API}/api/teams`)).json()) as {
    teams: { id: string; name: string }[];
  };
  const teamId = teams.teams.find((t) => t.name === teamName)?.id;
  expect(teamId).toBeTruthy();

  // Invite a lead-generation employee and complete their sign-in.
  const email = uniqueEmail("o2-employee");
  const employeeName = `Asha ${Date.now().toString(36)}`;
  await page.goto("/settings/users/");
  await page.getByRole("button", { name: "Invite colleague" }).click();
  const invite = page.getByRole("dialog", { name: "Invite a colleague" });
  await invite.getByLabel("Office email").fill(email);
  await invite.getByLabel("Role").click();
  await page.getByRole("option", { name: "Lead gen agent" }).click();
  await invite.getByLabel("Team (optional)").click();
  await page.getByRole("option", { name: teamName }).click();
  await invite.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText("Invite sent")).toBeVisible();
  const link = /http:\/\/localhost:(?:3000|3308)\/invite\/\?token=[\w%-]+/.exec(
    (await latestEmailTo(email)).text,
  )?.[0];
  expect(link).toBeTruthy();
  const context = await browser.newContext();
  const employee = await context.newPage();
  await employee.goto(link ?? "");
  await employee.getByRole("button", { name: "Sign in with Microsoft" }).click();
  await completeMicrosoft(employee, { name: employeeName });
  await employee.waitForURL(/localhost:(?:3000|3308)\/home\/$/);

  const agents = (await (await page.request.get(`${API}/api/sourcing/agents`)).json()) as {
    agents: { id: string; email: string }[];
  };
  const employeeId = agents.agents.find((a) => a.email === email)?.id;
  expect(employeeId).toBeTruthy();
  const headers = await csrf(page);
  const profile = await page.request.put(`${API}/api/sourcing/employees/${employeeId}/profile`, {
    headers,
    data: {
      workingLanguages: ["kn"],
      lineShares: [
        {
          lineId: TECH,
          share: 100,
          states: [{ code: "KA", districts: [] }],
          industryIds: [],
          keywords: ["clinic"],
          website: null,
        },
      ],
      dailyLimitOverride: 25,
      holdingCapacityOverride: 50,
      shiftStart: null,
      shiftEnd: null,
      workingDays: [],
      leaveDays: [],
      automatic: true,
    },
  });
  expect(profile.ok(), await profile.text()).toBeTruthy();

  // Lead sourcing → Employees: the scoped profile is visible and its editor passes axe.
  await page.goto("/sourcing/employees/");
  await expect(page.getByRole("heading", { name: "Employees", level: 1 })).toBeVisible();
  await expect(page.getByText(employeeName, { exact: true })).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: `Edit ${employeeName}` }).click();
  const profileDialog = page.getByRole("dialog", { name: employeeName });
  await expect(profileDialog).toBeVisible();
  await expect(profileDialog.getByText("Tech Labs services")).toBeVisible();
  await expect(profileDialog.getByLabel("Daily allowance")).toHaveValue("25");
  await expectAccessible(page);
  await profileDialog.getByRole("button", { name: "Cancel" }).click();

  // Settings → Lead sourcing: allowances are no longer company-wide, and the language map and
  // line catalogues are present. This is the required axe check for the settings page.
  await page.goto("/settings/sourcing/");
  await expect(
    page.getByRole("heading", { name: "Lead sourcing settings", level: 1 }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Team & calling", exact: true }).click();
  await expect(page.getByText("Language suggestions", { exact: true })).toBeVisible();
  await expect(
    page.getByText(/Daily allowance and holding capacity are set per team/),
  ).toBeVisible();
  await expectAccessible(page);
  await page.getByRole("button", { name: "Business lines", exact: true }).click();
  const tech = page.getByRole("listitem").filter({ hasText: "Tech Labs services" });
  await expect(
    tech.getByRole("button", { name: "Edit Tech Labs services catalogue" }),
  ).toBeVisible();

  // Lead sourcing → Daily plan: the new O3 page is available to sourcing managers and passes axe.
  await page.goto("/sourcing/daily-plan/");
  await expect(page.getByRole("heading", { name: "Daily plan", level: 1 })).toBeVisible();
  await expect(page.getByText("No daily plan yet", { exact: true })).toBeVisible();
  await expectAccessible(page);

  // The employee sees their targeting read-only and can create a change request for management.
  await employee.goto("/sourcing/prospects/");
  await expect(employee.getByRole("heading", { name: "Prospects", level: 1 })).toBeVisible();
  await employee.getByText("Your targeting", { exact: true }).click();
  await expect(employee.getByText("Karnataka · All industries")).toBeVisible();
  await employee.getByRole("button", { name: "Request a change" }).click();
  const request = employee.getByRole("dialog", { name: "Request a change" });
  await request.getByLabel("What should change?").fill("Please add Mysuru district targeting.");
  await request.getByRole("button", { name: "Send request" }).click();
  await expect(employee.getByText("Request sent to your manager")).toBeVisible();

  const tasks = await page.request.get(`${API}/api/tasks`);
  expect(tasks.ok()).toBeTruthy();
  expect(JSON.stringify(await tasks.json())).toContain("Please add Mysuru district targeting.");
  await context.close();
});
