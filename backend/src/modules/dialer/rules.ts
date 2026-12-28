import type { CallPurpose, RecordingRule, TeamCallBlock } from "@leadbase/shared";
import { isActive, type ConsentState } from "../consent/rules.js";
import type { DialerSettings } from "../settings/schema.js";

// Team dialer rules from MASTER-PLAN §3.1, §3.4 and §11.4. Pure functions, unit-tested without a
// database; the dialer service gathers the facts and applies the results.

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export type RecordingPlan = {
  /** Whether the first segment starts when the customer answers */
  startOn: boolean;
  /** Whether the agent may Record/Stop during the call */
  control: boolean;
  /** Why, for the live panel and the audit row */
  reason:
    | "do_not_record"
    | "record_all"
    | "always"
    | "never"
    | "agent_on"
    | "agent_off"
    | "call_on"
    | "call_off";
};

/**
 * The recording decision, in order (§11.4 step 3): a contact marked "Do not record" is never
 * recorded and overrides every other rule (§3.4); then "Record all calls"; then the call type's
 * rule. Record/Stop is offered only on "Agent decides" types (step 5); the caller still needs
 * recordings.control to use it.
 */
export function recordingPlan(input: {
  doNotRecord: boolean;
  recordAll: boolean;
  rule: RecordingRule;
  defaultOn: boolean;
  preference?: "default" | "record" | "skip";
}): RecordingPlan {
  if (input.doNotRecord) return { startOn: false, control: false, reason: "do_not_record" };
  if (input.recordAll) return { startOn: true, control: false, reason: "record_all" };
  if (input.preference === "record") return { startOn: true, control: true, reason: "call_on" };
  if (input.preference === "skip") return { startOn: false, control: false, reason: "call_off" };
  if (input.rule === "always") return { startOn: true, control: false, reason: "always" };
  if (input.rule === "never") return { startOn: false, control: false, reason: "never" };
  return input.defaultOn
    ? { startOn: true, control: true, reason: "agent_on" }
    : { startOn: false, control: true, reason: "agent_off" };
}

/**
 * The number series for a call (§3.1). Enquiry follow-ups and existing clients use the ordinary
 * DID. A cold lead (scraped or purchased) would need the 140 series, and a 140 number alone is
 * not enough: promotional calls also need DND scrubbing or explicit consent, which Leadbase does
 * not do. So cold leads stay blocked whether or not a 140 number exists.
 */
export function numberSeries(input: {
  coldLead: boolean;
}): { series: "ordinary"; block: null } | { series: "140"; block: "cold_lead" } {
  return input.coldLead
    ? { series: "140", block: "cold_lead" }
    : { series: "ordinary", block: null };
}

/**
 * A valid relationship basis for a team call (§3.1, §10): an existing client (§2(bb)(i)); a
 * "Phone call" consent whose basis has not expired (enquiry 7 days, application 3 months); or the
 * customer called our number within the enquiry period, which allows a call back (§10 sources).
 */
export function hasCallBasis(
  input: {
    existingClient: boolean;
    consents: ConsentState[];
    lastInboundCallAt: Date | null;
    enquiryDays: number;
  },
  now: Date,
): boolean {
  if (input.existingClient) return true;
  if (
    input.consents.some((c) => c.channel === "call" && c.purpose === "enquiry" && isActive(c, now))
  )
    return true;
  return (
    input.lastInboundCallAt !== null &&
    now.getTime() - input.lastInboundCallAt.getTime() < input.enquiryDays * DAY_MS
  );
}

/**
 * No more than `maxAttempts` unanswered calls to one number in any `hoursBetweenAttempts` window
 * (§3.1, §13 Dialer). Answered calls never count, so a follow-up after a conversation is allowed.
 */
export function teamAttemptAllowed(
  unansweredAt: Date[],
  now: Date,
  rules: Pick<DialerSettings, "maxAttempts" | "hoursBetweenAttempts">,
): boolean {
  const since = now.getTime() - rules.hoursBetweenAttempts * HOUR_MS;
  return unansweredAt.filter((d) => d.getTime() > since).length < rules.maxAttempts;
}

export type CallerChoice =
  | { callerId: string; series: "ordinary" | "140"; block: null }
  | {
      callerId: null;
      series: "ordinary" | "140";
      block:
        | "no_140_caller_id"
        | "vobiz_not_configured"
        | "promotional_cap_reached"
        | "promotional_paused";
    };

