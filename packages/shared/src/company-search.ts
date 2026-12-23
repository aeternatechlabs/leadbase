import { z } from "zod";
import { stateCode } from "./india.js";

/**
 * Company search v2 contract (blueprint §6, 17 Dec 2026).
 * One validated request for both preview and start. It deliberately carries no provider, price,
 * approval flag or actor input: the server derives scope, plan and price.
 */

export const COMPANY_LIMIT_MIN = 1;
// Leads Finder accepts 100,000 leads per run. B2B Leads has a lower actor-specific cap.
export const COMPANY_LIMIT_MAX = 100_000;
export const COMPANY_TERMS_MAX = 50;
export const COMPANY_LOCATIONS_MAX = 50;
export const COMPANY_SEARCH_KINDS = ["maps_v1", "strict_v1", "company_v2"] as const;
export type CompanySearchKind = (typeof COMPANY_SEARCH_KINDS)[number];

export const companyWebsiteFilter = ["any", "listed", "without"] as const;
export type CompanyWebsiteFilter = (typeof companyWebsiteFilter)[number];

export const locationSchema = z.object({
  /** ISO 3166-1 alpha-2, upper case */
  country: z
    .string()
    .trim()
    .length(2)
    .transform((x) => x.toUpperCase()),
  /** State or region name as the user knows it */
  state: z.string().trim().min(1).max(80),
  city: z.string().trim().max(80).optional(),
  pin: z
    .string()
    .trim()
    .regex(/^[1-9]\d{5}$/)
    .optional(),
  locality: z.string().trim().max(80).optional(),
});
export type CompanyLocation = z.infer<typeof locationSchema>;

/** Inclusive employee band. `max` null means "and above". */
export const employeeRangeSchema = z
  .object({
    min: z.number().int().min(1).max(1_000_000),
    max: z.number().int().min(1).max(1_000_000).nullable(),
  })
  .refine((b) => b.max === null || b.max >= b.min, {
    error: "Range end must be at least its start.",
  });
export type EmployeeRange = z.infer<typeof employeeRangeSchema>;

const cleanList = (max: number, each: number) =>
  z
    .array(
      z
        .string()
        .transform((x) => x.trim().replace(/\s+/g, " "))
        .pipe(z.string().min(1).max(each)),
    )
    .max(max)
    .default([]);

export const companyFiltersSchema = z
  .object({
    website: z.enum(companyWebsiteFilter).default("any"),
    employeeRanges: z.array(employeeRangeSchema).max(12).default([]),
    industries: cleanList(COMPANY_TERMS_MAX, 80),
    exclude: cleanList(COMPANY_TERMS_MAX, 60),
    /** Local listing filters only */
    minimumRating: z.number().min(1).max(5).nullable().optional(),
    categories: cleanList(COMPANY_TERMS_MAX, 80),
  })
  .default({
    website: "any",
    employeeRanges: [],
    industries: [],
    exclude: [],
    minimumRating: null,
    categories: [],
  });
export type CompanyFilters = z.infer<typeof companyFiltersSchema>;

const uniqLoose = (xs: string[]) => [...new Set(xs.map((x) => x.toLowerCase()))];

export const companySearchDraftSchema = z.object({
  policyVersion: z.literal(3).optional(),
  verifyMobiles: z.boolean().optional(),
  refillBelow: z.number().int().min(1).max(100).optional(),
  autoAssign: z.boolean().optional(),
  source: z.enum(["auto", "maps", "crafter", "b2bsearch"]).optional(),
  jobTitle: z.string().trim().max(1000).optional(),
  businessLineId: z.string().trim().min(1).optional(),
  teamId: z.string().trim().min(1).nullable().optional(),
  /** Business type or industry phrases. One phrase is the common case. */
  terms: z
    .array(
      z
        .string()
        .transform((x) => x.trim().replace(/\s+/g, " "))
        .pipe(z.string().min(2).max(80)),
    )
    .min(1)
    .max(COMPANY_TERMS_MAX),
  /** One location by default; more only when added explicitly */
  locations: z.array(locationSchema).min(1).max(COMPANY_LOCATIONS_MAX),
  /** Older snapshots use companyLimit as their discovery ceiling. */
  rawLimit: z.number().int().min(1).max(COMPANY_LIMIT_MAX).optional(),
  geography: z.enum(["local", "hq"]).optional(),
  namedRequired: z.boolean().optional(),
  sizeMode: z.enum(["reported", "confirmed"]).optional(),
  companyLimit: z.number().int().min(COMPANY_LIMIT_MIN).max(COMPANY_LIMIT_MAX),
  filters: companyFiltersSchema,
});
export type CompanySearchDraft = z.infer<typeof companySearchDraftSchema>;

