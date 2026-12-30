import { z } from "zod";
import { lineShareSchema } from "./profiles.js";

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
  "interested",
  "incomplete",
] as const;
export type AiCallOutcome = (typeof aiCallOutcomes)[number];
export const aiCallOutcomeSchema = z.enum(aiCallOutcomes);
export const aiCallOutcomeLabels: Record<AiCallOutcome, string> = {
  booked: "Discovery call requested",
  interested: "Interested",
  incomplete: "Conversation incomplete",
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
  "caller_unavailable",
  "promotional_cap",
  "budget_used",
] as const;
export type CallRejectionReason = (typeof callRejectionReasons)[number];
export const callRejectionLabels: Record<CallRejectionReason, string> = {
  invalid_number: "Enter a valid Indian (+91) phone number.",
  duplicate: "This number is already listed, in another running campaign, or recently called.",
  suppressed: "This number has asked us to stop.",
  no_consent:
    "No valid AI call consent: the contact did not choose a phone call, or its basis has expired.",
  prospect: "Only an AI programme can call prospects in the AI operation.",
  outside_hours: "Outside the outbound calling hours.",
  attempt_limit: "The attempt limit for this number is reached.",
  real_customers_disabled:
    "AI calls to real customers are off; only listed test numbers can be called.",
  caller_unavailable: "No permitted Sarvam caller number. Check Settings → Calls and Compliance.",
  promotional_cap: "Promotional calls on this number are capped or paused for today.",
  budget_used: "The daily AI budget cannot cover another call.",
};

export const campaignStatuses = [
  "draft",
  "launch_pending",
  "launching",
  "running",
  "ended",
  "cancelled",
  "failed",
] as const;
export type CampaignStatus = (typeof campaignStatuses)[number];
export const campaignStatusLabels: Record<CampaignStatus, string> = {
  draft: "Ready to launch",
  launch_pending: "Waiting for worker",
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
  "not_dialled",
] as const;
export type MemberStatus = (typeof memberStatuses)[number];
export const memberStatusLabels: Record<MemberStatus, string> = {
  accepted: "Accepted",
  rejected: "Rejected",
  queued: "Queued",
  retry_wait: "Waiting for retry",
  done: "Done",
  failed: "Failed",
  not_dialled: "Not dialled",
};

/** Languages the AI call script is written in (§11.3 step 5), by CRM key and Sarvam name. */
export const aiCallLanguages = {
  en: "English",
  hi: "Hindi",
  kn: "Kannada",
  ta: "Tamil",
  te: "Telugu",
} as const;
export type AiCallLanguage = keyof typeof aiCallLanguages;
const language = z.enum(["en", "hi", "kn", "ta", "te"]);

export const aiProgrammeSchema = lineShareSchema
  .omit({ share: true, keywords: true })
  .extend({
    name: z.string().trim().min(1).max(100),
    startingLanguage: language,
    allowedLanguages: z.array(language).min(1).max(5),
    appId: z.string().trim().min(1).max(100).nullable().default(null),
    appVersion: z.number().int().positive().nullable().default(null),
    dailyNew: z.number().int().min(0).max(1000).default(50),
    active: z.boolean().default(false),
  })
  .refine((input) => input.allowedLanguages.includes(input.startingLanguage), {
    path: ["allowedLanguages"],
    error: "Include the starting language among the allowed languages.",
  });

export type AiProgrammeInput = z.infer<typeof aiProgrammeSchema>;
