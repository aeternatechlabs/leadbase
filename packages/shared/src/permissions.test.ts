import { describe, expect, it } from "vitest";
import {
  adminOnlyPermissions,
  can,
  defaultRolePermissions,
  isScoped,
  permissionKeys,
} from "./permissions.js";

describe("can", () => {
  it("compares scopes by width", () => {
    expect(can({ "leads.read": "team" }, "leads.read", "own")).toBe(true);
    expect(can({ "leads.read": "team" }, "leads.read", "team")).toBe(true);
    expect(can({ "leads.read": "team" }, "leads.read", "all")).toBe(false);
    expect(can({}, "leads.read")).toBe(false);
  });
});

describe("defaultRolePermissions (MASTER-PLAN §8.2)", () => {
  it("gives Admin every permission with scope all", () => {
    for (const key of permissionKeys) expect(defaultRolePermissions.Admin[key]).toBe("all");
  });

  it("keeps admin-only permissions off every other role", () => {
    for (const [role, perms] of Object.entries(defaultRolePermissions)) {
      if (role === "Admin") continue;
      for (const key of adminOnlyPermissions) expect(perms[key], `${role} ${key}`).toBeUndefined();
    }
  });

  it("matches the matrix rows that differ between roles", () => {
    const {
      Manager,
      "Lead gen agent": lead,
      "Support agent": support,
      Viewer,
    } = defaultRolePermissions;
    expect(Manager["reports.read"]).toBe("team");
    expect(Manager["recordings.delete"]).toBeUndefined();
    expect(lead["leads.assign"]).toBeUndefined();
    expect(lead["dialer.use"]).toBe("all");
    expect(lead["recordings.download"]).toBeUndefined();
    expect(support["inbox.reply"]).toBe("all");
    expect(support["dialer.use"]).toBeUndefined();
    expect(Viewer["leads.write"]).toBeUndefined();
    expect(Viewer["leads.read"]).toBe("all");
  });

  it("uses scope all for every flag permission", () => {
    for (const perms of Object.values(defaultRolePermissions)) {
      for (const [key, scope] of Object.entries(perms)) {
        if (!isScoped(key as never)) expect(scope).toBe("all");
      }
    }
  });
});
