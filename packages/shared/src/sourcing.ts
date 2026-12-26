import { z } from "zod";

// Lead sourcing constants shared by the API and the CRM (MASTER-PLAN §3.1, §11.5, owner decision
// 1 Dec 2026).

/** The only Apify actor for now; saved searches store it so a second one can be added later. */
export const GOOGLE_MAPS_ACTOR = "compass/crawler-google-places";

/** Apify refuses a run whose charge cap is below this for the Google Maps actor. */
export const APIFY_MIN_RUN_CAP_USD = 0.5;

/** Apify's fixed charge for starting one run of the Google Maps actor, in micro-USD. */
export const APIFY_START_FEE_MICRO = 7_000;

const MICRO = 1_000_000;

/** The search fields that set what a run costs. */
export type SearchCostFields = {
  searchTerms: string[];
  maxPlaces: number;
  categories: string[];
  website: string;
  skipClosed: boolean;
  minRating: number | null;
};

/** The price settings the estimate uses (Settings → Lead sourcing). */
export type PriceSettings = { pricePer1000Usd: number; filterPricePer1000Usd: number };

/** Filters a search applies, which Apify charges per place (owner decision, 1 Dec 2026). */
export function filterCount(
  s: Pick<SearchCostFields, "categories" | "website" | "skipClosed" | "minRating">,
): number {
  return (
    (s.categories.length ? 1 : 0) +
    (s.website !== "all" ? 1 : 0) +
    (s.skipClosed ? 1 : 0) +
    (s.minRating ? 1 : 0)
  );
}

/** What one place costs, in micro-USD: the price per 1,000 plus each filter's price. */
export function perPlaceMicroUsd(
  s: Pick<SearchCostFields, "categories" | "website" | "skipClosed" | "minRating">,
  p: PriceSettings,
): number {
  return ((p.pricePer1000Usd + p.filterPricePer1000Usd * filterCount(s)) / 1000) * MICRO;
}

/**
 * The cost estimate shown before every run, in micro-USD: search terms × max places × (price per
 * 1,000 + filter price per 1,000 × filters used) ÷ 1,000. The start fee is added by
 * `runCostMicroUsd`.
 */
export function estimateMicroUsd(s: SearchCostFields, p: PriceSettings): number {
  return Math.round(s.searchTerms.length * s.maxPlaces * perPlaceMicroUsd(s, p));
}

/** What a whole run costs: the places plus Apify's start fee. */
export function runCostMicroUsd(s: SearchCostFields, p: PriceSettings): number {
  return estimateMicroUsd(s, p) + APIFY_START_FEE_MICRO;
}

/** The per-run cap Apify accepts: the setting, but never below Apify's minimum. */
export function effectiveCapMicroUsd(runCapUsd: number): number {
  return Math.round(Math.max(runCapUsd, APIFY_MIN_RUN_CAP_USD) * MICRO);
}

/**
 * The most places in one run the cap pays for (owner decision, 11 Dec 2026): 95% of the cap, less
 * the start fee, divided by the price of one place. Null when places are free.
 */
export function maxPlacesForCap(
  capMicro: number,
  s: Pick<SearchCostFields, "categories" | "website" | "skipClosed" | "minRating">,
  p: PriceSettings,
): number | null {
  const per = perPlaceMicroUsd(s, p);
  if (per <= 0) return null;
  return Math.max(0, Math.floor((capMicro * 0.95 - APIFY_START_FEE_MICRO) / per));
}

/** Places per search term for a run sized to fit the cap: never more than asked for, at least 1. */
export function fitPlacesPerTerm(
  asked: number,
  capMicro: number,
  s: Pick<SearchCostFields, "searchTerms" | "categories" | "website" | "skipClosed" | "minRating">,
  p: PriceSettings,
): number {
  const fit = maxPlacesForCap(capMicro, s, p);
  if (fit === null) return asked;
  return Math.max(1, Math.min(asked, Math.floor(fit / Math.max(1, s.searchTerms.length))));
}

