import { z } from "zod";

// Unified lead generation policy (docs/LEADBASE-UNIFIED-WORKFLOW.md §§4–8).
// Pure functions only: the API, the worker and the frontend must compute the same numbers.

export const POLICY_VERSION = "unified-2026-12-20";

// ---------- IST clock (§5.1) ----------

/** India Standard Time is UTC+05:30 all year; no daylight saving. */
export const IST_OFFSET_MINUTES = 330;

/** Normal lead generation shift: 09:00 inclusive to 17:00 exclusive, IST. */
export const WORK_SHIFT = { start: "09:00", end: "17:00" } as const;

/** Minutes since IST midnight for a Date. */
export function istMinutes(now: Date): number {
  const shifted = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** YYYY-MM-DD of the IST calendar date. */
export function istDate(now: Date): string {
  const shifted = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);
  return shifted.toISOString().slice(0, 10);
}

/** 0 = Sunday ... 6 = Saturday of the IST calendar date. */
export function istWeekday(now: Date): number {
  const shifted = new Date(now.getTime() + IST_OFFSET_MINUTES * 60_000);
  return shifted.getUTCDay();
}

/** Start of an IST calendar day. */
export function istDayStart(day: string): Date {
  return new Date(`${day}T00:00:00+05:30`);
}

/** Start of the next IST calendar day (exclusive end of this day). */
export function istNextDayStart(day: string): Date {
  return new Date(new Date(`${day}T00:00:00+05:30`).getTime() + 86_400_000);
}

/** Parse "HH:MM" to minutes since midnight. */
export function parseClock(value: string): number {
  const [h = 0, m = 0] = value.split(":").map(Number);
  return h * 60 + m;
}

