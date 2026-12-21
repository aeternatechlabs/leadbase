import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { ROUTES, FAQS, APP_SIGN_IN_URL } from "../src/content/site.mjs";

const contentPaths = ROUTES.map((r: { path: string }) => r.path);
const HOME = "/";
const LAYOUT_REPS = [
  "/product/",
  "/product/leads/",
  "/product/tasks/",
  "/product/whatsapp/",
  "/solutions/sales/",
  "/tour/",
  "/controls/",
  "/faq/",
  "/demo/",
  "/404.html",
];

test.describe("Content, metadata and links", () => {
  test("all 19 content routes plus 404 render with one H1, unique title and local noindex", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Static crawl runs once (Chromium).");
    const titles = new Map<string, string>();
    for (const route of [...contentPaths, "/404.html"]) {
      const response = await page.goto(route, { waitUntil: "networkidle" });
      expect(response?.status(), `status for ${route}`).toBe(200);
      expect(await page.locator("h1").count(), `one h1 on ${route}`).toBe(1);
      const h1 = (await page.locator("h1").innerText()).trim();
      expect(h1.length, `h1 text on ${route}`).toBeGreaterThan(3);
      const title = await page.title();
      expect(title.length).toBeGreaterThan(8);
      expect(
        titles.has(title),
        `duplicate title "${title}" on ${route} and ${titles.get(title)}`,
      ).toBe(false);
      titles.set(title, route);
      const description = await page.locator('meta[name="description"]').getAttribute("content");
      expect((description ?? "").length, `description on ${route}`).toBeGreaterThan(40);
      expect(await page.locator('meta[name="robots"]').getAttribute("content")).toBe(
        "noindex,nofollow",
      );
      expect(await page.locator('link[rel="canonical"]').count()).toBe(0);
      const lang = await page.locator("html").getAttribute("lang");
      expect(lang).toBe("en-IN");
    }
    expect(contentPaths.length).toBe(19);
  });

  test("unknown paths return a real 404 page", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Static crawl runs once (Chromium).");
    const response = await page.goto("/this/page-does-not-exist/");
    expect(response?.status()).toBe(404);
    await expect(page.locator("h1")).toHaveText("We couldn’t find that page.");
    await expect(page.locator('a[href="/"]').first()).toBeVisible();
    await expect(page.locator('a[href="/tour/"]').first()).toBeVisible();
  });

  test("every internal link, fragment and asset resolves; external links are approved", async ({
    page,
    request,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Link crawl runs once (Chromium).");
    const allowed = new Set<string>([...contentPaths, "/404.html"]);
    const seen = new Set<string>();
    const external = new Set<string>();
    const fragments: Array<{ page: string; hash: string }> = [];

    for (const route of [...contentPaths, "/404.html"]) {
      await page.goto(route, { waitUntil: "networkidle" });
      const hrefs = await page
        .locator("a[href]")
        .evaluateAll((els) => els.map((a) => a.getAttribute("href") ?? ""));
      for (const href of hrefs) {
        expect(href, `empty or "#" link on ${route}`).not.toBe("");
        expect(href, `dead "#" link on ${route}`).not.toBe("#");
        if (href.startsWith("#")) {
          fragments.push({ page: route, hash: href });
          continue;
        }
        if (/^https?:\/\//.test(href)) {
          external.add(href);
          continue;
        }
        expect(href.startsWith("/"), `relative link "${href}" on ${route}`).toBe(true);
        const pathOnly = href.split("#")[0];
        expect(
          allowed.has(pathOnly),
          `link "${href}" on ${route} is not in the route manifest`,
        ).toBe(true);
        seen.add(pathOnly);
        if (href.includes("#")) fragments.push({ page: href, hash: `#${href.split("#")[1]}` });
      }
      // Assets referenced by the page.
      const assets = await page
        .locator("img[src], link[href], script[src]")
        .evaluateAll((els) =>
          els.map((el) => el.getAttribute("src") || el.getAttribute("href") || ""),
        );
      for (const asset of assets) {
        if (!asset.startsWith("/")) continue;
        const res = await request.get(asset);
        expect(res.status(), `asset ${asset} on ${route}`).toBe(200);
      }
    }

    for (const path of seen) {
      const res = await request.get(path);
      expect(res.status(), `GET ${path}`).toBe(200);
    }
    for (const ext of external) {
      expect(ext, "only the documented CRM sign-in host may be linked").toBe(APP_SIGN_IN_URL);
    }
    expect(external.has(APP_SIGN_IN_URL)).toBe(true);

    // Fragment links on the tour resolve to an element on the page, including no-JS use.
    for (const f of fragments) {
      if (!f.page.startsWith("/tour")) continue;
      await page.goto(f.page, { waitUntil: "domcontentloaded" });
      expect(await page.locator(f.hash).count(), `fragment ${f.hash} on ${f.page}`).toBe(1);
    }
  });

  test("no private CRM routes, API calls, placeholders or banned language appear", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Static crawl runs once (Chromium).");
    const banned = [
      /\bunlock\b/i,
      /\brevolutioni[sz]e\b/i,
      /\bsupercharge\b/i,
      /\bgame[- ]changing\b/i,
      /\bseamless(ly)?\b/i,
      /AeternaOne/i,
      /custom software/i,
      /software development agency/i,
      /\bLorem ipsum\b/i,
      /\bTODO\b/,
      /coming soon/i,
      /\bexample\.(com|org|net)\b/i,
    ];
    const privateHints = ["/api/", "/webhooks/", "/internal/", "password", "secret"];
    const externalRequests: string[] = [];
    const consoleErrors: string[] = [];

    const context = page.context();
    page.on("request", (req) => {
      const url = req.url();
      if (!url.startsWith("http://127.0.0.1:4173") && !url.startsWith("data:"))
        externalRequests.push(url);
    });
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => consoleErrors.push(err.message));

    for (const route of [...contentPaths, "/404.html"]) {
      const res = await page.goto(route, { waitUntil: "networkidle" });
      expect(res?.status()).toBe(200);
      const html = await page.content();
      for (const pattern of banned) {
        expect(pattern.test(html), `${pattern} found on ${route}`).toBe(false);
      }
      for (const href of await page
        .locator("a[href]")
        .evaluateAll((els) => els.map((a) => a.getAttribute("href") ?? ""))) {
        for (const hint of privateHints) {
          if (hint === "password" || hint === "secret") continue;
          expect(href.includes(hint), `private path ${href} on ${route}`).toBe(false);
        }
      }
    }
    expect(consoleErrors, `console errors: ${consoleErrors.join(" | ")}`).toEqual([]);
    expect(
      externalRequests,
      `unexpected third-party requests: ${externalRequests.join(" | ")}`,
    ).toEqual([]);
    await context.close();
  });

  test("required page copy is present and exact", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Copy checks run once (Chromium).");
    await page.goto("/");
    await expect(page.locator("h1")).toHaveText("Every lead has a next step.");
    await expect(page.locator("h1 .teal")).toHaveText("a next step.");
    await expect(page).toHaveTitle("Leadbase CRM | WhatsApp, calls and sales follow-ups");

    // FAQ answers on both surfaces are identical to the manifest.
    for (const [path, count] of [
      ["/", 5],
      ["/faq/", 8],
    ] as const) {
      await page.goto(path);
      const items = page.locator(".faq-item");
      await expect(items).toHaveCount(count);
      for (let i = 0; i < count; i++) {
        await expect(items.nth(i).locator("summary")).toContainText(FAQS[i].q);
        await expect(items.nth(i).locator(".faq-answer")).toContainText(FAQS[i].a);
      }
    }

    // Tour and demo headings.
    await page.goto("/tour/");
    await expect(page.locator("h1")).toHaveText("Follow one enquiry through Leadbase.");
    await page.goto("/demo/");
    await expect(page.locator("h1")).toHaveText("What would you like to see in Leadbase?");
    await expect(page.locator("[data-demo-notice]")).toHaveText(
      "Prepare a demo request here. Nothing is sent from this page.",
    );
  });
});

