import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import { createAuth } from "../src/modules/auth/auth.js";
import { validatePermissions } from "../src/modules/roles/service.js";
import { seedAdmins } from "../src/modules/users/bootstrap.js";
import { del, patch, post, signInWithMicrosoft, type Agent } from "./auth-flow.js";
import {
  memoryMailer,
  nullQueue,
  resetDatabase,
  silentLogger,
  testEnv,
  testPrisma,
} from "./helpers.js";
import { startMockIdp, type MockIdp } from "./mock-idp.js";

const env = testEnv();
const prisma = testPrisma();
const mailer = memoryMailer();
const auth = createAuth({ env, prisma, logger: silentLogger, mailer });
const rateLimits = { authPerMinute: 10_000, apiPerMinute: 10_000 };
const app = createApp({
  env,
  prisma,
  logger: silentLogger,
  mailer,
  auth,
  rateLimits,
  queue: nullQueue,
});
const TENANT = env.MS_TENANT_ID;
let idp: MockIdp;

const ravi = { email: "ravi.m@aeternatechlabs.com", name: "Ravi M", tid: TENANT };
const arun = { email: "arun.s@aeternatechlabs.com", name: "Arun S", tid: TENANT };

async function roleId(name: string) {
  return (await prisma.role.findUniqueOrThrow({ where: { name } })).id;
}

async function userId(email: string) {
  return (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
}

const team = (name: string) => ({
  name,
  active: true,
  officeLocation: null,
  managerIds: [],
  dailyAllowance: 100,
  holdingCapacity: 200,
  shiftStart: "09:00",
  shiftEnd: "17:00",
  workingDays: [1, 2, 3, 4, 5, 6],
});

/** Invites someone with a role and signs them in. */
async function member(admin: Agent, email: string, role: string) {
  const res = await post(admin, "/api/invites", { email, roleId: await roleId(role) });
  expect(res.status).toBe(201);
  const token = /token=([\w-]+)/.exec(mailer.sent.at(-1)?.text ?? "")?.[1];
  const { agent } = await signInWithMicrosoft(
    app,
    idp,
    { email, name: email, tid: TENANT },
    { inviteToken: token ?? "" },
  );
  return agent;
}

beforeAll(async () => {
  idp = await startMockIdp({ port: 4455, clientId: env.MS_CLIENT_ID, tenantId: TENANT });
});
afterAll(async () => {
  await idp.close();
  await prisma.$disconnect();
});

let admin: Agent;
beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.sent.length = 0;
  await seedAdmins(prisma, [ravi.email, arun.email], env.ALLOWED_EMAIL_DOMAIN);
  admin = (await signInWithMicrosoft(app, idp, ravi)).agent;
});

describe("permission rules (unit)", () => {
  it("rejects admin-only keys, duplicates and scoped flags", () => {
    expect(() => validatePermissions([{ key: "users.manage", scope: "all" }])).toThrow();
    expect(() =>
      validatePermissions([
        { key: "leads.read", scope: "own" },
        { key: "leads.read", scope: "all" },
      ]),
    ).toThrow();
    expect(() => validatePermissions([{ key: "dialer.use", scope: "own" }])).toThrow();
    expect(validatePermissions([{ key: "leads.read", scope: "team" }]).get("leads.read")).toBe(
      "team",
    );
  });
});

describe("users", () => {
  it("lists users for admins only", async () => {
    const res = await admin.get("/api/users");
    expect(res.status).toBe(200);
    const users = (res.body as { users: { email: string }[] }).users;
    expect(users.map((u) => u.email).sort()).toEqual([arun.email, ravi.email]);
    const viewer = await member(admin, "v.iewer@aeternatechlabs.com", "Viewer");
    expect((await viewer.get("/api/users")).status).toBe(403);
  });

  it("changes a role, audits before/after, and the change applies on the next request", async () => {
    const agent = await member(admin, "a.gent@aeternatechlabs.com", "Viewer");
    expect((await agent.get("/api/me")).body.permissions["dialer.use"]).toBeUndefined();
    const id = await userId("a.gent@aeternatechlabs.com");
    const res = await patch(admin, `/api/users/${id}`, { roleId: await roleId("Lead gen agent") });
    expect(res.status).toBe(200);
    expect(res.body.user.role.name).toBe("Lead gen agent");
    expect((await agent.get("/api/me")).body.permissions["dialer.use"]).toBe("all");
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: "user.role_changed" } });
    expect(row.before).toEqual({ roleId: "Viewer" });
    expect(row.after).toEqual({ roleId: "Lead gen agent" });
  });

  it("needs a recent sign-in to change roles", async () => {
    await prisma.session.updateMany({
      data: { createdAt: new Date(Date.now() - 13 * 60 * 60 * 1000) },
    });
    const res = await patch(admin, `/api/users/${await userId(arun.email)}`, {
      roleId: await roleId("Viewer"),
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("reauth_required");
    // Other edits do not need it.
    expect(
      (await patch(admin, `/api/users/${await userId(arun.email)}`, { onDuty: true })).status,
    ).toBe(200);
  });

  it("deactivation ends the user's sessions immediately", async () => {
    const agent = await member(admin, "a.gent@aeternatechlabs.com", "Support agent");
    const res = await post(
      admin,
      `/api/users/${await userId("a.gent@aeternatechlabs.com")}/deactivate`,
    );
    expect(res.status).toBe(200);
    expect(res.body.user.status).toBe("deactivated");
    expect((await agent.get("/api/me")).status).toBe(401);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: "user.deactivated" } });
    expect(row.after).toMatchObject({ sessionsEnded: 1 });
  });

  it("always keeps at least one admin", async () => {
    await post(admin, `/api/users/${await userId(arun.email)}/deactivate`);
    const self = await userId(ravi.email);
    const demote = await patch(admin, `/api/users/${self}`, { roleId: await roleId("Viewer") });
    expect(demote.status).toBe(409);
    const off = await post(admin, `/api/users/${self}/deactivate`);
    expect(off.status).toBe(409);
    expect(off.body.error.message).toContain("At least one admin");
  });

  it("validates mobile numbers as E.164", async () => {
    const res = await patch(admin, `/api/users/${await userId(arun.email)}`, {
      mobileE164: "98765 43210",
    });
    expect(res.status).toBe(400);
    expect(res.body.error.details.mobileE164).toBeDefined();
  });
});

