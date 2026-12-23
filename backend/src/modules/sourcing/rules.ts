import {
  APIFY_START_FEE_MICRO,
  effectiveCapMicroUsd,
  estimateMicroUsd,
  filterCount,
  fitPlacesPerTerm,
  maxPlacesForCap,
  runCostMicroUsd,
  websiteDomain,
  type CallMode,
  type ProspectClosedReason,
  type ProspectStatus,
  type TeamCallOutcome,
  type WebsiteRule,
} from "@leadbase/shared";
import type { Prisma } from "@leadbase/db";
import type { ApifyPlace } from "../../integrations/apify.js";
import { toE164 } from "../../lib/phone.js";
import type { HoursSettings, SourcingSettings } from "../settings/schema.js";
import { isWithinHours } from "../whatsapp/rules.js";

// Lead sourcing rules (MASTER-PLAN §3.1, §11.5; owner decision 1 Dec 2026). Pure functions,
// unit-tested without a database; the sourcing service gathers the facts and applies them.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MICRO = 1_000_000;

/** The business's own website host; shared hosts (social pages, listings) give null (5 Dec 2026). */
export { websiteDomain };

/**
 * A line's website rule as a prospect filter (owner decision, 5 Dec 2026): a prospect has its own
 * website when its domain is set. Used inside the queries of distribution, Get more, the refill
 * pool count and Rebalance, so the rule is applied by the database, not after loading.
 */
export function websiteRuleWhere(rule: WebsiteRule): Prisma.ProspectWhereInput {
  if (rule === "without") return { domain: null };
  if (rule === "with") return { domain: { not: null } };
  return {};
}

/** Prospects in any of the lines, each line with its own website rule. */
export function linesWhere(
  lines: string[],
  rules: Map<string, WebsiteRule>,
): Prisma.ProspectWhereInput {
  return {
    OR: lines.map((id) => ({
      businessLineId: id,
      ...websiteRuleWhere(rules.get(id) ?? "any"),
    })),
  };
}

/** Whether a prospect matches its line's website rule. */
export function matchesWebsiteRule(domain: string | null, rule: WebsiteRule): boolean {
  return rule === "any" || (rule === "with") === Boolean(domain);
}

/** A 6-digit Indian pincode from the place's postal code or address. */
export function pincodeOf(place: Pick<ApifyPlace, "postalCode" | "address">): string | null {
  const direct = place.postalCode?.replace(/\s/g, "");
  if (direct && /^\d{6}$/.test(direct)) return direct;
  const m = /\b(\d{3})\s?(\d{3})\b/.exec(place.address ?? "");
  return m ? `${m[1] ?? ""}${m[2] ?? ""}` : null;
}

/** Normalises the place's phone to E.164 (§7), preferring the unformatted number. */
export function placePhone(place: Pick<ApifyPlace, "phone" | "phoneUnformatted">): string | null {
  for (const raw of [place.phoneUnformatted, place.phone]) {
    const e164 = raw ? toE164(raw) : null;
    if (e164) return e164;
  }
  return null;
}

export const isClosedPlace = (p: Pick<ApifyPlace, "permanentlyClosed" | "temporarilyClosed">) =>
  p.permanentlyClosed === true || p.temporarilyClosed === true;

/** The keys a place is matched on (§11.5 step 3). */
export type DedupKeys = { placeId: string | null; e164: string | null; domain: string | null };

/** What already exists, as sets of keys, gathered before an import. */
export type KnownKeys = {
  prospectPlaceIds: Set<string>;
  prospectPhones: Set<string>;
  prospectDomains: Set<string>;
  contactPhones: Set<string>;
  contactDomains: Set<string>;
};

export type MatchedOn = "place" | "phone" | "website";

export type ImportDecision =
  | { action: "drop_closed" }
  | { action: "no_phone" }
  | { action: "website_filter" }
  | { action: "existing_contact"; matchedOn: MatchedOn }
  | { action: "duplicate"; matchedOn: MatchedOn }
  | { action: "create"; suppressed: boolean };

