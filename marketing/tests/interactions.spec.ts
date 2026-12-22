import { test, expect } from "@playwright/test";

test.describe("Header and navigation", () => {
  test("desktop Product and Solutions disclosures open, close and keep focus rules", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });

    const product = page.locator(".nav-trigger", { hasText: "Product" });
    const solutions = page.locator(".nav-trigger", { hasText: "Solutions" });
    const productPanel = page.locator("#menu-product");
    const solutionsPanel = page.locator("#menu-solutions");

    // Product menu: overview first, nine features grouped under Sales and Conversations.
    await product.click();
    await expect(productPanel).toBeVisible();
    await expect(product).toHaveAttribute("aria-expanded", "true");
    await expect(productPanel.locator(".menu-overview")).toHaveAttribute("href", "/product/");
    await expect(productPanel.locator(".menu-heading")).toHaveText(["Sales", "Conversations"]);
    await expect(productPanel.locator(".menu-groups a")).toHaveCount(9);
    const panelBox = await productPanel.boundingBox();
    expect(panelBox).not.toBeNull();
    if (panelBox) {
      expect(panelBox.x).toBeGreaterThanOrEqual(0);
      expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(1440);
      expect(panelBox.y + panelBox.height).toBeLessThanOrEqual(900);
    }

    // Escape closes and restores focus to the trigger.
    await page.keyboard.press("Escape");
    await expect(productPanel).toBeHidden();
    await expect(product).toHaveAttribute("aria-expanded", "false");
    await expect(product).toBeFocused();

    // Opening Solutions closes Product; tapping outside closes without stealing focus.
    await product.click();
    await solutions.click();
    await expect(solutionsPanel).toBeVisible();
    await expect(solutionsPanel.locator("a")).toHaveCount(4);
    await expect(productPanel).toBeHidden();
    await page.locator("main").click({ position: { x: 30, y: 300 } });
    await expect(solutionsPanel).toBeHidden();

    // Keyboard: Enter opens the menu from the trigger.
    await product.focus();
    await page.keyboard.press("Enter");
    await expect(productPanel).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(productPanel).toBeHidden();
    await expect(product).toBeFocused();
  });

  test("no double navigation in the accessibility tree", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    // Mobile dialog is hidden on desktop; desktop nav is the only primary nav.
    await expect(page.locator("#mobile-menu")).toBeHidden();
    expect(await page.locator("nav.desk-nav").isVisible()).toBe(true);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });
    await expect(page.locator("nav.desk-nav")).toBeHidden();
    await expect(page.locator("#mobile-menu")).toBeHidden();
  });

  test("mobile menu is modal: focus containment, scroll lock, Escape and close button", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/", { waitUntil: "networkidle" });
    const toggle = page.locator(".menu-toggle");
    const menu = page.locator("#mobile-menu");
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(menu).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("html")).toHaveClass(/menu-open/);
    await expect(page.locator(".menu-close")).toBeFocused();
    expect(await page.locator("main").getAttribute("inert")).not.toBeNull();

    // Background does not scroll while the menu is open.
    const scrollBefore = await page.evaluate(() => window.scrollY);
    await page.mouse.wheel(0, 400);
    await page.waitForTimeout(150);
    expect(await page.evaluate(() => window.scrollY)).toBe(scrollBefore);

    // All links are reachable inside the menu.
    await expect(menu.locator("a[href]").first()).toBeVisible();
    // Overview + 9 features + 4 roles + 3 explore links + demo and sign in.
    expect(await menu.locator("a[href]").count()).toBe(19);
    for (const href of ["/product/whatsapp/", "/solutions/owners/", "/tour/", "/faq/", "/demo/"]) {
      await expect(menu.locator(`a[href="${href}"]`)).toHaveCount(1);
    }

    // Focus containment: Tab from the last focusable item wraps to the first.
    const lastHref = menu.locator(".mobile-menu-foot a").last();
    await lastHref.focus();
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(() => {
      const active = document.activeElement;
      const menuEl = document.getElementById("mobile-menu");
      return Boolean(menuEl && active && menuEl.contains(active));
    });
    expect(inside).toBe(true);

    // Escape closes, unlocks scroll and returns focus to the toggle.
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(page.locator("html")).not.toHaveClass(/menu-open/);
    await expect(toggle).toBeFocused();
    expect(await page.locator("main").getAttribute("inert")).toBeNull();

    // Close control works too, and links navigate.
    await toggle.click();
    await page.locator(".menu-close").click();
    await expect(menu).toBeHidden();
    await toggle.click();
    await menu.locator('a[href="/product/whatsapp/"]').click();
    await expect(page).toHaveURL(/\/product\/whatsapp\/$/);
    await expect(page.locator("h1")).toHaveText("Pick up the conversation with context.");
  });
});

