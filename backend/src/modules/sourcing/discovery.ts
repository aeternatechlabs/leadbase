import { mergeBands, parseBand, type CompanySearchDraft, type B2BPolicy } from "@leadbase/shared";
import { sizeDecision, type DecodedRow } from "./strict.js";
import type { MapsPlace } from "./company.js";
import { toE164 } from "../../lib/phone.js";
export const sources = {
  maps: { name: "Google Maps", location: "business", phoneRequired: false },
  crafter: { name: "Leads Finder", location: "contact", phoneRequired: false },
  b2bsearch: { name: "B2B Leads", location: "residence", phoneRequired: true },
} as const;
export type Source = keyof typeof sources;
export function choose(d: CompanySearchDraft, p: B2BPolicy): Source {
  if (d.policyVersion !== 3) return "maps";
  if (d.source && d.source !== "auto") return d.source;
  if (
    d.jobTitle ||
    d.filters.employeeRanges.length ||
    d.filters.industries.length ||
    d.geography === "hq"
  )
    return p.b2bsearch.approved && mergeBands(d.filters.employeeRanges).length <= 1
      ? "b2bsearch"
      : "crafter";
  return "maps";
}
export function structuredInput(source: Exclude<Source, "maps">, d: CompanySearchDraft, n: number) {
  const bands = mergeBands(d.filters.employeeRanges);
  const industries = d.filters.industries.length ? d.filters.industries : d.terms;
  const city = d.locations[0]?.city;
  if (source === "crafter") {
    const size = [
      "1-10",
      "11-20",
      "21-50",
      "51-100",
      "101-200",
      "201-500",
      "501-1000",
      "1001-2000",
      "2001-5000",
      "5001-10000",
      "10001+",
    ].filter((x) => sizeDecision(bands, parseBand(x)) !== "SIZE_OUTSIDE");
    return {
      fetch_count: n,
      company_industry: industries,
      contact_city: [city],
      ...(size.length ? { size } : {}),
      ...(d.jobTitle ? { contact_job_title: [d.jobTitle] } : {}),
    };
  }
  if (bands.length > 1) throw Error("Select one continuous range");
  const b = bands[0];
  return {
    phoneRequired: true,
    maxResults: n,
    maxPerCompany: 1,
    includeSocialLinks: false,
    countries: ["in"],
    cities: [city],
    industries,
    ...(b ? { companySizeMin: b.min } : {}),
    ...(b?.max ? { companySizeMax: b.max } : {}),
    ...(d.jobTitle ? { jobTitles: [d.jobTitle], titleMatch: "word" } : {}),
  };
}
export function employer(item: unknown, row: Extract<DecodedRow, { kind: "data" }>): MapsPlace {
  const f = row.facts;
  const raw = item as Record<string, unknown>;
  const office = typeof raw.company_phone === "string" ? toE164(raw.company_phone) : null;
  return {
    title: f.company,
    city: f.city,
    country: f.country,
    state: f.state,
    scope: "hq",
    industry: f.industry,
    size: parseBand(f.size) ?? undefined,
    phone: office,
    phoneUnformatted: f.mobile,
    person: f.person,
    role: f.title,
    personal: f.mobile !== office ? f.mobile : undefined,
    website: f.website || f.domain || undefined,
    conflict: f.conflict,
    permanentlyClosed: f.closed,
  };
}
