import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import { createServices } from "../src/services.js";
import { createAuth } from "../src/modules/auth/auth.js";
import { seedAdmins, setupBreakGlass } from "../src/modules/users/bootstrap.js";
import { APP, patch, post, signInWithMicrosoft } from "./auth-flow.js";
import {
  memoryMailer,
  nullQueue,
  resetDatabase,
  silentLogger,
  testEnv,
  testPrisma,
} from "./helpers.js";
import { startMockIdp, type MockIdp } from "./mock-idp.js";

const AUTH_IDP_PORT = 4467;
const env = testEnv({ MS_AUTHORITY: `http://127.0.0.1:${AUTH_IDP_PORT}` });
const prisma = testPrisma();
const mailer = memoryMailer();
const auth = createAuth({ env, prisma, logger: silentLogger, mailer });
const rateLimits = { authPerMinute: 10_000, apiPerMinute: 10_000 };
const guestOid = "33333333-3333-4333-8333-333333333333";
const redemptionUrl = "https://login.microsoftonline.com/redeem-test";
let guestReturnUrl = "";
const app = createApp({
  env,
  prisma,
  logger: silentLogger,
  mailer,
  auth,
  rateLimits,
  queue: nullQueue,
  guestDirectory: {
    invite(_email, returnUrl) {
      guestReturnUrl = returnUrl;
      return Promise.resolve({ objectId: guestOid, redemptionUrl });
    },
  },
});
const TENANT = env.MS_TENANT_ID;
let idp: MockIdp;

const ravi = { email: "ravi.m@aeternatechlabs.com", name: "Ravi M", tid: TENANT };

async function auditActions() {
  const rows = await prisma.auditLog.findMany({ orderBy: { createdAt: "asc" } });
  return rows.map((r) => r.action);
}

async function inviteAs(adminAgent: Parameters<typeof post>[0], email: string, roleName: string) {
  const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
  const res = await post(adminAgent, "/api/invites", { email, roleId: role.id });
  expect(res.status).toBe(201);
  const mail = mailer.sent.at(-1);
  const token = new URL(
    /https?:\/\/\S+\/invite\/\?token=\S+/.exec(mail?.text ?? "")?.[0] ?? "",
  ).searchParams.get("token");
  if (!token) throw new Error("invite token not found in email");
  return { token, inviteId: (res.body as { invite: { id: string } }).invite.id };
}

beforeAll(async () => {
  idp = await startMockIdp({ port: AUTH_IDP_PORT, clientId: env.MS_CLIENT_ID, tenantId: TENANT });
});
afterAll(async () => {
  await idp.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.sent.length = 0;
  guestReturnUrl = "";
  await seedAdmins(prisma, [ravi.email], env.ALLOWED_EMAIL_DOMAIN);
});