/**
 * What to do with one scraped place (§11.5 step 3): drop closed places; skip a place with no phone
 * (11 Dec 2026); drop a place the search's
 * website filter should have excluded (Apify's filter is not checked again otherwise, owner
 * decision 4 Dec 2026); skip a place matching an existing contact (counted as "existing
 * contact"); skip one matching a prospect of the same business line on Google place ID, phone or
 * website domain; otherwise create it, closed as "Do not contact" when its phone is suppressed.
 * `known` holds the run's line only and is updated as places are accepted, so duplicates inside
 * the same run are caught too.
 */
export function decidePlace(
  place: ApifyPlace,
  keys: DedupKeys,
  known: KnownKeys,
  suppressedPhones: Set<string>,
  searchWebsite: string = "all",
  /** The line's rule decides when it isn't "any"; only then does the search's option count (D2) */
  lineRule: WebsiteRule = "any",
): ImportDecision {
  const websiteFilter = lineRule === "any" ? searchWebsite : lineRule;
  if (isClosedPlace(place)) return { action: "drop_closed" };
  // A place with no phone can never be called, so it is not stored (owner decision, 11 Dec 2026).
  if (!keys.e164) return { action: "no_phone" };
  // Its own website is a domain: a social page or listing is no website (5 Dec 2026).
  if (websiteFilter === "without" && keys.domain) return { action: "website_filter" };
  if (websiteFilter === "with" && !keys.domain) return { action: "website_filter" };
  if (keys.e164 && known.contactPhones.has(keys.e164))
    return { action: "existing_contact", matchedOn: "phone" };
  if (keys.domain && known.contactDomains.has(keys.domain))
    return { action: "existing_contact", matchedOn: "website" };
  if (keys.placeId && known.prospectPlaceIds.has(keys.placeId))
    return { action: "duplicate", matchedOn: "place" };
  if (keys.e164 && known.prospectPhones.has(keys.e164))
    return { action: "duplicate", matchedOn: "phone" };
  if (keys.domain && known.prospectDomains.has(keys.domain))
    return { action: "duplicate", matchedOn: "website" };
  if (keys.placeId) known.prospectPlaceIds.add(keys.placeId);
  if (keys.e164) known.prospectPhones.add(keys.e164);
  if (keys.domain) known.prospectDomains.add(keys.domain);
  return { action: "create", suppressed: keys.e164 ? suppressedPhones.has(keys.e164) : false };
}

// The cost formula lives in shared code, so the modal, the card and the server agree (11 Dec 2026).
export {
  APIFY_START_FEE_MICRO,
  effectiveCapMicroUsd,
  estimateMicroUsd,
  filterCount,
  fitPlacesPerTerm,
  maxPlacesForCap,
  runCostMicroUsd,
};

/** Why a run may not start (§11.5 step 2), or null. Every run holds its full cap until charged. */
export function runBlock(
  spentMicro: number,
  settings: Pick<SourcingSettings, "monthlyBudgetUsd" | "runCapUsd">,
): "budget_reached" | "cap_exceeds_budget" | null {
  const budget = Math.round(settings.monthlyBudgetUsd * MICRO);
  if (spentMicro >= budget) return "budget_reached";
  if (spentMicro + Math.round(settings.runCapUsd * MICRO) > budget) return "cap_exceeds_budget";
  return null;
}

