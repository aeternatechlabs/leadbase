import { it, expect } from "vitest";
import { companySearchDraftSchema } from "@leadbase/shared";
import { filteredNoWebsite, qualify, ownSiteDomain } from "./company.js";

it("accepts omitted website evidence only from the matching Maps filtered run", () => {
  const row = {
    sourceKey: "maps",
    websiteEvidence: "unknown",
    domain: null,
    reasons: ["website"],
    sourceRefs: [{ fact: "website", status: "unknown", runId: "filtered-run" }],
  };
  expect(filteredNoWebsite(row, new Set(["filtered-run"]))).toBe(true);
  expect(filteredNoWebsite(row, new Set(["other-run"]))).toBe(false);
  expect(filteredNoWebsite({ ...row, domain: "example.org" }, new Set(["filtered-run"]))).toBe(
    false,
  );
  expect(
    filteredNoWebsite({ ...row, reasons: ["website", "geography"] }, new Set(["filtered-run"])),
  ).toBe(false);
});
import { permitted, statuses, day, canCheck, type NetworkAdapter } from "./research.js";

const draft = companySearchDraftSchema.parse({
  terms: ["machinery manufacturers"],
  companyLimit: 50,
  locations: [{ city: "Bengaluru", state: "Karnataka", country: "IN", pin: "560001" }],
  filters: { employeeRanges: [{ min: 51, max: 200 }], website: "without" },
});
const factory = {
  placeId: "plant",
  title: "Synthetic Works",
  categoryName: "Machinery OEM",
  city: "Bangalore",
  country: "India",
  state: "Karnataka",
  pin: "560001",
  website: null,
  reviewsCount: 0,
  size: { min: 85, max: 85 },
};
it("checks required facts independently and never substitutes employee or HQ geography", () => {
  expect(qualify(factory, draft, "any").reasons).toEqual([]);
  for (const categoryName of ["Machine repair only", "Retail store", "Machinery dealer", "Cafe"])
    expect(qualify({ ...factory, categoryName }, draft, "any").excluded).toBe(true);
  for (const categoryName of ["CNC machining", "Machinery production", "Machinery manufacturer"])
    expect(qualify({ ...factory, categoryName }, draft, "any").reasons).toEqual([]);
  for (const x of [
    { pin: "560002" },
    { state: "Tamil Nadu" },
    { scope: "hq" as const },
    { scope: "residence" as const },
    { permanentlyClosed: true },
    { website: "https://works.example" },
  ])
    expect(qualify({ ...factory, ...x }, draft, "any").excluded).toBe(true);
  expect(qualify({ ...factory, website: undefined }, draft, "without").facts.website).toBe(
    "unknown",
  );
  expect(ownSiteDomain("https://facebook.com/fixture")).toBe("");
});
it("never infers an exact or confirmed headcount from a band", () => {
  expect(qualify({ ...factory, size: { min: 100, max: 500 } }, draft, "any").facts.size).toBe(
    "unknown",
  );
  expect(qualify({ ...factory, size: { min: 1, max: 10 } }, draft, "any").excluded).toBe(true);
  expect(qualify({ ...factory, size: { min: 60, max: 120 } }, draft, "any").facts.size).toBe(
    "supported",
  );
  expect(qualify(factory, { ...draft, sizeMode: "confirmed" }, "any").facts.size).toBe("unknown");
  expect(
    qualify(
      { ...factory, size: { min: 51, max: 100 } },
      { ...draft, filters: { ...draft.filters, employeeRanges: [{ min: 85, max: 85 }] } },
      "any",
    ).facts.size,
  ).toBe("unknown");
});
it("requires independent fresh association and separates every network status from ownership", () => {
  const now = new Date();
  const phone = {
    phoneType: "mobile",
    e164: "+447700900000",
    attribution: "company",
    observedAt: now,
    associationAt: now,
    expiresAt: new Date(+now + day),
    checkedAt: now,
    validUntil: new Date(+now + day),
    verification: "confirmed",
    attempts: 1,
  } as Parameters<typeof permitted>[0];
  const api: NetworkAdapter = {
    provider: "fixture",
    supports: () => true,
    check: () => Promise.reject(Error()),
  };
  for (const network of statuses) {
    const p = { ...phone, network };
    expect(permitted(p, false, now)).toBe(["active", "reachable"].includes(network));
    expect(permitted({ ...p, associationAt: null }, false, now)).toBe(false);
    expect(permitted({ ...p, attribution: "forwarding" }, false, now)).toBe(false);
    expect(permitted({ ...p, validUntil: now }, false, now)).toBe(false);
    expect(canCheck(p, api, now)).toBe(false);
  }
  expect(permitted({ ...phone, phoneType: "landline" }, false, now)).toBe(true);
  expect(permitted({ ...phone, phoneType: "landline" }, true, now)).toBe(false);
});

import { asMapsPlace, normalizedPhones, upsertMapsResult, type Tx } from "./company.js";
it("rejects all fifteen missing-phone records before even reading research", async () => {
  let retained = 0;
  for (let i = 0; i < 100; i++) {
    const place = asMapsPlace(
      {
        placeId: String(i),
        website: "https://example.org",
        phones: i < 85 ? ["+9198765432" + String(i).padStart(2, "0")] : [],
      },
      true,
    )!;
    if (normalizedPhones(place).length) {
      retained++;
      continue;
    }
    expect(
      await upsertMapsResult({} as Tx, {
        batchId: "b",
        runId: "r",
        draft: { ...draft, policyVersion: 3 },
        place,
        lineWebsite: "any",
        expiresAt: new Date(),
        observedAt: new Date(),
        source: "fixture",
        recovery: true,
        row: i,
      }),
    ).toMatchObject({ reason: "No usable phone", resultId: null });
  }
  expect(retained).toBe(85);
});