/** Where a prospect is in distribution (§11.5 step 5). */
export const prospectStatuses = [
  "review",
  "pool",
  "assigned",
  "follow_up",
  "retry",
  "closed",
  "converted",
  "discarded",
] as const;
export type ProspectStatus = (typeof prospectStatuses)[number];
export const prospectStatusSchema = z.enum(prospectStatuses);
export const prospectStatusLabels: Record<ProspectStatus, string> = {
  review: "Waiting for review",
  pool: "In the pool",
  assigned: "Untouched",
  follow_up: "Follow-up",
  retry: "Retry",
  closed: "Closed",
  converted: "Converted to lead",
  discarded: "Discarded",
};

/** The kind of phone number, from libphonenumber (owner decision, 4 Dec 2026). */
export const phoneTypes = ["mobile", "landline", "toll_free", "other"] as const;
export type PhoneType = (typeof phoneTypes)[number];
export const phoneTypeLabels: Record<PhoneType, string> = {
  mobile: "Mobile",
  landline: "Landline",
  toll_free: "Toll-free",
  other: "Other",
};

/** What the import did with one place a run returned (owner decision, 4 Dec 2026). */
export const runPlaceDecisions = [
  "created",
  "duplicate",
  "existing_contact",
  "worked_by_another_operation",
  "closed",
  "website_filter",
  "no_phone",
] as const;
export type RunPlaceDecision = (typeof runPlaceDecisions)[number];
export const runPlaceDecisionLabels: Record<RunPlaceDecision, string> = {
  created: "New",
  duplicate: "Duplicate",
  existing_contact: "Existing contact",
  worked_by_another_operation: "Worked by another operation",
  closed: "Closed place",
  website_filter: "Failed the website filter",
  no_phone: "Skipped: no phone",
};
export const matchedOnLabels: Record<string, string> = {
  place: "same Google place",
  phone: "same phone",
  website: "same website",
};

/** A "Run now" waits for review before its prospects go out (owner decision, 4 Dec 2026). */
export const runReviewLabels: Record<string, string> = {
  pending: "Waiting for review",
  released: "Released to the pool",
  assigned: "Assigned to one person",
  discarded: "Discarded",
};

export const prospectClosedReasons = [
  "not_interested",
  "wrong_number",
  "do_not_contact",
  "unreachable",
  "dnd_blocked",
] as const;
export type ProspectClosedReason = (typeof prospectClosedReasons)[number];
export const prospectClosedReasonLabels: Record<ProspectClosedReason, string> = {
  not_interested: "Not interested",
  wrong_number: "Wrong number",
  do_not_contact: "Do not contact",
  unreachable: "Unreachable",
  dnd_blocked: "DND blocked",
};

/**
 * Website hosts many businesses share (owner decision, 5 Dec 2026): a social page, a WhatsApp
 * link or a listing is not the business's own website. A website on one of these hosts, or a
 * subdomain of one, gives no domain: it is not used for duplicate checks and counts as no own
 * website. The website text is kept.
 */
export const sharedWebsiteHosts = [
  "facebook.com",
  "m.facebook.com",
  "instagram.com",
  "wa.me",
  "api.whatsapp.com",
  "linktr.ee",
  "justdial.com",
  "sites.google.com",
  "g.page",
  "business.site",
] as const;

export function isSharedWebsiteHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, "");
  return sharedWebsiteHosts.some((s) => h === s || h.endsWith(`.${s}`));
}

/**
 * The business's own website host, lower-cased and without "www.", for de-duplication and the
 * website rules. Null when it is not a URL or is on a shared host.
 */
export function websiteDomain(website: string | null | undefined): string | null {
  const raw = website?.trim();
  if (!raw) return null;
  try {
    const url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
    const host = url.hostname.toLowerCase().replace(/^www\./, "");
    if (!host.includes(".") || isSharedWebsiteHost(host)) return null;
    return host;
  } catch {
    return null;
  }
}

/**
 * Which prospects of a business line are handed out automatically (owner decision, 5 Dec 2026):
 * any, only those without their own website, or only those with one.
 */
export const websiteRules = ["any", "without", "with"] as const;
export type WebsiteRule = (typeof websiteRules)[number];
export const websiteRuleSchema = z.enum(websiteRules);
export const websiteRuleLabels: Record<WebsiteRule, string> = {
  any: "Any",
  without: "Without their own website",
  with: "With their own website",
};
/** A line's rule as a saved search's website option. */
export const searchWebsiteForRule: Record<WebsiteRule, "all" | "with" | "without"> = {
  any: "all",
  without: "without",
  with: "with",
};
/** A line's rule as the prospect list's Website filter ("" is any). */
export const listWebsiteForRule: Record<WebsiteRule, "" | "yes" | "no"> = {
  any: "",
  without: "no",
  with: "yes",
};

