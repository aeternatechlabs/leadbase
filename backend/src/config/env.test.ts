import { describe, expect, it } from "vitest";
import { loadEnv } from "./env.js";

const base = {
  NODE_ENV: "development",
  APP_URL: "http://localhost:3000",
  API_URL: "http://localhost:4000",
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  BETTER_AUTH_SECRET: "x".repeat(40),
  MS_TENANT_ID: "11111111-1111-4111-8111-111111111111",
  MS_CLIENT_ID: "22222222-2222-4222-8222-222222222222",
  MS_CLIENT_SECRET: "very-secret-value",
  MAIL_SENDER: "no-reply@aeternatechlabs.com",
  ALLOWED_EMAIL_DOMAIN: "AeternaTechLabs.com",
  WEBSITE_FORM_SECRET: "f".repeat(43),
};

describe("loadEnv", () => {
  it("parses a valid environment with defaults", () => {
    const env = loadEnv(base);
    expect(env.PORT).toBe(4000);
    expect(env.MAIL_TRANSPORT).toBe("graph");
    expect(env.ALLOWED_EMAIL_DOMAIN).toBe("aeternatechlabs.com");
    expect(env.TEAM_CALL_PROVIDER).toBe("vobiz");
    expect(env.PLIVO_LIVE_MODE).toBe("test");
    expect(env.PLIVO_LOCAL_MAX_LEGS).toBe(2);
    expect(env.PLIVO_OUTBOUND_CPS).toBe(1);
  });

  it("accepts Plivo only when the selector and conservative caps are valid", () => {
    const env = loadEnv({
      ...base,
      TEAM_CALL_PROVIDER: "plivo",
      PLIVO_AUTH_ID: "MA1234",
      PLIVO_AUTH_TOKEN: "x".repeat(20),
      PLIVO_CALLER_ID: "+919876543210",
      PLIVO_LIVE_MODE: "test",
      PLIVO_LOCAL_MAX_LEGS: "2",
      PLIVO_OUTBOUND_CPS: "1",
    });
    expect(env.TEAM_CALL_PROVIDER).toBe("plivo");
    expect(() => loadEnv({ ...base, TEAM_CALL_PROVIDER: "twilio" })).toThrow(/TEAM_CALL_PROVIDER/);
    expect(() => loadEnv({ ...base, PLIVO_LOCAL_MAX_LEGS: "1" })).toThrow(/PLIVO_LOCAL_MAX_LEGS/);
  });

  it("names the bad variable without echoing secret values", () => {
    try {
      loadEnv({ ...base, BETTER_AUTH_SECRET: "short", MS_CLIENT_ID: "very-secret-value" });
      expect.unreachable();
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain("BETTER_AUTH_SECRET");
      expect(msg).toContain("MS_CLIENT_ID");
      expect(msg).not.toContain("very-secret-value");
      expect(msg).not.toContain("short");
    }
  });

  it("refuses test shortcuts in production", () => {
    expect(() =>
      loadEnv({
        ...base,
        NODE_ENV: "production",
        APP_URL: "https://app.aeternatechlabs.com",
        API_URL: "https://api.aeternatechlabs.com",
        MAIL_TRANSPORT: "outbox",
        MS_AUTHORITY: "http://127.0.0.1:4455",
      }),
    ).toThrow(/MS_AUTHORITY[\s\S]*MAIL_TRANSPORT/);
  });
});
