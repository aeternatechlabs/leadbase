import { z } from "zod";

// Lead sourcing constants shared by the API and the CRM (MASTER-PLAN §3.1, §11.5, owner decision
// 1 Dec 2026).

/** The only Apify actor for now; saved searches store it so a second one can be added later. */
export const GOOGLE_MAPS_ACTOR = "compass/crawler-google-places";

/** Apify refuses a run whose charge cap is below this for the Google Maps actor. */
export const APIFY_MIN_RUN_CAP_USD = 0.5;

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
  "closed",
  "website_filter",
] as const;
export type RunPlaceDecision = (typeof runPlaceDecisions)[number];
export const runPlaceDecisionLabels: Record<RunPlaceDecision, string> = {
  created: "New",
  duplicate: "Duplicate",
  existing_contact: "Existing contact",
  closed: "Closed place",
  website_filter: "Failed the website filter",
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
