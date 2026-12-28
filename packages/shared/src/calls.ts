import { z } from "zod";
import { addDays, istDate, istMinutes, istWeekday, nextWorkingDay, parseClock } from "./unified.js";

// Team dialer and call recording constants shared by the API and the CRM (MASTER-PLAN §3.1,
// §3.4, §11.4, §12).

/** A call type's recording rule (§11.4 step 3). */
export const recordingRules = ["always", "never", "agent"] as const;
export type RecordingRule = (typeof recordingRules)[number];
export const recordingRuleSchema = z.enum(recordingRules);
export const recordingRuleLabels: Record<RecordingRule, string> = {
  always: "Always",
  never: "Never",
  agent: "Agent decides",
};

/** Outcomes an agent must choose before the next call (§11.4 step 7). */
export const teamCallOutcomes = [
  "interested",
  "not_interested",
  "callback",
  "send_info",
  "booked",
  "no_answer",
  "busy",
  /** The person rejected the call (owner decision, 5 Dec 2026): treated like Busy */
  "declined",
  "wrong_number",
  "do_not_contact",
] as const;
export type TeamCallOutcome = (typeof teamCallOutcomes)[number];
/** Outcomes that mean nobody talked: a retry, counted toward the unanswered-attempt limit. */
export const unansweredOutcomes: readonly TeamCallOutcome[] = ["no_answer", "busy", "declined"];
export const isUnansweredOutcome = (o: string | null | undefined) =>
  (unansweredOutcomes as readonly string[]).includes(o ?? "");
/** Call statuses counted as unanswered attempts by the attempt limit. */
export const unansweredCallStatuses = ["no_answer", "busy", "declined"] as const;
export const teamCallOutcomeSchema = z.enum(teamCallOutcomes);
export const teamCallOutcomeLabels: Record<TeamCallOutcome, string> = {
  interested: "Interested",
  not_interested: "Not interested",
  callback: "Callback",
  send_info: "Send info",
  booked: "Booked",
  no_answer: "No answer",
  busy: "Busy",
  declined: "Declined",
  wrong_number: "Wrong number",
  do_not_contact: "Do not contact",
};
/** "Send info" is for prospects only (owner decision, 4 Dec 2026); leads keep the other outcomes. */
export const leadCallOutcomes = teamCallOutcomes.filter((o) => o !== "send_info");

/** The next step an agent sets with "Interested" (owner decision, 4 Dec 2026). */
export const prospectNextSteps = ["callback", "send_info", "meeting"] as const;
export type ProspectNextStep = (typeof prospectNextSteps)[number];
export const prospectNextStepSchema = z.enum(prospectNextSteps);
export const prospectNextStepLabels: Record<ProspectNextStep, string> = {
  callback: "Call back",
  send_info: "Send info",
  meeting: "Meeting",
};

/**
 * How the prospect asked to get information. The agent sends it from their own WhatsApp or email
 * and marks the task done; Leadbase sends nothing to prospects (§3.1, §3.2).
 */
export const infoChannels = ["whatsapp", "email"] as const;
export type InfoChannel = (typeof infoChannels)[number];
export const infoChannelSchema = z.enum(infoChannels);
export const infoChannelLabels: Record<InfoChannel, string> = {
  whatsapp: "WhatsApp",
  email: "Email",
};

/** How long after tapping Call the outcome can still be saved, so a late save is never lost. */
export const MANUAL_SAVE_WINDOW_MS = 2 * 60 * 60 * 1000;
/** A call without a hangup event is considered stale after this period. */
export const STALE_CALL_MS = 2 * 60 * 60 * 1000;
/** Published Vobiz India 140-series service window (https://www.vobiz.ai/coverage/in/). */
export const VOBIZ_140_HOURS = { start: "09:00", end: "21:00" } as const;

/**
 * What a call is for (OUTREACH-BLUEPRINT §2.2). Service calls always use the ordinary number;
 * promotional calls use the 140-series number, or the ordinary one when an admin allows it.
 */
export const callPurposes = ["service", "promotional"] as const;
export type CallPurpose = (typeof callPurposes)[number];
export const callPurposeLabels: Record<CallPurpose, string> = {
  service: "Service",
  promotional: "Promotional",
};

