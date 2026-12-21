// Local lab measurement (not a field Core Web Vitals result).
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(here, "..", "dist");
const gz = (file) => zlib.gzipSync(fs.readFileSync(path.join(dist, file)), { level: 9 }).length;
const raw = (file) => fs.statSync(path.join(dist, file)).size;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
await page.addInitScript(() => {
  window.__lcp = 0;
  window.__cls = 0;
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) window.__lcp = Math.max(window.__lcp, e.startTime);
  }).observe({ type: "largest-contentful-paint", buffered: true });
  new PerformanceObserver((list) => {
    for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
  }).observe({ type: "layout-shift", buffered: true });
});
const responses = [];
page.on("response", async (res) => {
  try {
    const body = await res.body();
    responses.push({
      url: res.url().replace("http://127.0.0.1:4173", ""),
      bytes: body.length,
      type: res.request().resourceType(),
    });
  } catch {
    // ignore
  }
});
await page.goto("http://127.0.0.1:4173/", { waitUntil: "networkidle" });
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(600);
const lcp = await page.evaluate(() => window.__lcp);
const cls = await page.evaluate(() => window.__cls);
const total = responses.reduce((n, r) => n + r.bytes, 0);

const out = {
  page: "/",
  cssRaw: raw("assets/site.css"),
  cssGzip: gz("assets/site.css"),
  jsRaw: raw("assets/site.js"),
  jsGzip: gz("assets/site.js"),
  fontBytes: raw("assets/fonts/inter-latin-var.woff2"),
  markBytes: raw("assets/aeterna-mark.png"),
  firstLoadTransferBytes: total,
  responses,
  labLcpMs: Math.round(lcp),
  labCls: Number(cls.toFixed(4)),
};
fs.writeFileSync(path.join(here, "perf.json"), JSON.stringify(out, null, 2));
console.log(
  JSON.stringify(
    { ...out, responses: responses.map((r) => `${r.url} ${r.bytes}B ${r.type}`) },
    null,
    2,
  ),
);
await browser.close();
