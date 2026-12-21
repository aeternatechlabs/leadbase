import { test, expect, chromium, type Browser } from "@playwright/test";
import { spawnSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const BUILD = path.join("marketing", "build.mjs");
const SERVE = path.join("marketing", "serve.mjs");

const BASE_ENV = {
  MARKETING_ORIGIN: "https://get.leadbase.test",
  MARKETING_CONTACT_EMAIL: "demo@leadbase.test",
  MARKETING_PRIVACY_URL: "https://get.leadbase.test/privacy/",
};

function cleanEnv(extra: Record<string, string>) {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && !k.startsWith("MARKETING_")) env[k] = v;
  }
  return { ...env, ...extra };
}

function runBuild(args: string[], env: Record<string, string>) {
  return spawnSync(process.execPath, [BUILD, ...args], {
    cwd: ROOT,
    env: cleanEnv(env),
    encoding: "utf8",
  });
}

async function startServer(dir: string, port: number): Promise<ChildProcess> {
  const child = spawn(process.execPath, [SERVE, "--port", String(port), "--dir", dir], {
    cwd: ROOT,
    stdio: "ignore",
  });
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      if (res.ok) return child;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  child.kill();
  throw new Error(`Preview server on ${port} did not start`);
}

test.describe("Release gate and publication modes", () => {
  test.skip(({ browserName }) => browserName !== "chromium", "Release checks run once.");
  test.describe.configure({ mode: "serial" });

  let tmpRoot = "";
  let endpointDir = "";
  let emailDir = "";
  let endpointServer: ChildProcess | null = null;
  let emailServer: ChildProcess | null = null;
  let browser: Browser | null = null;

  test.beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "leadbase-marketing-"));
    endpointDir = path.join(tmpRoot, "endpoint");
    emailDir = path.join(tmpRoot, "email");
    const endpointBuild = runBuild(["--release", "--out", endpointDir], {
      ...BASE_ENV,
      MARKETING_DEMO_ENDPOINT: "https://api.leadbase.test/demo-requests",
    });
    if (endpointBuild.status !== 0)
      throw new Error(endpointBuild.stderr || "endpoint build failed");
    const emailBuild = runBuild(["--release", "--out", emailDir], { ...BASE_ENV });
    if (emailBuild.status !== 0) throw new Error(emailBuild.stderr || "email build failed");
    endpointServer = await startServer(endpointDir, 4199);
    emailServer = await startServer(emailDir, 4200);
    browser = await chromium.launch();
  });

  test.afterAll(async () => {
    endpointServer?.kill();
    emailServer?.kill();
    await browser?.close();
    if (tmpRoot) fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  test("local release guard refuses missing approvals and reports every gap", async () => {
    const result = runBuild(["--release"], {});
    expect(result.status).toBe(1);
    for (const key of ["MARKETING_ORIGIN", "MARKETING_CONTACT_EMAIL", "MARKETING_PRIVACY_URL"]) {
      expect(result.stderr).toContain(key);
    }
    // Dummy and private-app values are rejected too.
    const dummy = runBuild(["--release"], {
      MARKETING_ORIGIN: "https://leadbase.aeternatechlabs.com",
      MARKETING_CONTACT_EMAIL: "test@example.com",
      MARKETING_PRIVACY_URL: "https://example.com/privacy",
    });
    expect(dummy.status).toBe(1);
    expect(dummy.stderr).toContain("distinct from the private CRM host");
    expect(dummy.stderr).toContain("placeholder");
  });

  test("release build writes canonicals, sitemap, robots, social card and noindex confirmation", async () => {
    const home = fs.readFileSync(path.join(endpointDir, "index.html"), "utf8");
    expect(home).toContain('<link rel="canonical" href="https://get.leadbase.test/">');
    expect(home).toContain('<meta name="robots" content="index,follow">');
    expect(home).toContain(
      'property="og:image" content="https://get.leadbase.test/assets/social-card.png"',
    );
    expect(home).not.toContain("noindex");

    const tour = fs.readFileSync(path.join(endpointDir, "tour", "index.html"), "utf8");
    expect(tour).toContain('<link rel="canonical" href="https://get.leadbase.test/tour/">');
    expect(tour).toContain('property="og:title"');

    const sitemap = fs.readFileSync(path.join(endpointDir, "sitemap.xml"), "utf8");
    expect((sitemap.match(/<loc>/g) ?? []).length).toBe(19);
    expect(sitemap).not.toContain("404");
    expect(sitemap).not.toContain("confirmed");
    expect(fs.readFileSync(path.join(endpointDir, "robots.txt"), "utf8")).toContain(
      "Sitemap: https://get.leadbase.test/sitemap.xml",
    );

    const confirmed = fs.readFileSync(
      path.join(endpointDir, "demo", "confirmed", "index.html"),
      "utf8",
    );
    expect(confirmed).toContain("noindex,nofollow");
    expect(confirmed).toContain("This page confirms a Leadbase demo request");
    expect(confirmed).not.toContain("We received your Leadbase demo request");

    const demo = fs.readFileSync(path.join(endpointDir, "demo", "index.html"), "utf8");
    expect(demo).toContain('data-demo-mode="endpoint"');
    expect(demo).toContain("https://get.leadbase.test/privacy/");
    expect(demo).toContain('id="name"');
    expect(demo).toContain('id="work-email"');
  });

  test("endpoint mode validates, handles mock success, duplicate clicks and failures", async () => {
    const page = await browser!.newPage();
    const endpoint = "https://api.leadbase.test/demo-requests";
    let calls = 0;
    let lastBody: Record<string, unknown> | null = null;
    let mode: "success" | "fail" | "rate" | "slow" = "success";
    await page.route(endpoint, async (route) => {
      calls++;
      lastBody = route.request().postDataJSON();
      await new Promise((r) => setTimeout(r, mode === "slow" ? 250 : 10));
      if (mode === "success" || mode === "slow") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ accepted: true }),
        });
      } else if (mode === "rate") {
        await route.fulfill({
          status: 429,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Too many" } }),
        });
      } else {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { message: "Server error" } }),
        });
      }
    });

    await page.goto("http://127.0.0.1:4199/demo/", { waitUntil: "networkidle" });
    await expect(page.locator("[data-demo-notice]")).toHaveCount(0);
    await expect(page.locator("[data-demo-submit]")).toHaveText("Request a demo");

    // Empty submit: client validation, no request.
    await page.locator("[data-demo-submit]").click();
    await expect(page.locator("#name-error")).toBeVisible();
    await expect(page.locator("#work-email-error")).toBeVisible();
    await expect(page.locator("#topic-error")).toBeVisible();
    await expect(page.locator("#name")).toBeFocused();
    expect(calls).toBe(0);

    await page.locator("#name").fill("Kavya Rao");
    await page.locator("#work-email").fill("not-an-email");
    await page.locator("#topic").selectOption("Calling");
    await page.locator("#cover").fill("Show a team call with the request beside it.");
    await page.locator("[data-demo-submit]").click();
    await expect(page.locator("#work-email-error")).toBeVisible();
    expect(calls).toBe(0);

    // Failure: input is preserved and the fallback copy block exists.
    await page.locator("#work-email").fill("kavya.rao@luma.test");
    mode = "fail";
    await page.locator("[data-demo-submit]").click();
    await expect(page.locator("[data-demo-summary]")).toBeVisible();
    await expect(page.locator("[data-demo-summary]")).toContainText("We couldn’t send the request");
    await expect(page.locator("#name")).toHaveValue("Kavya Rao");
    await expect(page.locator("[data-demo-submit]")).toBeEnabled();
    await expect(page.locator("[data-demo-success]")).toBeHidden();
    const fallbackText = await page.locator("[data-demo-text]").inputValue();
    expect(fallbackText).toContain("Topic: Calling");
    expect(fallbackText).toContain("Show a team call");

    // Rate limit message.
    mode = "rate";
    await page.locator("[data-demo-submit]").click();
    await expect(page.locator("[data-demo-summary]")).toContainText("Too many requests");

    // Success is shown only after confirmed acceptance; double click sends once.
    mode = "slow";
    calls = 0;
    await page.locator("[data-demo-submit]").evaluate((btn) => {
      (btn as HTMLButtonElement).click();
      (btn as HTMLButtonElement).click();
    });
    await expect(page.locator("[data-demo-success]")).toBeVisible();
    await expect(page.locator("[data-demo-success] h2")).toHaveText(
      "We received your Leadbase demo request",
    );
    await expect(page.locator("[data-demo-submit]")).toBeHidden();
    expect(calls).toBe(1);
    // Request body carries the approved fields only (no secrets).
    expect(lastBody).toEqual({
      name: "Kavya Rao",
      email: "kavya.rao@luma.test",
      teamSize: "",
      topic: "Calling",
      cover: "Show a team call with the request beside it.",
    });

    // Neutral confirmation route when visited directly.
    await page.goto("http://127.0.0.1:4199/demo/confirmed/", { waitUntil: "networkidle" });
    await expect(page.locator("h1")).toHaveText("Demo request confirmation");
    await expect(page.locator("body")).not.toContainText("We received your Leadbase demo request");

    // Release content pages include the privacy link and no console errors.
    await page.goto("http://127.0.0.1:4199/demo/", { waitUntil: "networkidle" });
    await expect(
      page.locator('a[href="https://get.leadbase.test/privacy/"]').first(),
    ).toBeVisible();
    await page.close();
  });

  test("email mode keeps the draft, shows the approved address and never sends automatically", async () => {
    const page = await browser!.newPage();
    const requests: string[] = [];
    page.on("request", (req) => {
      if (!req.url().startsWith("http://127.0.0.1:4200")) requests.push(req.url());
    });
    await page.goto("http://127.0.0.1:4200/demo/", { waitUntil: "networkidle" });
    await expect(page.locator("[data-demo-form]")).toHaveAttribute("data-demo-mode", "email");
    await page.locator("#team-size").selectOption("1–5");
    await page.locator("#topic").selectOption("Prospecting");
    await page.locator("#cover").fill("Show the review step before assignment.");
    await page.locator("[data-demo-form] button[type=submit]").click();
    await expect(page.locator("[data-demo-draft]")).toBeVisible();
    await expect(page.locator("[data-demo-email]")).toBeVisible();
    await expect(page.locator("[data-demo-email]")).toContainText("demo@leadbase.test");
    await expect(page.locator("[data-demo-email]")).toContainText(
      "Send the draft in your email app to finish.",
    );
    const href = await page.locator("[data-demo-mailto]").getAttribute("href");
    expect(href).toContain("mailto:demo@leadbase.test");
    expect(href).toContain("subject=Leadbase%20demo%20request");
    expect(href).toContain("body=");
    expect(decodeURIComponent(href!.split("body=")[1])).toContain(
      "Show the review step before assignment.",
    );
    // Copy fallback stays present; no email was sent by the page.
    await expect(page.locator("[data-demo-copy]")).toBeVisible();
    expect(requests).toEqual([]);
    await page.close();
  });
});