describe("Entra B2B guest onboarding", () => {
  const email = "agent@partner.example";
  const identity = {
    email: "partner_agent#EXT#@resources.onmicrosoft.com",
    name: "Partner Agent",
    tid: TENANT,
    oid: guestOid,
  };
  const overseas = "bl_study_abroad";
  const tech = "bl_tech_services";

  async function sendInvite(roleName = "Manager") {
    const { agent: admin } = await signInWithMicrosoft(app, idp, ravi);
    const team = await prisma.team.create({ data: { name: "Test Partner" } });
    const role = await prisma.role.findUniqueOrThrow({ where: { name: roleName } });
    const response = await post(admin, "/api/invites", {
      email,
      external: true,
      roleId: role.id,
      teamId: team.id,
      businessLineIds: [overseas],
    });
    expect(response.status).toBe(201);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]).toMatchObject({ to: [email] });
    expect(mailer.sent[0]?.text).toContain(redemptionUrl);
    const token = new URL(guestReturnUrl).searchParams.get("token");
    if (!token) throw new Error("Missing invitation token");
    return { admin, team, role, token, id: response.body.invite.id as string };
  }

  it("provisions once, applies role and team plus explicit business lines, and terminates sessions", async () => {
    const { admin, team, role, token } = await sendInvite();
    const { agent, redirect } = await signInWithMicrosoft(app, idp, identity, {
      inviteToken: token,
    });
    expect(redirect.pathname).toBe("/home/");
    const me = await agent.get("/api/me");
    expect(me.body.user).toMatchObject({ email, isGuest: true, role: { name: "Manager" } });
    expect(me.body.permissions["leads.read"]).toBe("team");
    expect(me.body.permissions["data.export"]).toBeUndefined();
    expect((await post(agent, "/api/invites/accept", { token })).status).toBe(404);
    const guestId = me.body.user.id as string;
    const colleague = await prisma.user.create({
      data: { email: "peer@example.test", name: "Peer", roleId: role.id, teamId: team.id },
    });
    const other = await prisma.user.create({
      data: { email: "other@example.test", name: "Other", roleId: role.id },
    });
    const contact = await prisma.contact.create({
      data: { name: "Shared customer", source: "manual", ownerId: colleague.id },
    });
    const add = (ownerId: string, businessLineId: string) =>
      prisma.lead.create({
        data: {
          contactId: contact.id,
          ownerId,
          businessLineId,
          source: "manual",
          serviceInterest: [],
        },
      });
    const visible = await add(colleague.id, overseas);
    const hiddenLine = await add(guestId, tech);
    const hiddenTeam = await add(other.id, overseas);
    const consentData = {
      contactId: contact.id,
      purpose: "enquiry",
      basis: "enquiry",
      source: "manual",
      wordingVersion: "test",
      wordingText: "Synthetic consent",
      grantedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    };
    const unrelatedConsent = await prisma.consent.create({
      data: { ...consentData, leadId: hiddenLine.id, channel: "email" },
    });
    const visibleConsent = await prisma.consent.create({
      data: { ...consentData, leadId: visible.id, channel: "call" },
    });
    expect((await agent.get(`/api/contacts/${contact.id}`)).body.contact.consent).toMatchObject({
      email: "none",
      call: "active",
    });
    expect(
      ((await agent.get("/api/leads")).body as { leads: { id: string }[] }).leads.map(
        (lead) => lead.id,
      ),
    ).toEqual([visible.id]);
    expect((await agent.get(`/api/leads/${hiddenLine.id}`)).status).toBe(404);
    expect((await agent.get(`/api/leads/${hiddenTeam.id}`)).status).toBe(404);
    expect((await patch(agent, `/api/leads/${hiddenLine.id}`, { stage: "contacted" })).status).toBe(
      404,
    );
    expect((await patch(agent, `/api/leads/${visible.id}`, { stage: "contacted" })).status).toBe(
      200,
    );
    expect(
      (
        (await agent.get(`/api/contacts/${contact.id}`)).body as {
          contact: { leads: { id: string }[] };
        }
      ).contact.leads.map((lead) => lead.id),
    ).toEqual([visible.id]);
    expect((await patch(agent, `/api/leads/${visible.id}`, { stage: "enrolled" })).status).toBe(
      200,
    );
    expect(await prisma.contact.findUnique({ where: { id: contact.id } })).toMatchObject({
      existingClient: false,
    });
    expect(await prisma.consent.findUnique({ where: { id: unrelatedConsent.id } })).toMatchObject({
      basis: "enquiry",
    });
    expect(await prisma.consent.findUnique({ where: { id: visibleConsent.id } })).toMatchObject({
      basis: "relationship",
    });
    const task = await post(agent, "/api/tasks", {
      contactId: contact.id,
      leadId: visible.id,
      title: "Follow up",
      type: "follow_up",
      dueAt: new Date().toISOString(),
    });
    expect(task.status).toBe(201);
    expect(
      (
        await post(agent, "/api/tasks", {
          contactId: contact.id,
          leadId: hiddenLine.id,
          title: "Outside line",
          type: "follow_up",
          dueAt: new Date().toISOString(),
        })
      ).status,
    ).toBe(404);
    expect(
      ((await agent.get("/api/tasks")).body as { tasks: { id: string }[] }).tasks.map(
        (row) => row.id,
      ),
    ).toEqual([task.body.task.id]);
    expect((await patch(agent, `/api/tasks/${task.body.task.id}`, { status: "done" })).status).toBe(
      200,
    );
    expect(
      ((await agent.get("/api/home")).body as { pipelines: { lineId: string }[] }).pipelines.map(
        (pipe) => pipe.lineId,
      ),
    ).toEqual([overseas]);
    for (const path of [
      "/api/leads/export",
      "/api/contacts/export",
      "/api/calls",
      "/api/sourcing/prospects/export",
      "/api/users",
    ])
      expect((await agent.get(path)).status, path).toBe(403);
    const ownedContact = await prisma.contact.create({
      data: {
        name: "Existing customer",
        email: "existing@example.test",
        emailKey: "existing@example.test",
        source: "manual",
        ownerId: guestId,
      },
    });
    await prisma.lead.create({
      data: {
        contactId: ownedContact.id,
        ownerId: guestId,
        businessLineId: overseas,
        source: "manual",
        serviceInterest: [],
      },
    });
    const reused = await post(agent, "/api/leads", {
      name: "Existing customer",
      email: "existing@example.test",
      phone: "+919800000064",
      businessLineId: overseas,
      consent: { channels: ["email"], evidence: "Customer requested an email about this lead." },
    });
    expect(reused.status).toBe(201);
    expect(reused.body).toMatchObject({ matchedExisting: true, contactId: ownedContact.id });
    expect(await prisma.contactPhone.count({ where: { contactId: ownedContact.id } })).toBe(0);
    const newScope = await patch(admin, `/api/users/${guestId}`, {
      businessLineIds: [tech, overseas],
    });
    expect(newScope.status).toBe(200);
    expect((await agent.get(`/api/leads/${hiddenLine.id}`)).status).toBe(200);
    await prisma.businessLine.update({ where: { id: tech }, data: { active: false } });
    expect((await agent.get(`/api/leads/${hiddenLine.id}`)).status).toBe(404);
    const returning = await signInWithMicrosoft(app, idp, {
      ...identity,
      email: "updated@partner.example",
    });
    expect(returning.redirect.pathname).toBe("/home/");
    expect((await returning.agent.get("/api/me")).body.user).toMatchObject({
      id: guestId,
      businessLineIds: [overseas],
    });
    expect((await post(admin, `/api/users/${guestId}/deactivate`)).status).toBe(200);
    expect((await agent.get("/api/me")).status).toBe(401);
    expect((await returning.agent.get("/api/me")).status).toBe(401);
    expect((await signInWithMicrosoft(app, idp, identity)).redirect.searchParams.get("error")).toBe(
      "account_deactivated",
    );
  });

  it("scopes prospect work for internal and external team leads by team, line and operation", async () => {
    const { admin, team, role, token } = await sendInvite("Lead gen team lead");
    const employeeEmail = "team.lead@aeternatechlabs.com";
    const internal = await post(admin, "/api/invites", {
      email: employeeEmail,
      roleId: role.id,
      teamId: team.id,
      businessLineIds: [overseas],
    });
    expect(internal.status).toBe(201);
    const employeeToken = new URL(
      /https?:\/\/\S+\/invite\/\?token=\S+/.exec(mailer.sent.at(-1)?.text ?? "")?.[0] ?? "",
    ).searchParams.get("token");
    if (!employeeToken) throw new Error("Missing internal invitation token");
    const guest = await signInWithMicrosoft(app, idp, identity, { inviteToken: token });
    const employee = await signInWithMicrosoft(
      app,
      idp,
      {
        email: employeeEmail,
        name: "Employee",
        tid: TENANT,
      },
      { inviteToken: employeeToken },
    );
    expect(guest.redirect.pathname).toBe("/home/");
    expect(employee.redirect.pathname).toBe("/home/");
    const guestId = (await guest.agent.get("/api/me")).body.user.id as string;
    const employeeId = (await employee.agent.get("/api/me")).body.user.id as string;
    const other = await prisma.user.create({
      data: { name: "Other team", email: "other.team@example.test", roleId: role.id },
    });
    const prospect = (name: string, ownerId: string, businessLineId: string, operation = "human") =>
      prisma.prospect.create({
        data: {
          name,
          ownerId,
          businessLineId,
          operation,
          status: "assigned",
          e164: "+919800000070",
          categories: [],
        },
      });
    const visible = await prospect("Assigned client", guestId, overseas);
    const personal = await prospect("Employee client", employeeId, overseas);
    const hiddenLine = await prospect("Out of scope line", guestId, tech);
    const hiddenTeam = await prospect("Another team", other.id, overseas);
    const hiddenOperation = await prospect("Email only", guestId, overseas, "email");
    for (const agent of [guest.agent, employee.agent]) {
      expect((await agent.get("/api/sourcing/my-profile")).status).toBe(200);
      expect((await agent.get("/api/sourcing/agents")).status).toBe(200);
      expect((await agent.get(`/api/sourcing/prospects/${visible.id}`)).status).toBe(200);
      expect((await agent.get(`/api/sourcing/prospects/${personal.id}`)).status).toBe(200);
      for (const row of [hiddenLine, hiddenTeam, hiddenOperation]) {
        expect((await agent.get(`/api/sourcing/prospects/${row.id}`)).status).toBe(404);
        expect((await agent.get(`/api/sourcing/prospects/${row.id}/call-check`)).status).toBe(404);
      }
      expect((await agent.get(`/api/sourcing/agents/${other.id}/assignment-capacity`)).status).toBe(
        404,
      );
    }
    expect((await guest.agent.get(`/api/unified/day-plan?userId=${other.id}`)).status).toBe(403);
    expect(
      (await guest.agent.get(`/api/sourcing/prospects/${personal.id}/call-check`)).status,
    ).toBe(404);
    expect((await guest.agent.get(`/api/sourcing/prospects/${visible.id}/call-check`)).status).toBe(
      200,
    );
    expect(
      (await employee.agent.get(`/api/sourcing/prospects/${personal.id}/call-check`)).status,
    ).toBe(200);
    expect(
      (await guest.agent.get(`/api/sourcing/prospects/${visible.id}`)).body.prospect.otherLines,
    ).toEqual([]);

    const callFor = (prospectId: string, agentId: string) =>
      prisma.call.create({
        data: {
          prospectId,
          agentId,
          channel: "human",
          direction: "outbound",
          e164: "+919800000070",
          providerCallId: `fixture:${prospectId}`,
          status: "failed",
        },
      });
    const ownCall = await callFor(visible.id, guestId);
    const restrictedCall = await callFor(hiddenLine.id, guestId);
    const otherCall = await callFor(personal.id, employeeId);
    for (const call of [restrictedCall, otherCall]) {
      expect((await guest.agent.get(`/api/dialer/calls/${call.id}`)).status).toBe(404);
      expect(
        (
          await patch(guest.agent, `/api/dialer/calls/${call.id}/notes`, {
            notes: "Restricted note",
          })
        ).status,
      ).toBe(404);
    }
    expect(
      (
        await patch(guest.agent, `/api/dialer/calls/${ownCall.id}/notes`, {
          notes: "Scoped call note",
        })
      ).body.call.notes,
    ).toBe("Scoped call note");

    const otherTeam = await prisma.team.create({ data: { name: "Other sourcing team" } });
    const searchFor = (name: string, businessLineId: string, strictTeamId: string) =>
      prisma.savedSearch.create({
        data: {
          name,
          kind: "company_v2",
          businessLineId,
          strictTeamId,
          searchTerms: ["Cafe"],
          categories: [],
          areas: ["Bengaluru"],
          maxPlaces: 10,
        },
      });
    const inScopeSearch = await searchFor("Our company search", overseas, team.id);
    const otherLineSearch = await searchFor("Other line search", tech, team.id);
    const otherTeamSearch = await searchFor("Other team search", overseas, otherTeam.id);
    const version = await prisma.searchVersion.create({
      data: { searchId: otherTeamSearch.id, author: "fixture", snapshot: { kind: "company_v2" } },
    });
    const archived = await prisma.sourcingBatch.create({
      data: { versionId: version.id, state: "archived" },
    });
    const companyDraft = {
      businessLineId: overseas,
      teamId: team.id,
      terms: ["cafe"],
      companyLimit: 5,
      locations: [{ country: "IN", state: "Karnataka", city: "Bengaluru" }],
      filters: {
        website: "any",
        employeeRanges: [],
        industries: [],
        exclude: [],
        minimumRating: null,
        categories: [],
      },
    };
    const campaignInput = {
      name: "Our scoped plan",
      businessLineId: overseas,
      teamId: team.id,
      mode: "one_time",
      savedSearchId: inScopeSearch.id,
      segments: [{ industry: "Cafe", location: "Bengaluru" }],
    };
    const scopedPlan = await post(guest.agent, "/api/unified/campaigns", campaignInput);
    expect(scopedPlan.status).toBe(201);
    const otherPlan = await post(admin, "/api/unified/campaigns", {
      ...campaignInput,
      name: "Another team plan",
      teamId: otherTeam.id,
      savedSearchId: undefined,
    });
    const wrongLinePlan = await post(admin, "/api/unified/campaigns", {
      ...campaignInput,
      name: "Another line plan",
      businessLineId: tech,
      savedSearchId: undefined,
    });
    expect(otherPlan.status).toBe(201);
    expect(wrongLinePlan.status).toBe(201);
    for (const agent of [guest.agent, employee.agent]) {
      const rows = await agent.get("/api/sourcing/searches");
      expect(rows.status).toBe(200);
      expect((rows.body as { searches: { id: string }[] }).searches.map((s) => s.id)).toEqual([
        inScopeSearch.id,
      ]);
      expect((await agent.get("/api/sourcing/searches/" + inScopeSearch.id)).status).toBe(200);
      for (const hidden of [otherLineSearch, otherTeamSearch]) {
        expect((await agent.get("/api/sourcing/searches/" + hidden.id)).status).toBe(404);
        expect(
          (
            await post(agent, "/api/sourcing/searches/" + hidden.id + "/control", {
              action: "pause",
            })
          ).status,
        ).toBe(404);
      }
      expect((await agent.get("/api/sourcing/runs/" + archived.id + "/companies")).status).toBe(
        404,
      );
      expect(
        (await post(agent, "/api/sourcing/company-searches/preview", companyDraft)).status,
      ).toBe(200);
      expect(
        (
          await post(agent, "/api/sourcing/company-searches/preview", {
            ...companyDraft,
            businessLineId: tech,
          })
        ).status,
      ).toBe(403);
      expect(
        (
          await post(agent, "/api/sourcing/company-searches/preview", {
            ...companyDraft,
            teamId: otherTeam.id,
          })
        ).status,
      ).toBe(403);
      const plans = await agent.get("/api/unified/campaigns");
      expect(plans.status).toBe(200);
      expect((plans.body as { id: string }[]).map((p) => p.id)).toEqual([scopedPlan.body.id]);
      expect((await post(agent, "/api/unified/campaigns/preview", campaignInput)).status).toBe(200);
      expect(
        (
          await post(agent, "/api/unified/campaigns/preview", {
            ...campaignInput,
            businessLineId: tech,
          })
        ).status,
      ).toBe(403);
      expect(
        (await post(agent, "/api/unified/campaigns", { ...campaignInput, teamId: otherTeam.id }))
          .status,
      ).toBe(403);
      expect(
        (
          await post(agent, "/api/unified/campaigns", {
            ...campaignInput,
            savedSearchId: otherTeamSearch.id,
          })
        ).status,
      ).toBe(400);
      for (const hidden of [otherPlan, wrongLinePlan]) {
        expect(
          (await post(agent, "/api/unified/campaigns/" + (hidden.body.id as string) + "/dispatch"))
            .status,
        ).toBe(404);
        expect(
          (await post(agent, "/api/unified/campaigns/" + (hidden.body.id as string) + "/pause"))
            .status,
        ).toBe(404);
      }
      const ownDispatch = await post(
        agent,
        "/api/unified/campaigns/" + (scopedPlan.body.id as string) + "/dispatch",
      );
      expect(ownDispatch.status).toBe(200);
      expect(ownDispatch.body).toMatchObject({ status: "blocked", lease: null });
      expect(
        (
          await post(agent, "/api/unified/campaigns/cutover", {
            lineId: overseas,
            acknowledge: true,
          })
        ).status,
      ).toBe(403);
    }

    const move = await post(guest.agent, "/api/sourcing/prospects/assign", {
      ids: [visible.id, hiddenTeam.id, hiddenLine.id],
      ownerId: null,
    });
    expect(move.status).toBe(200);
    expect(move.body).toMatchObject({ updated: 1, skipped: 2 });
    expect(
      (await prisma.prospect.findUniqueOrThrow({ where: { id: hiddenLine.id } })).ownerId,
    ).toBe(guestId);
  });

  it("does not link an uninvited Microsoft guest to an employee by email", async () => {
    const impostor = await signInWithMicrosoft(app, idp, {
      ...ravi,
      oid: guestOid,
      userType: "Guest",
    });
    expect(impostor.redirect.searchParams.get("error")).toBe("not_invited");
    expect((await impostor.agent.get("/api/me")).status).toBe(401);
    expect(
      await prisma.account.count({ where: { providerId: "microsoft", accountId: guestOid } }),
    ).toBe(0);
  });

  it("rejects an invitation whose Graph identity is linked under another email", async () => {
    const { agent: admin } = await signInWithMicrosoft(app, idp, ravi);
    const owner = await prisma.user.findUniqueOrThrow({ where: { email: ravi.email } });
    await prisma.account.updateMany({
      where: { userId: owner.id, providerId: "microsoft" },
      data: { accountId: guestOid },
    });
    const team = await prisma.team.create({ data: { name: "Partner access" } });
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "Viewer" } });
    const response = await post(admin, "/api/invites", {
      email,
      external: true,
      roleId: role.id,
      teamId: team.id,
      businessLineIds: [overseas],
    });
    expect(response.status).toBe(409);
    expect(mailer.sent).toHaveLength(0);
    expect(await prisma.invite.count({ where: { email } })).toBe(0);
  });

  it("rejects another object with the same email, the home tenant endpoint, and a revoked invitation", async () => {
    const { admin, token, id } = await sendInvite();
    const wrong = await signInWithMicrosoft(
      app,
      idp,
      { ...identity, email, oid: "44444444-4444-4444-8444-444444444444" },
      { inviteToken: token },
    );
    expect(wrong.redirect.searchParams.get("error")).toBe("invite_email_mismatch");
    const homeTenant = await signInWithMicrosoft(
      app,
      idp,
      { ...identity, tid: "55555555-5555-4555-8555-555555555555" },
      { inviteToken: token },
    );
    expect(homeTenant.redirect.pathname).toBe("/login/");
    expect((await post(admin, `/api/invites/${id}/revoke`)).status).toBe(200);
    expect((await post(wrong.agent, "/api/invites/accept", { token })).status).toBe(404);
    expect(
      (await signInWithMicrosoft(app, idp, identity, { agent: wrong.agent })).redirect.pathname,
    ).toBe("/login/");
    expect(await prisma.user.count({ where: { email } })).toBe(0);
  });
});