/** The Apify input for one run (compass/crawler-google-places). */
export function actorInput(
  s: {
    searchTerms: string[];
    categories: string[];
    website: string;
    skipClosed: boolean;
    minRating: number | null;
    maxPlaces: number;
    enrichmentRecords: number;
  },
  area: string,
  enrichmentOn: boolean,
): Record<string, unknown> {
  const stars: Record<string, string> = {
    "2": "two",
    "2.5": "twoAndHalf",
    "3": "three",
    "3.5": "threeAndHalf",
    "4": "four",
    "4.5": "fourAndHalf",
  };
  return {
    searchStringsArray: s.searchTerms,
    locationQuery: area,
    maxCrawledPlacesPerSearch: s.maxPlaces,
    language: "en",
    // Apify accepts only Google's category names in lowercase.
    categoryFilterWords: s.categories.map((c) => c.toLowerCase()),
    website:
      s.website === "with"
        ? "withWebsite"
        : s.website === "without"
          ? "withoutWebsite"
          : "allPlaces",
    skipClosedPlaces: s.skipClosed,
    placeMinimumStars: s.minRating ? (stars[String(s.minRating)] ?? "") : "",
    scrapePlaceDetailPage: false,
    scrapeContacts: false,
    maxReviews: 0,
    maxImages: 0,
    maxQuestions: 0,
    // Company-size enrichment stays 0 until the Phase 9 lawyer review turns the switch on.
    maximumLeadsEnrichmentRecords: enrichmentOn ? s.enrichmentRecords : 0,
  };
}

// ---------- Outcomes and distribution (§11.5 step 5) ----------

export type OutcomeResult = {
  status: ProspectStatus;
  closedReason: ProspectClosedReason | null;
  unansweredAttempts: number;
  /** "Interested" and "Booked" allow conversion to a lead (§11.5 step 6) */
  qualifies: boolean;
  suppress: boolean;
  task: boolean;
};

/**
 * What an outcome does to a prospect. Interested, Booked, Callback and Send info keep it as a
 * follow-up with a task, so it stays with its agent until the next step is done (owner decision,
 * 4 Dec 2026); No answer and Busy keep it for a retry (a follow-up stays a follow-up) and close it
 * as Unreachable after the set number of unanswered attempts; Not interested, Wrong number and Do
 * not contact close it for good (Do not contact also suppresses the phone).
 */
export function applyOutcome(
  outcome: TeamCallOutcome,
  unansweredSoFar: number,
  unansweredBeforeClose: number,
  current: ProspectStatus = "assigned",
): OutcomeResult {
  const base = {
    unansweredAttempts: unansweredSoFar,
    qualifies: false,
    suppress: false,
    task: false,
    closedReason: null,
  };
  switch (outcome) {
    case "interested":
    case "booked":
      return { ...base, status: "follow_up", qualifies: true, task: true };
    case "callback":
    case "send_info":
      return { ...base, status: "follow_up", task: true };
    // Declined behaves like Busy (owner decision, 5 Dec 2026).
    case "no_answer":
    case "busy":
    case "declined": {
      const n = unansweredSoFar + 1;
      if (n >= unansweredBeforeClose)
        return { ...base, unansweredAttempts: n, status: "closed", closedReason: "unreachable" };
      return {
        ...base,
        unansweredAttempts: n,
        status: current === "follow_up" ? "follow_up" : "retry",
      };
    }
    case "not_interested":
      return { ...base, status: "closed", closedReason: "not_interested" };
    case "wrong_number":
      return { ...base, status: "closed", closedReason: "wrong_number" };
    case "do_not_contact":
      return { ...base, status: "closed", closedReason: "do_not_contact", suppress: true };
  }
}

export type Agent = {
  id: string;
  teamId?: string | null;
  lines: string[];
  /** Untouched prospects the agent holds now (assigned, no outcome) */
  untouched: number;
  limit: number;
};

export type PoolProspect = {
  id: string;
  strictTeamId?: string | null;
  businessLineId: string;
  recycled: boolean;
  previousOwnerIds: string[];
};

/**
 * Tops every agent up to their daily limit with prospects from their lines (§11.5 step 5).
 * Recycled prospects go out first, never to a previous owner; new prospects then go round-robin,
 * one at a time starting after `lastAgentId`. The limit is one number per person, split evenly
 * across their lines (owner decision, 11 Dec 2026): the first pass gives each line at most
 * ceil(room ÷ lines); a second pass moves room a line could not use to the agent's other lines.
 * Pure: returns prospect id → agent id.
 */
