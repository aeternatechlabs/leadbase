import {
  aiCallLanguages,
  aiCallOutcomes,
  addDays,
  istDate,
  istDayStart,
  istWeekday,
  nextWorkingDay,
  parseClock,
  type AiCallOutcome,
  type CallRejectionReason,
} from "@leadbase/shared";
import type { SarvamAttempt, SarvamSchedule } from "../../integrations/sarvam.js";
import { toE164 } from "../../lib/phone.js";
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
  recentlyCalled?: boolean;
  activeInAnotherCampaign?: boolean;
  /** "AI calls to real customers" (§3.1) */
  realCustomersEnabled: boolean;
  isTestNumber: boolean;
  suppressed: boolean;
  /** The contact or lead came from scraping (Apify) */
  prospect: boolean;
  programme?: boolean;
  aiProspect?: boolean;
  callerAvailable?: boolean;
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
  if (!f.e164 || !/^\+91\d{10}$/.test(f.e164) || toE164(f.e164) !== f.e164) return "invalid_number";
  if (f.duplicate || f.recentlyCalled || f.activeInAnotherCampaign) return "duplicate";
  if (f.suppressed) return "suppressed";
  if (f.programme ? !f.aiProspect : f.prospect) return "prospect";
  if (f.callerAvailable === false) return "caller_unavailable";
  if (!f.programme && !hasValidAiCallConsent(f.consents, now)) return "no_consent";
  if (!f.isTestNumber && !f.withinOutboundHours) return "outside_hours";
  if (!attemptAllowed(f.attempts, f.lastAttemptAt, now, rules)) return "attempt_limit";
  if (!f.realCustomersEnabled && !f.isTestNumber) return "real_customers_disabled";
  return null;
}

/** An ai_call consent that is not withdrawn and whose relationship basis is still valid (§3.1). */
export function hasValidAiCallConsent(consents: ConsentState[], now: Date): boolean {
  return consents.some(
    (c) => isActive(c, now) && (c.channel === "ai_call" || c.basis === "relationship"),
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

export function aiCallingHours(
  hours: HoursSettings,
  rules: Pick<AiCallSettings, "callingWindow">,
): HoursSettings {
  const window = rules.callingWindow;
  if (!window) return hours;
  return {
    ...hours,
    outbound: {
      start: window.start > hours.outbound.start ? window.start : hours.outbound.start,
      end: window.end < hours.outbound.end ? window.end : hours.outbound.end,
      days: hours.outbound.days.filter((day) => window.days.includes(day)),
    },
  };
}

/** Restrict cold calls to the pilot window within the configured outbound hours. */
export function coldCallingHours(hours: HoursSettings): HoursSettings {
  return {
    ...hours,
    outbound: {
      ...hours.outbound,
      start: hours.outbound.start > "10:00" ? hours.outbound.start : "10:00",
      end: hours.outbound.end < "18:00" ? hours.outbound.end : "18:00",
    },
  };
}

export function nextCallingSlot(at: Date, hours: HoursSettings): Date | null {
  const { days, start, end } = hours.outbound;
  if (start >= end || days.length === 0) return null;
  const date = istDate(at);
  const endToday = istDayStart(date).getTime() + parseClock(end) * 60_000;
  const day = nextWorkingDay(
    at.getTime() < endToday ? date : addDays(date, 1),
    days,
    hours.holidays,
  );
  if (!day) return null;
  const opens = istDayStart(day).getTime() + parseClock(start) * 60_000;
  return new Date(Math.max(opens, at.getTime()));
}

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Explicit dates and common spoken callback times are resolved in IST. */
export function preferredTimeAt(value: string | null, now: Date): Date | null {
  const text = value?.trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) {
    const date = new Date(/(?:Z|[+-]\d{2}:\d{2})$/i.test(text) ? text : `${text}+05:30`);
    return date > now ? date : null;
  }
  const match =
    /^(today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)(?: at)? (\d{1,2})(?::([0-5]\d))?\s*(am|pm)?(?: ist)?$/i.exec(
      text,
    );
  if (!match) return null;
  const day = match[1]?.toLowerCase();
  const time = Number(match[2]);
  const meridiem = match[4]?.toLowerCase();
  if (meridiem ? time < 1 || time > 12 : !match[3] || time > 23) return null;
  const hours = meridiem ? (time % 12) + (meridiem === "pm" ? 12 : 0) : time;
  const weekday = dayNames.findIndex((entry) => entry.toLowerCase() === day);
  let offset = day === "today" ? 0 : day === "tomorrow" ? 1 : (weekday - istWeekday(now) + 7) % 7;
  const minutes = hours * 60 + Number(match[3] ?? 0);
  const at = () =>
    new Date(istDayStart(addDays(istDate(now), offset)).getTime() + minutes * 60_000);
  if (at() <= now && weekday >= 0) offset += 7;
  return at() > now ? at() : null;
}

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
  return Object.hasOwn(aiCallLanguages, language)
    ? aiCallLanguages[language as keyof typeof aiCallLanguages]
    : "English";
}