test.describe("Home page scenes and FAQs", () => {
  test("callback scenes stay readable when the script fails to load", async ({ page }) => {
    await page.route("**/assets/site.js", (route) => route.abort());
    await page.goto("/");
    const panels = page.locator("[data-step-panel]");
    await expect(panels).toHaveCount(3);
    let bottom = 0;
    for (const panel of await panels.all()) {
      const box = await panel.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y).toBeGreaterThanOrEqual(bottom);
      bottom = box!.y + box!.height;
    }
  });

  test("the header, mobile menu and footer use the dashboard wordmark", async ({ page }) => {
    await page.goto("/");
    const logos = page.locator(".brand img");
    await expect(logos).toHaveCount(3);
    for (const logo of await logos.all()) {
      await expect(logo).toHaveAttribute("src", "/assets/aeterna-leadbase-logo-fit.png");
      await expect(logo).toHaveAttribute("alt", "Aeterna Leadbase");
      expect(await logo.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(
        0,
      );
    }
  });

  test("three stacked steps switch the scene, without autoplay", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const links = page.locator("[data-step-link]");
    await expect(links).toHaveCount(3);
    await expect(links.nth(0)).toHaveAttribute("aria-current", "step");
    await expect(page.locator('[data-step-panel="1"]')).toBeVisible();
    await expect(page.locator('[data-step-panel="3"]')).toBeHidden();
    await expect(page.locator('[data-step-panel="5"]')).toBeHidden();

    await links.nth(1).click();
    await expect(links.nth(1)).toHaveAttribute("aria-current", "step");
    await expect(page.locator('[data-step-panel="3"]')).toBeVisible();
    await expect(page.locator('[data-step-panel="1"]')).toBeHidden();
    // The owner scene shows Priya's commitment and next task.
    await expect(page.locator('[data-step-panel="3"]')).toContainText("I’ll call you at 4:15 pm.");
    await expect(page.locator('[data-step-panel="3"]')).toContainText("Call Kavya at 4:15 pm");

    await links.nth(2).click();
    await expect(page.locator('[data-step-panel="5"]')).toBeVisible();
    await expect(page.locator('[data-step-panel="5"]')).toContainText(
      "Asked for a written proposal.",
    );
    await expect(page.locator('[data-step-panel="5"]')).toContainText(
      "Send proposal · Tomorrow at 10:00 am",
    );

    // No autoplay: nothing changes after a pause.
    await page.waitForTimeout(1200);
    await expect(page.locator('[data-step-panel="5"]')).toBeVisible();
  });

  test("home shows snapshot rows and the first five FAQs collapsed", async ({ page }) => {
    await page.goto("/", { waitUntil: "networkidle" });
    const rows = page.locator(".leads-section .snapshot tbody tr");
    await expect(rows).toHaveCount(4);
    await expect(rows.nth(0)).toContainText("Kavya Rao");
    await expect(rows.nth(0)).toContainText("Call at 4:15 pm");
    await expect(rows.nth(3)).toContainText("Omar Das");
    const details = page.locator(".faq-home details");
    await expect(details).toHaveCount(5);
    for (let i = 0; i < 5; i++) {
      expect(await details.nth(i).evaluate((el) => (el as HTMLDetailsElement).open)).toBe(false);
    }
    await details.first().locator("summary").click();
    expect(await details.first().evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true);
    await expect(details.first().locator(".faq-answer")).toBeVisible();
  });
});

