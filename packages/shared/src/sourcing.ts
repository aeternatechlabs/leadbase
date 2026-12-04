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