/** Why a team call cannot be placed (§11.4 step 2), shown to the agent before they click Call. */
export const teamCallBlocks = [
  "invalid_number",
  "suppressed",
  "cold_lead",
  "no_basis",
  "no_promotional_consent",
  "outside_hours",
  "attempt_limit",
  "real_customers_disabled",
  "no_agent_mobile",
  "vobiz_not_configured",
  // Phase 8A: prospect calls (§3.1 "Prospect calls")
  "prospect_calls_off",
  "no_140_caller_id",
  "outside_prospect_hours",
  "outside_provider_hours",
  // OUTREACH-BLUEPRINT §2.3: protecting ordinary numbers
  "promotional_cap_reached",
  "promotional_paused",
  // Phase 8A.1: call modes (§11.5 step 11)
  "manual_prospect_calls_off",
  "automatic_unavailable",
  // 5 Dec 2026: one connected call per phone per IST day across lines (§3.1)
  "called_today",
] as const;
export type TeamCallBlock = (typeof teamCallBlocks)[number];
export const teamCallBlockLabels: Record<TeamCallBlock, string> = {
  invalid_number: "The phone number is not valid.",
  suppressed: "This number has asked us to stop. It cannot be called.",
  cold_lead:
    "Cold lead (scraped or purchased list). Calls stay blocked: they need a 140-series number and DND scrubbing or explicit consent, and Aeterna has no 140-series number yet.",
  no_basis:
    "No valid relationship basis: the contact has not chosen a phone call on an enquiry (or it has expired) and is not an existing client.",
  no_promotional_consent:
    "Promotional calls need active, recorded consent for phone promotions. Record the customer's written or digital consent before calling.",
  outside_hours: "Outside the outbound calling hours set in Settings → Hours.",
  attempt_limit: "The attempt limit for this number is reached. Try again later.",
  real_customers_disabled:
    "Team calls to real customers are off in Settings → Compliance. Only listed test numbers can be called.",
  no_agent_mobile:
    "Your mobile number is not set. An admin adds it in Settings → Calls and dialer.",
  vobiz_not_configured: "The selected automatic calling provider is not ready on this server.",
  prospect_calls_off:
    "Prospect calls are off. An admin turns them on in Settings → Compliance once the 140-series number is live.",
  no_140_caller_id:
    "No 140-series number. An admin can allow the ordinary number in Settings → Compliance.",
  promotional_cap_reached:
    "This number has made its promotional calls for today. Promotional calls start again tomorrow; service calls continue.",
  promotional_paused:
    "Promotional calls on this number are paused until tomorrow because fewer than 5% connected today. Service calls continue.",
  outside_prospect_hours: "Outside the calling hours for prospects set in Settings → Hours.",
  outside_provider_hours: `Vobiz 140-series calls are available only from ${VOBIZ_140_HOURS.start}–${VOBIZ_140_HOURS.end} IST. Your configured calling hours still apply.`,
  manual_prospect_calls_off:
    "Manual prospect calls are off. An admin turns them on in Settings → Compliance.",
  automatic_unavailable: "Automatic calling isn't set up on this server.",
  // The API replaces this with "Called today for <line> by <name>".
  called_today: "This number was already called today for another business line.",
};

type CallingWindow = { days: number[]; start: string; end: string };
type CallingHours = { outbound: CallingWindow; staffShift: CallingWindow; holidays: string[] };

export function isWithinVobiz140Hours(now: Date): boolean {
  const minutes = istMinutes(now);
  return minutes >= parseClock(VOBIZ_140_HOURS.start) && minutes < parseClock(VOBIZ_140_HOURS.end);
}

/** Prospect calls use the overlap of the saved outbound hours and staff shift. */
export function prospectCallingWindow(hours: {
  outbound: CallingWindow;
  staffShift: CallingWindow;
}): CallingWindow {
  const { staffShift, outbound } = hours;
  return {
    days: outbound.days.filter((day) => staffShift.days.includes(day)),
    start: staffShift.start > outbound.start ? staffShift.start : outbound.start,
    end: staffShift.end < outbound.end ? staffShift.end : outbound.end,
  };
}

/** The window used by an agent for callback suggestions and warnings. */
export function callbackCallingWindow(
  hours: CallingHours,
  prospect: boolean,
  vobiz140 = false,
): CallingWindow {
  const window = prospect ? prospectCallingWindow(hours) : hours.outbound;
  if (!vobiz140) return window;
  return {
    days: window.days,
    start: window.start > VOBIZ_140_HOURS.start ? window.start : VOBIZ_140_HOURS.start,
    end: window.end < VOBIZ_140_HOURS.end ? window.end : VOBIZ_140_HOURS.end,
  };
}

export function isWithinCallingWindow(
  window: CallingWindow,
  holidays: string[],
  now: Date,
): boolean {
  const minutes = istMinutes(now);
  return (
    window.days.includes(istWeekday(now)) &&
    !holidays.includes(istDate(now)) &&
    minutes >= parseClock(window.start) &&
    minutes < parseClock(window.end)
  );
}

