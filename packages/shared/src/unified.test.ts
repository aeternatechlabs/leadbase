import { describe, expect, it } from "vitest";
import {
  allocateLineSlots,
  classifyProspect,
  countInventory,
  effectiveCallWindow,
  isFollowUpKept,
  isWithinWorkShift,
  istDate,
  nextWorkingDay,
  planDay,
  rankCategory,
  reconcileOwnership,
  estimateRawRows,
  forecastSupply,
  providerOrderKey,
  rotatePairs,
  shouldHoldPair,
  tomorrowPlan,
  weekStart,
} from "./unified.js";

const at = (iso: string) => new Date(iso);

describe("IST clock (§5.1)", () => {
  const base = { outboundDays: [1, 2, 3, 4, 5, 6], outboundStart: "10:00", outboundEnd: "19:00" };

  it("gives the effective calling window as the intersection with 09:00–17:00", () => {
    expect(effectiveCallWindow({ start: "10:00", end: "19:00" })).toEqual({
      start: 600,
      end: 1020,
    });
    expect(effectiveCallWindow({ start: "09:00", end: "19:00" })).toEqual({
      start: 540,
      end: 1020,
    });
    expect(effectiveCallWindow({ start: "18:00", end: "20:00" })).toBeNull();
  });

  it("enforces 08:59, 09:00, 16:59 and 17:00 IST strictly", () => {
    const conf = { ...base, outboundStart: "09:00" };
    expect(isWithinWorkShift(at("2026-12-21T08:59:00+05:30"), conf)).toBe(false);
    expect(isWithinWorkShift(at("2026-12-21T09:00:00+05:30"), conf)).toBe(true);
    expect(isWithinWorkShift(at("2026-12-21T16:59:59+05:30"), conf)).toBe(true);
    expect(isWithinWorkShift(at("2026-12-21T17:00:00+05:30"), conf)).toBe(false);
  });

  it("uses the observed 10:00 outbound start until an admin changes it", () => {
    const conf = { ...base, outboundStart: "09:00" };
    // 09:30 is inside the shift but before outbound start 10:00.
    expect(isWithinWorkShift(at("2026-12-21T09:30:00+05:30"), base)).toBe(false);
    expect(isWithinWorkShift(at("2026-12-21T09:30:00+05:30"), conf)).toBe(true);
    expect(isWithinWorkShift(at("2026-12-21T10:00:00+05:30"), base)).toBe(true);
    expect(isWithinWorkShift(at("2026-12-21T17:00:00+05:30"), base)).toBe(false);
  });

  it("refuses Sunday and holidays, and finds the next working day", () => {
    // 20 Dec 2026 is a Sunday.
    expect(isWithinWorkShift(at("2026-12-20T11:00:00+05:30"), base)).toBe(false);
    const holiday = { ...base, holidays: ["2026-12-21"] };
    expect(isWithinWorkShift(at("2026-12-21T11:00:00+05:30"), holiday)).toBe(false);
    expect(nextWorkingDay("2026-12-20", base.outboundDays, holiday.holidays)).toBe("2026-12-22");
  });

  it("uses IST calendar dates across the UTC day boundary", () => {
    expect(istDate(at("2026-12-20T18:29:00Z"))).toBe("2026-12-20");
    expect(istDate(at("2026-12-20T18:30:00Z"))).toBe("2026-12-21");
    expect(weekStart("2026-12-20")).toBe("2026-12-14");
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
  });
});