/** Add whole days to a YYYY-MM-DD string. */
export function addDays(day: string, days: number): string {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

export type TimeWindow = { start: number; end: number };

/**
 * Effective calling window = intersection of the staff shift, the workspace outbound window and
 * any stricter provider window. An empty intersection means no calling at all.
 */
export function effectiveCallWindow(
  outbound: { start: string; end: string },
  provider?: { start: string; end: string } | null,
  shift: { start: string; end: string } = WORK_SHIFT,
): TimeWindow | null {
  let start = Math.max(parseClock(shift.start), parseClock(outbound.start));
  let end = Math.min(parseClock(shift.end), parseClock(outbound.end));
  if (provider) {
    start = Math.max(start, parseClock(provider.start));
    end = Math.min(end, parseClock(provider.end));
  }
  return start < end ? { start, end } : null;
}

/** Working days for lead generation: workspace outbound days, minus holidays. */
export function isWorkingDay(
  day: string,
  outboundDays: readonly number[],
  holidays: readonly string[] = [],
): boolean {
  if (holidays.includes(day)) return false;
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return outboundDays.includes(weekday);
}

/**
 * True when `now` is inside the normal work window: 09:00 inclusive to 17:00 exclusive IST on a
 * configured working day, respecting any stricter effective calling window.
 */
export function isWithinWorkShift(
  now: Date,
  config: {
    outboundDays: readonly number[];
    outboundStart: string;
    outboundEnd: string;
    holidays?: readonly string[];
    providerStart?: string;
    providerEnd?: string;
  },
): boolean {
  const day = istDate(now);
  if (!isWorkingDay(day, config.outboundDays, config.holidays)) return false;
  const win = effectiveCallWindow(
    { start: config.outboundStart, end: config.outboundEnd },
    config.providerStart && config.providerEnd
      ? { start: config.providerStart, end: config.providerEnd }
      : null,
  );
  if (!win) return false;
  const minutes = istMinutes(now);
  return minutes >= win.start && minutes < win.end;
}

/** Next working day at or after `day` (inclusive). */
export function nextWorkingDay(
  day: string,
  outboundDays: readonly number[],
  holidays: readonly string[] = [],
): string | null {
  let cur = day;
  for (let i = 0; i < 366; i++) {
    if (isWorkingDay(cur, outboundDays, holidays)) return cur;
    cur = addDays(cur, 1);
  }
  return null;
}

// ---------- Six mutually exclusive buckets (§4.1) ----------

export const inventoryBuckets = [
  "unassigned",
  "awaiting_first_action",
  "retry",
  "follow_up",
  "converted",
  "closed",
] as const;
export type InventoryBucket = (typeof inventoryBuckets)[number];
export const inventoryBucketLabels: Record<InventoryBucket, string> = {
  unassigned: "Unassigned",
  awaiting_first_action: "Awaiting first action",
  retry: "Retry",
  follow_up: "Follow-up",
  converted: "Converted",
  closed: "Closed",
};

/** Restricted records stay outside ordinary inventory. */
export const restrictedStatuses = ["review", "discarded"] as const;

export type ClassifyInput = {
  status: string;
  ownerId: string | null;
  assignedAt: Date | null;
  /** Number of open commitments (tasks) linked to the prospect. */
  openTasks?: number;
  /** A qualifying human action was saved during the current ownership period. */
  qualifyingActionInPeriod?: boolean;
  convertedLeadId?: string | null;
};

/**
 * Classify one prospect into exactly one of the six buckets. Returns null for restricted
 * history (review / discarded) and throws on inconsistent ownership so the caller can surface
 * a manager repair exception instead of double counting.
 */
export function classifyProspect(p: ClassifyInput): InventoryBucket | null {
  if ((restrictedStatuses as readonly string[]).includes(p.status)) return null;
  if (p.status === "closed") return "closed";
  if (p.status === "converted") return "converted";
  const owned = Boolean(p.ownerId && p.assignedAt);
  if (p.status === "pool") {
    if (p.ownerId || p.assignedAt) throw new Error("inconsistent_ownership");
    return "unassigned";
  }
  if (p.status === "assigned" && !owned) {
    if (p.ownerId || p.assignedAt) throw new Error("inconsistent_ownership");
    return "unassigned";
  }
  if (!owned) throw new Error("inconsistent_ownership");
  if ((p.openTasks ?? 0) > 0) return "follow_up";
  if (p.status === "retry") return "retry";
  // A follow-up without an open commitment is a missing-task repair item, never hidden.
  if (p.status === "follow_up") throw new Error("inconsistent_ownership");
  // Status still says "assigned" after a qualifying action: surface as repair, not first action.
  if (p.qualifyingActionInPeriod) throw new Error("inconsistent_ownership");
  return "awaiting_first_action";
}

export type InventoryCounts = Record<InventoryBucket, number> & {
  restricted: number;
  total: number;
};

/** Count the six buckets. Any record in a bucket adds to `total` exactly once. */
export function countInventory(rows: ClassifyInput[]): InventoryCounts & { repair: number } {
  const counts = {
    unassigned: 0,
    awaiting_first_action: 0,
    retry: 0,
    follow_up: 0,
    converted: 0,
    closed: 0,
    restricted: 0,
    repair: 0,
    total: 0,
  };
  for (const row of rows) {
    let bucket: InventoryBucket | null;
    try {
      bucket = classifyProspect(row);
    } catch {
      counts.repair++;
      continue;
    }
    if (bucket === null) counts.restricted++;
    else counts[bucket]++;
    counts.total++;
  }
  return counts;
}

/** Active owned = awaiting first action + retry + follow-up. */
export function activeOwned(
  c: Pick<InventoryCounts, "awaiting_first_action" | "retry" | "follow_up">,
) {
  return c.awaiting_first_action + c.retry + c.follow_up;
}

// ---------- Daily limits and line allocation (§5.2) ----------

export type SplitMode = "automatic" | "equal" | "custom";

export type LineAllocationInput = {
  lineId: string;
  /** Team daily workload target for the line; null when unset. Shared across its campaigns. */
  target: number | null;
  /** Tie-break: higher priority first, then stable ID. */
  priority?: number;
  /** Fixed slots on this line (custom split), or slots fixed by the manager. */
  fixed?: number;
};

export type LineAllocationResult = {
  lineId: string;
  target: number;
  due: number;
  fixed: number;
  fresh: number;
  /** Planned work on the line today: due + fresh (+ fixed used). */
  planned: number;
  /** Unmet target after today's due and fresh slots. */
  shortfall: number;
};

export function defaultLimit(
  role: "agent" | "team_lead",
  settings: { dailyLimit: number; teamLeadDailyLimit: number },
) {
  return role === "team_lead" ? settings.teamLeadDailyLimit : settings.dailyLimit;
}

/** Effective daily limit for one employee: personal override, else role default. */
export function effectiveLimit(
  user: { dailyLimitOverride: number | null },
  role: "agent" | "team_lead",
  settings: { dailyLimit: number; teamLeadDailyLimit: number },
): number {
  return user.dailyLimitOverride ?? defaultLimit(role, settings);
}

/**
 * Allocate one employee's total daily limit D across lines (never D per line).
 * - Due commitments consume slots first, on their own line.
 * - Custom fixed slots are reserved and cannot exceed D. They are never borrowed.
 * - Remaining fresh room is allocated against unmet line targets using largest remainders,
 *   with priority then stable line ID as tie-breaks.
 * - Unset targets share the remaining room evenly among eligible unset lines.
 * - Lowering a limit never removes existing commitments; overflow is reported, not hidden.
 */
export function allocateLineSlots(input: {
  limit: number;
  splitMode?: SplitMode;
  lines: LineAllocationInput[];
  /** Due commitments per line today. */
  dueByLine: Record<string, number>;
  independentDue?: boolean;
  /** Optional cap on fresh assignments (defaults to the limit). */
  freshCap?: number;
  /** Extra capacity available for fresh work (e.g. limited team members). */
  capacity?: number;
}): {
  allocations: LineAllocationResult[];
  freshTotal: number;
  dueTotal: number;
  unfilled: number;
} {
  const mode = input.splitMode ?? "automatic";
  const lines = [...input.lines].sort(
    (a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.lineId.localeCompare(b.lineId),
  );
  const dueTotal = lines.reduce((n, l) => n + (input.dueByLine[l.lineId] ?? 0), 0);
  const customTotal = lines.reduce((n, l) => n + (l.fixed ?? 0), 0);
  if (mode === "custom" && customTotal > input.limit) {
    return {
      allocations: [],
      freshTotal: 0,
      dueTotal,
      unfilled: 0,
    };
  }
  // Fresh capacity after due work; an overflow of due work leaves no fresh room.
  const cap = Math.max(
    0,
    Math.min(input.limit, input.capacity ?? input.limit) - (input.independentDue ? 0 : dueTotal),
  );
  const freshCap = Math.max(0, Math.min(cap, input.freshCap ?? input.limit));
  const fixedByLine = new Map<string, number>();
  const withTarget = lines.filter((l) => l.target !== null);
  const unset = lines.filter((l) => l.target === null);
  const fresh = new Map<string, number>();
  for (const l of lines) fresh.set(l.lineId, 0);

  let remaining = freshCap;

  // 1. Fixed slots (custom split) are reserved for their line, up to fresh room.
  if (mode === "custom") {
    for (const l of lines) {
      const want = l.fixed ?? 0;
      const give = Math.min(want, remaining);
      fresh.set(l.lineId, give);
      if (give > 0) fixedByLine.set(l.lineId, give);
      remaining -= give;
    }
  }

  // 2. Unmet needs of targeted lines after due and fixed slots.
  const needOf = new Map<string, number>();
  for (const l of withTarget) {
    needOf.set(
      l.lineId,
      Math.max(
        0,
        (l.target ?? 0) -
          (input.independentDue ? 0 : (input.dueByLine[l.lineId] ?? 0)) -
          (fresh.get(l.lineId) ?? 0),
      ),
    );
  }

  if (mode === "equal") {
    // Equal weights across eligible lines with unmet targets; remainder by priority then ID.
    const eligible = withTarget.filter((l) => (needOf.get(l.lineId) ?? 0) > 0);
    if (eligible.length && remaining > 0) {
      const share = Math.floor(remaining / eligible.length);
      let left = remaining;
      for (const l of eligible) {
        const give = Math.min(share, needOf.get(l.lineId) ?? 0);
        fresh.set(l.lineId, (fresh.get(l.lineId) ?? 0) + give);
        remaining -= give;
      }
      // Hand out single leftover slots by priority then stable ID, while unmet need remains.
      let progress = true;
      while (left > 0 && remaining > 0 && progress) {
        progress = false;
        for (const l of eligible) {
          if (remaining <= 0) break;
          const got = fresh.get(l.lineId) ?? 0;
          if (got < share + 1 && got < (needOf.get(l.lineId) ?? 0)) {
            fresh.set(l.lineId, got + 1);
            remaining--;
            left--;
            progress = true;
          }
        }
      }
    }
  } else if (mode === "automatic") {
    // Largest-remainder allocation of remaining room against unmet targets (weights = targets).
    const eligible = withTarget.filter((l) => (needOf.get(l.lineId) ?? 0) > 0);
    const totalNeed = eligible.reduce((n, l) => n + (needOf.get(l.lineId) ?? 0), 0);
    if (eligible.length && remaining >= totalNeed) {
      for (const l of eligible) fresh.set(l.lineId, needOf.get(l.lineId) ?? 0);
      remaining -= totalNeed;
    } else if (eligible.length && remaining > 0 && totalNeed > 0) {
      const weightOf = (l: LineAllocationInput) => Math.max(1, needOf.get(l.lineId) ?? 0);
      const weightTotal = eligible.reduce((n, l) => n + weightOf(l), 0);
      const shares = eligible.map((l) => {
        const exact = (remaining * weightOf(l)) / weightTotal;
        const whole = Math.min(Math.floor(exact), needOf.get(l.lineId) ?? 0);
        return { line: l, whole, frac: exact - Math.floor(exact) };
      });
      let used = shares.reduce((n, s) => n + s.whole, 0);
      for (const s of shares) {
        if (s.whole > 0) fresh.set(s.line.lineId, (fresh.get(s.line.lineId) ?? 0) + s.whole);
      }
      let left = remaining - used;
      const order = [...shares].sort(
        (a, b) =>
          b.frac - a.frac ||
          (b.line.priority ?? 0) - (a.line.priority ?? 0) ||
          a.line.lineId.localeCompare(b.line.lineId),
      );
      let progress = true;
      while (left > 0 && progress) {
        progress = false;
        for (const s of order) {
          if (left <= 0) break;
          const got = fresh.get(s.line.lineId) ?? 0;
          if (got < (needOf.get(s.line.lineId) ?? 0)) {
            fresh.set(s.line.lineId, got + 1);
            left--;
            used++;
            progress = true;
          }
        }
      }
      remaining -= used;
    }
  }

  // 3. Unset targets split the remaining room evenly over eligible unset lines.
  if (unset.length && remaining > 0) {
    const share = Math.floor(remaining / unset.length);
    let extra = remaining - share * unset.length;
    for (const l of unset) {
      let give = share;
      if (extra > 0) {
        give++;
        extra--;
      }
      if (give > 0) {
        fresh.set(l.lineId, (fresh.get(l.lineId) ?? 0) + give);
        remaining -= give;
      }
    }
  }

  const allocations = lines.map((l) => {
    const due = input.dueByLine[l.lineId] ?? 0;
    const fixed = fixedByLine.get(l.lineId) ?? 0;
    const f = fresh.get(l.lineId) ?? 0;
    const target = l.target ?? (input.independentDue ? f : due + f);
    return {
      lineId: l.lineId,
      target,
      due,
      fixed,
      fresh: f,
      planned: due + f,
      shortfall:
        l.target === null ? 0 : Math.max(0, l.target - (input.independentDue ? 0 : due) - f),
    };
  });
  return {
    allocations,
    freshTotal: allocations.reduce((n, a) => n + a.fresh, 0),
    dueTotal,
    unfilled: remaining,
  };
}

// ---------- Deterministic daily plan (§5.3) ----------

export type DayPlanInput = {
  /** Employee daily limit D (one total across lines). */
  limit: number;
  /** Maximum fresh assignments today; defaults to D. */
  freshCap?: number;
  /** Maximum active ownership cap; defaults to 2 × D. */
  activeCap?: number;
  /** Open ownership at the start of the day (all carried open records). */
  openOwnership: number;
  /** Distinct carried prospects that need work this shift: untouched carryover, retries, due tasks. */
  reservedDistinct: number;
  /** Due callbacks on a future day: active ownership only, no today slot. */
  futureDayDue?: number;
  /** Planned items completed today so far. */
  completed?: number;
  /** Items removed before completion (returned, transferred out, recycled, closed). */
  removed?: number;
  /** Fresh assignments issued today. */
  freshIssuedToday?: number;
};

export type DayPlanResult = {
  /** Distinct planned items today (reserved + fresh). Unfilled slots are not planned items. */
  planned: number;
  /** Planned items scheduled (reserved) plus new fresh assignments. */
  reserved: number;
  fresh: number;
  /** Fresh assignments still allowed now (total fresh in the plan minus already issued). */
  freshAvailable: number;
  /** Open ownership after fresh assignments today. */
  owned: number;
  /** Planned items still not completed and not removed. */
  remaining: number;
  unfilled: number;
  /** Extra obligations beyond D; no fresh work while over capacity. */
  overflow: number;
};

/**
 * The single hard daily plan for one employee. Due work consumes slots first. Only unused
 * ordinary slots are filled. Completing, returning, transferring or closing work never
 * releases a slot for a fresh assignment: remaining = planned - completed - removed, and the
 * fresh number is fixed from the start-of-day reserved count and remaining allowance.
 */
export function planDay(input: DayPlanInput): DayPlanResult {
  const limit = Math.max(0, input.limit);
  const freshCap = Math.max(0, Math.min(input.freshCap ?? limit, limit));
  const activeCap = Math.max(0, input.activeCap ?? limit * 2);
  const reserved = Math.max(0, input.reservedDistinct);
  const overflow = Math.max(0, reserved - limit);
  const freshRoomByLimit = Math.max(0, limit - reserved);
  const freshRoomByActive = Math.max(0, activeCap - input.openOwnership);
  const freshByCap = Math.max(0, freshCap - (input.freshIssuedToday ?? 0));
  const fresh = Math.max(0, Math.min(freshRoomByLimit, freshRoomByActive, freshByCap));
  const freshAvailable = Math.max(0, fresh - (input.freshIssuedToday ?? 0));
  const planned = reserved + fresh;
  const completed = input.completed ?? 0;
  const removed = input.removed ?? 0;
  return {
    planned,
    reserved,
    fresh,
    freshAvailable,
    owned: Math.max(input.openOwnership, reserved) + fresh,
    remaining: Math.max(0, planned - completed - removed),
    unfilled: freshRoomByLimit - fresh,
    overflow,
  };
}

/** Fresh room for the next working day after today's plan (§5.3 worked example). */
export function tomorrowPlan(input: {
  limit: number;
  /** Untouched carryover still owned (not worked today). */
  untouchedCarryover: number;
  /** Retry records still owned. */
  retries: number;
  /** Follow-up records due today or earlier. */
  dueFollowUps: number;
  /** Follow-up records due after today. */
  futureFollowUps: number;
  freshCap?: number;
}): DayPlanResult {
  const reservedDistinct = input.untouchedCarryover + input.retries + input.dueFollowUps;
  const openOwnership = reservedDistinct + input.futureFollowUps;
  return planDay({
    limit: input.limit,
    freshCap: input.freshCap,
    activeCap: input.limit * 2,
    openOwnership,
    reservedDistinct,
  });
}

// ---------- Reconciliation (§7) ----------

export type ReconciliationInput = {
  openingActive: number;
  entries: Record<string, number>;
  exits: Record<string, number>;
  adjustments?: number;
};

/**
 * Closing active = opening + gross entries − gross exits. Transfers within the same scope net
 * to zero when both sides are included. Work and calls never subtract from ownership.
 */
export function reconcileOwnership(input: ReconciliationInput): {
  entries: number;
  exits: number;
  closing: number;
  balanced: boolean;
  unknown: boolean;
} {
  const entries = Object.values(input.entries).reduce((n, v) => n + v, 0);
  const exits = Object.values(input.exits).reduce((n, v) => n + v, 0);
  const closing = input.openingActive + entries - exits + (input.adjustments ?? 0);
  return {
    entries,
    exits,
    closing,
    balanced: closing >= 0,
    unknown: false,
  };
}

// ---------- Recognition (§8) ----------

export const recognitionCategories = [
  "prospects_called",
  "follow_ups_kept",
  "opportunities_qualified",
  "leads_converted",
] as const;
export type RecognitionCategory = (typeof recognitionCategories)[number];

export const recognitionCategoryLabels: Record<RecognitionCategory, string> = {
  prospects_called: "Prospects called",
  follow_ups_kept: "Follow-ups kept",
  opportunities_qualified: "Opportunities qualified",
  leads_converted: "Leads converted",
};

/** Minimum due commitments before a follow-up rate is ranked. */
export const FOLLOW_UP_MIN_DUE = 5;
/** Working-time grace after the original due time. */
export const FOLLOW_UP_GRACE_MINUTES = 15;
/** Minimum eligible opted-in participants before any peer ranking is shown. */
export const RECOGNITION_MIN_PARTICIPANTS = 3;

/** A follow-up counts as kept when completed no later than due time + 15 working minutes. */
export function isFollowUpKept(originalDueAt: Date, completedAt: Date | null): boolean {
  if (!completedAt) return false;
  return completedAt.getTime() <= originalDueAt.getTime() + FOLLOW_UP_GRACE_MINUTES * 60_000;
}

export type RecognitionEntry = {
  userId: string;
  name: string;
  /** Numerator and denominator for rate categories, raw distinct count for count categories. */
  credit: number;
  /** Denominator (opportunities, due tasks); null or 0 for count categories. */
  sample?: number | null;
  /** For follow-ups: due tasks (>= MIN_DUE required to rank). */
  due?: number;
  /** Eligible participants only (worked a shift with a positive plan and qualifying sample). */
  eligible?: boolean;
};

export type RankedEntry = RecognitionEntry & {
  rank: number | null;
  /** Exact fraction as 0..1 for rate categories; null for counts or no data. */
  rate: number | null;
  display: string;
  ranked: boolean;
  reason?: "below_sample" | "no_data" | "not_eligible";
};

function compareCredit(a: RecognitionEntry, b: RecognitionEntry, isRate: boolean): number {
  if (!isRate) return b.credit - a.credit;
  const ad = a.sample ?? 0;
  const bd = b.sample ?? 0;
  if (ad === 0 && bd === 0) return 0;
  if (ad === 0) return 1;
  if (bd === 0) return -1;
  // Exact fraction comparison; round only for display.
  return b.credit * ad - a.credit * bd;
}

export function ratesEqual(a: RecognitionEntry, b: RecognitionEntry): boolean {
  const ad = a.sample ?? 0;
  const bd = b.sample ?? 0;
  if (ad === 0 || bd === 0) return ad === bd;
  return a.credit * bd === b.credit * ad;
}

/**
 * Rank one category. Rate categories require at least `minSample` due tasks. Equal exact
 * results share a dense rank (1, 1, 2) and sort alphabetically inside the tie. There is no
 * tie-breaker from raw call count or speed. Zero denominator, no positive result or
 * insufficient sample gets no winner and no rank.
 */
export function rankCategory(
  entries: RecognitionEntry[],
  options: {
    isRate?: boolean;
    minSample?: number;
    minParticipants?: number;
    peerVisible?: boolean;
  } = {},
): { entries: RankedEntry[]; visible: boolean; cohort: number } {
  const isRate = options.isRate ?? false;
  const minSample = options.minSample ?? FOLLOW_UP_MIN_DUE;
  const ranked: RankedEntry[] = entries.map((e) => {
    let reason: RankedEntry["reason"];
    if (e.eligible === false) reason = "not_eligible";
    else if (isRate && (e.due ?? e.sample ?? 0) < minSample) reason = "below_sample";
    else if ((e.sample ?? e.due ?? 0) === 0 && isRate) reason = "no_data";
    else if (e.credit <= 0) reason = "no_data";
    return { ...e, rank: null, rate: null, display: "", ranked: false, reason };
  });
  const eligible = ranked.filter((e) => !e.reason);
  eligible.sort(
    (a, b) =>
      compareCredit(a, b, isRate) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
  );
  let rank = 0;
  let prev: RankedEntry | null = null;
  for (const e of eligible) {
    if (!prev || compareCredit(prev, e, isRate) !== 0) rank++;
    e.rank = rank;
    e.ranked = true;
    prev = e;
  }
  const cohort = entries.filter((e) => e.eligible !== false).length;
  const minParticipants = options.minParticipants ?? RECOGNITION_MIN_PARTICIPANTS;
  const visible = options.peerVisible === false ? false : cohort >= minParticipants;
  for (const r of ranked) {
    const d = r.sample ?? r.due ?? 0;
    r.rate = isRate ? (d > 0 ? r.credit / d : null) : null;
    if (!r.ranked) r.rank = null;
    r.display = isRate
      ? d > 0
        ? `${r.credit} of ${d} (${Math.round((r.credit / d) * 100)}%)`
        : "No data"
      : String(r.credit);
  }
  const out = [...eligible, ...ranked.filter((e) => !e.ranked)];
  return { entries: out, visible, cohort };
}

/** Peer visibility needs explicit opt-in, team recognition enabled and at least 3 eligible people. */
export function peerVisibility(input: {
  teamRecognitionEnabled: boolean;
  hasPermission: boolean;
  cohort: number;
}): boolean {
  return (
    input.teamRecognitionEnabled &&
    input.hasPermission &&
    input.cohort >= RECOGNITION_MIN_PARTICIPANTS
  );
}

// ---------- Validation schemas for the unified API ----------

export const savedWeekSchema = z.object({
  weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  line: z.string().max(64).optional(),
  team: z.string().max(64).optional(),
});
export const leaderboardQuerySchema = z.object({
  week: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  line: z.string().max(64).optional(),
  team: z.string().max(64).optional(),
  category: z.enum(recognitionCategories).default("prospects_called"),
});
export type LeaderboardQuery = z.infer<typeof leaderboardQuerySchema>;

/** Monday of the IST week containing `day`. */
export function weekStart(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0 Sun .. 6 Sat
  const back = dow === 0 ? 6 : dow - 1;
  return addDays(day, -back);
}

// ---------- Campaign supply forecast and rotation (§6) ----------

export type SupplyForecastInput = {
  /** Unfilled eligible slots per working day, including the current planning day. */
  unfilledSlotsByDay: number[];
  /** Usable compatible businesses already in stock (counted once). */
  usableInStock: number;
  /** Accepted results waiting for assignment; they count as available supply. */
  waitingAccepted?: number;
  /** Explicitly reserved eligible results; they count as available supply. */
  reservedEligible?: number;
  /** Results still waiting for review; shown separately, never counted as available. */
  pendingReview?: number;
};

export type SupplyForecastResult = {
  demand: number;
  compatibleAvailable: number;
  shortage: number;
  pendingReview: number;
};

/**
 * Shortage = max(0, forecast demand − compatible available inventory). Demand is the sum of
 * unfilled slots across reserve days (including today). Accepted waiting items and explicitly
 * reserved results are excluded from buying so they cannot be bought twice. Pending review is
 * reported separately and never makes stock look ready.
 */
export function forecastSupply(input: SupplyForecastInput): SupplyForecastResult {
  const demand = input.unfilledSlotsByDay.reduce((n, v) => n + Math.max(0, v), 0);
  const compatibleAvailable =
    Math.max(0, input.usableInStock) +
    Math.max(0, input.waitingAccepted ?? 0) +
    Math.max(0, input.reservedEligible ?? 0);
  return {
    demand,
    compatibleAvailable,
    shortage: Math.max(0, demand - compatibleAvailable),
    pendingReview: Math.max(0, input.pendingReview ?? 0),
  };
}

export type SettledBatchYield = {
  /** New usable firms from the batch. */
  newUsableFirms: number;
  /** Delivered business rows; diagnostics are excluded by the caller or by `diagnosticRows`. */
  deliveredBusinessRows: number;
  diagnosticRows?: number;
};

export type YieldEstimate = {
  /** usable / delivered, or null when there is no data or a zero denominator. */
  usableYield: number | null;
  /** Estimated raw rows needed for `shortage`, or null when it cannot be estimated. */
  rawEstimate: number | null;
  sampleSize: number;
  hold: boolean;
  reason: string;
};

/**
 * Estimate raw rows from the last five settled comparable batches: summed new usable firms
 * divided by summed delivered business rows (diagnostics excluded). No data uses a capped
 * sample up to 10; zero usable output holds the combination instead of dividing by zero.
 */
export function estimateRawRows(input: {
  batches: SettledBatchYield[];
  shortage: number;
  maxSample?: number;
}): YieldEstimate {
  const capped = input.batches.slice(-(input.maxSample ?? 10));
  const comparable = capped.slice(-5);
  let usable = 0;
  let delivered = 0;
  let sampleSize = 0;
  for (const b of comparable) {
    const rows = Math.max(0, b.deliveredBusinessRows - (b.diagnosticRows ?? 0));
    if (rows === 0) continue;
    usable += Math.max(0, b.newUsableFirms);
    delivered += rows;
    sampleSize++;
  }
  if (sampleSize === 0 || delivered === 0) {
    return {
      usableYield: null,
      rawEstimate: null,
      sampleSize: 0,
      hold: false,
      reason: "Insufficient history",
    };
  }
  if (usable === 0) {
    return {
      usableYield: 0,
      rawEstimate: null,
      sampleSize,
      hold: true,
      reason: "Zero usable output",
    };
  }
  const usableYield = usable / delivered;
  const shortage = Math.max(0, input.shortage);
  return {
    usableYield,
    rawEstimate: shortage === 0 ? 0 : Math.ceil(shortage / usableYield),
    sampleSize,
    hold: false,
    reason: "Estimated from recent settled batches",
  };
}

/** Hold a pair after zero usable or at least 80% duplicate rows on a settled sample of 10+. */
export function shouldHoldPair(input: {
  deliveredBusinessRows: number;
  newUsableFirms: number;
  duplicateBusinessRows: number;
}): { hold: boolean; reason: string | null } {
  if (input.deliveredBusinessRows < 10) return { hold: false, reason: null };
  if (input.newUsableFirms === 0) return { hold: true, reason: "Zero usable output" };
  if (input.duplicateBusinessRows / input.deliveredBusinessRows >= 0.8) {
    return { hold: true, reason: "At least 80% duplicate business rows" };
  }
  return { hold: false, reason: null };
}

export type RotationPair = {
  id: string;
  lastSearchedAt?: Date | string | null;
  usableYield?: number | null;
  costPerUsable?: number | null;
};

/**
 * Rotation order: never-tried permitted pairs first, then least recently searched, then higher
 * observed usable yield, lower actual cost per usable firm, and stable ID for ties.
 */
export function rotatePairs<T extends RotationPair>(pairs: T[]): T[] {
  const time = (p: T) =>
    p.lastSearchedAt == null
      ? null
      : typeof p.lastSearchedAt === "string"
        ? new Date(p.lastSearchedAt).getTime()
        : p.lastSearchedAt.getTime();
  return [...pairs].sort((a, b) => {
    const at = time(a);
    const bt = time(b);
    if (at === null && bt !== null) return -1;
    if (bt === null && at !== null) return 1;
    if (at !== null && bt !== null && at !== bt) return at - bt;
    const ay = a.usableYield ?? -1;
    const by = b.usableYield ?? -1;
    if (ay !== by) return by - ay;
    const ac = a.costPerUsable ?? Number.POSITIVE_INFINITY;
    const bc = b.costPerUsable ?? Number.POSITIVE_INFINITY;
    if (ac !== bc) return ac - bc;
    return a.id.localeCompare(b.id);
  });
}

export type OrderKeyInput = {
  planId: string;
  revision: number;
  slot: number;
  pairId: string;
  workingDate: string;
};

/** One stable provider order key per plan revision, slot, pair and working date. */
export function providerOrderKey(input: OrderKeyInput): string {
  return `plan:${input.planId}:r${String(input.revision)}:s${String(input.slot)}:${input.pairId}:${input.workingDate}`;
}
