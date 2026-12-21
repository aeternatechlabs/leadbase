import { describe, it, expect } from "vitest";
import {
  initialStrict,
  defaults,
  parseBand,
  mergeBands,
  strictSchema,
  type TerritoryPolicy,
} from "@leadbase/shared";
import {
  sizeDecision,
  cost,
  evaluate,
  buildInput,
  matchesLanguage,
  normalizeRow,
  decodeRow,
  type Snapshot,
} from "./strict.js";
const t: TerritoryPolicy = {
  id: "blr",
  country: "India",
  state: "Karnataka",
  city: "Bengaluru",
  aliases: ["Bangalore"],
  locality: "",
  languages: ["kn", "en"],
  teams: ["t"],
  lines: ["a"],
  active: true,
  bilingual: false,
  priority: 1,
  daily: 50,
  monthlyUsd: 10,
  source: "Synthetic",
};
const band = { min: 60, max: 80 };
const c = {
  ...initialStrict,
  confirmed: false,
  activeRequired: false,
  team: "t",
  territories: ["blr"],
  ranges: [band],
};
const v: Snapshot = {
  config: c,
  areas: [t],
  aliases: defaults.aliases,
  website: "all",
  line: "a",
  mapping: 1,
};
const raw = {
  companyName: "Example Works",
  companyDomain: "example.test",
  companyCity: "Bangalore",
  companyRegion: "Karnataka",
  companyCountry: "IN",
  companyIndustry: "Manufacturing",
  companySize: 70,
  fullName: "Asha Example",
  jobTitle: "Chief Executive Officer",
  phone: "+919876543210",
};
function decide(over: Record<string, unknown> = {}, version = v) {
  const f = normalizeRow({ ...raw, ...over }, "b2bsearch");
  if (!f) throw Error();
  return evaluate(f, version, t, band, "manufacturing");
}
describe("B2BSearch country filters", () => {
  const search: Snapshot = { ...v, config: { ...c, provider: "b2bsearch" } };
  it.each([
    ["India", "in"],
    [" IN ", "in"],
    ["United Kingdom", "gb"],
    ["us", "us"],
  ])("converts %s to %s only in the request", (country, code) => {
    const territory = { ...t, country };
    expect(buildInput(search, territory, band, "manufacturing", 10)).toMatchObject({
      countries: [code],
      cities: ["Bengaluru"],
      maxResults: 10,
    });
    expect(territory.country).toBe(country);
  });
  it.each(["Indai", "ZZ", ""])("rejects invalid country %s before submission", (country) => {
    expect(() => buildInput(search, { ...t, country }, band, "manufacturing", 10)).toThrow(
      "Unknown B2BSearch country",
    );
  });
});
describe("strict containment", () => {
  it.each([59, 60, 70, 80, 81])("checks %i inclusively", (n) => {
    expect(sizeDecision([band], parseBand(n))).toEqual(n < 60 || n > 80 ? "SIZE_OUTSIDE" : null);
  });
  it("never fills a gap or approximates a partial interval", () => {
    const ranges = [
      { min: 11, max: 50 },
      { min: 201, max: 500 },
    ];
    expect(sizeDecision(ranges, parseBand("51-200"))).toBe("SIZE_OUTSIDE");
    expect(sizeDecision(ranges, parseBand("40-210"))).toBe("SIZE_PARTIAL");
    expect(sizeDecision([band], parseBand("51-100"))).toBe("SIZE_PARTIAL");
    expect(sizeDecision([band], parseBand("60+"))).toBe("SIZE_PARTIAL");
    expect(sizeDecision([{ min: 75, max: 75 }], parseBand("75"))).toBeNull();
    expect(sizeDecision([{ min: 75, max: 75 }], parseBand("74-76"))).toBe("SIZE_PARTIAL");
    expect(
      mergeBands([
        { min: 5, max: 7 },
        { min: 2, max: 4 },
      ]),
    ).toEqual([{ min: 2, max: 7 }]);
    expect(strictSchema.safeParse({ ...c, ranges: [{ min: 3, max: 2 }] }).success).toBe(false);
  });
  it.each(["", null, "unknown", "~70", 0, -2, 1.2, "0-50", "80-60", "70 employees"])(
    "holds %s",
    (x) => {
      expect(sizeDecision([band], parseBand(x))).toBe("SIZE_UNKNOWN");
    },
  );
  it("agrees with integer membership over all small sets", () => {
    for (let mask = 1; mask < 64; mask++) {
      const set = [1, 2, 3, 4, 5, 6].filter((x) => mask & (1 << (x - 1)));
      for (let i = 1; i <= 6; i++)
        for (let j = i; j <= 6; j++) {
          const count = set.filter((x) => i <= x && x <= j).length;
          expect(
            sizeDecision(
              set.map((min) => ({ min, max: min })),
              { min: i, max: j },
            ),
          ).toBe(count === j - i + 1 ? null : count ? "SIZE_PARTIAL" : "SIZE_OUTSIDE");
        }
    }
  });
});
describe("employer, role and phone evidence", () => {
  it("does not use personal geography, primary role or employer switchboard", () => {
    expect(decide().decision).toBe("PASS");
    expect(decide({ companyCity: null, location: "Bengaluru" }).decision).toBe("REVIEW");
    expect(decide({ companyCity: "Chennai", location: "Bengaluru" }).decision).toBe("FAIL");
    expect(decide({ jobTitle: "Analyst", primaryTitle: "CEO" }).decision).toBe("FAIL");
    expect(decide({ _employerUnconfirmed: true }).decision).toBe("FAIL");
    expect(decide({ phone: undefined, company_phone: raw.phone }).decision).toBe("FAIL");
    expect(decide({ company_phone: raw.phone }).decision).toBe("FAIL");
    expect(decide({ phone: "123" }).decision).toBe("FAIL");
    expect(decide({ phone: "+14155552671" }).decision).toBe("FAIL");
    expect(decide({ fullName: "A*** B" }).decision).toBe("FAIL");
    expect(decide({ fullName: "" }).decision).toBe("FAIL");
    expect(
      decide({ companyWebsite: "https://facebook.com/example" }, { ...v, website: "without" })
        .decision,
    ).toBe("REVIEW");
    expect(
      decide({ companyWebsite: "https://example.test" }, { ...v, website: "without" }).decision,
    ).toBe("FAIL");
    expect(() => normalizeRow({ unexpected: "shape" }, "crafter")).toThrow();
    expect(normalizeRow({ type: "skipped_no_contact" }, "b2bsearch")).toBeNull();
  });
  it.each(["Assistant to CEO", "Former CEO", "ex-Founder", "Product Owner", "MD", "CEO assistant"])(
    "rejects %s",
    (jobTitle) => {
      expect(decide({ jobTitle }).decision).toBe("FAIL");
    },
  );
  it("uses actor specific filters and pricing", () => {
    expect(buildInput(v, t, band, "manufacturing", 4)).toMatchObject({
      size: ["51-100"],
      fetch_count: 4,
    });
    const input = buildInput(
      { ...v, config: { ...c, provider: "b2bsearch" } },
      t,
      band,
      "manufacturing",
      6,
      ["example.test"],
    );
    expect(input).toMatchObject({
      companySizeMin: 60,
      companySizeMax: 80,
      phoneRequired: true,
      maxResults: 6,
      companyDomains: ["example.test"],
    });
    expect(input).not.toHaveProperty("cities");
    expect(input).not.toHaveProperty("countries");
    expect(cost({ ...defaults, subscription: 19, credits: 19, tax: 0, buffer: 0 }, 21)).toBe(2100);
  });
  it("decodes the observed provider envelopes before normalisation (17 Dec 2026)", () => {
    expect(
      decodeRow(
        {
          _status: "input_problem",
          _input: { secret: "do not echo" },
          _error: "Invalid country code for https://example.test/?token=x",
        },
        "b2bsearch",
      ),
    ).toEqual({
      kind: "input_problem",
      message: "Invalid country code for [URL redacted]",
    });
    expect(
      decodeRow(
        {
          _status: "skipped_no_contact",
          _input: {},
          _note: "113 people matched but none had a verified mobile or email",
        },
        "b2bsearch",
      ),
    ).toEqual({
      kind: "diagnostic",
      code: "skipped_no_contact",
      message: "113 people matched but none had a verified mobile or email",
      reportedCount: 113,
    });
    // The legacy unprefixed note shape and the old type shape stay informational.
    expect(decodeRow({ note: "nothing here" }, "b2bsearch")).toMatchObject({
      kind: "diagnostic",
      code: "note",
    });
    expect(decodeRow({ type: "skipped_no_contact" }, "b2bsearch")).toMatchObject({
      kind: "diagnostic",
      code: "skipped_no_contact",
    });
    // A real record with a note field is still data.
    expect(decodeRow({ ...raw, note: "partial profile" }, "b2bsearch")).toMatchObject({
      kind: "data",
      facts: { company: "Example Works" },
    });
    // A diagnostic row that also carries a company keeps the company.
    expect(
      decodeRow({ ...raw, _status: "skipped_no_contact", _note: "x" }, "b2bsearch"),
    ).toMatchObject({ kind: "data" });
    expect(
      decodeRow({ error: "Lead Finder is not available on the Free plan" }, "crafter"),
    ).toEqual({
      kind: "access_denied",
      message: "Lead Finder is not available on the Free plan",
    });
    expect(decodeRow({ error: { message: "actor crashed" } }, "b2bsearch")).toEqual({
      kind: "error",
      message: "actor crashed",
    });
    expect(decodeRow({ _status: "new_future_shape", _x: 1 }, "b2bsearch")).toMatchObject({
      kind: "unsupported",
    });
    expect(decodeRow({}, "b2bsearch")).toMatchObject({ kind: "unsupported" });
    expect(decodeRow([], "b2bsearch")).toMatchObject({ kind: "malformed" });
    expect(
      decodeRow({ ...raw, phone: undefined, company_phone: "+919876543210" }, "b2bsearch"),
    ).toMatchObject({ kind: "data", facts: { mobile: "" } });
  });
  it("prioritizes confirmed language and bilingual policy", () => {
    expect(matchesLanguage(t, c, ["en"])).toBe(false);
    expect(matchesLanguage(t, c, ["kn"])).toBe(true);
    expect(matchesLanguage(t, c, ["kn"], "ta")).toBe(false);
    expect(matchesLanguage(t, c, ["ta"], "ta")).toBe(true);
    expect(matchesLanguage({ ...t, bilingual: true }, c, ["kn"])).toBe(false);
  });
});
