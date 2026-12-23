import { mergeBands, parseBand, type CompanySearchDraft } from "@leadbase/shared";
import { sizeDecision, type DecodedRow } from "./strict.js";
import type { MapsPlace } from "./company.js";
import { toE164 } from "../../lib/phone.js";
export const sources = {
  maps: { name: "Google Maps", location: "business", phoneRequired: false },
  crafter: { name: "Leads Finder", location: "contact", phoneRequired: false },
  b2bsearch: { name: "B2B Leads", location: "residence", phoneRequired: true },
} as const;
export type Source = keyof typeof sources;
export function sourceCandidates(d: CompanySearchDraft): [Source, ...Source[]] {
  if (d.policyVersion !== 3) return ["maps"];
  if (d.source && d.source !== "auto") return [d.source];
  const structured =
    d.jobTitle ||
    d.filters.employeeRanges.length ||
    d.filters.industries.length ||
    d.geography === "hq" ||
    d.namedRequired;
  // Keep Maps as a final candidate so auto selection evaluates every provider against the
  // complete draft. Its own block below rejects company/contact filters it cannot apply.
  return structured ? ["b2bsearch", "crafter", "maps"] : ["maps"];
}

export function sourceBlock(
  source: Source,
  draft: CompanySearchDraft,
  websiteRule: "any" | "with" | "without",
): string | null {
  if (source === "maps") {
    if (draft.filters.employeeRanges.length)
      return "Employee size requires an available company or contact source.";
    if (
      draft.jobTitle ||
      draft.namedRequired ||
      draft.geography === "hq" ||
      draft.filters.employeeRanges.length ||
      draft.filters.industries.length
    )
      return "Local business search cannot apply the selected company or contact filters.";
    return null;
  }
  const useRegions = source === "b2bsearch" && draft.source === "b2bsearch";
  if (
    draft.geography !== "hq" ||
    draft.locations.some(
      (location) =>
        location.country !== "IN" ||
        (!useRegions && source !== "crafter" && !location.city) ||
        location.pin ||
        location.locality,
    )
  )
    return useRegions
      ? "Choose locations in India. This source supports cities and regions."
      : "Company searches need a city in India for each location. Remove postal PIN or locality filters.";
  if (draft.filters.website === "without")
    return "Company search cannot use the no-website filter. Choose Any or Website listed.";
  if (websiteRule === "without")
    return "This search’s business line requires businesses without a website. Ask an admin to change that rule before using company filters.";
  if (draft.filters.categories.length || draft.filters.minimumRating != null)
    return "Company search cannot use Google categories or ratings. Clear those local filters to continue.";
  if (source === "b2bsearch") {
    if (mergeBands(draft.filters.employeeRanges).length > 1)
      return "B2B Leads supports one continuous employee range.";
    const locations = new Set(draft.locations.map((location) => location.city || location.state));
    if (locations.size > 10) return "Apify B2B Leads accepts up to 10 cities or regions per run.";
    const industries = draft.filters.industries.length ? draft.filters.industries : draft.terms;
    if (industries.length > 20) return "Apify B2B Leads accepts up to 20 industries per run.";
    if ((draft.jobTitle?.split(",").filter((title) => title.trim()).length ?? 0) > 10)
      return "Apify B2B Leads accepts up to 10 job titles per run.";
  }
  return null;
}

export function structuredInput(source: Exclude<Source, "maps">, d: CompanySearchDraft, n: number) {
  const bands = mergeBands(d.filters.employeeRanges);
  const industries = d.filters.industries.length ? d.filters.industries : d.terms;
  const cities = [
    ...new Set(
      d.locations.flatMap((location) => {
        const value = location.city || (source === "b2bsearch" ? location.state : "");
        return value ? [value] : [];
      }),
    ),
  ];
  const regions =
    source === "crafter"
      ? [
          ...new Set(
            d.locations
              .filter((location) => !location.city)
              .map((location) => `${location.state.toLowerCase()}, india`),
          ),
        ]
      : [];
  const titles =
    d.jobTitle
      ?.split(",")
      .map((title) => title.trim())
      .filter(Boolean) ?? [];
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
      ...(d.source === "crafter"
        ? {
            company_keywords: d.terms,
            ...(d.filters.industries.length ? { company_industry: d.filters.industries } : {}),
          }
        : { company_industry: industries }),
      ...(cities.length ? { contact_city: cities } : {}),
      ...(regions.length ? { contact_location: regions } : {}),
      ...(size.length ? { size } : {}),
      ...(titles.length ? { contact_job_title: titles } : {}),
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
    cities,
    industries,
    ...(b ? { companySizeMin: b.min } : {}),
    ...(b?.max ? { companySizeMax: b.max } : {}),
    ...(titles.length ? { jobTitles: titles, titleMatch: "word" } : {}),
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
