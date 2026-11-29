import {
  aiCallLanguages,
  aiCallOutcomes,
  type AiCallOutcome,
  type CallRejectionReason,
} from "@leadbase/shared";
import type { SarvamAttempt, SarvamSchedule } from "../../integrations/sarvam.js";
import { isActive, type ConsentState } from "../consent/rules.js";
import type { AiCallSettings, HoursSettings } from "../settings/schema.js";
import { isWithinHours, istDay } from "../whatsapp/rules.js";

// AI call rules from MASTER-PLAN §3.1 and §11.3. Pure functions, unit-tested without a database;
// the service applies their results.

const HOUR_MS = 60 * 60 * 1000;

/** Everything one call-list row is checked against (§11.3 step 2). */
export type RowFacts = {
  /** Null when the number is not a valid phone number */
  e164: string | null;
  /** The number already appears earlier in the same list */
  duplicate: boolean;
  /** "AI calls to real customers" (§3.1) */
  realCustomersEnabled: boolean;
  isTestNumber: boolean;
  suppressed: boolean;
  /** The contact or lead came from scraping (Apify) */
  prospect: boolean;
  /** The contact's ai_call consents; empty when the number matches no contact */
  consents: ConsentState[];
  /** Attempts already placed to this number in this campaign */
  attempts: number;
  /** The latest AI call attempt to this number in any campaign */
  lastAttemptAt: Date | null;
  withinOutboundHours: boolean;
};

/**
 * Why a row is rejected, or null when it may be called (§11.3 step 2). Listed test numbers (the
 * team's own phones) are exempt from the outbound hours, as the owner decided on 29 Nov 2026
 * (§3.1); every other check still applies to them, so "stop calling" works on a test phone too.
 */
export function rejectionReason(
  f: RowFacts,
  now: Date,
  rules: Pick<AiCallSettings, "maxAttempts" | "hoursBetweenAttempts">,
): CallRejectionReason | null {
  if (!f.e164) return "invalid_number";
  if (f.duplicate) return "duplicate";
  if (f.suppressed) return "suppressed";
  if (f.prospect) return "prospect";
  if (!hasValidAiCallConsent(f.consents, now)) return "no_consent";
  if (!f.isTestNumber && !f.withinOutboundHours) return "outside_hours";
  if (!attemptAllowed(f.attempts, f.lastAttemptAt, now, rules)) return "attempt_limit";
  if (!f.realCustomersEnabled && !f.isTestNumber) return "real_customers_disabled";
  return null;
}

/** An ai_call consent that is not withdrawn and whose relationship basis is still valid (§3.1). */
export function hasValidAiCallConsent(consents: ConsentState[], now: Date): boolean {
  return consents.some(
    (c) => c.channel === "ai_call" && c.purpose === "enquiry" && isActive(c, now),
  );
}

/** No more than `maxAttempts` (2) per number per campaign, at least 24 hours apart (§3.1). */
export function attemptAllowed(
  attempts: number,
  lastAttemptAt: Date | null,
  now: Date,
  rules: Pick<AiCallSettings, "maxAttempts" | "hoursBetweenAttempts">,
): boolean {
  if (attempts >= rules.maxAttempts) return false;
  if (!lastAttemptAt) return true;
  return now.getTime() - lastAttemptAt.getTime() >= rules.hoursBetweenAttempts * HOUR_MS;
}

/** Inside the outbound calling hours and not a holiday (§2, §3.1). */
export function isWithinOutboundHours(hours: HoursSettings, now: Date): boolean {
  if (hours.holidays.includes(istDay(now))) return false;
  return isWithinHours(hours.outbound, now);
}

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * The calling window sent to Sarvam with each campaign. Campaigns of listed test numbers only run
 * at any time; every other campaign is held to the outbound hours, so a call that waits in
 * Sarvam's queue still cannot ring outside them.
 */