describe("Microsoft sign-in", () => {
  it("signs in a seeded admin and returns their permissions", async () => {
    const { agent, redirect } = await signInWithMicrosoft(app, idp, ravi);
    expect(redirect.toString()).toBe(`${APP}/home/`);
    const me = await agent.get("/api/me");
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe(ravi.email);
    expect(me.body.user.role.name).toBe("Admin");
    expect(me.body.permissions["users.manage"]).toBe("all");
    expect(await auditActions()).toContain("auth.sign_in");
  });

  it("sets an HttpOnly, SameSite=Lax session cookie", async () => {
    const agent = request.agent(app);
    const start = await agent
      .post("/api/auth/sign-in/social")
      .set("origin", APP)
      .send({ provider: "microsoft", callbackURL: `${APP}/home/`, disableRedirect: true });
    idp.queue(ravi);
    const authorize = await fetch((start.body as { url: string }).url, { redirect: "manual" });
    const cb = new URL(authorize.headers.get("location") ?? "");
    const done = await agent.get(`${cb.pathname}${cb.search}`);
    const cookies = ([] as string[]).concat(done.headers["set-cookie"] ?? []);
    const session = cookies.find((c) => c.startsWith("leadbase.session_token="));
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(session).toMatch(/Path=\//);
    expect(session).not.toMatch(/Domain=/i);
  });

  it("refuses an uninvited company account", async () => {
    const { agent, redirect } = await signInWithMicrosoft(app, idp, {
      email: "stranger@aeternatechlabs.com",
      name: "Stranger",
      tid: TENANT,
    });
    expect(redirect.pathname).toBe("/login/");
    expect(redirect.searchParams.get("error")).toBe("not_invited");
    expect((await agent.get("/api/me")).status).toBe(401);
    expect(await prisma.user.count({ where: { email: "stranger@aeternatechlabs.com" } })).toBe(0);
    const refused = await prisma.auditLog.findFirst({ where: { action: "auth.sign_in_refused" } });
    expect(refused?.after).toMatchObject({
      reason: "not_invited",
      email: "stranger@aeternatechlabs.com",
    });
  });

  it("refuses a non-company email domain even from the right tenant", async () => {
    const { redirect } = await signInWithMicrosoft(app, idp, {
      email: "x@gmail.com",
      name: "X",
      tid: TENANT,
    });
    expect(redirect.searchParams.get("error")).toBe("domain_not_allowed");
  });

  it("refuses an account from another Microsoft tenant", async () => {
    const { redirect } = await signInWithMicrosoft(app, idp, {
      ...ravi,
      tid: "9188040d-6c67-4c5b-b112-36a304b66dad",
    });
    expect(redirect.searchParams.get("error")).toBe("wrong_tenant");
  });
});

describe("internal invite links", () => {
  it("activates a mailbox-free member and automatically distributes only available Study Abroad capacity", async () => {
    const { agent: admin } = await signInWithMicrosoft(app, idp, ravi);
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "Lead gen agent" } });
    const team = await prisma.team.create({
      data: { name: "Lead Gen – Belagavi", dailyAllowance: 1 },
    });
    const email = "belagavi.agent@aeternatechlabs.com";
    const requestedAt = Date.now();
    const response = await post(admin, "/api/invites/link", {
      email,
      roleId: role.id,
      teamId: team.id,
      businessLineIds: ["bl_study_abroad"],
    });
    expect(response.status).toBe(201);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body.invite).toMatchObject({ email, status: "pending", external: false });
    expect(mailer.sent).toHaveLength(0);
    expect(guestReturnUrl).toBe("");
    const link = new URL(String(response.body.activationUrl));
    expect(link.origin).toBe(APP);
    expect(link.pathname).toBe("/invite/");
    const token = link.searchParams.get("token");
    if (!token) throw new Error("Missing link token");
    const invite = await prisma.invite.findUniqueOrThrow({
      where: { id: response.body.invite.id },
    });
    expect(invite.tokenHash).not.toBe(token);
    const ttl = 48 * 60 * 60 * 1000;
    expect(invite.expiresAt.getTime()).toBeGreaterThanOrEqual(requestedAt + ttl);
    expect(invite.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + ttl);
    expect((await admin.get("/api/invites")).text).not.toContain(token);
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: { action: "invite.link_created" },
    });
    expect(audit.entityId).toBe(invite.id);
    expect(JSON.stringify(audit)).not.toContain(token);
    expect(await prisma.user.count({ where: { email } })).toBe(0);

    const wrong = await signInWithMicrosoft(
      app,
      idp,
      { email: "wrong@aeternatechlabs.com", name: "Wrong account", tid: TENANT, noMailbox: true },
      { inviteToken: token },
    );
    expect(wrong.redirect.searchParams.get("error")).toBe("invite_email_mismatch");
    expect(
      (await prisma.invite.findUniqueOrThrow({ where: { id: invite.id } })).acceptedAt,
    ).toBeNull();

    const identity = { email, name: "Belagavi Agent", tid: TENANT, noMailbox: true } as const;
    const activated = await signInWithMicrosoft(app, idp, identity, { inviteToken: token });
    expect(activated.redirect.pathname).toBe("/home/");
    const user = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(user).toMatchObject({
      roleId: role.id,
      teamId: team.id,
      businessLineIds: ["bl_study_abroad"],
      status: "active",
      sourcingPaused: false,
    });
    expect((await post(request.agent(app), "/api/invites/accept", { token })).status).toBe(404);
    expect((await signInWithMicrosoft(app, idp, identity)).redirect.pathname).toBe("/home/");

    const workday = "2026-12-30";
    const pool = ["bl_study_abroad", "bl_study_abroad", "bl_tech_services"].map(
      (businessLineId, index) => ({
        name: "Test prospect",
        businessLineId,
        categories: [],
        status: "pool" as const,
        e164: "+91980000008" + String(index),
        expiresAt: new Date(`${workday}T18:00:00Z`),
      }),
    );
    await prisma.prospect.createMany({ data: pool });
    const { sourcing } = createServices(prisma);
    await sourcing.tick(new Date(`${workday}T09:01:00+05:30`));
    const assigned = await prisma.prospect.findMany({ where: { ownerId: user.id } });
    expect(assigned).toHaveLength(1);
    expect(assigned[0]).toMatchObject({
      businessLineId: "bl_study_abroad",
      assignedBy: "distribution",
      workDay: workday,
    });
  });

  it("replaces an older link and honors expiry and explicit revocation", async () => {
    const { agent: admin } = await signInWithMicrosoft(app, idp, ravi);
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "Viewer" } });
    const payload = { email: "recipient@aeternatechlabs.com", roleId: role.id };
    const visitor = request.agent(app);
    const first = await post(admin, "/api/invites/link", payload);
    const next = await post(admin, "/api/invites/link", payload);
    expect([first.status, next.status]).toEqual([201, 201]);
    const firstToken = new URL(String(first.body.activationUrl)).searchParams.get("token");
    const nextToken = new URL(String(next.body.activationUrl)).searchParams.get("token");
    expect((await post(visitor, "/api/invites/accept", { token: firstToken })).status).toBe(404);
    expect((await post(visitor, "/api/invites/accept", { token: nextToken })).status).toBe(200);
    await prisma.invite.update({
      where: { id: next.body.invite.id },
      data: { expiresAt: new Date(0) },
    });
    expect((await post(visitor, "/api/invites/accept", { token: nextToken })).status).toBe(404);

    const last = await post(admin, "/api/invites/link", payload);
    expect(last.status).toBe(201);
    const lastToken = new URL(String(last.body.activationUrl)).searchParams.get("token");
    expect((await post(admin, `/api/invites/${last.body.invite.id}/revoke`)).status).toBe(200);
    expect((await post(visitor, "/api/invites/accept", { token: lastToken })).status).toBe(404);
  });

  it("requires user-management access and rejects guest or outside-domain link requests", async () => {
    const { agent: admin } = await signInWithMicrosoft(app, idp, ravi);
    const { token } = await inviteAs(admin, "viewer@aeternatechlabs.com", "Viewer");
    const { agent: viewer } = await signInWithMicrosoft(
      app,
      idp,
      { email: "viewer@aeternatechlabs.com", name: "Viewer", tid: TENANT },
      { inviteToken: token },
    );
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "Viewer" } });
    const input = { email: "next@aeternatechlabs.com", roleId: role.id };
    expect((await post(request.agent(app), "/api/invites/link", input)).status).toBe(401);
    expect((await post(viewer, "/api/invites/link", input)).status).toBe(403);
    expect(
      (await post(admin, "/api/invites/link", { ...input, email: "next@partner.example" })).status,
    ).toBe(400);
    expect((await post(admin, "/api/invites/link", { ...input, external: true })).status).toBe(400);
    expect(await prisma.invite.count()).toBe(1);
    expect(guestReturnUrl).toBe("");
  });
});