test.describe("Product tour", () => {
  test("five steps, controls, URL state, back/forward and refresh", async ({ page }) => {
    await page.goto("/tour/", { waitUntil: "networkidle" });
    // A plain load stays at the top of the page.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    const counter = page.locator("[data-tour-counter]");
    const prev = page.locator("[data-tour-prev]");
    const next = page.locator("[data-tour-next]");
    const demo = page.locator("[data-tour-demo]");
    const replay = page.locator("[data-tour-replay]");
    const live = page.locator("[data-tour-live]");

    await expect(counter).toHaveText("Step 1 of 5");
    await expect(prev).toBeDisabled();
    await expect(next).toBeVisible();
    await expect(demo).toBeHidden();
    await expect(replay).toBeHidden();
    await expect(page.locator('[data-tour-scene="1"]')).toBeVisible();
    await expect(page.locator('[data-tour-scene="2"]')).toBeHidden();

    await next.click();
    await expect(counter).toHaveText("Step 2 of 5");
    await expect(page).toHaveURL(/#step-2$/);
    await expect(page.locator('[data-tour-go="2"]')).toHaveAttribute("aria-current", "step");
    await expect(page.locator('[data-tour-scene="2"]')).toBeVisible();
    await expect(live).toContainText("Step 2 of 5");
    await expect(prev).toBeEnabled();
    // The scroll position does not jump when the step changes.
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    // Progress list selects any step.
    await page.locator('[data-tour-go="4"]').click();
    await expect(counter).toHaveText("Step 4 of 5");
    await expect(page.locator('[data-tour-scene="4"]')).toBeVisible();
    await expect(page.locator('[data-tour-scene="4"]')).toContainText("Kavya Rao");

    await next.click();
    await expect(counter).toHaveText("Step 5 of 5");
    await expect(next).toBeHidden();
    await expect(demo).toBeVisible();
    await expect(replay).toBeVisible();
    await expect(page.locator('[data-tour-scene="5"]')).toContainText("Qualified");

    await replay.click();
    await expect(counter).toHaveText("Step 1 of 5");
    await expect(next).toBeVisible();
    await expect(demo).toBeHidden();

    // Back and forward follow history without contradictory state.
    await next.click(); // step 2
    await next.click(); // step 3
    await expect(counter).toHaveText("Step 3 of 5");
    await page.goBack();
    await expect(counter).toHaveText("Step 2 of 5");
    await expect(page.locator('[data-tour-scene="2"]')).toBeVisible();
    await expect(page.locator('[data-tour-scene="1"]')).toBeHidden();
    await page.goForward();
    await expect(counter).toHaveText("Step 3 of 5");
    await expect(page.locator('[data-tour-scene="3"]')).toBeVisible();

    // Refresh keeps the current step.
    await page.reload({ waitUntil: "networkidle" });
    await expect(counter).toHaveText("Step 3 of 5");
    await expect(page.locator('[data-tour-scene="3"]')).toBeVisible();

    // Direct deep link and invalid fragments.
    await page.goto("/tour/#step-4", { waitUntil: "networkidle" });
    await expect(counter).toHaveText("Step 4 of 5");
    await page.goto("/tour/#step-99", { waitUntil: "networkidle" });
    await expect(counter).toHaveText("Step 1 of 5");
    await expect(page.locator('[data-tour-scene="1"]')).toBeVisible();
  });

  test("keyboard arrows and Enter on controls work", async ({ page }) => {
    await page.goto("/tour/", { waitUntil: "networkidle" });
    const counter = page.locator("[data-tour-counter]");
    await page.locator("[data-tour-next]").focus();
    await page.keyboard.press("Enter");
    await expect(counter).toHaveText("Step 2 of 5");
    await page.keyboard.press("ArrowRight");
    await expect(counter).toHaveText("Step 3 of 5");
    await page.keyboard.press("ArrowLeft");
    await expect(counter).toHaveText("Step 2 of 5");
    await page.keyboard.press("End");
    await expect(counter).toHaveText("Step 5 of 5");
    await expect(page.locator("[data-tour-demo]")).toBeVisible();
    await page.keyboard.press("Home");
    await expect(counter).toHaveText("Step 1 of 5");
    // Every step link is a real anchor and can be reached by keyboard.
    const progressLinks = page.locator("[data-tour-go]");
    await expect(progressLinks).toHaveCount(5);
    await progressLinks.nth(2).focus();
    await page.keyboard.press("Enter");
    await expect(counter).toHaveText("Step 3 of 5");
  });

  test("with JavaScript disabled all five scenes show in order with anchors", async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Static no-JS check runs once.");
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("http://127.0.0.1:4173/tour/");
    const scenes = page.locator("[data-tour-scene]");
    await expect(scenes).toHaveCount(5);
    for (let i = 0; i < 5; i++) {
      await expect(scenes.nth(i)).toBeVisible();
    }
    await expect(page.locator("[data-tour-progress] a[href='#step-5']")).toBeVisible();
    await expect(page.locator(".tour-controls")).toBeHidden();
    // The main link and footer links stay usable without scripts.
    await expect(page.locator('.site-footer a[href="/demo/"]')).toBeVisible();
    await context.close();
  });
});

