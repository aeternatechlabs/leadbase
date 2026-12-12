import { describe, expect, it } from "vitest";
import { outsideHoursReason } from "./calls.js";

describe("outsideHoursReason", () => {
  it("quotes the saved outbound hours, not the defaults", () => {
    expect(
      outsideHoursReason("outside_hours", {
        days: [1, 2, 3, 4, 5, 6],
        start: "09:00",
        end: "18:00",
      }),
    ).toBe("Outside the outbound calling hours (Monday–Saturday 09:00–18:00 IST).");
  });

  it("keeps prospect hours inside 09:00–21:00 IST", () => {
    expect(
      outsideHoursReason("outside_prospect_hours", {
        days: [0, 1, 2, 3, 4, 5, 6],
        start: "08:00",
        end: "22:00",
      }),
    ).toContain("every day 09:00–21:00 IST");
    expect(
      outsideHoursReason("outside_prospect_hours", { days: [1, 3], start: "10:00", end: "19:00" }),
    ).toContain("Monday, Wednesday 10:00–19:00 IST");
  });
});