describe("invites", () => {
  it("invite → email from no-reply → Microsoft sign-in creates the user with the invited role", async () => {
    const { agent: admin } = await signInWithMicrosoft(app, idp, ravi);
    const { token } = await inviteAs(admin, "priya.k@aeternatechlabs.com", "Lead gen agent");

    const mail = mailer.sent.at(-1);
    expect(mail?.to).toEqual(["priya.k@aeternatechlabs.com"]);
    expect(mail?.subject).toContain("invited you to Leadbase");
    const invite = await prisma.invite.findFirstOrThrow();
    expect(invite.tokenHash).not.toBe(token);

    const { agent, redirect } = await signInWithMicrosoft(
      app,
      idp,
      { email: "Priya.K@aeternatechlabs.com", name: "Priya K", tid: TENANT },
      { inviteToken: token },
    );
    expect(redirect.pathname).toBe("/home/");
    const me = await agent.get("/api/me");
    expect(me.body.user.role.name).toBe("Lead gen agent");
    expect(me.body.permissions["users.manage"]).toBeUndefined();
    expect(me.body.permissions["leads.read"]).toBe("own");

    expect((await prisma.invite.findFirstOrThrow()).acceptedAt).not.toBeNull();
    expect(await auditActions()).toEqual(
      expect.arrayContaining(["invite.created", "invite.accepted", "user.created", "auth.sign_in"]),
    );
  });

  it("invite links are single use", async () => {
    const { agent: admin } = await signInWithMicrosoft(app, idp, ravi);
    const { token } = await inviteAs(admin, "priya.k@aeternatechlabs.com", "Viewer");
    await signInWithMicrosoft(
      app,
      idp,
      { email: "priya.k@aeternatechlabs.com", name: "P", tid: TENANT },
      { inviteToken: token },
    );
    const again = await post(request.agent(app), "/api/invites/accept", { token });
    expect(again.status).toBe(404);
  });

  it("refuses a Microsoft account that does not match the invited email", async () => {
    const { agent: admin } = await signInWithMicrosoft(app, idp, ravi);
    const { token } = await inviteAs(admin, "priya.k@aeternatechlabs.com", "Viewer");
    const { redirect } = await signInWithMicrosoft(
      app,
      idp,
      { email: "someone.else@aeternatechlabs.com", name: "S", tid: TENANT },
      { inviteToken: token },
    );
    expect(redirect.searchParams.get("error")).toBe("invite_email_mismatch");
    expect(await prisma.user.count({ where: { email: "someone.else@aeternatechlabs.com" } })).toBe(
      0,
    );
  });

  it("refuses expired and revoked invites", async () => {
    const { agent: admin } = await signInWithMicrosoft(app, idp, ravi);
    const a = await inviteAs(admin, "a.one@aeternatechlabs.com", "Viewer");
    await prisma.invite.update({
      where: { id: a.inviteId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    expect((await post(request.agent(app), "/api/invites/accept", { token: a.token })).status).toBe(
      404,
    );

    const b = await inviteAs(admin, "b.two@aeternatechlabs.com", "Viewer");
    expect((await post(admin, `/api/invites/${b.inviteId}/revoke`)).status).toBe(200);
    expect((await post(request.agent(app), "/api/invites/accept", { token: b.token })).status).toBe(
      404,
    );
  });

  it("only allows company addresses and needs users.manage", async () => {
    const { agent: admin } = await signInWithMicrosoft(app, idp, ravi);
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "Viewer" } });
    const bad = await post(admin, "/api/invites", { email: "x@gmail.com", roleId: role.id });
    expect(bad.status).toBe(400);
    expect(bad.body.error.details.email[0]).toContain("@aeternatechlabs.com");

    const { token } = await inviteAs(admin, "v.iewer@aeternatechlabs.com", "Viewer");
    const { agent: viewer } = await signInWithMicrosoft(
      app,
      idp,
      { email: "v.iewer@aeternatechlabs.com", name: "V", tid: TENANT },
      { inviteToken: token },
    );
    const denied = await post(viewer, "/api/invites", {
      email: "z.z@aeternatechlabs.com",
      roleId: role.id,
    });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("forbidden");
  });

  it("revokes the invite and reports an error when the email cannot be sent", async () => {
    const failing = { send: () => Promise.reject(new Error("graph down")) };
    const brokenApp = createApp({
      env,
      prisma,
      logger: silentLogger,
      mailer: failing,
      auth,
      rateLimits,
      queue: nullQueue,
    });
    const { agent } = await signInWithMicrosoft(brokenApp, idp, ravi);
    const role = await prisma.role.findUniqueOrThrow({ where: { name: "Viewer" } });
    const res = await post(agent, "/api/invites", {
      email: "n.ew@aeternatechlabs.com",
      roleId: role.id,
    });
    expect(res.status).toBe(503);
    expect((await prisma.invite.findFirstOrThrow()).revokedAt).not.toBeNull();
  });
});