describe("roles", () => {
  it("creates a custom role, sets scoped permissions and applies them", async () => {
    const created = await post(admin, "/api/roles", {
      name: "Interns",
      copyFromRoleId: await roleId("Viewer"),
    });
    expect(created.status).toBe(201);
    expect(created.body.role.permissions).toEqual({
      "leads.read": "all",
      "contacts.read": "all",
      "reports.read": "all",
    });
    const id = created.body.role.id as string;

    const set = await admin
      .put(`/api/roles/${id}/permissions`)
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", (await admin.get("/api/csrf")).body.token as string)
      .send({
        permissions: [
          { key: "leads.read", scope: "team" },
          { key: "dialer.use", scope: "all" },
        ],
      });
    expect(set.status).toBe(200);
    expect(set.body.role.permissions).toEqual({ "leads.read": "team", "dialer.use": "all" });
    const log = await prisma.auditLog.findFirstOrThrow({
      where: { action: "role.permissions_changed" },
    });
    expect(log.before).toMatchObject({ "leads.read": "all" });
  });

  it("refuses to grant admin-only permissions or edit the Admin role", async () => {
    const csrf = (await admin.get("/api/csrf")).body.token as string;
    const bad = await admin
      .put(`/api/roles/${await roleId("Manager")}/permissions`)
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", csrf)
      .send({ permissions: [{ key: "audit.read", scope: "all" }] });
    expect(bad.status).toBe(400);
    const locked = await admin
      .put(`/api/roles/${await roleId("Admin")}/permissions`)
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", csrf)
      .send({ permissions: [] });
    expect(locked.status).toBe(409);
  });

  it("protects built-in roles and roles in use", async () => {
    expect((await del(admin, `/api/roles/${await roleId("Viewer")}`)).status).toBe(409);
    expect(
      (await patch(admin, `/api/roles/${await roleId("Viewer")}`, { name: "Readers" })).status,
    ).toBe(409);
    const custom = await post(admin, "/api/roles", { name: "Temp" });
    expect((await del(admin, `/api/roles/${custom.body.role.id as string}`)).status).toBe(204);
  });

  it("needs roles.manage", async () => {
    const manager = await member(admin, "m.anager@aeternatechlabs.com", "Manager");
    expect((await post(manager, "/api/roles", { name: "Nope" })).status).toBe(403);
    expect((await manager.get("/api/roles")).status).toBe(403);
  });
});

describe("teams", () => {
  it("creates, renames and deletes teams, with audit", async () => {
    const created = await post(admin, "/api/teams", team("Sales"));
    expect(created.status).toBe(201);
    const id = created.body.team.id as string;
    expect((await post(admin, "/api/teams", team("sales"))).status).toBe(400);
    expect((await patch(admin, `/api/teams/${id}`, team("Inside sales"))).body.team.name).toBe(
      "Inside sales",
    );

    await patch(admin, `/api/users/${await userId(arun.email)}`, { teamId: id });
    expect((await del(admin, `/api/teams/${id}`)).status).toBe(409);
    await patch(admin, `/api/users/${await userId(arun.email)}`, { teamId: null });
    expect((await del(admin, `/api/teams/${id}`)).status).toBe(204);

    const actions = (await prisma.auditLog.findMany({ where: { entity: "team" } })).map(
      (r) => r.action,
    );
    expect(actions).toEqual(
      expect.arrayContaining(["team.created", "team.updated", "team.deleted"]),
    );
  });
});

describe("audit log", () => {
  it("is admin-only and pages newest first", async () => {
    for (let i = 0; i < 3; i++) await post(admin, "/api/teams", team(`Team ${i}`));
    const first = await admin.get("/api/audit?limit=2");
    expect(first.status).toBe(200);
    expect(first.body.entries).toHaveLength(2);
    expect(first.body.entries[0].action).toBe("team.created");
    expect(first.body.entries[0].after).toMatchObject({ name: "Team 2" });
    expect(first.body.entries[0].actor.email).toBe(ravi.email);
    const next = await admin.get(`/api/audit?limit=2&cursor=${first.body.nextCursor as string}`);
    expect(next.body.entries[0].after).toMatchObject({ name: "Team 0" });

    const filtered = await admin.get("/api/audit?action=auth.");
    const entries = (filtered.body as { entries: { action: string }[] }).entries;
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.action.startsWith("auth."))).toBe(true);

    const manager = await member(admin, "m.anager@aeternatechlabs.com", "Manager");
    expect((await manager.get("/api/audit")).status).toBe(403);
  });

  it("never stores tokens or secrets in audit rows", async () => {
    await member(admin, "a.gent@aeternatechlabs.com", "Viewer");
    const rows = await prisma.auditLog.findMany();
    const text = JSON.stringify(rows);
    const token = /token=([\w-]+)/.exec(mailer.sent.at(-1)?.text ?? "")?.[1] ?? "missing";
    expect(text).not.toContain(token);
    expect(text).not.toContain(env.BETTER_AUTH_SECRET);
  });
});