describe("six-bucket inventory (§4.1, T01)", () => {
  const owned = {
    status: "assigned",
    ownerId: "u1",
    assignedAt: at("2026-12-01T10:00:00+05:30"),
  };

  it("reconciles a 22-prospect fixture into the six buckets exactly once", () => {
    const rows = [
      ...Array.from({ length: 20 }, () => ({
        status: "pool",
        ownerId: null,
        assignedAt: null,
      })),
      { status: "converted", ownerId: "u1", assignedAt: at("2026-12-01T10:00:00+05:30") },
      { status: "closed", ownerId: null, assignedAt: null },
    ];
    const c = countInventory(rows);
    expect(c.total).toBe(22);
    expect(c.unassigned).toBe(20);
    expect(c.converted).toBe(1);
    expect(c.closed).toBe(1);
    expect(c.awaiting_first_action + c.retry + c.follow_up).toBe(0);
    expect(
      c.unassigned + c.awaiting_first_action + c.retry + c.follow_up + c.converted + c.closed,
    ).toBe(22);
  });

  it("classifies owned records by commitment, retry and first action, not by attributes", () => {
    expect(classifyProspect(owned)).toBe("awaiting_first_action");
    expect(classifyProspect({ ...owned, status: "retry" })).toBe("retry");
    expect(classifyProspect({ ...owned, status: "retry", openTasks: 1 })).toBe("follow_up");
    expect(classifyProspect({ ...owned, status: "follow_up", openTasks: 1 })).toBe("follow_up");
    expect(() => classifyProspect({ ...owned, status: "follow_up" })).toThrow(
      "inconsistent_ownership",
    );
    expect(() => classifyProspect({ ...owned, qualifyingActionInPeriod: true })).toThrow(
      "inconsistent_ownership",
    );
    expect(() =>
      classifyProspect({ status: "follow_up", ownerId: null, assignedAt: null }),
    ).toThrow("inconsistent_ownership");
  });

  it("keeps restricted history out of ordinary inventory and exposes inconsistent rows for repair", () => {
    expect(classifyProspect({ status: "review", ownerId: null, assignedAt: null })).toBeNull();
    expect(classifyProspect({ status: "discarded", ownerId: null, assignedAt: null })).toBeNull();
    const c = countInventory([
      { status: "assigned", ownerId: null, assignedAt: null },
      { status: "pool", ownerId: "u1", assignedAt: null },
      { status: "review", ownerId: null, assignedAt: null },
    ]);
    expect(c.repair).toBe(1);
    expect(c.restricted).toBe(1);
  });
});