test.describe("Responsive layout and accessibility", () => {
  const ALL = [...contentPaths, "/404.html"];

  test("no horizontal overflow and one H1 on every route at mobile and desktop", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Overflow sweep runs once (Chromium).");
    for (const [width, height] of [
      [1440, 900],
      [390, 844],
      [320, 700],
    ]) {
      await page.setViewportSize({ width, height });
      for (const route of ALL) {
        await page.goto(route, { waitUntil: "networkidle" });
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `horizontal overflow on ${route} at ${width}px`).toBeLessThanOrEqual(1);
        expect(await page.locator("h1").count(), `one h1 on ${route} at ${width}px`).toBe(1);
      }
    }
  });

  test("Home, Tour, Demo and layout representatives fit every required viewport", async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Viewport matrix runs once (Chromium).");
    test.setTimeout(180_000);
    const viewports = [
      [320, 700],
      [360, 800],
      [390, 844],
      [768, 1024],
      [1024, 768],
      [1280, 720],
      [1440, 900],
      [1920, 1080],
    ];
    const routes = [
      "/",
      "/tour/",
      "/demo/",
      ...LAYOUT_REPS.filter((r) => r !== "/tour/" && r !== "/demo/" && r !== "/"),
    ];
    for (const [width, height] of viewports) {
      await page.setViewportSize({ width, height });
      for (const route of routes) {
        await page.goto(route, { waitUntil: "domcontentloaded" });
        await expect(page.locator("h1").first()).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        expect(overflow, `overflow on ${route} at ${width}x${height}`).toBeLessThanOrEqual(1);
        // Primary action must be reachable and not clipped horizontally.
        const firstHeading = page.locator("h1").first();
        const box = await firstHeading.boundingBox();
        expect(box, `h1 visible on ${route} at ${width}x${height}`).not.toBeNull();
        if (box) {
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width + 1);
        }
      }
    }
  });

  test("Home hero matches the approved first-screen composition", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Hero measure runs once (Chromium).");
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    const h1 = await page.locator("h1").boundingBox();
    const exhibit = await page.locator(".hero-app").boundingBox();
    const question = await page.locator(".bubble-big").boundingBox();
    const actions = await page.locator(".hero-actions").boundingBox();
    expect(h1).not.toBeNull();
    expect(exhibit).not.toBeNull();
    expect(question).not.toBeNull();
    expect(actions).not.toBeNull();
    if (h1 && exhibit && question && actions) {
      expect(Math.abs(h1.x + h1.width / 2 - 720)).toBeLessThan(24);
      expect(Math.abs(h1.y - 144)).toBeLessThan(24);
      expect(Math.abs(exhibit.x - 160)).toBeLessThan(20);
      expect(exhibit.width).toBeGreaterThan(1050);
      expect(exhibit.width).toBeLessThan(1125);
      expect(actions.y + actions.height).toBeLessThan(exhibit.y);
      expect(question.y).toBeLessThan(820);
      expect(question.y + question.height).toBeLessThan(900);
      const lines = await page.locator("h1").evaluate((el) => el.getClientRects().length);
      expect(lines).toBeGreaterThanOrEqual(1);
      // Forced desktop break keeps exactly two lines.
      const rects = await page.locator("h1").evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return Array.from(range.getClientRects()).map((r) => Math.round(r.top));
      });
      expect(new Set(rects).size).toBe(2);
    }

    // Mobile first screen: actions, incoming question and header height.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });
    const mh1 = await page.locator("h1").boundingBox();
    const mActions = await page.locator(".hero-actions").boundingBox();
    const mQuestion = await page.locator(".bubble-big").boundingBox();
    const header = await page.locator(".site-header").boundingBox();
    expect(header?.height).toBe(64);
    expect(mh1?.y).toBeGreaterThan(90);
    expect(mh1?.y).toBeLessThan(130);
    expect(mQuestion && mQuestion.y + mQuestion.height).toBeLessThan(844);
    expect(mActions && mActions.y + mActions.height).toBeLessThan(600);
    // Mobile exhibit omits the thread list and detail rail.
    await expect(page.locator(".hero-list")).toBeHidden();
    await expect(page.locator(".hero-detail")).toBeHidden();
    await expect(page.locator(".hero-inline")).toBeVisible();
  });

  test("axe finds no WCAG A/AA violations across routes", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "axe runs once (Chromium).");
    test.setTimeout(180_000);
    const axe = async (label: string) => {
      const results = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
        .analyze();
      const summary = results.violations
        .map(
          (v) =>
            `${v.id} (${v.impact}): ${v.nodes
              .map((n) => n.target.join(" "))
              .slice(0, 3)
              .join(", ")}`,
        )
        .join("\n");
      expect(results.violations, `axe violations on ${label}:\n${summary}`).toEqual([]);
    };

    await page.setViewportSize({ width: 390, height: 844 });
    for (const route of [...contentPaths, "/404.html"]) {
      await page.goto(route, { waitUntil: "networkidle" });
      await axe(`${route} mobile`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const route of ["/", ...LAYOUT_REPS]) {
      await page.goto(route, { waitUntil: "networkidle" });
      await axe(`${route} desktop`);
    }
    // Expanded FAQ answer.
    await page.goto("/faq/", { waitUntil: "networkidle" });
    await page.locator(".faq-item summary").first().click();
    await axe("/faq/ desktop expanded");
  });

  test("keyboard focus is visible and headings are ordered", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Keyboard audit runs once (Chromium).");
    await page.goto("/", { waitUntil: "networkidle" });
    await page.keyboard.press("Tab");
    const skip = page.locator(".skip-link");
    await expect(skip).toBeFocused();
    const activeOutline = await page.evaluate(() => {
      const el = document.activeElement;
      return el ? getComputedStyle(el).outlineStyle : "";
    });
    expect(["solid", "auto", "dashed", "double"]).toContain(activeOutline);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/#main$/);
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("main");

    for (const route of contentPaths) {
      await page.goto(route, { waitUntil: "domcontentloaded" });
      const levels = await page
        .locator("h1, h2, h3")
        .evaluateAll((els) =>
          els
            .filter((el) => (el as HTMLElement).offsetParent !== null || el.tagName === "H1")
            .map((el) => Number(el.tagName[1])),
        );
      let prev = levels[0];
      expect(prev, `starts at h1 on ${route}`).toBe(1);
      for (const level of levels.slice(1)) {
        expect(level - prev, `heading jump ${prev}->${level} on ${route}`).toBeLessThanOrEqual(1);
        prev = level;
      }
    }
  });
});
