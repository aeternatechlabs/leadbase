import { describe, it, expect } from "vitest";
import {
  companyDraftFromLegacySearch,
  companySearchDraftSchema,
  companyV2RolloutSchema,
  normalizeCompanySearchDraft,
  parseLegacyLocation,
  phoneAttributionLabels,
} from "./company-search.js";

const base = {
  terms: ["  Machinery   manufacturers "],
  locations: [{ country: "in", state: "Karnataka", city: "  Bengaluru " }],
  companyLimit: 10,
};

describe("company search v2 draft", () => {
  it("normalises terms, locations and default filters", () => {
    const d = normalizeCompanySearchDraft(companySearchDraftSchema.parse(base));
    expect(d.terms).toEqual(["machinery manufacturers"]);
    expect(d.locations).toEqual([{ country: "IN", state: "Karnataka", city: "Bengaluru" }]);
    expect(d.companyLimit).toBe(10);
    expect(d.filters).toMatchObject({
      website: "any",
      employeeRanges: [],
      industries: [],
      exclude: [],
      minimumRating: null,
      categories: [],
    });
  });

  it("allows state-wide locations without a city", () => {
    const d = normalizeCompanySearchDraft(
      companySearchDraftSchema.parse({
        ...base,
        locations: [{ country: "IN", state: "Karnataka" }],
      }),
    );
    expect(d.locations).toEqual([{ country: "IN", state: "Karnataka" }]);
  });

  it("deduplicates repeated terms, locations and filters", () => {
    const d = normalizeCompanySearchDraft(
      companySearchDraftSchema.parse({
        ...base,
        terms: ["Machinery", "machinery", "Foundry"],
        locations: [
          { country: "IN", state: "Karnataka", city: "Bengaluru" },
          { country: "in", state: "karnataka", city: "bengaluru" },
        ],
        filters: {
          website: "without",
          employeeRanges: [
            { min: 51, max: 200 },
            { min: 51, max: 200 },
          ],
          exclude: ["Spam", "spam"],
        },
      }),
    );
    expect(d.terms).toEqual(["machinery", "foundry"]);
    expect(d.locations).toHaveLength(1);
    expect(d.filters.employeeRanges).toEqual([{ min: 51, max: 200 }]);
    expect(d.filters.exclude).toEqual(["spam"]);
  });

  it("rejects bad quantities, locations and ranges with field messages", () => {
    expect(companySearchDraftSchema.safeParse({ ...base, companyLimit: 0 }).success).toBe(false);
    expect(companySearchDraftSchema.safeParse({ ...base, companyLimit: 1.5 }).success).toBe(false);
    expect(companySearchDraftSchema.safeParse({ ...base, companyLimit: 100_000 }).success).toBe(
      true,
    );
    expect(companySearchDraftSchema.safeParse({ ...base, companyLimit: 100_001 }).success).toBe(
      false,
    );
    expect(companySearchDraftSchema.safeParse({ ...base, companyLimit: 500 }).success).toBe(true);
    expect(companySearchDraftSchema.safeParse({ ...base, locations: [] }).success).toBe(false);
    expect(
      companySearchDraftSchema.safeParse({
        ...base,
        locations: [{ country: "India", state: "Karnataka", city: "Bengaluru" }],
      }).success,
    ).toBe(false);
    expect(
      companySearchDraftSchema.safeParse({
        ...base,
        filters: { employeeRanges: [{ min: 200, max: 51 }] },
      }).success,
    ).toBe(false);
  });

  it("reads legacy location text into country, state and city", () => {
    expect(parseLegacyLocation("Bengaluru, Karnataka, India")).toEqual({
      country: "IN",
      state: "Karnataka",
      city: "Bengaluru",
    });
    expect(parseLegacyLocation("Koramangala, Bengaluru, Karnataka, IN")).toEqual({
      country: "IN",
      state: "Karnataka",
      city: "Bengaluru",
    });
    expect(parseLegacyLocation("Koramangala, Bengaluru, India")).toBeNull();
    expect(parseLegacyLocation("Bengaluru, Karnataka")).toBeNull();
    expect(parseLegacyLocation("Bengaluru, Karnataka, Atlantis")).toBeNull();
  });

  it("builds a company draft from a legacy Maps search without person fields", () => {
    const r = companyDraftFromLegacySearch({
      businessLineId: "bl_tech",
      searchTerms: ["cafe", "Cafe", "  bakery "],
      categories: ["Cafe"],
      areas: ["Koramangala, Bengaluru, India", "bad area"],
      website: "without",
      totalPlaces: 250,
      minRating: 4,
      schedule: "daily",
      autoRefill: true,
      skipClosed: true,
      enrichmentRecords: 2,
    });
    expect(r).toMatchObject({
      businessLineId: "bl_tech",
      term: "cafe, bakery",
      limit: 250,
      website: "without",
      categories: ["Cafe"],
      minimumRating: 4,
    });
    expect(r.locations).toHaveLength(0);
    expect(r.removed.join(" ")).toContain("Schedule and automatic refill are off");
    expect(r.removed.join(" ")).toContain("needs a state check");
    expect(r.removed.join(" ")).toContain("bad area");
    expect(r.removed.join(" ")).not.toContain("reduced from 250");
    expect(r.removed.join(" ")).toContain("People enrichment");
  });

  it("builds a company draft from a strict search and drops required person criteria", () => {
    const r = companyDraftFromLegacySearch({
      searchTerms: [],
      categories: [],
      areas: ["Bengaluru, Karnataka, India"],
      website: "all",
      strict: {
        team: "team_1",
        limit: 12,
        industries: ["machinery"],
        exclude: ["franchise"],
      },
    });
    expect(r).toMatchObject({
      teamId: "team_1",
      term: "machinery",
      location: "Bengaluru, Karnataka, IN",
      limit: 12,
      website: "any",
      exclude: ["franchise"],
      minimumRating: null,
    });
    expect(r.removed.join(" ")).toContain("person roles, employee size, languages");
  });

  it("keeps rollout switches off by default and labels phone attribution", () => {
    expect(companyV2RolloutSchema.parse({})).toEqual({
      discovery: false,
      enrichment: false,
      release: false,
    });
    expect(phoneAttributionLabels.company).toBe("Phone number");
    expect(phoneAttributionLabels.unknown).toBe("Ownership unknown");
  });
});

it("preserves qualified targets independently from raw bounds, PINs and disjoint size filters", () => {
  const loc = { ...base.locations[0], pin: "560001" };
  const draft = {
    ...base,
    locations: [loc, { ...loc, pin: "560002" }],
    rawLimit: 100,
    companyLimit: 50,
    geography: "hq",
    filters: {
      employeeRanges: [
        { min: 1, max: 10 },
        { min: 51, max: 200 },
      ],
    },
  };
  const d = normalizeCompanySearchDraft(companySearchDraftSchema.parse(draft));
  expect(d).toMatchObject({
    companyLimit: 50,
    rawLimit: 100,
    geography: "hq",
    filters: draft.filters,
  });
  expect(d.locations).toHaveLength(2);
  expect(companySearchDraftSchema.safeParse({ ...draft, rawLimit: 100_001 }).success).toBe(false);
  expect(companySearchDraftSchema.safeParse({ ...draft, geography: "residence" }).success).toBe(
    false,
  );
  expect(companySearchDraftSchema.parse(base).rawLimit).toBeUndefined();
});
