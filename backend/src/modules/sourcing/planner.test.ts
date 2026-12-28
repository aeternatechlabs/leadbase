import { describe, expect, it } from "vitest";
import type { Industry, LineShare } from "@leadbase/shared";
import {
  buildSearchCells,
  cellAvailability,
  matchesEmployee,
  shortageWithBuffer,
  shouldRestCell,
} from "./planner.js";
import { planDistribution, type PoolProspect } from "./rules.js";

const industry: Industry = {
  id: "clinic",
  name: "Clinics",
  keywords: ["clinic", "doctor"],
  categories: [],
};
const line = (districts: string[] = ["Bengaluru Urban"]): LineShare => ({
  lineId: "tech",
  share: 100,
  states: [{ code: "KA", districts }],
  industryIds: [industry.id],
  keywords: ["healthcare"],
  website: "without",
});
const prospect = (
  id: string,
  over: Partial<PoolProspect & { operation: string; status: string }> = {},
) => ({
  id,
  businessLineId: "tech",
  recycled: false,
  previousOwnerIds: [],
  stateCode: "KA",
  district: "Bengaluru Urban",
  industryId: industry.id,
  domain: null,
  operation: "human",
  status: "pool",
  ...over,
});

describe("human prospect matching", () => {
  const employee = { id: "narrow", teamId: "team", lines: [line()] };
  const rules = new Map([["tech", "any" as const]]);

  it("uses operation, pool, line, location, industry, website and previous-owner facts", () => {
    expect(matchesEmployee(employee, prospect("ok"), rules)).toBe(true);
    expect(matchesEmployee(employee, prospect("ai", { operation: "ai" }), rules)).toBe(false);
    expect(matchesEmployee(employee, prospect("owned", { status: "assigned" }), rules)).toBe(false);
    expect(matchesEmployee(employee, prospect("line", { businessLineId: "other" }), rules)).toBe(
      false,
    );
    expect(matchesEmployee(employee, prospect("state", { stateCode: "TN" }), rules)).toBe(false);
    expect(matchesEmployee(employee, prospect("district", { district: "Mysuru" }), rules)).toBe(
      false,
    );
    expect(matchesEmployee(employee, prospect("industry", { industryId: "salon" }), rules)).toBe(
      false,
    );
    expect(matchesEmployee(employee, prospect("website", { domain: "example.in" }), rules)).toBe(
      false,
    );
    expect(
      matchesEmployee(employee, prospect("returned", { previousOwnerIds: [employee.id] }), rules),
    ).toBe(false);
  });

  it("lets old uncatalogued prospects match and limits unknown districts to whole-state targeting", () => {
    expect(matchesEmployee(employee, prospect("old", { industryId: null }), rules)).toBe(true);
    expect(matchesEmployee(employee, prospect("unknown", { district: null }), rules)).toBe(false);
    expect(
      matchesEmployee(
        { ...employee, lines: [line([])] },
        prospect("whole-state", { district: null }),
        rules,
      ),
    ).toBe(true);
  });
});

describe("planner cells and shortages", () => {
  it("shares one cell for employees with overlapping targeting", () => {
    const cells = buildSearchCells(
      ["a", "b"].map((id) => ({
        employee: { id, teamId: "team", lines: [line()] },
        byLine: new Map([["tech", 1]]),
      })),
      new Map([["tech", [industry]]]),
      0,
    );
    expect(cells).toHaveLength(1);
    expect(cells[0]).toMatchObject({
      lineId: "tech",
      industry,
      district: "Bengaluru Urban",
      target: 2,
      employeeIds: ["a", "b"],
      employeeTargets: { a: 1, b: 1 },
    });
  });

  it("adds the configured buffer only to the remaining shortage", () => {
    expect(shortageWithBuffer(0, 15)).toBe(0);
    expect(shortageWithBuffer(10, 15)).toBe(12);
    expect(shortageWithBuffer(100, 15)).toBe(115);
  });

  it("applies 90-day cooldown and 180-day exhaustion rest", () => {
    const now = new Date("2026-12-26T08:00:00.000Z");
    expect(
      cellAvailability(
        {
          lastSearchedAt: new Date(now.getTime() - 89 * 86_400_000),
          restUntil: null,
          interested: 0,
          usablePlaces: 0,
          placesFound: 0,
        },
        now,
      ),
    ).toBe("cooldown");
    expect(
      cellAvailability(
        {
          lastSearchedAt: new Date(now.getTime() - 91 * 86_400_000),
          restUntil: new Date(now.getTime() + 180 * 86_400_000),
          interested: 0,
          usablePlaces: 0,
          placesFound: 0,
        },
        now,
      ),
    ).toBe("exhausted");
    expect(shouldRestCell(19, 100)).toBe(true);
    expect(shouldRestCell(20, 100)).toBe(false);
  });
});

describe("fair-round dry run", () => {
  it("counts each prospect for only one employee", () => {
    const agents = ["a", "b"].map((id) => ({
      id,
      lines: ["tech"],
      untouched: 0,
      limit: 1,
    }));
    const plan = planDistribution(agents, [prospect("one")]);
    expect(plan.size).toBe(1);
    expect([...plan.keys()]).toEqual(["one"]);
  });

  it("gives a narrowly targeted employee their share before a broad employee can starve them", () => {
    const pool = [
      prospect("narrow-1"),
      prospect("narrow-2"),
      prospect("broad-1", { district: "Mysuru" }),
      prospect("broad-2", { district: "Mysuru" }),
    ];
    const plan = planDistribution(
      [
        {
          id: "broad",
          lines: ["tech"],
          untouched: 0,
          limit: 2,
          matches: () => true,
        },
        {
          id: "narrow",
          lines: ["tech"],
          untouched: 0,
          limit: 2,
          matches: (item) => item.district === "Bengaluru Urban",
        },
      ],
      pool,
    );
    expect([...plan.values()].filter((id) => id === "narrow")).toHaveLength(2);
    expect(plan.get("narrow-1")).toBe("narrow");
    expect(plan.get("narrow-2")).toBe("narrow");
  });
});
