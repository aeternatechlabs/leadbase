import { defaultRolePermissions } from "@leadbase/shared";
import { describe, expect, it } from "vitest";
import { signInErrorMessage } from "./auth-errors";
import { isActive, visibleNav } from "./nav";

const labels = (perms: Parameters<typeof visibleNav>[0]) =>
  visibleNav(perms).flatMap((s) => s.items.map((i) => i.label));

describe("visibleNav", () => {
  it("shows the CRM and admin pages to admins", () => {
    expect(labels(defaultRolePermissions.Admin)).toEqual([
      "Home",
      "Inbox",
      "Leads",
      "Contacts",
      "Companies",
      "Tasks",
      "Import",
      "Dialer",
      "Calls",
      "AI calls",
      "Templates",
      "Knowledge base",
      "Users",
      "Roles",
      "Teams",
      "Hours",
      "Tags",
      "Compliance",
      "Calls and dialer",
      "AI settings",
      "Integrations",
      "Audit log",
    ]);
  });

  it("shows managers the dialer, calls, AI calls, templates and knowledge but no admin pages", () => {
    expect(labels(defaultRolePermissions.Manager)).toEqual([
      "Home",
      "Inbox",
      "Leads",
      "Contacts",
      "Companies",
      "Tasks",
      "Import",
      "Dialer",
      "Calls",
      "AI calls",
      "Templates",
      "Knowledge base",
    ]);
  });

  it("hides admin pages and the empty Admin and WhatsApp sections from agents", () => {
    for (const role of ["Manager", "Lead gen agent", "Support agent"] as const) {
      expect(visibleNav(defaultRolePermissions[role]).some((s) => s.label === "Admin")).toBe(false);
    }
    // Lead gen agents use the dialer and see their own calls (§8.2); support agents do neither.
    const base = ["Home", "Inbox", "Leads", "Contacts", "Companies", "Tasks", "Import"];
    expect(labels(defaultRolePermissions["Lead gen agent"])).toEqual([...base, "Dialer", "Calls"]);
    expect(labels(defaultRolePermissions["Support agent"])).toEqual(base);
    for (const role of ["Lead gen agent", "Support agent"] as const) {
      expect(visibleNav(defaultRolePermissions[role]).some((s) => s.label === "WhatsApp")).toBe(
        false,
      );
    }
  });

  it("shows a viewer the read-only pages, without Import", () => {
    expect(labels(defaultRolePermissions.Viewer)).toEqual([
      "Home",
      "Leads",
      "Contacts",
      "Companies",
      "Tasks",
    ]);
  });
});

describe("isActive", () => {
  it("matches the section and its children only", () => {
    expect(isActive("/settings/users/", "/settings/users/")).toBe(true);
    expect(isActive("/settings/users", "/settings/users/")).toBe(true);
    expect(isActive("/settings/roles/", "/settings/users/")).toBe(false);
    expect(isActive("/home/", "/home/")).toBe(true);
  });
});

describe("signInErrorMessage", () => {
  it("maps known refusal codes and falls back for unknown ones", () => {
    expect(signInErrorMessage("not_invited")).toContain("hasn't been invited");
    expect(signInErrorMessage("domain_not_allowed")).toContain("@aeternatechlabs.com");
    expect(signInErrorMessage("something_new")).toBe("Sign-in didn't complete. Please try again.");
    expect(signInErrorMessage(null)).toBeNull();
  });
});
