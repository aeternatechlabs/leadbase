import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const PORT = 4173;

/**
 * Dedicated browser test setup for the public marketing site only.
 * Run from the repository root:
 *   pnpm exec playwright test --config marketing/playwright.config.ts
 */
export default defineConfig({
  testDir: "./tests",
  outputDir: "./qa/test-results",
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "off",
    screenshot: "off",
    video: "off",
  },
  webServer: {
    command: `node marketing/build.mjs && node marketing/serve.mjs --port ${PORT}`,
    cwd: path.resolve(__dirname, ".."),
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: true,
    timeout: 60_000,
    stdout: "pipe",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "firefox",
      use: { ...devices["Desktop Firefox"], viewport: { width: 1440, height: 900 } },
    },
    {
      name: "webkit",
      use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 } },
    },
  ],
});