describe("session rules", () => {
  it("ends sessions at once when a user is deactivated", async () => {
    const { agent } = await signInWithMicrosoft(app, idp, ravi);
    expect((await agent.get("/api/me")).status).toBe(200);
    await prisma.user.update({ where: { email: ravi.email }, data: { status: "deactivated" } });
    expect((await agent.get("/api/me")).status).toBe(401);
    expect(await prisma.session.count()).toBe(0);
    const { redirect } = await signInWithMicrosoft(app, idp, ravi);
    expect(redirect.searchParams.get("error")).toBe("account_deactivated");
  });

  it("ends sessions older than 7 days even if active", async () => {
    const { agent } = await signInWithMicrosoft(app, idp, ravi);
    await prisma.session.updateMany({
      data: { createdAt: new Date(Date.now() - 8 * 24 * 3600 * 1000) },
    });
    expect((await agent.get("/api/me")).status).toBe(401);
  });

  it("expires sessions after 12 hours idle", async () => {
    const { agent } = await signInWithMicrosoft(app, idp, ravi);
    const row = await prisma.session.findFirstOrThrow();
    const idleMs = row.expiresAt.getTime() - row.createdAt.getTime();
    expect(Math.round(idleMs / 3600_000)).toBe(12);
    await prisma.session.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await agent.get("/api/me")).status).toBe(401);
  });

  it("does not allow a Microsoft user to sign in with a password", async () => {
    const res = await request(app)
      .post("/api/auth/sign-in/email")
      .set("origin", APP)
      .send({ email: ravi.email, password: "x".repeat(20) });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await prisma.session.count()).toBe(0);
  });

  it("has sign-up and other unused Better Auth endpoints disabled", async () => {
    const res = await request(app)
      .post("/api/auth/sign-up/email")
      .set("origin", APP)
      .send({ email: "n@aeternatechlabs.com", password: "x".repeat(20), name: "N" });
    expect(res.status).toBe(404);
    const admin = await request(app)
      .post("/api/auth/admin/create-user")
      .set("origin", APP)
      .send({});
    expect(admin.status).toBe(404);
  });
});