describe("daily limits and line split (§5.2, T08)", () => {
  it("splits limit 20 with targets 12/8 and obligations 7/3 into fresh 5/5", () => {
    const r = allocateLineSlots({
      limit: 20,
      lines: [
        { lineId: "bl_tech_services", target: 12, priority: 2 },
        { lineId: "bl_study_abroad", target: 8, priority: 1 },
      ],
      dueByLine: { bl_tech_services: 7, bl_study_abroad: 3 },
    });
    expect(r.freshTotal).toBe(10);
    expect(r.dueTotal).toBe(10);
    expect(r.allocations.find((a) => a.lineId === "bl_tech_services")).toMatchObject({
      due: 7,
      fresh: 5,
      planned: 12,
      shortfall: 0,
    });
    expect(r.allocations.find((a) => a.lineId === "bl_study_abroad")).toMatchObject({
      due: 3,
      fresh: 5,
      planned: 8,
      shortfall: 0,
    });
  });

  it("never gives one person 20 per line when targets exceed the limit", () => {
    const r = allocateLineSlots({
      limit: 20,
      lines: [
        { lineId: "a", target: 20, priority: 0 },
        { lineId: "b", target: 20, priority: 0 },
      ],
      dueByLine: {},
    });
    expect(r.freshTotal).toBe(20);
    expect(r.allocations.every((a) => a.shortfall > 0)).toBe(true);
  });

  it("handles zero limit, odd splits, shortage, absence and overflow", () => {
    const zero = allocateLineSlots({
      limit: 0,
      lines: [{ lineId: "a", target: 5 }],
      dueByLine: {},
    });
    expect(zero.freshTotal).toBe(0);
    expect(zero.unfilled).toBe(0);

    const odd = allocateLineSlots({
      limit: 9,
      lines: [
        { lineId: "b", target: 5 },
        { lineId: "a", target: 5 },
      ],
      dueByLine: {},
    });
    expect(odd.freshTotal).toBe(9);
    // Stable ID breaks the tie.
    expect(odd.allocations.find((a) => a.lineId === "a")?.fresh).toBe(5);
    expect(odd.allocations.find((a) => a.lineId === "b")?.fresh).toBe(4);

    const short = allocateLineSlots({
      limit: 20,
      capacity: 6,
      lines: [{ lineId: "a", target: 20 }],
      dueByLine: { a: 4 },
    });
    expect(short.freshTotal).toBe(2);
    expect(short.allocations[0]?.shortfall).toBe(14);

    const overflow = allocateLineSlots({
      limit: 5,
      lines: [{ lineId: "a", target: 5 }],
      dueByLine: { a: 7 },
    });
    expect(overflow.freshTotal).toBe(0);
    expect(overflow.dueTotal).toBe(7);
  });

  it("reserves custom fixed slots and rejects a custom total above D", () => {
    const fixed = allocateLineSlots({
      limit: 20,
      splitMode: "custom",
      lines: [
        { lineId: "a", target: 12, fixed: 6 },
        { lineId: "b", target: 8, fixed: 2 },
      ],
      dueByLine: { a: 1, b: 1 },
    });
    expect(fixed.allocations.find((a) => a.lineId === "a")?.fixed).toBe(6);
    expect(fixed.allocations.find((a) => a.lineId === "b")?.fixed).toBe(2);
    expect(fixed.freshTotal).toBeLessThanOrEqual(18);
    const bad = allocateLineSlots({
      limit: 20,
      splitMode: "custom",
      lines: [
        { lineId: "a", target: 12, fixed: 15 },
        { lineId: "b", target: 8, fixed: 10 },
      ],
      dueByLine: {},
    });
    expect(bad.allocations).toEqual([]);
  });

  it("splits unset targets evenly over eligible unset lines, not to unstaffed lines", () => {
    const r = allocateLineSlots({
      limit: 10,
      lines: [
        { lineId: "a", target: 4 },
        { lineId: "b", target: null },
        { lineId: "c", target: null },
      ],
      dueByLine: {},
    });
    // a needs 4; remaining 6 splits 3/3 across b and c.
    expect(r.allocations.find((a) => a.lineId === "a")?.fresh).toBe(4);
    expect(r.allocations.find((a) => a.lineId === "b")?.fresh).toBe(3);
    expect(r.allocations.find((a) => a.lineId === "c")?.fresh).toBe(3);
  });

  it("follows a moved obligation: due work moves its slot with the line", () => {
    const r = allocateLineSlots({
      limit: 20,
      lines: [
        { lineId: "a", target: 12 },
        { lineId: "b", target: 8 },
      ],
      dueByLine: { a: 0, b: 4 },
    });
    expect(r.allocations.find((a) => a.lineId === "a")?.fresh).toBe(12);
    expect(r.allocations.find((a) => a.lineId === "b")?.fresh).toBe(4);
  });
});

describe("deterministic daily plan (§5.3, T07)", () => {
  it("reproduces the Monday → Tuesday worked example", () => {
    // Monday: 15 worked (6 closed, 4 retry, 5 follow-up), 5 untouched, 9 still active.
    const tuesday = tomorrowPlan({
      limit: 20,
      untouchedCarryover: 5,
      retries: 4,
      dueFollowUps: 3,
      futureFollowUps: 2,
    });
    expect(tuesday.reserved).toBe(12);
    expect(tuesday.fresh).toBe(8);
    expect(tuesday.planned).toBe(20);
    expect(tuesday.owned).toBe(22);
  });

  it("does not refill when planned items are completed or removed", () => {
    const start = planDay({
      limit: 20,
      openOwnership: 14,
      reservedDistinct: 12,
      completed: 0,
    });
    expect(start.planned).toBe(20);
    const mid = planDay({ limit: 20, openOwnership: 14, reservedDistinct: 12, completed: 15 });
    // 20 planned - 15 completed = 5 remaining; no auto replacement.
    expect(mid.remaining).toBe(5);
    expect(mid.planned).toBe(20);
    const gone = planDay({
      limit: 20,
      openOwnership: 14,
      reservedDistinct: 12,
      completed: 5,
      removed: 10,
      freshIssuedToday: 8,
    });
    expect(gone.remaining).toBe(5);
    expect(gone.fresh).toBe(8);
    expect(gone.freshAvailable).toBe(0);
  });

  it("treats due carryover as consuming slots and reports overflow without fresh work", () => {
    const p = planDay({ limit: 10, openOwnership: 18, reservedDistinct: 12 });
    expect(p.overflow).toBe(2);
    expect(p.fresh).toBe(0);
    expect(p.planned).toBe(12);
    expect(p.owned).toBe(18);
  });

  it("respects the active ownership cap of 2 × D", () => {
    const p = planDay({ limit: 10, openOwnership: 19, reservedDistinct: 5, activeCap: 20 });
    expect(p.fresh).toBe(1);
    expect(p.owned).toBe(20);
  });

  it("keeps unfilled slots as unfilled, not planned or completed", () => {
    const p = planDay({ limit: 20, openOwnership: 4, reservedDistinct: 4 });
    expect(p.unfilled).toBe(0);
    const short = planDay({
      limit: 20,
      openOwnership: 4,
      reservedDistinct: 4,
      freshCap: 6,
    });
    expect(short.planned).toBe(10);
    expect(short.unfilled).toBe(10);
    expect(short.remaining).toBe(10);
  });
});

