import { describe, expect, it } from "vitest";
import { toE164 } from "../../lib/phone.js";
import { nextAssignee } from "../assignment/round-robin.js";
import type { AuthContext } from "../auth/types.js";
import { inScope } from "./scope.js";

function auth(id: string, teamId: string | null): AuthContext {
  return {
    user: {
      id,
      name: id,
      email: `${id}@aeternatechlabs.com`,
      image: null,
      roleId: "r",
      roleName: "Lead gen agent",
      teamId,
      isBreakGlass: false,
      onDuty: false,
    },
    session: { id: "s", createdAt: new Date(), updatedAt: new Date(), expiresAt: new Date() },
    permissions: {},
  };
}

describe("own / team / all scope (MASTER-PLAN §8.2)", () => {
  const me = auth("u1", "t1");
  const mine = { ownerId: "u1", owner: { teamId: "t1" } };
  const teammate = { ownerId: "u2", owner: { teamId: "t1" } };
  const other = { ownerId: "u3", owner: { teamId: "t2" } };
  const unowned = { ownerId: null, owner: null };

  it("own covers only my records", () => {
    expect(inScope(me, "own", mine)).toBe(true);
    expect(inScope(me, "own", teammate)).toBe(false);
    expect(inScope(me, "own", unowned)).toBe(false);
  });

  it("team covers my team's records, not other teams or unowned ones", () => {
    expect(inScope(me, "team", teammate)).toBe(true);
    expect(inScope(me, "team", other)).toBe(false);
    expect(inScope(me, "team", unowned)).toBe(false);
  });

  it("team without a team falls back to own", () => {
    expect(inScope(auth("u1", null), "team", { ownerId: "u2", owner: { teamId: null } })).toBe(
      false,
    );
  });

  it("all covers everything", () => {
    expect(inScope(me, "all", other)).toBe(true);
    expect(inScope(me, "all", unowned)).toBe(true);
  });
});

describe("round-robin assignment (§10)", () => {
  it("rotates through on-duty agents in a stable order", () => {
    const pool = ["c", "a", "b"];
    expect(nextAssignee(pool, null)).toBe("a");
    expect(nextAssignee(pool, "a")).toBe("b");
    expect(nextAssignee(pool, "b")).toBe("c");
    expect(nextAssignee(pool, "c")).toBe("a");
  });

  it("continues fairly when the last assignee went off duty", () => {
    expect(nextAssignee(["a", "c"], "b")).toBe("c");
  });

  it("returns null when nobody is on duty", () => {
    expect(nextAssignee([], "a")).toBeNull();
  });
});

describe("phone normalisation (§7)", () => {
  it("reads numbers without a country code as Indian and returns E.164", () => {
    expect(toE164("098861 09955")).toBe("+919886109955");
    expect(toE164("+91 98861 09955")).toBe("+919886109955");
  });

  it("keeps foreign numbers and rejects invalid ones", () => {
    expect(toE164("+1 415 555 2671")).toBe("+14155552671");
    expect(toE164("12345")).toBeNull();
    expect(toE164("  ")).toBeNull();
  });
});