export function normalizeCompanySearchDraft(input: CompanySearchDraft): CompanySearchDraft {
  const d = companySearchDraftSchema.parse(input);
  const seenLoc = new Set<string>();
  const locations = d.locations.filter((l) => {
    const k = [
      l.country,
      l.state.toLowerCase(),
      l.city?.toLowerCase() ?? "",
      l.pin ?? "",
      (l.locality ?? "").toLowerCase(),
    ].join("|");
    if (seenLoc.has(k)) return false;
    seenLoc.add(k);
    return true;
  });
  return {
    ...d,
    terms: uniqLoose(d.terms),
    locations,
    filters: {
      ...d.filters,
      employeeRanges: d.filters.employeeRanges.filter(
        (b, i, all) => all.findIndex((x) => x.min === b.min && x.max === b.max) === i,
      ),
      industries: uniqLoose(d.filters.industries),
      exclude: uniqLoose(d.filters.exclude),
      categories: uniqLoose(d.filters.categories),
      website: d.filters.website,
      minimumRating: d.filters.minimumRating ?? null,
    },
  };
}

export const companyEvidenceSchema = z.enum([
  "own_site_listed",
  "no_own_site_listed",
  "confirmed_absent",
  "unknown",
  "conflict",
]);
export type WebsiteEvidence = z.infer<typeof companyEvidenceSchema>;

export const companyMatchStates = ["match", "review"] as const;
export type CompanyMatchState = (typeof companyMatchStates)[number];

/** Phone attribution labels shown to a manager; never imply ownership without evidence. */
export const phoneAttributions = ["company", "person", "unknown", "shared", "forwarding"] as const;
export type PhoneAttribution = (typeof phoneAttributions)[number];
export const phoneAttributionLabels: Record<PhoneAttribution, string> = {
  company: "Phone number",
  person: "Person phone",
  unknown: "Ownership unknown",
  shared: "Shared number",
  forwarding: "Forwarding number",
};

export const phoneVerification = ["reported", "confirmed", "conflict"] as const;
export type PhoneVerification = (typeof phoneVerification)[number];

/** Rollout switches for the v2 company search. All off until explicitly enabled. */
export const companyV2RolloutSchema = z.object({
  manualAssignment: z.boolean().optional(),
  refill: z.boolean().optional(),
  autoAssign: z.boolean().optional(),
  discovery: z.boolean().default(false),
  enrichment: z.boolean().default(false),
  release: z.boolean().default(false),
});
export type CompanyV2Rollout = z.infer<typeof companyV2RolloutSchema>;
export const COMPANY_V2_ROLLOUT_DEFAULT: CompanyV2Rollout = {
  discovery: false,
  enrichment: false,
  release: false,
};

/** How a company result looks in the results list. */
export type CompanyResultRow = {
  stateCode?: string | null;
  city?: string | null;
  assigned?: boolean;
  id: string;
  name: string;
  locations: string[];
  website: string | null;
  websiteEvidence: WebsiteEvidence;
  size: string | null;
  state: CompanyMatchState;
  reasons: string[];
  score: number | null;
  eligible: boolean;
  evidence: { fact: string; status: string; source: string; observedAt: string; runId?: string }[];
  expanded: boolean;
  revision: number;
  existing: boolean;
  phones: {
    id: string;
    permitted: boolean;
    network: string;
    checkedAt: string | null;
    validUntil: string | null;
    display: string | null;
    type: string | null;
    attribution: PhoneAttribution;
    verification: PhoneVerification;
    personName: string | null;
    personRole: string | null;
    source: string | null;
    observedAt: string | null;
  }[];
  people: { id: string; name: string | null; role: string | null }[];
};