/** A CRM language key from a Sarvam language name, when it is one we know. */
export function crmLanguage(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const hit = Object.entries(aiCallLanguages).find(([code, label]) =>
    [code, label.toLowerCase()].includes(name.trim().toLowerCase()),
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
  return (
    /\b(stop calling|don'?t call|do not call|never call|no more calls|stop these calls|remove my number|unsubscribe)\b/.test(
      said,
    ) || said.split("\n").some((turn) => /^(?:please\s+)?stop[.! ]*$/.test(turn.trim()))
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
  const raw = outputVar(a, "outcome")?.toLowerCase().replace(/\s+/g, "_") ?? null;
  let outcome: AiCallOutcome | null =
    raw && (aiCallOutcomes as readonly string[]).includes(raw) ? (raw as AiCallOutcome) : null;
  const turns = (a.interaction_transcript ?? []).map((t) => ({ role: t.role, text: t.en_text }));
  if (outcome !== "opted_out" && askedToStop(turns)) outcome = "opted_out";
  if (outcome === "opted_out") return { status, outcome, retryable: false };
  if (outcome === "voicemail") return { status: "voicemail", outcome, retryable: true };
  if (status !== "connected") return { status, outcome: null, retryable: true };
  return { status, outcome, retryable: false };
}

const normalizeSpeech = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();

function confirmedColdOutcome(outcome: AiCallOutcome, said: string, prompt: string): boolean {
  const negative = /\b(no|not|never|don t|do not|can t|cannot|won t|but)\b/.test(said);
  const agrees = !negative && /^(yes|yeah|sure|okay|ok|please do|that works)( |$)/.test(said);
  switch (outcome) {
    case "callback":
      return (
        !negative &&
        (/\b(call (me|us) (back|later|tomorrow)|call back (at|after|on|tomorrow|later)|please call (me|us)|can you call (me|us))\b/.test(
          said,
        ) ||
          (agrees &&
            /\b(would you like (me|us|our team|someone) to call (you )?back|may (i|we|our team) call (you )?back|can (i|we|our team) call (you )?back|shall (i|we) call (you )?back)\b/.test(
              prompt,
            )))
      );
    case "booked":
      return (
        agrees &&
        /\b(book|schedule|confirm)\b.*\b(meeting|demo|walkthrough|appointment|consultation)\b/.test(
          prompt,
        )
      );
    case "interested":
      return (
        !negative &&
        (/\b(i m interested|i am interested|we re interested|we are interested|tell me more|send (me|us) (more |the )?(details|information|pricing)|i d like to know more)\b/.test(
          said,
        ) ||
          (agrees &&
            /\b(would you like (us|our team) to (send|share)|would you like (more information|a demo|a walkthrough))\b/.test(
              prompt,
            )))
      );
    case "wrong_number":
      return /\b(wrong number|wrong business|wrong person)\b/.test(said);
    case "not_interested":
      return /\b(not interested|no thanks|no thank you|don t need|do not need)\b/.test(said);
    default:
      return false;
  }
}

/** Require the extracted evidence to match a customer turn before acting on a cold outcome. */
export function mapColdAttempt(a: SarvamAttempt) {
  const result = mapAttempt(a);
  const turns = a.interaction_transcript ?? [];
  const outcome = result.outcome;
  if (result.status !== "connected" || outcome === "opted_out")
    return { ...result, evidence: null };
  const evidence = normalizeSpeech(outputVar(a, "customer_evidence") ?? "");
  if (outcome && evidence) {
    const confirmed = turns.find((turn, index) => {
      if (turn.role !== "user" || normalizeSpeech(turn.en_text) !== evidence) return false;
      const prior = turns[index - 1];
      const prompt =
        prior && ["agent", "assistant"].includes(prior.role) ? normalizeSpeech(prior.en_text) : "";
      return confirmedColdOutcome(outcome, evidence, prompt);
    });
    if (confirmed) return { ...result, evidence: confirmed.en_text.trim() };
  }
  return { ...result, outcome: "incomplete" as const, evidence: null };
}

/** The next attempt time, or null when the campaign may not try this number again. */
export function nextAttemptAt(
  attempts: number,
  lastAttemptAt: Date,
  campaignEndsAt: Date,
  rules: Pick<AiCallSettings, "maxAttempts" | "hoursBetweenAttempts">,
  hours?: HoursSettings,
): Date | null {
  if (attempts >= rules.maxAttempts) return null;
  const earliest = new Date(lastAttemptAt.getTime() + rules.hoursBetweenAttempts * HOUR_MS);
  const next = hours ? nextCallingSlot(earliest, hours) : earliest;
  return next && next.getTime() < campaignEndsAt.getTime() ? next : null;
}