describe("reconciliation (§7, T02)", () => {
  it("closes at zero for 14 assignments, 3 removals, 9 recycled, 1 closed, 1 converted", () => {
    const r = reconcileOwnership({
      openingActive: 0,
      entries: { first_issuance: 14 },
      exits: {
        return: 3,
        automatic_recycle: 9,
        closure: 1,
        conversion: 1,
      },
    });
    expect(r.closing).toBe(0);
    expect(r.balanced).toBe(true);
  });

  it("nets a same-team transfer to zero and keeps work out of ownership math", () => {
    const r = reconcileOwnership({
      openingActive: 10,
      entries: { transfer_in: 2 },
      exits: { transfer_out: 2 },
    });
    expect(r.closing).toBe(10);
  });
});

describe("recognition (§8, T16/T17)", () => {
  it("shares dense ranks with alphabetical order inside ties and no raw call tie-break", () => {
    const called = rankCategory(
      [
        { userId: "a", name: "Asha", credit: 3 },
        { userId: "b", name: "Bilal", credit: 3 },
        { userId: "c", name: "Chitra", credit: 2 },
        { userId: "d", name: "Dev", credit: 1 },
      ],
      { peerVisible: true },
    );
    expect(called.entries.map((e) => [e.name, e.rank])).toEqual([
      ["Asha", 1],
      ["Bilal", 1],
      ["Chitra", 2],
      ["Dev", 3],
    ]);
    expect(called.visible).toBe(true);
  });

  it("ranks follow-ups by exact fraction, excludes below-sample peers and shows no winner", () => {
    const frac = rankCategory(
      [
        { userId: "a", name: "Asha", credit: 4, sample: 5, due: 5 },
        { userId: "b", name: "Bilal", credit: 8, sample: 10, due: 10 },
        { userId: "c", name: "Chitra", credit: 3, sample: 3, due: 3 },
        { userId: "d", name: "Dev", credit: 3, sample: 5, due: 5 },
      ],
      { isRate: true, peerVisible: true },
    );
    expect(frac.entries.map((e) => [e.name, e.rank, e.reason])).toEqual([
      ["Asha", 1, undefined],
      ["Bilal", 1, undefined],
      ["Dev", 2, undefined],
      ["Chitra", null, "below_sample"],
    ]);
    expect(frac.entries[0]?.display).toBe("4 of 5 (80%)");
    expect(frac.entries[2]?.display).toBe("3 of 5 (60%)");
  });

  it("hides peer ranking below three eligible participants and on zero result", () => {
    const two = rankCategory(
      [
        { userId: "a", name: "Asha", credit: 3 },
        { userId: "b", name: "Bilal", credit: 2 },
      ],
      { peerVisible: true },
    );
    expect(two.visible).toBe(false);
    const zero = rankCategory(
      [
        { userId: "a", name: "Asha", credit: 0, sample: 5, due: 5 },
        { userId: "b", name: "Bilal", credit: 0, sample: 5, due: 5 },
        { userId: "c", name: "Chitra", credit: 0, sample: 5, due: 5 },
      ],
      { isRate: true, peerVisible: true },
    );
    expect(zero.entries.every((e) => e.rank === null)).toBe(true);
  });

  it("uses 15 working minutes of grace for follow-ups kept", () => {
    const due = at("2026-12-21T10:00:00+05:30");
    expect(isFollowUpKept(due, at("2026-12-21T10:15:00+05:30"))).toBe(true);
    expect(isFollowUpKept(due, at("2026-12-21T10:15:01+05:30"))).toBe(false);
    expect(isFollowUpKept(due, null)).toBe(false);
  });
});