export type CompanySearchCounts = {
  eligible: number;
  physical: number;
  diagnostics: number;
  unique: number;
  companies: number;
  alreadyInCrm: number;
  withPhone: number;
  withNamedPhone: number;
  needsReview: number;
  needsAction?: number;
  released: number;
  duplicates: number;
  excluded: number;
};

/** Legacy saved search fields used to build a company-search draft (blueprint §8). */
export type LegacySearchFields = {
  businessLineId?: string;
  searchTerms: string[];
  categories: string[];
  areas: string[];
  website: "all" | "with" | "without";
  maxPlaces?: number;
  totalPlaces?: number | null;
  minRating?: number | null;
  schedule?: "off" | "daily" | "weekly";
  autoRefill?: boolean;
  skipClosed?: boolean;
  enrichmentRecords?: number;
  strict?: {
    team?: string;
    limit?: number;
    industries?: string[];
    exclude?: string[];
  } | null;
};

export type LegacySearchDraft = {
  businessLineId?: string;
  teamId?: string;
  term: string;
  location: string;
  locations: CompanyLocation[];
  limit: number;
  website: CompanyWebsiteFilter;
  exclude: string[];
  categories: string[];
  minimumRating: number | null;
  /** What was removed or changed from the legacy search, in plain words */
  removed: string[];
};

const uniqKeepCase = (xs: string[]) => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of xs) {
    const k = x.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(x);
  }
  return out;
};

const countryByText: Record<string, string> = {
  india: "IN",
  in: "IN",
  "united states": "US",
  usa: "US",
  us: "US",
  "united kingdom": "GB",
  uk: "GB",
  gb: "GB",
  singapore: "SG",
  sg: "SG",
  "united arab emirates": "AE",
  uae: "AE",
  ae: "AE",
  canada: "CA",
  ca: "CA",
  australia: "AU",
  au: "AU",
};

/** Read "City, State, Country" (or longer, taking the last three parts) into a location. */
export function parseLegacyLocation(text: string): CompanyLocation | null {
  const parts = text
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  if (parts.length < 3) return null;
  const countryRaw = (parts.at(-1) ?? "").toLowerCase();
  const country =
    countryByText[countryRaw] ?? (/^[a-z]{2}$/.test(countryRaw) ? countryRaw.toUpperCase() : null);
  if (!country) return null;
  const city = (parts.at(-3) ?? "").slice(0, 80);
  const state = (parts.at(-2) ?? "").slice(0, 80);
  if (!city || !state) return null;
  // Older Maps searches commonly stored "neighbourhood, city, country". For India, only
  // carry a location forward when the middle part is a known state; otherwise the city can
  // be mistaken for a state and return unrelated or empty results.
  if (country === "IN" && !stateCode(state)) return null;
  return { country, state, city };
}

export const formatLegacyLocation = (l: CompanyLocation) =>
  [l.city, l.state, l.country].filter(Boolean).join(", ");

/**
 * Build a company-search prefill from a legacy saved search (Maps or strict). It carries only
 * compatible company filters, removes required person criteria and never starts a search.
 */
