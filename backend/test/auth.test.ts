import { base32 } from "@better-auth/utils/base32";
import { createOTP } from "@better-auth/utils/otp";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import { createAuth } from "../src/modules/auth/auth.js";
import { seedAdmins, setupBreakGlass } from "../src/modules/users/bootstrap.js";
import { APP, post, signInWithMicrosoft } from "./auth-flow.js";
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
  idp = await startMockIdp({ port: 4455, clientId: env.MS_CLIENT_ID, tenantId: TENANT });
});
afterAll(async () => {
  await idp.close();
  await prisma.$disconnect();
});
beforeEach(async () => {
  await resetDatabase(prisma);
  mailer.sent.length = 0;
  await seedAdmins(prisma, [ravi.email], env.ALLOWED_EMAIL_DOMAIN);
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