export function campaignSchedule(testOnly: boolean, hours: HoursSettings): SarvamSchedule {
  if (testOnly)
    return {
      allowed_start_time: "00:00",
      allowed_end_time: "23:59",
      allowed_days: dayNames,
      timezone: "Asia/Kolkata",
    };
  return {
    allowed_start_time: hours.outbound.start,
    allowed_end_time: hours.outbound.end,
    allowed_days: hours.outbound.days.map((d) => dayNames[d] ?? "Monday"),
    timezone: "Asia/Kolkata",
  };
}

/** "Speak to a person" is offered only during support hours and when a number is set (§11.3). */
export function transferAllowed(
  hours: HoursSettings,
  rules: Pick<AiCallSettings, "transferNumber">,
  now: Date,
): boolean {
  return Boolean(rules.transferNumber) && isWithinHours(hours.support, now);
}

/** The Sarvam language name for a CRM language key; the script exists in EN/HI/KN only. */
export function sarvamLanguage(
  language: string,
): (typeof aiCallLanguages)[keyof typeof aiCallLanguages] {
  return language in aiCallLanguages
    ? aiCallLanguages[language as keyof typeof aiCallLanguages]
    : "English";
}

/** A CRM language key from a Sarvam language name, when it is one we know. */
export function crmLanguage(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const hit = Object.entries(aiCallLanguages).find(
    ([, label]) => label.toLowerCase() === name.trim().toLowerCase(),
  );
  return hit ? hit[0] : null;
}

/**
 * Phrases in the caller's (English-translated) turns that mean "stop calling" (§3.2). The agent's
 * outcome variable should already say opted_out; this is the backstop, so a stop request is never
 * lost to a wrong extraction.
 */
export function askedToStop(turns: { role: string; text: string }[]): boolean {
  const said = turns
    .filter((t) => t.role === "user")
    .map((t) => t.text.toLowerCase())
    .join(" \n ");
  return /\b(stop calling|don'?t call|do not call|never call|no more calls|stop these calls|remove my number|unsubscribe)\b/.test(
    said,
  );
}

export type AttemptResult = {
  /** "connected" | "no_answer" | "busy" | "failed" */
  status: string;
  outcome: AiCallOutcome | null;
  /** Whether the number may be tried again later in this campaign */
  retryable: boolean;
};

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

/** The value of an output variable, from the extracted outputs first, then the final variables. */
export function outputVar(
  a: Pick<SarvamAttempt, "output_agent_variables" | "final_agent_variables">,
  name: string,
) {
  return str(a.output_agent_variables?.[name]) ?? str(a.final_agent_variables?.[name]);
}

/**
 * Maps one Sarvam attempt to a call status and outcome (§11.3 steps 6–7). Unanswered, busy and
 * failed attempts, and voicemail, may be retried; a conversation that took place may not.
 */
export function mapAttempt(
  a: Pick<
    SarvamAttempt,
    | "connectivity_status"
    | "output_agent_variables"
    | "final_agent_variables"
    | "interaction_transcript"
  >,
): AttemptResult {
  const status = a.connectivity_status ?? "failed";
  if (status !== "connected") return { status, outcome: null, retryable: true };
  const raw = outputVar(a, "outcome")?.toLowerCase().replace(/\s+/g, "_") ?? null;
  let outcome: AiCallOutcome | null =
    raw && (aiCallOutcomes as readonly string[]).includes(raw) ? (raw as AiCallOutcome) : null;
  const turns = (a.interaction_transcript ?? []).map((t) => ({ role: t.role, text: t.en_text }));
  if (outcome !== "opted_out" && askedToStop(turns)) outcome = "opted_out";
  return { status, outcome, retryable: outcome === "voicemail" };
}

/** The next attempt time, or null when the campaign may not try this number again. */
export function nextAttemptAt(
  attempts: number,
  lastAttemptAt: Date,
  campaignEndsAt: Date,
  rules: Pick<AiCallSettings, "maxAttempts" | "hoursBetweenAttempts">,
): Date | null {
  if (attempts >= rules.maxAttempts) return null;
  const next = new Date(lastAttemptAt.getTime() + rules.hoursBetweenAttempts * HOUR_MS);
  return next.getTime() < campaignEndsAt.getTime() ? next : null;
}