test.describe("Keyboard navigation across marketing pages", () => {
  test("leaving a disclosure closes it and identifies the current page", async ({ page }) => {
    await page.goto("/product/tasks/");
    const trigger = page.locator('[aria-controls="menu-product"]');
    await trigger.focus();
    await page.keyboard.press("Enter");
    const panel = page.locator("#menu-product");
    await expect(panel.locator('[aria-current="page"]')).toHaveAttribute("href", "/product/tasks/");
    await panel.locator("a").last().focus();
    await page.keyboard.press("Tab");
    await expect(panel).toBeHidden();
    await expect(page.locator('[aria-controls="menu-solutions"]')).toBeFocused();
  });

  test("home steps support Space and expose the selected region", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    const step = page.locator('[data-step-link="3"]');
    await step.focus();
    await page.keyboard.press("Space");
    await expect(step).toBeFocused();
    await expect(step).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator('[data-step-link="1"]')).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByRole("region", { name: /Assign the follow-up/ })).toBeVisible();
  });

  test("tour focus stays on an available control at both ends", async ({ page }) => {
    await page.goto("/tour/#step-2");
    await page.locator("[data-tour-prev]").focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("[data-tour-next]")).toBeFocused();
    await page.keyboard.press("End");
    await expect(page.locator("[data-tour-demo]")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(page.locator("[data-tour-next]")).toBeFocused();
    await page.locator('[data-tour-go="1"]').focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator('[data-tour-go="2"]')).toBeFocused();
  });
});

test.describe("Reduced motion", () => {
  test("transitions are removed with prefers-reduced-motion", async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Motion check runs once.");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/", { waitUntil: "networkidle" });
    const duration = await page
      .locator(".btn-primary")
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(parseFloat(duration)).toBeLessThanOrEqual(0.001);
    await page.locator(".voice-art").scrollIntoViewIfNeeded();
    for (const selector of [".flow-pulse", ".voice-wave rect", ".voice-ring", ".hero-app .ring"]) {
      const animation = await page
        .locator(selector)
        .first()
        .evaluate((el) => getComputedStyle(el).animationName);
      expect(animation).toBe("none");
    }
  });
});
