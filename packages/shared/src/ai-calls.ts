import { z } from "zod";

// AI call constants shared by the API and the CRM (MASTER-PLAN §3.1, §11.3).

/** Output variable "outcome" set on the Sarvam agent (§11.3 step 6). */
export const aiCallOutcomes = [
  "booked",
  "callback",
  "not_interested",
  "wrong_number",
  "opted_out",
  "transferred",
  "voicemail",
] as const;
export type AiCallOutcome = (typeof aiCallOutcomes)[number];
export const aiCallOutcomeSchema = z.enum(aiCallOutcomes);
export const aiCallOutcomeLabels: Record<AiCallOutcome, string> = {
  booked: "Discovery call requested",
  callback: "Callback",
  not_interested: "Not interested",
  wrong_number: "Wrong number",
  opted_out: "Asked us to stop",
  transferred: "Transferred to a person",
  voicemail: "Voicemail",
};

/** Why a call-list row was rejected (§11.3 step 2), shown in the validation report. */
export const callRejectionReasons = [
  "invalid_number",
  "duplicate",
  "suppressed",
  "no_consent",
  "prospect",
  "outside_hours",
  "attempt_limit",
  "real_customers_disabled",
] as const;
export type CallRejectionReason = (typeof callRejectionReasons)[number];
export const callRejectionLabels: Record<CallRejectionReason, string> = {
  invalid_number: "The phone number is not valid.",
  duplicate: "The number appears more than once in this list.",
  suppressed: "This number has asked us to stop.",
  no_consent:
    "No valid AI call consent: the contact did not choose a phone call, or its basis has expired.",
  prospect: "Scraped prospects are for manual outreach only.",
  outside_hours: "Outside the outbound calling hours.",
  attempt_limit: "The attempt limit for this number is reached.",
  real_customers_disabled:
    "AI calls to real customers are off; only listed test numbers can be called.",
};

export const campaignStatuses = [
  "draft",
  "launching",
  "running",
  "ended",
  "cancelled",
  "failed",
] as const;
export type CampaignStatus = (typeof campaignStatuses)[number];
export const campaignStatusLabels: Record<CampaignStatus, string> = {
  draft: "Ready to launch",
  launching: "Launching",
  running: "Running",
  ended: "Ended",
  cancelled: "Cancelled",
  failed: "Failed",
};

export const memberStatuses = [
  "accepted",
  "rejected",
  "queued",
  "retry_wait",
  "done",
  "failed",
] as const;
export type MemberStatus = (typeof memberStatuses)[number];
export const memberStatusLabels: Record<MemberStatus, string> = {
  accepted: "Accepted",
  rejected: "Rejected",
  queued: "Queued",
  retry_wait: "Waiting for retry",
  done: "Done",
  failed: "Failed",
};

/** Languages the AI call script is written in (§11.3 step 5), by CRM key and Sarvam name. */
export const aiCallLanguages = { en: "English", hi: "Hindi", kn: "Kannada" } as const;
export type AiCallLanguage = keyof typeof aiCallLanguages;