/** Why a bulk move skipped a prospect (owner decision, 5 Dec 2026). */
export const moveSkipReasons = [
  "not_found",
  "closed",
  "converted",
  "review",
  "discarded",
  "same_line",
  "in_call",
  "duplicate",
  "not_their_line",
  "previous_owner",
  "no_phone",
  "capacity",
] as const;
export type MoveSkipReason = (typeof moveSkipReasons)[number];
export const moveSkipReasonLabels: Record<MoveSkipReason, string> = {
  not_found: "Not found or not in your scope",
  closed: "Closed",
  converted: "Converted to a lead",
  review: "Waiting for review",
  discarded: "Discarded",
  same_line: "Already in that line",
  in_call: "In a call now",
  duplicate: "Already a prospect in that line",
  not_their_line: "Not their business line",
  previous_owner: "Previously owned by this person",
  no_phone: "No phone",
  capacity: "No available capacity",
};

/** Closing reasons that mean the business must not be referred to another line. */
export const noReferReasons: readonly ProspectClosedReason[] = [
  "wrong_number",
  "dnd_blocked",
  "do_not_contact",
];

export const searchSchedules = ["off", "daily", "weekly"] as const;
export type SearchSchedule = (typeof searchSchedules)[number];
export const searchWebsiteFilters = ["all", "with", "without"] as const;
export type SearchWebsiteFilter = (typeof searchWebsiteFilters)[number];

export const runStatusLabels: Record<string, string> = {
  starting: "Starting",
  running: "Running",
  importing: "Importing",
  succeeded: "Done",
  failed: "Failed",
  aborted: "Stopped",
  timed_out: "Timed out",
  refused: "Refused",
};

/** The two default business lines (owner decision, 1 Dec 2026), as the migration seeds them. */
export const defaultBusinessLines = [
  {
    id: "bl_tech_services",
    name: "Tech Labs services",
    // Tech Labs sells websites, so only businesses without their own are handed out (5 Dec 2026).
    websiteRule: "without",
    stages: [
      { key: "new", label: "New", kind: "open" },
      { key: "contacted", label: "Contacted", kind: "open" },
      { key: "qualified", label: "Qualified", kind: "open" },
      { key: "discovery_booked", label: "Discovery booked", kind: "open" },
      { key: "proposal_sent", label: "Proposal sent", kind: "open" },
      { key: "won", label: "Won", kind: "won" },
      { key: "lost", label: "Lost", kind: "lost" },
      { key: "nurture", label: "Nurture", kind: "open" },
      { key: "do_not_contact", label: "Do not contact", kind: "lost" },
    ],
  },
  {
    id: "bl_study_abroad",
    name: "Aeterna Overseas",
    websiteRule: "any",
    stages: [
      { key: "new", label: "New", kind: "open" },
      { key: "contacted", label: "Contacted", kind: "open" },
      { key: "counselling_booked", label: "Counselling booked", kind: "open" },
      { key: "application", label: "Application", kind: "open" },
      { key: "offer", label: "Offer", kind: "open" },
      { key: "visa", label: "Visa", kind: "open" },
      { key: "enrolled", label: "Enrolled", kind: "won" },
      { key: "lost", label: "Lost", kind: "lost" },
    ],
  },
] as const;

/** A business line's stage. "won" and "lost" end the pipeline. */
export const lineStageSchema = z.object({
  key: z
    .string()
    .trim()
    .regex(/^[a-z][a-z0-9_]{0,39}$/, "Use lowercase letters, numbers and underscores."),
  label: z.string().trim().min(1).max(40),
  kind: z.enum(["open", "won", "lost"]),
});
export type LineStage = z.infer<typeof lineStageSchema>;

/** Vobiz hangup causes that mean the operator blocked the call for DND (§11.5). */
export function isDndHangup(cause: string | null | undefined): boolean {
  return /dnd|do.?not.?disturb|ncpr|ucc|preference|scrub/i.test(cause ?? "");
}