/**
 * The number a call uses (OUTREACH-BLUEPRINT §2.2). Service calls always use the ordinary number.
 * Promotional calls use the 140 number when one is set, otherwise the ordinary number when it is
 * allowed ("Use ordinary number until 140 is ready", or a listed test number), otherwise none.
 */
export function chooseCallerNumber(input: {
  purpose: CallPurpose;
  ordinary: string | null;
  number140: string | null;
  ordinaryAllowed: boolean;
}): CallerChoice {
  const ordinary = (): CallerChoice =>
    input.ordinary
      ? { callerId: input.ordinary, series: "ordinary", block: null }
      : { callerId: null, series: "ordinary", block: "vobiz_not_configured" };
  if (input.purpose === "service") return ordinary();
  if (input.number140) return { callerId: input.number140, series: "140", block: null };
  if (input.ordinaryAllowed) return ordinary();
  return { callerId: null, series: "140", block: "no_140_caller_id" };
}

/** Auto-pause (§2.3): at least this many promotional attempts today... */
export const AUTO_PAUSE_MIN_ATTEMPTS = 30;
/** ...and fewer than this share connected. */
export const AUTO_PAUSE_MIN_CONNECTED = 0.05;

/**
 * Whether an ordinary number may make another promotional call today (§2.3): it stops at its
 * daily cap, and pauses until the next day after 30 attempts with fewer than 5% connected.
 */
export function promotionalNumberBlock(today: {
  attempts: number;
  connected: number;
  cap: number;
}): "promotional_cap_reached" | "promotional_paused" | null {
  if (
    today.attempts >= AUTO_PAUSE_MIN_ATTEMPTS &&
    today.connected < today.attempts * AUTO_PAUSE_MIN_CONNECTED
  )
    return "promotional_paused";
  if (today.attempts >= today.cap) return "promotional_cap_reached";
  return null;
}

/** Everything a team call is checked against before Vobiz dials (§11.4 step 2). */
export type CallFacts = {
  e164: string | null;
  suppressed: boolean;
  coldLead: boolean;
  hasBasis: boolean;
  promotionalCall?: boolean;
  promotionalConsent?: boolean;
  isTestNumber: boolean;
  /** "Team calls to real customers" (§3.1) */
  realCustomersEnabled: boolean;
  withinOutboundHours: boolean;
  attemptAllowed: boolean;
  agentHasMobile: boolean;
  vobizConfigured: boolean;
};

/**
 * Why a team call cannot be placed, or null. Listed test numbers (the team's own phones) are
 * exempt from the outbound hours (owner decision, 29 Nov 2026, §3.1); every other check still
 * applies to them. Real customers stay limited to the outbound hours.
 */
export function callBlock(f: CallFacts): TeamCallBlock | null {
  if (!f.e164) return "invalid_number";
  if (f.suppressed) return "suppressed";
  const series = numberSeries({ coldLead: f.coldLead });
  if (series.block) return series.block;
  if (f.promotionalCall && !f.promotionalConsent) return "no_promotional_consent";
  if (!f.hasBasis) return "no_basis";
  if (!f.realCustomersEnabled && !f.isTestNumber) return "real_customers_disabled";
  if (!f.isTestNumber && !f.withinOutboundHours) return "outside_hours";
  if (!f.attemptAllowed) return "attempt_limit";
  if (!f.agentHasMobile) return "no_agent_mobile";
  if (!f.vobizConfigured) return "vobiz_not_configured";
  return null;
}

/** The notice language for a contact: the three the notice is written in, else English (§3.4). */
export function noticeLanguage(language: string | null | undefined): "en" | "hi" | "kn" {
  return language === "hi" || language === "kn" ? language : "en";
}

/** Escapes text for VobizXML; unescaped & or < make Vobiz drop the call. */
export function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Maps Vobiz's final Dial result to a call status (§11.4 step 6). */
export function dialStatus(
  dialStatus: string | undefined,
): "completed" | "no_answer" | "busy" | "failed" {
  switch ((dialStatus ?? "").toLowerCase()) {
    case "completed":
      return "completed";
    case "busy":
      return "busy";
    case "no-answer":
    case "timeout":
    case "cancel":
      return "no_answer";
    default:
      return "failed";
  }
}