/** Suggest only actual future times when calling is allowed, moving holidays and days off forward. */
export function callbackPresets(now: Date, window: CallingWindow, holidays: string[]) {
  if (!window.days.length || window.start >= window.end) return [];
  const today = istDate(now);
  const atOpening = (day: string) => new Date(`${day}T${window.start}:00+05:30`);
  const later = new Date(Math.max(now.getTime() + 2 * 60 * 60 * 1000, atOpening(today).getTime()));
  const result: { key: string; label: string; at: Date }[] = [];
  if (istDate(later) === today && isWithinCallingWindow(window, holidays, later))
    result.push({ key: "today", label: "Later today", at: later });
  const options = [
    { key: "tomorrow", days: 1, label: "Tomorrow" },
    { key: "3days", days: 3, label: "In 3 days" },
    { key: "week", days: 7, label: "Next week" },
    { key: "month", days: 30, label: "In 30 days" },
  ];
  const dateLabel = new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  });
  for (const option of options) {
    const requested = addDays(today, option.days);
    const day = nextWorkingDay(requested, window.days, holidays);
    if (!day) continue;
    const at = atOpening(day);
    if (result.some((p) => p.at.getTime() === at.getTime())) continue;
    const label = day === requested ? option.label : dateLabel.format(new Date(`${day}T00:00:00Z`));
    result.push({ key: option.key, label: `${label} ${window.start}`, at });
  }
  return result;
}

const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** "Monday–Saturday" for a run of days, else the days listed. 0 is Sunday. */
function daysText(days: number[]): string {
  const d = [...new Set(days)].sort((a, b) => a - b);
  if (d.length === 7) return "every day";
  const run = d.every((x, i) => i === 0 || x === (d[i - 1] ?? 0) + 1);
  if (run && d.length > 2) return `${dayNames[d[0] ?? 0]}–${dayNames[d.at(-1) ?? 0]}`;
  return d.map((x) => dayNames[x]).join(", ");
}

/**
 * The hours block with the hours actually saved in Settings → Hours, so the message never shows
 * defaults that were changed.
 */
export function outsideHoursReason(
  block: "outside_hours" | "outside_prospect_hours",
  outbound: { days: number[]; start: string; end: string },
): string {
  if (block === "outside_hours")
    return `Outside the outbound calling hours (${daysText(outbound.days)} ${outbound.start}–${outbound.end} IST).`;
  return `Outside the calling hours for prospects (${daysText(outbound.days)} ${outbound.start}–${outbound.end} IST). An admin sets the hours in Settings → Hours.`;
}

/** The reason shown for "called_today", with the line and the person who called. */
export const calledTodayReason = (line: string, name: string) =>
  `Called today for ${line} by ${name}`;

/**
 * How an agent calls prospects (Phase 8A.1, owner decision 2 Dec 2026, §11.5 step 11). Manual:
 * the agent calls from their own phone and saves the outcome. Automatic: the Phase 5 dialer.
 */
export const callModes = ["manual", "automatic"] as const;
export type CallMode = (typeof callModes)[number];
export const callModeSchema = z.enum(callModes);
export const callModeLabels: Record<CallMode, string> = {
  manual: "Manual",
  automatic: "Automatic",
};

/** The label of a call entry saved in Manual mode (§11.5 step 11). */
export const MANUAL_CALL_LABEL = "Manual, not recorded";

/** Where a team call is in its life, for the live call panel (§11.4 steps 4–6). */
export const teamCallStatuses = [
  "dialing_agent",
  "dialing_customer",
  "connected",
  "completed",
  "agent_no_answer",
  "no_answer",
  "busy",
  /** The person rejected the call (5 Dec 2026); Vobiz results map to it after the Plivo switch */
  "declined",
  "failed",
  "ringing_agents",
  "missed",
  /** The operator refused the call for DND (Phase 8A, §11.5) */
  "dnd_blocked",
  /** A Manual call the agent tapped Call for and has not saved yet (owner decision, 4 Dec 2026) */
  "manual_pending",
] as const;
export type TeamCallStatus = (typeof teamCallStatuses)[number];
export const teamCallStatusLabels: Record<TeamCallStatus, string> = {
  dialing_agent: "Ringing your phone",
  dialing_customer: "Ringing the customer",
  connected: "Connected",
  completed: "Ended",
  agent_no_answer: "You did not answer",
  no_answer: "No answer",
  busy: "Busy",
  declined: "Declined",
  failed: "Did not connect",
  ringing_agents: "Ringing agents",
  missed: "Missed",
  dnd_blocked: "DND blocked",
  manual_pending: "Outcome not saved yet",
};

/** Statuses that mean the call is still live. */
export const liveTeamCallStatuses: readonly TeamCallStatus[] = [
  "dialing_agent",
  "dialing_customer",
  "connected",
  "ringing_agents",
];

/** Recording notice languages (§3.4, §13): set per language in Settings. */
export const noticeLanguages = ["en", "hi", "kn"] as const;
export type NoticeLanguage = (typeof noticeLanguages)[number];

/** Built-in views of the Calls and recordings list (§12). */
export const callViews = [
  "mine_today",
  "unreviewed_lead_calls",
  "failed_ai",
  "over_5_min",
  "promotional_ordinary",
] as const;
export type CallView = (typeof callViews)[number];
export const callViewLabels: Record<CallView, string> = {
  mine_today: "My calls today",
  unreviewed_lead_calls: "Unreviewed lead calls",
  failed_ai: "Failed AI calls",
  over_5_min: "Calls over 5 minutes",
  promotional_ordinary: "Promotional calls from ordinary numbers",
};
