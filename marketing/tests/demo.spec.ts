import { test, expect } from "@playwright/test";

test.describe("Demo request — local fallback", () => {
  test.beforeEach(async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "Demo interaction runs once (Chromium).");
    await page.goto("/demo/", { waitUntil: "networkidle" });
  });

  test("is an honest local fallback: no name/email, notice shown, nothing sent", async ({
    page,
  }) => {
    await expect(page.locator("[data-demo-notice]")).toHaveText(
      "Prepare a demo request here. Nothing is sent from this page.",
    );
    await expect(page.locator('input[name="name"]')).toHaveCount(0);
    await expect(page.locator('input[name="email"]')).toHaveCount(0);
    await expect(page.locator("#topic-error")).toBeHidden();
    await expect(page.locator("[data-demo-draft]")).toBeHidden();
    await expect(page.locator('a[href="/tour/"]').first()).toBeVisible();
    // Topic options are exactly the approved six.
    const topicOptions = await page.locator("#topic option").allTextContents();
    expect(topicOptions).toEqual([
      "Choose a topic",
      "WhatsApp",
      "Calling",
      "Leads",
      "Prospecting",
      "Team performance",
      "Other",
    ]);
  });

  test("validates the required topic with a descriptive error", async ({ page }) => {
    await page.locator("[data-demo-form] button[type=submit]").click();
    await expect(page.locator("#topic-error")).toBeVisible();
    await expect(page.locator("#topic-error")).toHaveText(
      "Choose a topic so we know what to prepare.",
    );
    await expect(page.locator("#topic")).toHaveAttribute("aria-invalid", "true");
    await expect(page.locator("#topic")).toBeFocused();
    await expect(page.locator("[data-demo-draft]")).toBeHidden();

    await page.locator("#topic").selectOption("Calling");
    await expect(page.locator("#topic-error")).toBeHidden();
    await expect(page.locator("#topic")).toHaveAttribute("aria-invalid", "false");
  });

  test("prepares an editable plain-text summary and copies it only after success", async ({
    page,
  }) => {
    const requests: string[] = [];
    page.on("request", (req) => requests.push(req.url()));
    const urlBefore = page.url();

    await page.locator("#team-size").selectOption("6–20");
    await page.locator("#topic").selectOption("WhatsApp");
    const longText =
      "We handle enquiries on WhatsApp and want to see the handoff to a rep. ".repeat(20);
    await page.locator("#cover").fill(longText);
    const length = await page
      .locator("#cover")
      .inputValue()
      .then((v) => v.length);
    expect(length).toBeLessThanOrEqual(600);
    await expect(page.locator("[data-cover-count]")).toHaveText(`${length} of 600`);

    await page.locator("[data-demo-form] button[type=submit]").click();
    const draft = page.locator("[data-demo-text]");
    await expect(page.locator("[data-demo-draft]")).toBeVisible();
    await expect(draft).toBeFocused();
    const value = await draft.inputValue();
    expect(value).toContain("Leadbase demo request");
    expect(value).toContain("Topic: WhatsApp");
    expect(value).toContain("Team size: 6–20");
    expect(value).toContain("What should we cover?");
    expect(value).toContain("handoff to a rep");
    expect(page.url()).toBe(urlBefore);

    // The summary is editable before copying.
    await draft.fill("Edited demo request text");
    await page.evaluate(() => {
      window.__copied = "";
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            window.__copied = text;
          },
        },
      });
    });
    await page.locator("[data-demo-copy]").click();
    await expect(page.locator("[data-demo-status]")).toHaveText("Copied");
    expect(await page.evaluate(() => window.__copied)).toBe("Edited demo request text");

    // Typing clears the copied message.
    await draft.fill("Edited again");
    await expect(page.locator("[data-demo-status]")).toHaveText("");

    // No network request, no delivery claim.
    expect(requests.filter((r) => !r.startsWith("http://127.0.0.1:4173/"))).toEqual([]);
    expect(requests.some((r) => r.includes("/api"))).toBe(false);
    await expect(page.locator("body")).not.toContainText("We received your Leadbase demo request");
    await expect(draft).toHaveValue("Edited again");
  });

  test("clipboard rejection keeps the text selectable and never says Copied", async ({ page }) => {
    await page.locator("#topic").selectOption("Leads");
    await page.locator("[data-demo-form] button[type=submit]").click();
    await expect(page.locator("[data-demo-draft]")).toBeVisible();
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => {
            throw new Error("denied");
          },
        },
      });
      document.execCommand = () => false;
    });
    await page.locator("[data-demo-copy]").click();
    const status = page.locator("[data-demo-status]");
    await expect(status).toContainText("Copy didn’t work in this browser.");
    await expect(status).not.toHaveText("Copied");
    const selection = await page.locator("[data-demo-text]").evaluate((el) => {
      const ta = el as HTMLTextAreaElement;
      return { start: ta.selectionStart, end: ta.selectionEnd, len: ta.value.length };
    });
    expect(selection.start).toBe(0);
    expect(selection.end).toBe(selection.len);
  });

  test("without JavaScript the page explains the limit and links to the tour", async ({
    browser,
  }, testInfo) => {
    test.skip(testInfo.project.name !== "chromium", "No-JS check runs once.");
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto("http://127.0.0.1:4173/demo/");
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(".demo-form")).toBeHidden();
    await expect(page.locator("noscript .form-notice")).toBeVisible();
    await expect(page.locator('noscript a[href="/tour/"]')).toBeVisible();
    await context.close();
  });
});
