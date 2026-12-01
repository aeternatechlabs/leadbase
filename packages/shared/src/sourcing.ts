import { z } from "zod";

// Lead sourcing constants shared by the API and the CRM (MASTER-PLAN §3.1, §11.5, owner decision
// 1 Dec 2026).

/** The only Apify actor for now; saved searches store it so a second one can be added later. */
export const GOOGLE_MAPS_ACTOR = "compass/crawler-google-places";

/** Apify refuses a run whose charge cap is below this for the Google Maps actor. */
export const APIFY_MIN_RUN_CAP_USD = 0.5;

/** Where a prospect is in distribution (§11.5 step 5). */
export const prospectStatuses = [
  "pool",
  "assigned",
  "follow_up",
  "retry",
  "closed",
  "converted",
] as const;
export type ProspectStatus = (typeof prospectStatuses)[number];
export const prospectStatusSchema = z.enum(prospectStatuses);
export const prospectStatusLabels: Record<ProspectStatus, string> = {
  pool: "In the pool",
  assigned: "Untouched",
  follow_up: "Follow-up",
  retry: "Retry",
  closed: "Closed",
  converted: "Converted to lead",
};

export const prospectClosedReasons = [
  "not_interested",
  "wrong_number",
  "do_not_contact",
  "unreachable",
] as const;
export type ProspectClosedReason = (typeof prospectClosedReasons)[number];
export const prospectClosedReasonLabels: Record<ProspectClosedReason, string> = {
  not_interested: "Not interested",
  wrong_number: "Wrong number",
  do_not_contact: "Do not contact",
  unreachable: "Unreachable",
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

/** Why a prospect call cannot be placed (§3.1 "Prospect calls"). */
export const prospectCallBlocks = [
  "prospect_calls_off",
  "no_140_caller_id",
  "outside_prospect_hours",
] as const;
export type ProspectCallBlock = (typeof prospectCallBlocks)[number];
export const prospectCallBlockLabels: Record<ProspectCallBlock, string> = {
  prospect_calls_off:
    "Prospect calls are off. An admin turns them on in Settings → Compliance once the 140-series number is live.",
  no_140_caller_id:
    "No 140-series caller ID is set. Prospect calls must come from a 140-series number (TRAI TCCCPR), set in Settings → Lead sourcing.",
  outside_prospect_hours:
    "Outside the calling hours for prospects (within 09:00–21:00 IST and the outbound hours).",
};

/** Vobiz hangup causes that mean the operator blocked the call for DND (§11.5). */
export function isDndHangup(cause: string | null | undefined): boolean {
  return /dnd|do.?not.?disturb|ncpr|ucc|preference|scrub/i.test(cause ?? "");
}
