import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export const API = process.env.LB_ISOLATED ? "http://localhost:4308" : "http://localhost:4000";
export const TENANT = "11111111-1111-4111-8111-111111111111";
export const OTHER_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";
export const ADMIN = { email: "ravi.m@aeternatechlabs.com", name: "Ravi M" };

const OUTBOX = path.resolve(process.env.LB_ISOLATED ? ".outbox/unified" : ".outbox/e2e");

let counter = 0;
export function uniqueEmail(prefix: string, domain = "aeternatechlabs.com"): string {
  counter += 1;
  return `${prefix}.${Date.now().toString(36)}${counter}@${domain}`;
}

/** Completes the mock Microsoft sign-in page. */
export async function completeMicrosoft(
  page: Page,
  identity: { email?: string; name?: string; tid?: string },
) {
  await page.waitForURL(/127\.0\.0\.1:4456/);
  if (identity.email) await page.getByLabel("Email").fill(identity.email);
  if (identity.name) await page.getByLabel("Name").fill(identity.name);
  if (identity.tid) await page.getByLabel("Tenant ID").fill(identity.tid);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

export async function signIn(page: Page, identity: { email: string; name: string; tid?: string }) {
  await page.goto("/login/");
  await page.getByRole("button", { name: "Sign in with Microsoft" }).click();
  await completeMicrosoft(page, { tid: TENANT, ...identity });
}

export async function signInAsAdmin(page: Page) {
  await signIn(page, ADMIN);
  await page.waitForURL(/localhost:(?:3000|3308)\/home\/$/);
}

type Mail = { from: string; to: string[]; subject: string; text: string };

/** Newest email written to the API's outbox for this recipient. */
export async function latestEmailTo(to: string): Promise<Mail> {
  for (let i = 0; i < 50; i++) {
    const files = (await readdir(OUTBOX).catch(() => [] as string[])).sort().reverse();
    for (const f of files) {
      const mail = JSON.parse(await readFile(path.join(OUTBOX, f), "utf8")) as Mail;
      if (mail.to.includes(to)) return mail;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`no email to ${to}`);
}

/** WCAG 2.2 AA checks with axe-core (MASTER-PLAN §9). */
export async function expectAccessible(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  const summary = results.violations.map(
    (v) =>
      `${v.id}: ${v.help} (${v.nodes.map((n) => `${n.target.join(" ")} ${n.failureSummary ?? n.html}`).join(", ")})`,
  );
  expect(summary).toEqual([]);
}