export function planDistribution(
  agents: Agent[],
  pool: PoolProspect[],
  lastAgentId: string | null = null,
): Map<string, string> {
  const out = new Map<string, string>();
  if (!agents.length) return out;
  const sorted = [...agents].sort((a, b) => (a.id < b.id ? -1 : 1));
  const start = lastAgentId ? sorted.findIndex((a) => a.id > lastAgentId) : 0;
  const ring = [...sorted.slice(Math.max(start, 0)), ...sorted.slice(0, Math.max(start, 0))];
  const room = new Map(ring.map((a) => [a.id, Math.max(0, a.limit - a.untouched)]));
  // Per agent and line: how many more this line may take in the first pass.
  const share = new Map<string, number>();
  const key = (agentId: string, lineId: string) => `${agentId} ${lineId}`;
  for (const a of ring) {
    const each = Math.ceil((room.get(a.id) ?? 0) / Math.max(1, a.lines.length));
    for (const l of a.lines) share.set(key(a.id, l), each);
  }
  const ordered = [...pool.filter((p) => p.recycled), ...pool.filter((p) => !p.recycled)];
  let turn = 0;
  const pass = (capByLine: boolean, list: PoolProspect[]) => {
    const left: PoolProspect[] = [];
    for (const p of list) {
      let placed = false;
      for (let i = 0; i < ring.length; i++) {
        const agent = ring[(turn + i) % ring.length];
        if (!agent) continue;
        const r = room.get(agent.id) ?? 0;
        if (r <= 0 || !agent.lines.includes(p.businessLineId)) continue;
        if (p.strictTeamId && p.strictTeamId !== agent.teamId) continue;
        if (p.previousOwnerIds.includes(agent.id)) continue;
        const k = key(agent.id, p.businessLineId);
        if (capByLine && (share.get(k) ?? 0) <= 0) continue;
        out.set(p.id, agent.id);
        room.set(agent.id, r - 1);
        share.set(k, (share.get(k) ?? 0) - 1);
        turn = (turn + i + 1) % ring.length;
        placed = true;
        break;
      }
      if (!placed) left.push(p);
    }
    return left;
  };
  // Second pass: what a line's share left unused goes to the agent's other lines.
  pass(false, pass(true, ordered));
  return out;
}

/**
 * Picks up to `take` ids from each line's candidates (best first), split evenly across the lines
 * (owner decision, 11 Dec 2026): each line gives at most ceil(take ÷ lines) first, then what a
 * short line left unused comes from the other lines. Used by "Get more".
 */
export function pickAcrossLines(lists: string[][], take: number): string[] {
  if (take <= 0 || !lists.length) return [];
  const share = Math.ceil(take / lists.length);
  const out: string[] = [];
  const used = lists.map(() => 0);
  lists.forEach((list, i) => {
    const n = Math.min(share, list.length, take - out.length);
    out.push(...list.slice(0, n));
    used[i] = n;
  });
  lists.forEach((list, i) => {
    const n = Math.min(list.length - (used[i] ?? 0), take - out.length);
    if (n > 0) out.push(...list.slice(used[i], (used[i] ?? 0) + n));
  });
  return out;
}

/** How many more an agent may pull with "Get more" now (§11.5 step 5). */
export function getMoreAllowance(input: {
  untouched: number;
  pulledToday: number;
  getMoreMax: number;
}): number {
  if (input.untouched > 0) return 0;
  return Math.max(0, input.getMoreMax - input.pulledToday);
}

/** The IST calendar day, YYYY-MM-DD. */
const istDayOf = (d: Date) => new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);

/**
 * A working day (owner decision, 11 Dec 2026): one of the outbound days in Settings → Hours, and
 * not a holiday, in IST. Hand-out, recycling, attention alerts and ages use working days only.
 */
export function isWorkingDay(hours: Pick<HoursSettings, "outbound" | "holidays">, now: Date) {
  return hours.outbound.days.includes(istWeekday(now)) && !hours.holidays.includes(istDayOf(now));
}

/**
 * IST working days strictly after `from`'s day, up to and including `to`'s day. Assigned on a
 * Friday with Sunday off, Monday is 2 (Saturday, Monday).
 */
