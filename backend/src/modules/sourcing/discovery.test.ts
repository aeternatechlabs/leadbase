import { expect, it } from "vitest";
import { companySearchDraftSchema, defaults } from "@leadbase/shared";
import { choose, structuredInput, employer } from "./discovery.js";
import { decodeRow } from "./strict.js";
import { qualify } from "./company.js";
const draft = companySearchDraftSchema.parse({
  policyVersion: 3,
  locations: [{ country: "IN", state: "KA", city: "Bengaluru" }],
  geography: "hq",
  terms: ["machinery"],
  filters: { employeeRanges: [{ min: 51, max: 200 }] },
  companyLimit: 10,
});
it("keeps disjoint bands and never injects a default title", () => {
  const two = {
    ...draft,
    filters: {
      ...draft.filters,
      employeeRanges: [...draft.filters.employeeRanges, { min: 501, max: 1000 }],
    },
  };
  expect(choose(two, defaults)).toBe("crafter");
  expect(structuredInput("crafter", two, 10)).toMatchObject({
    size: ["51-100", "101-200", "501-1000"],
  });
  expect(() => structuredInput("b2bsearch", two, 10)).toThrow();
  const input = structuredInput("b2bsearch", draft, 10);
  expect(input).toMatchObject({
    companySizeMin: 51,
    companySizeMax: 200,
    phoneRequired: true,
    maxResults: 10,
  });
  expect(input).not.toHaveProperty("jobTitles");
});
it.each([
  [
    "crafter",
    {
      company_name: "Acme",
      company_domain: "acme.example",
      company_city: "Bangalore",
      company_state: "Karnataka",
      company_country: "India",
      company_size: "85",
      mobile_number: "+919876543210",
    },
  ],
  [
    "b2bsearch",
    {
      companyName: "Acme",
      companyDomain: "acme.example",
      companyCity: "Bangalore",
      companyRegion: "Karnataka",
      companyCountry: "IN",
      companySize: 85,
      phone: "+919876543210",
    },
  ],
] as const)("checks employer geography on %s", (provider, raw) => {
  const parsed = decodeRow({ ...raw, city: "Mumbai" }, provider);
  if (parsed.kind !== "data") throw Error("unexpected envelope");
  const record = employer(raw, parsed);
  expect(qualify(record, draft, "any").reasons).toEqual([]);
  expect(qualify({ ...record, state: undefined }, draft, "any").reasons).toEqual(["geography"]);
});
