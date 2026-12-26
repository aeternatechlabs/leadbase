import { describe, expect, it } from "vitest";
import { addWorkingHours, selectAssignee } from "./rules.js";

const users = [
  { id: "a", eligible: true, onDuty: true },
  { id: "b", eligible: true, onDuty: true },
  { id: "c", eligible: true, onDuty: true },
];

describe("selectAssignee", () => {
  it("walks round robin order and excludes the current owner", () => {
    expect(selectAssignee("round_robin", ["a", "b", "c"], users, "a")).toBe("b");
    expect(selectAssignee("round_robin", ["a", "b", "c"], users, "a", "b")).toBe("c");
  });

  it("falls back to all eligible users when nobody is on duty", () => {
    const offDuty = users.map((user) => ({ ...user, onDuty: false }));
    expect(selectAssignee("round_robin", ["a", "b", "c"], offDuty, "a")).toBe("b");
  });

  it("supports one-person and unassigned modes", () => {
    expect(selectAssignee("one_person", ["a"], users, null)).toBe("a");
    expect(selectAssignee("unassigned", [], users, null)).toBeNull();
  });
});

describe("addWorkingHours", () => {
  it("uses the outbound and employee-shift overlap", () => {
    const result = addWorkingHours(
      new Date("2026-12-25T11:10:00.000Z"), // Friday 16:40 IST
      2,
      {
        outbound: { days: [1, 2, 3, 4, 5, 6], start: "10:00", end: "19:00" },
        staffShift: { days: [1, 2, 3, 4, 5, 6], start: "09:00", end: "17:00" },
        holidays: [],
      },
    );
    expect(result.toISOString()).toBe("2026-12-26T06:10:00.000Z"); // Saturday 11:40 IST
  });
});