describe("break-glass admin", () => {
  const email = "breakglass@aeternatechlabs.com";
  const password = "correct horse battery staple 42";

  async function setup() {
    const result = await setupBreakGlass(prisma, auth, { email, password });
    const secret = new URL(result.totpURI).searchParams.get("secret") ?? "";
    return { ...result, otp: createOTP(base32.decode(secret)) };
  }

  it("requires password then TOTP, audits the use and emails the other admins", async () => {
    const { otp } = await setup();
    const agent = request.agent(app);
    const first = await agent
      .post("/api/auth/sign-in/email")
      .set("origin", APP)
      .send({ email, password });
    expect(first.status).toBe(200);
    expect(first.body.twoFactorRedirect).toBe(true);
    expect((await agent.get("/api/me")).status).toBe(401);

    const second = await agent
      .post("/api/auth/two-factor/verify-totp")
      .set("origin", APP)
      .send({ code: await otp.totp() });
    expect(second.status).toBe(200);
    const me = await agent.get("/api/me");
    expect(me.status).toBe(200);
    expect(me.body.user.isBreakGlass).toBe(true);
    expect(me.body.user.role.name).toBe("Admin");

    expect(await auditActions()).toContain("auth.break_glass_used");
    await new Promise((r) => setTimeout(r, 50));
    const alert = mailer.sent.find((m) => m.subject.includes("break-glass"));
    expect(alert?.to).toEqual([ravi.email]);
  });

  it("rejects a wrong TOTP code", async () => {
    await setup();
    const agent = request.agent(app);
    await agent.post("/api/auth/sign-in/email").set("origin", APP).send({ email, password });
    const res = await agent
      .post("/api/auth/two-factor/verify-totp")
      .set("origin", APP)
      .send({ code: "000000" });
    expect(res.status).toBe(401);
    expect((await agent.get("/api/me")).status).toBe(401);
  });

  it("cannot sign in with Microsoft", async () => {
    await setup();
    const { redirect } = await signInWithMicrosoft(app, idp, { email, name: "BG", tid: TENANT });
    expect(redirect.searchParams.get("error")).toBe("method_not_allowed");
  });

  it("stores the TOTP secret and backup codes encrypted", async () => {
    const { backupCodes } = await setup();
    const row = await prisma.twoFactor.findFirstOrThrow();
    expect(row.backupCodes).not.toContain(backupCodes[0]);
    const account = await prisma.account.findFirstOrThrow({ where: { providerId: "credential" } });
    expect(account.password).not.toContain(password);
  });

  it("only one break-glass account can exist", async () => {
    await setup();
    await expect(
      setupBreakGlass(prisma, auth, { email: "other@aeternatechlabs.com", password }),
    ).rejects.toThrow(/already exists/);
  });
});
