import { describe, expect, it } from "vitest";
import {
  fillLines,
  lineQuotas,
  matchesTargeting,
  pickByQuota,
  roomFor,
  splitByShare,
} from "./allocation.js";
import { planDistribution } from "./rules.js";

// Allocation rules (OUTREACH-BLUEPRINT §3.5).

describe("split by share (largest remainder)", () => {
  it("gives 98 + 52 for 150 at 65/35", () => {
    const parts = splitByShare(150, [
      { lineId: "tech", share: 65 },
      { lineId: "pagar", share: 35 },
    ]);
    expect([parts.get("tech"), parts.get("pagar")]).toEqual([98, 52]);
  });

  it("always totals the room", () => {
    const lines = [
      { lineId: "a", share: 33 },
      { lineId: "b", share: 33 },
      { lineId: "c", share: 34 },
    ];
    for (const room of [0, 1, 2, 7, 99, 100, 101, 149, 1000]) {
      const parts = splitByShare(room, lines);
      expect([...parts.values()].reduce((s, n) => s + n, 0)).toBe(room);
    }
  });

  it("gives ties to the higher-priority line", () => {
    const even = (room: number) =>
      splitByShare(room, [
        { lineId: "first", share: 50 },
        { lineId: "second", share: 50 },
      ]);
    expect([even(1).get("first"), even(1).get("second")]).toEqual([1, 0]);
    expect([even(3).get("first"), even(3).get("second")]).toEqual([2, 1]);
    const three = splitByShare(2, [
      { lineId: "a", share: 34 },
      { lineId: "b", share: 33 },
      { lineId: "c", share: 33 },
    ]);
    // b and c tie on the remainder; b is listed first.
    expect([three.get("a"), three.get("b"), three.get("c")]).toEqual([1, 1, 0]);
  });
});

describe("slots already used count against their own line first", () => {
  it("leaves the other line its share", () => {
    // Ravi: 150 at 65/35, with 20 Tech Labs prospects pre-assigned for tomorrow.
    const quotas = lineQuotas(
      150,
      130,
      [
        { lineId: "tech", share: 65 },
        { lineId: "pagar", share: 35 },
      ],
      new Map([["tech", 20]]),
    );
    expect([quotas.get("tech"), quotas.get("pagar")]).toEqual([78, 52]);
  });

  it("gives a line nothing more once its own used slots fill its share", () => {
    const quotas = lineQuotas(
      100,
      30,
      [
        { lineId: "tech", share: 70 },
        { lineId: "pagar", share: 30 },
      ],
      new Map([["tech", 70]]),
    );
    expect([quotas.get("tech"), quotas.get("pagar")]).toEqual([0, 30]);
  });

  it("splits a room smaller than the open slots by what each line still has open", () => {
    const quotas = lineQuotas(
      100,
      10,
      [
        { lineId: "tech", share: 60 },
        { lineId: "pagar", share: 40 },
      ],
      new Map(),
    );
    expect([quotas.get("tech"), quotas.get("pagar")]).toEqual([6, 4]);
  });
});

describe("a line short of stock hands its slots on in priority order", () => {
  it("moves Priya's unfilled PagarBook slots to Tech Labs", () => {
    // Priya: 100 at 60/40; Belagavi PagarBook has only 25 matching prospects.
    const { take, shortage } = fillLines(
      [
        { lineId: "tech", quota: 60 },
        { lineId: "pagar", quota: 40 },
      ],
      new Map([
        ["tech", 500],
        ["pagar", 25],
      ]),
    );
    expect([take.get("tech"), take.get("pagar"), shortage]).toEqual([75, 25, 0]);
  });

  it("fills the higher-priority line first and reports what is left as a shortage", () => {
    const { take, shortage } = fillLines(
      [
        { lineId: "a", quota: 10 },
        { lineId: "b", quota: 10 },
        { lineId: "c", quota: 10 },
      ],
      new Map([
        ["a", 14],
        ["b", 12],
        ["c", 0],
      ]),
    );
    expect([take.get("a"), take.get("b"), take.get("c"), shortage]).toEqual([14, 12, 0, 4]);
  });

  it("never goes outside the employee's targeting", () => {
    // Only matching prospects are offered; the extra slot is a shortage, not a wider search.
    const picked = pickByQuota([
      { lineId: "tech", quota: 2, ids: ["t1", "t2"] },
      { lineId: "pagar", quota: 2, ids: ["p1"] },
    ]);
    expect(picked).toEqual({ ids: ["t1", "t2", "p1"], shortage: 1 });

    const blr = { states: [{ code: "KA" as const, districts: ["Bengaluru Urban"] }] };
    const target = { ...blr, industryIds: ["clinic"], website: null };
    const at = (district: string | null, industryId: string | null = "clinic") => ({
      stateCode: "KA",
      district,
      industryId,
      domain: null,
    });
    expect(matchesTargeting(at("Bengaluru Urban"), target, "any")).toBe(true);
    expect(matchesTargeting(at("Mysuru"), target, "any")).toBe(false);
    // No known district: only whole-state targeting matches.
    expect(matchesTargeting(at(null), target, "any")).toBe(false);
    expect(
      matchesTargeting(at(null), { ...target, states: [{ code: "KA", districts: [] }] }, "any"),
    ).toBe(true);
    expect(matchesTargeting(at("Bengaluru Urban", "salon"), target, "any")).toBe(false);
    // Imported before the catalogue: no industry, so any industry of the line.
    expect(matchesTargeting(at("Bengaluru Urban", null), target, "any")).toBe(true);
    // No states and no industries: anything in the line.
    expect(
      matchesTargeting(
        at("Mysuru", "salon"),
        { states: [], industryIds: [], website: null },
        "any",
      ),
    ).toBe(true);
  });

  it("distribution passes a short line's slots on, inside the targeting", () => {
    const pool = [
      ...Array.from({ length: 10 }, (_, i) => ({
        id: `t${String(i)}`,
        businessLineId: "tech",
        recycled: false,
        previousOwnerIds: [],
        stateCode: "KA",
        district: i < 8 ? "Belagavi" : "Mysuru",
      })),
      { id: "p0", businessLineId: "pagar", recycled: false, previousOwnerIds: [] },
    ];
    const plan = planDistribution(
      [
        {
          id: "priya",
          lines: ["tech", "pagar"],
          untouched: 0,
          limit: 5,
          quotas: new Map([
            ["tech", 3],
            ["pagar", 2],
          ]),
          matches: (p) => p.businessLineId !== "tech" || p.district === "Belagavi",
        },
      ],
      pool,
    );
    const got = [...plan.keys()];
    // One PagarBook prospect; the other PagarBook slot goes to Tech Labs, Belagavi only.
    expect(got.filter((id) => id.startsWith("p"))).toEqual(["p0"]);
    expect(got.filter((id) => id.startsWith("t"))).toHaveLength(4);
    expect(got.every((id) => id === "p0" || Number(id.slice(1)) < 8)).toBe(true);
  });
});

describe("room formula", () => {
  it("is min(allowance − used, holding capacity − untouched), never below 0", () => {
    expect(roomFor(150, 20, 200, 60)).toBe(130);
    // Each employee's own holding capacity limits the room.
    expect(roomFor(150, 0, 80, 60)).toBe(20);
    expect(roomFor(150, 0, 50, 60)).toBe(0);
    expect(roomFor(10, 12, 200, 0)).toBe(0);
  });
});
