import { defineConfig, devices } from "@playwright/test";

const isolated = !!process.env.LB_ISOLATED;
const ci = !!process.env.CI;

/**
 * End-to-end tests run the static CRM build against the API with the test database and a
 * mock Microsoft identity provider (backend/test/e2e-server.ts). Run with `pnpm test:e2e`.
 */
export default defineConfig({
  testDir: "tests/e2e",
  // One shared API and database: run tests one at a time.
  workers: 1,
  fullyParallel: false,
  forbidOnly: ci,
  retries: ci ? 1 : 0,
  timeout: 30_000,
  expect: { timeout: 10_000 },
  reporter: ci ? [["github"], ["html", { open: "never" }]] : [["list"]],
  use: {
    baseURL: isolated ? "http://localhost:3308" : "http://localhost:3000",
    trace: isolated ? "off" : "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "pnpm --filter @leadbase/backend e2e:server",
      url: isolated ? "http://localhost:4308/health" : "http://localhost:4000/health",
      // Never reuse: a dev API on :4000 would use real Microsoft and the dev database.
      reuseExistingServer: false,
      timeout: 120_000,
      stdout: "pipe",
    },
    {
      command: "node tests/e2e/static-server.mjs",
      url: isolated ? "http://localhost:3308/login/" : "http://localhost:3000/login/",
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
