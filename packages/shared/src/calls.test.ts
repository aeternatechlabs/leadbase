import { describe, expect, it } from "vitest";
import {
  callbackCallingWindow,
  callbackPresets,
  isWithinCallingWindow,
  isWithinVobiz140Hours,
  outsideHoursReason,
  prospectCallingWindow,
} from "./calls.js";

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

  it("quotes configured prospect hours without clamping them", () => {
    expect(
      outsideHoursReason("outside_prospect_hours", {
        days: [0, 1, 2, 3, 4, 5, 6],
        start: "08:00",
        end: "22:00",
      }),
    ).toContain("every day 08:00–22:00 IST");
    expect(
      outsideHoursReason("outside_prospect_hours", { days: [1, 3], start: "10:00", end: "19:00" }),
    ).toContain("Monday, Wednesday 10:00–19:00 IST");
  });
});

describe("prospectCallingWindow", () => {
  it("intersects configured days and times", () => {
    expect(
      prospectCallingWindow({
        outbound: { days: [1, 2, 3, 4, 5, 6], start: "08:30", end: "22:00" },
        staffShift: { days: [1, 3, 5, 6, 0], start: "08:00", end: "22:00" },
      }),
    ).toEqual({ days: [1, 3, 5, 6], start: "08:30", end: "22:00" });
  });
});

describe("callback suggestions", () => {
  const hours = {
    outbound: { days: [1, 2, 3, 4, 5, 6], start: "08:30", end: "22:00" },
    staffShift: { days: [1, 2, 3, 4, 5], start: "09:30", end: "21:30" },
    holidays: ["2026-12-21"],
  };
  it("uses the configured opening time and skips days off and holidays", () => {
    const window = callbackCallingWindow(hours, true);
    const now = new Date("2026-12-18T18:00:00+05:30");
    const suggestions = callbackPresets(now, window, hours.holidays);
    expect(suggestions.find((p) => p.key === "today")?.at.toISOString()).toBe(
      "2026-12-18T14:30:00.000Z",
    );
    expect(suggestions.find((p) => p.key === "tomorrow")?.at.toISOString()).toBe(
      "2026-12-22T04:00:00.000Z",
    );
    expect(suggestions.find((p) => p.key === "tomorrow")?.label).not.toContain("Tomorrow");
    expect(suggestions.every((p) => isWithinCallingWindow(window, hours.holidays, p.at))).toBe(
      true,
    );
    expect(new Set(suggestions.map((p) => p.at.toISOString())).size).toBe(suggestions.length);
  });
  it("offers no times for an empty intersection and keeps customer calls on outbound hours", () => {
    expect(callbackPresets(new Date(), { days: [1], start: "18:00", end: "09:00" }, [])).toEqual(
      [],
    );
    expect(callbackCallingWindow(hours, false)).toEqual(hours.outbound);
    expect(
      isWithinCallingWindow(
        callbackCallingWindow(hours, true),
        [],
        new Date("2026-12-19T11:00:00+05:30"),
      ),
    ).toBe(false);
  });
  it("applies the Vobiz window only when the call uses a 140-series number", () => {
    expect(callbackCallingWindow(hours, false, true)).toEqual({
      ...hours.outbound,
      start: "09:00",
      end: "21:00",
    });
    expect(isWithinVobiz140Hours(new Date("2026-12-18T08:59:00+05:30"))).toBe(false);
    expect(isWithinVobiz140Hours(new Date("2026-12-18T09:00:00+05:30"))).toBe(true);
    expect(isWithinVobiz140Hours(new Date("2026-12-18T20:59:00+05:30"))).toBe(true);
    expect(isWithinVobiz140Hours(new Date("2026-12-18T21:00:00+05:30"))).toBe(false);
    expect(
      isWithinCallingWindow(
        callbackCallingWindow(hours, true),
        [],
        new Date("2026-12-18T21:15:00+05:30"),
      ),
    ).toBe(true);
  });
});
