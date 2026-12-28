import { defaultRolePermissions } from "@leadbase/shared";
import { describe, expect, it } from "vitest";
import { signInErrorMessage } from "./auth-errors";
import {
  isActive,
  isSettingsPath,
  settingsHome,
  settingsSections,
  visibleNav,
  type NavSection,
} from "./nav";

const labels = (perms: Parameters<typeof visibleNav>[0], sections?: NavSection[]) =>
  visibleNav(perms, sections).flatMap((s) => s.items.map((i) => i.label));

describe("visibleNav", () => {
  it("groups the CRM modules for admins and keeps admin pages out of the main menu", () => {
    const sections = visibleNav(defaultRolePermissions.Admin);
    expect(sections.map((s) => s.label)).toEqual([
      undefined,
      "Sales CRM",
      "Lead sourcing",
      "Phone calls",
      "WhatsApp",
    ]);
    expect(labels(defaultRolePermissions.Admin)).toEqual([
      "Home",
      "Leads",
      "Contacts",
      "Companies",
      "Tasks",
      "Find leads",
      "Prospects",
      "Daily plan",
      "Outreach report",
      "Employees",
      "Team performance",
      "Dialer",
      "Call history",
      "AI call campaigns",
      "Inbox",
      "Templates",
      "Knowledge base",
    ]);
  });

  it("shows admins every settings page, grouped, starting at Users", () => {
    expect(labels(defaultRolePermissions.Admin, settingsSections)).toEqual([
      "Users",
      "Roles",
      "Teams",
      "Tags",
      "Business hours",
      "Sales routing",
      "Calls and dialer",
      "AI settings",
      "Lead sourcing",
      "Cold email",
      "Compliance",
      "Audit log",
      "Integrations",
    ]);
    expect(settingsHome(defaultRolePermissions.Admin)).toBe("/settings/users/");
  });

  it("shows managers work modules and Lead sourcing settings", () => {
    expect(labels(defaultRolePermissions.Manager)).toEqual([
      "Home",
      "Leads",
      "Contacts",
      "Companies",
      "Tasks",
      "Find leads",
      "Prospects",
      "Daily plan",
      "Outreach report",
      "Employees",
      "Team performance",
      "Dialer",
      "Call history",
      "AI call campaigns",
      "Inbox",
      "Templates",
      "Knowledge base",
    ]);
    expect(labels(defaultRolePermissions.Manager, settingsSections)).toContain("Cold email");
    // Managers manage their agents in Settings → Lead sourcing.
    expect(settingsHome(defaultRolePermissions.Manager)).toBe("/settings/sourcing/");
  });

  it("shows the daily plan without the Outreach report for team-scoped sourcing managers", () => {
    const team = labels({ ...defaultRolePermissions.Manager, "sourcing.manage": "team" });
    expect(team).toContain("Daily plan");
    expect(team).not.toContain("Outreach report");
  });

  it("hides empty sections and Settings from agents", () => {
    const base = ["Home", "Leads", "Contacts", "Companies", "Tasks"];
    // Lead gen agents use the dialer and see their own calls (§8.2); support agents do neither.
    expect(labels(defaultRolePermissions["Lead gen agent"])).toEqual([
      ...base,
      "Prospects",
      "Team performance",
      "Dialer",
      "Call history",
      "Inbox",
    ]);
    expect(labels(defaultRolePermissions["Support agent"])).toEqual([...base, "Inbox"]);
    expect(
      visibleNav(defaultRolePermissions["Support agent"]).some((s) => s.label === "Phone calls"),
    ).toBe(false);
    for (const role of ["Lead gen agent", "Support agent"] as const) {
      expect(
        visibleNav(defaultRolePermissions[role])
          .find((s) => s.label === "WhatsApp")
          ?.items.map((i) => i.label),
      ).toEqual(["Inbox"]);
      expect(settingsHome(defaultRolePermissions[role])).toBeNull();
    }
  });

  it("shows a viewer the read-only pages", () => {
    expect(labels(defaultRolePermissions.Viewer)).toEqual([
      "Home",
      "Leads",
      "Contacts",
      "Companies",
      "Tasks",
    ]);
  });
});

describe("isSettingsPath", () => {
  it("is true across the Settings area, including the audit log, and false elsewhere", () => {
    expect(isSettingsPath("/settings/roles/")).toBe(true);
    expect(isSettingsPath("/audit/")).toBe(true);
    expect(isSettingsPath("/leads/")).toBe(false);
    expect(isSettingsPath("/calls/")).toBe(false);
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
    expect(signInErrorMessage("domain_not_allowed")).toContain("invited Microsoft guest account");
    expect(signInErrorMessage("guest_access_unavailable")).toContain("administrator");
    expect(signInErrorMessage("something_new")).toBe("Sign-in didn't complete. Please try again.");
    expect(signInErrorMessage(null)).toBeNull();
  });
});
