import { expect, it } from "vitest";
import { companySearchDraftSchema } from "@leadbase/shared";
import { sourceCandidates, sourceBlock, structuredInput, employer } from "./discovery.js";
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
  expect(sourceCandidates(two)).toEqual(["b2bsearch", "crafter", "maps"]);
  expect(sourceBlock("b2bsearch", two, "any")).toContain("continuous employee range");
  expect(sourceBlock("crafter", two, "any")).toBeNull();
  expect(sourceBlock("crafter", two, "without")).toBeTruthy();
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
it("keeps listing-only filters on Maps and explains incompatible mixed filters", () => {
  const listing = {
    ...draft,
    geography: "local" as const,
    filters: { ...draft.filters, employeeRanges: [], categories: ["Cafe"] },
  };
  expect(sourceCandidates(listing)).toEqual(["maps"]);
  expect(sourceBlock("maps", listing, "any")).toBeNull();

  const mixed = {
    ...draft,
    filters: { ...draft.filters, categories: ["Cafe"] },
  };
  expect(sourceCandidates(mixed)).toContain("maps");
  expect(sourceBlock("b2bsearch", mixed, "any")).toContain(
    "cannot use Google categories or ratings",
  );

  const company = { ...draft, geography: "local" as const };
  expect(sourceBlock("b2bsearch", company, "any")).toContain("city in India");

  const statewide = {
    ...listing,
    locations: [{ country: "IN", state: "Karnataka", city: "" }],
  };
  expect(sourceBlock("maps", statewide, "any")).toBeNull();
  const statewideCompany = {
    ...draft,
    locations: [{ country: "IN", state: "Karnataka", city: "" }],
  };
  expect(sourceBlock("crafter", statewideCompany, "any")).toBeNull();
  expect(structuredInput("crafter", statewideCompany, 10)).toMatchObject({
    contact_location: ["karnataka, india"],
  });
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
