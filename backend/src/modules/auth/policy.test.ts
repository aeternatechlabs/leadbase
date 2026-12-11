import { describe, expect, it } from "vitest";
import { isFresh } from "./policy.js";

describe("isFresh", () => {
  const now = Date.parse("2026-12-11T12:00:00Z");
  const ago = (ms: number) => new Date(now - ms);
  const minute = 60 * 1000;

  it("accepts a sign-in up to 12 hours old", () => {
    expect(isFresh(ago(11 * 60 * minute + 59 * minute), now)).toBe(true);
  });

  it("refuses a sign-in older than 12 hours", () => {
    expect(isFresh(ago(12 * 60 * minute + minute), now)).toBe(false);
  });
});