describe("Campaign supply forecast and rotation (§6)", () => {
  it("reproduces 30 slots × 2 days with 20 usable stock: gap 40 and estimate 100 at 40% yield", () => {
    const forecast = forecastSupply({
      unfilledSlotsByDay: [30, 30],
      usableInStock: 20,
    });
    expect(forecast).toEqual({
      demand: 60,
      compatibleAvailable: 20,
      shortage: 40,
      pendingReview: 0,
    });
    const estimate = estimateRawRows({
      shortage: forecast.shortage,
      batches: [
        { newUsableFirms: 4, deliveredBusinessRows: 10 },
        { newUsableFirms: 6, deliveredBusinessRows: 15 },
      ],
    });
    expect(estimate.usableYield).toBeCloseTo(0.4);
    expect(estimate.rawEstimate).toBe(100);
    expect(estimate.hold).toBe(false);
  });

  it("does not count pending review as ready and avoids buying accepted or reserved stock again", () => {
    const f = forecastSupply({
      unfilledSlotsByDay: [10, 10, 10],
      usableInStock: 5,
      waitingAccepted: 4,
      reservedEligible: 3,
      pendingReview: 12,
    });
    expect(f.demand).toBe(30);
    expect(f.compatibleAvailable).toBe(12);
    expect(f.shortage).toBe(18);
    expect(f.pendingReview).toBe(12);
  });

  it("holds on zero usable output or 80% duplicates and uses no data for missing history", () => {
    expect(estimateRawRows({ shortage: 10, batches: [] })).toMatchObject({
      usableYield: null,
      rawEstimate: null,
      reason: "Insufficient history",
    });
    const zero = estimateRawRows({
      shortage: 10,
      batches: Array.from({ length: 10 }, () => ({ newUsableFirms: 0, deliveredBusinessRows: 5 })),
    });
    expect(zero.hold).toBe(true);
    expect(zero.rawEstimate).toBeNull();
    expect(
      shouldHoldPair({ deliveredBusinessRows: 10, newUsableFirms: 0, duplicateBusinessRows: 0 }),
    ).toEqual({
      hold: true,
      reason: "Zero usable output",
    });
    expect(
      shouldHoldPair({ deliveredBusinessRows: 10, newUsableFirms: 2, duplicateBusinessRows: 8 })
        .hold,
    ).toBe(true);
    expect(
      shouldHoldPair({ deliveredBusinessRows: 9, newUsableFirms: 0, duplicateBusinessRows: 0 })
        .hold,
    ).toBe(false);
  });

  it("rotates untried pairs first, then oldest, yield, cost and stable id", () => {
    const rows = rotatePairs([
      { id: "b", lastSearchedAt: "2026-12-10T00:00:00Z", usableYield: 0.4, costPerUsable: 2 },
      { id: "a", lastSearchedAt: "2026-12-10T00:00:00Z", usableYield: 0.4, costPerUsable: 2 },
      { id: "c", lastSearchedAt: "2026-12-09T00:00:00Z", usableYield: 0.1, costPerUsable: 9 },
      { id: "d", lastSearchedAt: null, usableYield: null, costPerUsable: null },
      { id: "e", lastSearchedAt: "2026-12-10T00:00:00Z", usableYield: 0.5, costPerUsable: 2 },
    ]);
    expect(rows.map((r) => r.id)).toEqual(["d", "c", "e", "a", "b"]);
  });

  it("gives one stable provider order key per plan revision, slot, pair and date", () => {
    const key = providerOrderKey({
      planId: "plan-1",
      revision: 2,
      slot: 3,
      pairId: "pune-cafe",
      workingDate: "2026-12-21",
    });
    expect(key).toBe("plan:plan-1:r2:s3:pune-cafe:2026-12-21");
    expect(
      providerOrderKey({
        planId: "plan-1",
        revision: 2,
        slot: 3,
        pairId: "pune-cafe",
        workingDate: "2026-12-21",
      }),
    ).toBe(key);
  });
});