export function workingDaysBetween(
  hours: Pick<HoursSettings, "outbound" | "holidays">,
  from: Date,
  to: Date,
): number {
  const DAY = 24 * 60 * 60 * 1000;
  const start = Date.parse(`${istDayOf(from)}T12:00:00+05:30`);
  const end = Date.parse(`${istDayOf(to)}T12:00:00+05:30`);
  let n = 0;
  for (let t = start + DAY; t <= end; t += DAY) if (isWorkingDay(hours, new Date(t))) n++;
  return n;
}

/**
 * True when the prospect has had no activity for the set number of working days (§11.5 step 5,
 * working days from 11 Dec 2026).
 */
export function isStale(
  hours: Pick<HoursSettings, "outbound" | "holidays">,
  lastActivityAt: Date,
  recycleDays: number,
  now: Date,
): boolean {
  return workingDaysBetween(hours, lastActivityAt, now) >= recycleDays;
}

// ---------- Prospect calls (§3.1) ----------

/** The overlap of configured staff and outbound hours, within 09:00-21:00 IST. */
export function prospectCallingWindow(hours: HoursSettings) {
  const { staffShift, outbound } = hours;
  return {
    days: outbound.days.filter((day) => staffShift.days.includes(day)),
    start: [staffShift.start, outbound.start, "09:00"].reduce((a, b) => (a > b ? a : b)),
    end: [staffShift.end, outbound.end, "21:00"].reduce((a, b) => (a < b ? a : b)),
  };
}

export function isWithinProspectHours(hours: HoursSettings, now: Date): boolean {
  return (
    !hours.holidays.includes(istDayOf(now)) && isWithinHours(prospectCallingWindow(hours), now)
  );
}

export type ProspectCallFacts = {
  e164: string | null;
  suppressed: boolean;
  isTestNumber: boolean;
  prospectCallsOn: boolean;
  callerId140: string | null;
  withinHours: boolean;
  attemptAllowed: boolean;
  agentHasMobile: boolean;
  vobizConfigured: boolean;
};

export type ProspectCallBlockReason =
  | "invalid_number"
  | "suppressed"
  | "prospect_calls_off"
  | "no_140_caller_id"
  | "outside_prospect_hours"
  | "attempt_limit"
  | "no_agent_mobile"
  | "vobiz_not_configured"
  | "manual_prospect_calls_off";

/**
 * Why a prospect call cannot be placed, or null (§3.1 "Prospect calls"). It skips the consent
 * basis check and needs instead: the switch on, the 140 caller ID, not suppressed, the hours and
 * the attempt limit. Listed test numbers can always be called (switch and hours); suppression
 * and the attempt limit still apply to them, as for team calls.
 */
export function prospectCallBlock(f: ProspectCallFacts): ProspectCallBlockReason | null {
  if (!f.e164) return "invalid_number";
  if (f.suppressed) return "suppressed";
  if (!f.isTestNumber) {
    if (!f.prospectCallsOn) return "prospect_calls_off";
    if (!f.callerId140) return "no_140_caller_id";
    if (!f.withinHours) return "outside_prospect_hours";
  }
  if (!f.attemptAllowed) return "attempt_limit";
  if (!f.agentHasMobile) return "no_agent_mobile";
  if (!f.vobizConfigured) return "vobiz_not_configured";
  return null;
}

// ---------- Call modes, Phase 8A.1 (§11.5 step 11) ----------

/**
 * The mode an agent works in now: their own mode, else the default. Automatic needs a calling
 * provider connected on the server (keys and the webhook base URL); without one every agent is
 * in Manual.
 */
export function effectiveCallMode(
  own: CallMode | null,
  defaultMode: CallMode,
  automaticAvailable: boolean,
): CallMode {
  return automaticAvailable ? (own ?? defaultMode) : "manual";
}

/**
 * Whether the agent may save a Manual call now: always in Manual mode; in Automatic only with the
 * fallback setting on, when the last automatic call to this prospect could not be placed.
 */
