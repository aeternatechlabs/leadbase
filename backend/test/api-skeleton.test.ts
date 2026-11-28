import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/http/app.js";
import { memoryMailer, nullQueue, silentLogger, testEnv, testPrisma } from "./helpers.js";

const env = testEnv();
const prisma = testPrisma();
const app = createApp({
  env,
  prisma,
  logger: silentLogger,
  mailer: memoryMailer(),
  queue: nullQueue,
});

beforeAll(async () => {
  await prisma.$connect();
});
afterAll(async () => {
  await prisma.$disconnect();
});

describe("health", () => {
  it("GET /health is ok", async () => {
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: "ok" });
  });

  it("GET /ready checks the database", async () => {
    const res = await request(app).get("/ready");
    expect(res.status).toBe(200);
    expect(res.body.checks.database).toBe("ok");
  });
});

describe("errors", () => {
  it("unknown routes return the standard error shape", async () => {
    const res = await request(app).get("/api/nope");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: { code: "not_found", message: "Route not found" } });
  });
});

describe("security headers and CORS", () => {
  it("sets helmet headers and hides x-powered-by", async () => {
    const res = await request(app).get("/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
  });

  it("allows the CRM origin with credentials", async () => {
    const res = await request(app)
      .options("/api/csrf")
      .set("origin", "http://localhost:3000")
      .set("access-control-request-method", "POST");
    expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:3000");
    expect(res.headers["access-control-allow-credentials"]).toBe("true");
  });

  it("does not allow other origins", async () => {
    const res = await request(app).get("/health").set("origin", "https://evil.example");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
  });
});

describe("CSRF", () => {
  it("rejects a POST without a token", async () => {
    const res = await request(app).post("/api/anything").send({});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("csrf_failed");
  });

  it("rejects a POST from a foreign origin even with a token", async () => {
    const agent = request.agent(app);
    const { body } = await agent.get("/api/csrf");
    const res = await agent
      .post("/api/anything")
      .set("origin", "https://evil.example")
      .set("x-csrf-token", body.token as string)
      .send({});
    expect(res.body.error.code).toBe("csrf_failed");
  });

  it("accepts a POST with a matching cookie and header", async () => {
    const agent = request.agent(app);
    const { body } = await agent.get("/api/csrf");
    const res = await agent
      .post("/api/anything")
      .set("origin", "http://localhost:3000")
      .set("x-csrf-token", body.token as string)
      .send({});
    // Passes CSRF, then reaches the 404 handler.
    expect(res.status).toBe(404);
  });

  it("reuses the same token for the same browser", async () => {
    const agent = request.agent(app);
    const a = await agent.get("/api/csrf");
    const b = await agent.get("/api/csrf");
    expect(a.body.token).toBe(b.body.token);
  });
});

describe("limits", () => {
  it("rejects bodies over 100 kB", async () => {
    const agent = request.agent(app);
    const { body } = await agent.get("/api/csrf");
    const res = await agent
      .post("/api/anything")
      .set("x-csrf-token", body.token as string)
      .set("content-type", "application/json")
      .send(JSON.stringify({ big: "x".repeat(110_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe("payload_too_large");
  });

  it("rate limits with the standard error shape", async () => {
    const limited = createApp({
      env,
      prisma,
      logger: silentLogger,
      mailer: memoryMailer(),
      rateLimits: { authPerMinute: 1, apiPerMinute: 2 },
      queue: nullQueue,
    });
    await request(limited).get("/api/csrf");
    await request(limited).get("/api/csrf");
    const res = await request(limited).get("/api/csrf");
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("rate_limited");
  });
});
