// QA screenshot helper (not shipped). Usage:
//   QA_ROUTES="home" node marketing/qa/shots.mjs
//   node marketing/qa/shots.mjs --matrix
// Captures viewport and full-page screenshots into marketing/qa/screenshots/.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.join(here, "screenshots");
fs.mkdirSync(outDir, { recursive: true });
const base = process.env.QA_BASE || "http://127.0.0.1:4173";

const norm = (s) => {
  const t = s.trim();
  if (!t) return "";
  if (t === "home" || t === "index") return "/";
  if (t === "404") return "/404.html";
  return `/${t.replace(/^\/+|\/+$/g, "")}/`;
};
const fromEnv = (process.env.QA_ROUTES || "").split(",").map(norm).filter(Boolean);
const argv = process.argv.slice(2);
const matrix = argv.includes("--matrix");

const slugOf = (route) =>
  route === "/"
    ? "home"
    : route
        .replace(/^\/|\/$/g, "")
        .replace(/\//g, "-")
        .replace(/\.html$/, "");

const browser = await chromium.launch();

async function shoot(route, width, height, label, fullPage = true) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.goto(base + route, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    path: path.join(outDir, `${slugOf(route)}-${label}${fullPage ? "" : "-viewport"}.png`),
    fullPage,
  });
  await ctx.close();
}

if (matrix) {
  const routes = [
    "/",
    "/product/",
    "/product/leads/",
    "/product/tasks/",
    "/product/sourcing/",
    "/product/performance/",
    "/product/whatsapp/",
    "/product/ai-receptionist/",
    "/product/knowledge/",
    "/product/calling/",
    "/product/ai-calls/",
    "/solutions/sales/",
    "/solutions/managers/",
    "/solutions/lead-generation/",
    "/solutions/owners/",
    "/tour/",
    "/controls/",
    "/faq/",
    "/demo/",
    "/404.html",
  ];

  // Base pair for every route.
  for (const [label, width, height] of [
    ["desktop", 1440, 900],
    ["mobile", 390, 844],
  ]) {
    const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    for (const route of routes) {
      await page.goto(base + route, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: path.join(outDir, `${slugOf(route)}-${label}-viewport.png`) });
      await page.screenshot({
        path: path.join(outDir, `${slugOf(route)}-${label}-full.png`),
        fullPage: true,
      });
    }
    await ctx.close();
  }

  // Required extra viewports: Home, Tour, Demo and one representative of each layout.
  const reps = [
    "/",
    "/tour/",
    "/demo/",
    "/product/leads/",
    "/product/tasks/",
    "/product/whatsapp/",
    "/product/ai-calls/",
    "/solutions/sales/",
    "/controls/",
    "/faq/",
    "/404.html",
  ];
  for (const [w, h] of [
    [320, 700],
    [360, 800],
    [768, 1024],
    [1024, 768],
    [1280, 720],
    [1920, 1080],
  ]) {
    const ctx = await browser.newContext({
      viewport: { width: w, height: h },
      deviceScaleFactor: 1,
    });
    const page = await ctx.newPage();
    for (const route of reps) {
      await page.goto(base + route, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: path.join(outDir, `${slugOf(route)}-${w}x${h}.png`),
        fullPage: true,
      });
    }
    await ctx.close();
  }

  // Interaction state evidence.
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    await page.goto(base + "/", { waitUntil: "networkidle" });
    await page.locator(".nav-trigger", { hasText: "Product" }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(outDir, "state-desktop-product-menu.png") });
    await page.keyboard.press("Escape");
    await page.locator("[data-step-link='3']").click();
    await page.waitForTimeout(250);
    await page
      .locator(".whos")
      .screenshot({ path: path.join(outDir, "state-home-step-owner.png") });
    await page.goto(base + "/faq/", { waitUntil: "networkidle" });
    await page.locator(".faq-item summary").first().click();
    await page
      .locator(".faq-item")
      .first()
      .screenshot({ path: path.join(outDir, "state-faq-open.png") });
    await page.goto(base + "/tour/", { waitUntil: "networkidle" });
    for (let i = 0; i < 4; i++) await page.locator("[data-tour-next]").click();
    await page.waitForTimeout(250);
    await page
      .locator(".tour-shell")
      .screenshot({ path: path.join(outDir, "state-tour-step5.png") });
    await page.goto(base + "/demo/", { waitUntil: "networkidle" });
    await page.locator("#team-size").selectOption("6–20");
    await page.locator("#topic").selectOption("WhatsApp");
    await page.locator("#cover").fill("Show the handoff from the assistant to Priya.");
    await page.locator("[data-demo-form] button[type=submit]").click();
    await page.waitForTimeout(150);
    await page
      .locator(".demo-page")
      .screenshot({ path: path.join(outDir, "state-demo-prepared.png") });
    await ctx.close();
  }
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    await page.goto(base + "/", { waitUntil: "networkidle" });
    await page.locator(".menu-toggle").click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: path.join(outDir, "state-mobile-menu.png") });
    await ctx.close();
  }
  console.log("Matrix screenshots written to", outDir);
} else if (!argv.length && !fromEnv.length) {
  for (const route of [
    "/",
    "/product/",
    "/product/leads/",
    "/product/tasks/",
    "/product/sourcing/",
    "/product/performance/",
    "/product/whatsapp/",
    "/product/ai-receptionist/",
    "/product/knowledge/",
    "/product/calling/",
    "/product/ai-calls/",
    "/solutions/sales/",
    "/solutions/managers/",
    "/solutions/lead-generation/",
    "/solutions/owners/",
    "/tour/",
    "/controls/",
    "/faq/",
    "/demo/",
    "/404.html",
  ]) {
    await shoot(route, 1440, 900, "desktop-viewport", false);
    await shoot(route, 1440, 900, "desktop");
    await shoot(route, 390, 844, "mobile-viewport", false);
    await shoot(route, 390, 844, "mobile");
  }
} else {
  const routes = argv.length ? argv.map(norm) : fromEnv;
  for (const route of routes) {
    await shoot(route, 1440, 900, "desktop-viewport", false);
    await shoot(route, 1440, 900, "desktop");
    await shoot(route, 390, 844, "mobile-viewport", false);
    await shoot(route, 390, 844, "mobile");
  }
}

await browser.close();