export function companyDraftFromLegacySearch(input: LegacySearchFields): LegacySearchDraft {
  const removed: string[] = [];
  const strict = input.strict ?? null;
  const rawTerms = strict ? (strict.industries ?? []) : input.searchTerms;
  const term = uniqKeepCase(
    rawTerms
      .map((x) => x.trim().replace(/\s+/g, " "))
      .filter((x) => x.length >= 2)
      .map((x) => x.slice(0, 80)),
  )
    .slice(0, COMPANY_TERMS_MAX)
    .join(", ");
  const locations: CompanyLocation[] = [];
  for (const a of input.areas) {
    const l = parseLegacyLocation(a);
    if (!l) {
      removed.push(`Location “${a}” needs a state check. Enter the city and choose its state.`);
      continue;
    }
    if (
      locations.length < COMPANY_LOCATIONS_MAX &&
      !locations.some((x) => x.city === l.city && x.state === l.state && x.country === l.country)
    )
      locations.push(l);
  }
  if (locations.length > 1)
    removed.push("Only the first location is filled in. Add the other locations in the form.");
  if (strict) {
    removed.push(
      "Removed for company search: person roles, employee size, languages, provider choice, schedule and automatic refill.",
    );
  } else {
    if ((input.schedule && input.schedule !== "off") || input.autoRefill)
      removed.push("Schedule and automatic refill are off for company search.");
    if (input.skipClosed) removed.push("“Skip closed places” is always on for company search.");
    if (input.enrichmentRecords)
      removed.push("People enrichment is now a separate optional contact lookup.");
    if (input.minRating != null && (input.minRating < 1 || input.minRating > 5))
      removed.push("The old minimum rating was not valid and was removed.");
  }
  const rawLimit = strict
    ? (strict.limit ?? input.totalPlaces ?? input.maxPlaces ?? 10)
    : (input.totalPlaces ?? input.maxPlaces ?? 10);
  const requested = Math.trunc(rawLimit || 10);
  const limit = Math.min(COMPANY_LIMIT_MAX, Math.max(COMPANY_LIMIT_MIN, requested));
  if (requested > COMPANY_LIMIT_MAX)
    removed.push(
      `The limit was reduced from ${String(requested)} to ${String(COMPANY_LIMIT_MAX)}.`,
    );
  if (requested < COMPANY_LIMIT_MIN)
    removed.push(`The limit was raised to ${String(COMPANY_LIMIT_MIN)}.`);
  const website: CompanyWebsiteFilter =
    input.website === "with" ? "listed" : input.website === "without" ? "without" : "any";
  const exclude = uniqKeepCase(
    (strict ? (strict.exclude ?? []) : [])
      .map((x) => x.trim().replace(/\s+/g, " "))
      .filter((x) => x.length >= 1 && x.length <= 60),
  ).slice(0, 20);
  const categories = uniqKeepCase(
    input.categories
      .map((x) => x.trim().replace(/\s+/g, " "))
      .filter((x) => x.length >= 1 && x.length <= 80),
  ).slice(0, 10);
  const minimumRating =
    !strict && typeof input.minRating === "number" && input.minRating >= 1 && input.minRating <= 5
      ? input.minRating
      : null;
  return {
    businessLineId: input.businessLineId,
    teamId: strict?.team ? strict.team : undefined,
    term,
    location: locations[0] ? formatLegacyLocation(locations[0]) : "",
    locations,
    limit,
    website,
    exclude,
    categories,
    minimumRating,
    removed,
  };
}

export type CompanySearchPreview = {
  /** Service chosen by the server; the UI does not let users pick incompatible providers. */
  provider: "maps" | "crafter" | "b2bsearch";
  verification?: { limit: number; unit: number; maximum: number; provider: string };
  request: CompanySearchDraft;
  /** Human-readable effective filters, in order */
  filters: string[];
  /** Monthly cost projection when Leadbase enforces a monthly budget for the search. */
  maximumInr: number | null;
  rateDate: string;
  plan: string;
  steps: { label: string; detail: string }[];
  /** Warnings shown beside the action button */
  warnings: string[];
  blockers: string[];
  estimateMicroUsd: number;
  maximumMicroUsd: number;
  availableMicroUsd: number | null;
  effectiveLimit: number;
  requestedLimit: number;
  quoteFingerprint: string;
  quoteExpiresAt: string;
  line: { id: string; name: string; websiteRule: "any" | "with" | "without" } | null;
  team: { id: string; name: string } | null;
};