export function manualAllowed(f: {
  mode: CallMode;
  manualFallback: boolean;
  automaticFailed: boolean;
}): boolean {
  return f.mode === "manual" || (f.manualFallback && f.automaticFailed);
}

export type ManualCallFacts = {
  e164: string | null;
  suppressed: boolean;
  isTestNumber: boolean;
  manualProspectCallsOn: boolean;
  withinHours: boolean;
  attemptAllowed: boolean;
};

/**
 * Why a Manual prospect call cannot be made, or null (§3.1 "Manual prospect calls"). The call goes
 * out from the agent's own number, so the 140-series and "Prospect calls" checks cannot apply;
 * suppression, the switch, the calling hours and the attempt limit do. Listed test numbers are
 * exempt from the hours only (§3.1).
 */
export function manualCallBlock(f: ManualCallFacts): ProspectCallBlockReason | null {
  if (!f.e164) return "invalid_number";
  if (f.suppressed) return "suppressed";
  if (!f.manualProspectCallsOn) return "manual_prospect_calls_off";
  if (!f.isTestNumber && !f.withinHours) return "outside_prospect_hours";
  if (!f.attemptAllowed) return "attempt_limit";
  return null;
}

/**
 * Who may set an agent's call mode (§8): admins and managers anyone, a team lead the agents in
 * their own team; nobody changes their own.
 */
export function canSetCallMode(
  actor: { id: string; teamId: string | null; scope: "all" | "team" | null },
  target: { id: string; teamId: string | null },
): boolean {
  if (actor.id === target.id || !actor.scope) return false;
  if (actor.scope === "all") return true;
  return Boolean(actor.teamId && actor.teamId === target.teamId);
}

/**
 * The status and connection of a Manual call entry: No answer, Busy and Declined are unanswered
 * attempts; any other outcome means the agent talked to someone (connected, 5 Dec 2026).
 */
export function manualCallStatus(outcome: TeamCallOutcome): {
  status: "no_answer" | "busy" | "declined" | "completed";
  connected: boolean;
} {
  if (outcome === "no_answer" || outcome === "busy" || outcome === "declined")
    return { status: outcome, connected: false };
  return { status: "completed", connected: true };
}

/**
 * Splits prospects evenly among people, fewest untouched first (owner decision, 5 Dec 2026). Daily
 * limits are ignored. Pure: returns prospect id → person id.
 */
export function planSplit(
  prospectIds: string[],
  people: { id: string; untouched: number }[],
): Map<string, string> {
  const out = new Map<string, string>();
  if (!people.length) return out;
  const load = new Map(people.map((p) => [p.id, p.untouched]));
  for (const pid of prospectIds) {
    let best = people[0]?.id ?? "";
    for (const p of people) if ((load.get(p.id) ?? 0) < (load.get(best) ?? 0)) best = p.id;
    out.set(pid, best);
    load.set(best, (load.get(best) ?? 0) + 1);
  }
  return out;
}

/** "HH:MM" in IST now, for the daily schedules. */
export function istTime(now: Date): string {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  return `${String(ist.getUTCHours()).padStart(2, "0")}:${String(ist.getUTCMinutes()).padStart(2, "0")}`;
}

/** 0 = Sunday … 6 = Saturday, in IST. */
export const istWeekday = (now: Date) => new Date(now.getTime() + IST_OFFSET_MS).getUTCDay();

/** The IST month, YYYY-MM, for the monthly Apify budget. */
export const istMonth = (now: Date) =>
  new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 7);

/**
 * The digit strings a phone search matches in E.164 (11 Dec 2026): one leading 0 is dropped, and
 * a 10-digit number also matches with 91 in front, so "098…", "98…", "+91 98…" and "91 98…" all
 * find the same prospect. Fewer than 4 digits is not a phone search.
 */
export function phoneSearch(text: string): string[] {
  const digits = text.replace(/\D/g, "").replace(/^0/, "");
  if (digits.length < 4) return [];
  return digits.length === 10 ? [digits, `91${digits}`] : [digits];
}
