import type { Prisma, PrismaClient } from "@leadbase/db";
import {
  GOOGLE_MAPS_ACTOR,
  callModeSchema,
  can,
  type CallMode,
  googleCategories,
  lineStageSchema,
  phoneTypes,
  prospectStatuses,
  teamCallBlockLabels,
  noReferReasons,
  prospectClosedReasonLabels,
  prospectStatusLabels,
  searchWebsiteForRule,
  taskTypeLabels,
  websiteRuleSchema,
  worksProspects,
  type MoveSkipReason,
  type WebsiteRule,
} from "@leadbase/shared";
import { z } from "zod";
import {
  ApifyError,
  type ApifyClient,
  type ApifyLimits,
  type ApifyPlace,
} from "../../integrations/apify.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { toCsv } from "../../lib/csv.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { phoneType } from "../../lib/phone.js";
import { inScope, scopeFor } from "../access/scope.js";
import type { AuthContext } from "../auth/types.js";
import type { NotificationService } from "../notifications/service.js";
import type { SettingsService } from "../settings/service.js";
import type { SourcingSettings } from "../settings/schema.js";
import { istDay } from "../whatsapp/rules.js";
import {
  actorInput,
  canSetCallMode,
  decidePlace,
  effectiveCallMode,
  effectiveCapMicroUsd,
  fitPlacesPerTerm,
  getMoreAllowance,
  maxPlacesForCap,
  runCostMicroUsd,
  istMonth,
  istTime,
  isStale,
  isWorkingDay,
  workingDaysBetween,
  linesWhere,
  matchesWebsiteRule,
  pickAcrossLines,
  phoneSearch,
  pincodeOf,
  placePhone,
  planDistribution,
  planSplit,
  runBlock,
  websiteDomain,
  websiteRuleWhere,
  type DedupKeys,
  type KnownKeys,
  type MatchedOn,
} from "./rules.js";
import { inCallIds, inCallWhere } from "./in-call.js";

// Lead sourcing (MASTER-PLAN §11.5, owner decision 1 Dec 2026): business lines, saved searches,
// Apify runs with a per-run charge cap and a monthly budget, import with de-duplication,
// distribution to agents, outcomes, recycling, "Get more", conversion to a lead, and the
// worker's scheduled tick. Prospects are for human outreach only (§3.2).

type Tx = Prisma.TransactionClient;
type Db = PrismaClient | Tx;

const MICRO = 1_000_000;
const DAY_MS = 24 * 60 * 60 * 1000;
export const APIFY_PROVIDER = "apify";
/** A run that never reported back is checked with Apify after this long. */
const POLL_AFTER_MS = 3 * 60 * 1000;
const MAX_ITEMS = 5_000;

/**
 * People who receive and work prospects (owner decision, 2 Dec 2026): roles with sourcing.work,
 * except Admin, which always holds every permission. Admins and managers supervise.
 */
export const agentRole = {
  name: { not: "Admin" },
  permissions: { some: { permission: "sourcing.work" } },
} satisfies Prisma.RoleWhereInput;

/** The player-coach role: works prospects at a lower limit and runs sourcing for their team. */
export const TEAM_LEAD = "Lead gen team lead";

/**
 * The daily limit: the override, else the team lead's limit, else the agents' limit. Used by
 * distribution and by Team performance, so both show the same number.
 */
export function limitFor(
  u: { dailyLimitOverride: number | null; roleRef: { name: string } },
  s: Pick<SourcingSettings, "dailyLimit" | "teamLeadDailyLimit">,
): number {
  return (
    u.dailyLimitOverride ?? (u.roleRef.name === TEAM_LEAD ? s.teamLeadDailyLimit : s.dailyLimit)
  );
}

/**
 * The next area a refill run searches: from the search's next area onwards, one not tried in the
 * last 12 hours and not searched to completion within the cooldown. Null when none is left.
 */
export function refillArea(
  search: {
    areas: string[];
    nextAreaIndex: number;
    areaSearchedAt: unknown;
    runs: { area: string }[];
  },
  cooldownDays: number,
  now: Date,
): string | null {
  const dates = (search.areaSearchedAt ?? {}) as Record<string, string>;
  const recent = new Set(search.runs.map((x) => x.area));
  for (let i = 0; i < search.areas.length; i++) {
    const area = search.areas[(search.nextAreaIndex + i) % search.areas.length] ?? "";
    if (!area || recent.has(area)) continue;
    const at = dates[area];
    if (!at || now.getTime() - new Date(at).getTime() >= cooldownDays * DAY_MS) return area;
  }
  return null;
}

/**
 * Whether the automatic refill runs (§11.5 step 9): while prospects can be called in either call
 * mode. Manual calling needs no 140-series number (owner decision, 2 Dec 2026).
 */
export const refillOn = (c: { prospectCalls: boolean; manualProspectCalls: boolean }) =>
  c.prospectCalls || c.manualProspectCalls;

const usd = (micro: number) => Math.round(micro / 10_000) / 100;
const istDayStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
const istDayEnd = (d: string) => new Date(`${d}T23:59:59.999+05:30`);

// ---------- Input schemas ----------

const trimmedList = (max: number, itemMax: number) =>
  z.array(z.string().trim().min(1).max(itemMax)).max(max);

export const searchInputSchema = z.object({
  name: z.string().trim().min(1, "Name the search.").max(80),
  businessLineId: z.string().min(1, "Choose a business line.").max(64),
  searchTerms: trimmedList(20, 80).min(1, "Add at least one search term."),
  // Apify accepts only Google's own category names, lowercase (the actor's input schema).
  // Optional (owner decision, 4 Dec 2026): a category is a paid filter that drops places Google
  // filed under a synonym, so search terms alone are the default.
  categories: trimmedList(50, 80)
    .default([])
    .transform((list) => [...new Set(list.map((c) => c.toLowerCase()))])
    .superRefine((list, ctx) => {
      const known = new Set(googleCategories);
      const bad = list.filter((c) => !known.has(c));
      if (bad.length)
        ctx.addIssue({
          code: "custom",
          message: `Not a Google Maps category: ${bad.join(", ")}. Use Google's names, for example cafe, coffee shop, dental clinic.`,
        });
    }),
  areas: trimmedList(50, 120).min(1, "Add at least one area.").default(["Bengaluru, India"]),
  /** Left out: a new search takes its line's website rule, an edit keeps its own (5 Dec 2026) */
  website: z.enum(["all", "with", "without"]).optional(),
  maxPlaces: z.number().int().min(1).max(1000).optional(),
  /** Places to search for in one run, split evenly across the terms (owner decision, 4 Dec 2026) */
  totalPlaces: z.number().int().min(1).max(5000).nullable().optional(),
  // The import drops closed places for free, so Apify's paid filter is off by default.
  skipClosed: z.boolean().default(false),
  /** Used by the automatic refill (owner decision, 2 Dec 2026) */
  autoRefill: z.boolean().default(true),
  minRating: z
    .union([
      z.literal(2),
      z.literal(2.5),
      z.literal(3),
      z.literal(3.5),
      z.literal(4),
      z.literal(4.5),
    ])
    .nullable()
    .default(null),
  enrichmentRecords: z.number().int().min(0).max(100).default(0),
  schedule: z.enum(["off", "daily", "weekly"]).default("off"),
  scheduleDay: z.number().int().min(0).max(6).default(1),
});
export type SearchInput = z.infer<typeof searchInputSchema>;

const csv = <T extends z.ZodType>(item: T) =>
  z.preprocess(
    (v) => (typeof v === "string" ? v.slice(0, 500).split(",").filter(Boolean) : v),
    z.array(item).max(20),
  );

/** Prospect list filters (§11.5 step 4, §12). Places with no phone are not stored (11 Dec 2026). */
export const prospectQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  /** Mobile, landline, toll-free (owner decision, 4 Dec 2026) */
  phoneType: z.enum(phoneTypes).optional(),
  website: z.enum(["yes", "no"]).optional(),
  minRating: z.coerce.number().min(0).max(5).optional(),
  minReviews: z.coerce.number().int().min(0).max(1_000_000).optional(),
  category: z.string().trim().max(80).optional(),
  area: z.string().trim().max(80).optional(),
  line: z.string().max(64).optional(),
  search: z.string().max(64).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  owner: z.string().max(64).optional(),
  status: csv(z.enum(prospectStatuses)).optional(),
  outcome: z.string().max(40).optional(),
  reason: z.string().max(40).optional(),
  view: z.enum(["mine", "pool", "follow_ups"]).optional(),
  /** List tabs with counts (owner decision, 5 Dec 2026); follow-ups sort by the next step's date */
  tab: z.enum(["to_call", "retry", "follow_ups", "closed"]).optional(),
  /**
   * Team performance "Pending now" (owner decision, 5 Dec 2026): a person's untouched prospects,
   * retries, or open prospects whose next step is due by today or later. Live, not by dates.
   */
  pending: z.enum(["untouched", "retry", "due", "later", "total"]).optional(),
  pendingBy: z.string().max(64).optional(),
  /** A "Needs attention" item; `attentionTeam` picks the team (admins and managers only) */
  attention: z.enum(["old_untouched", "recycled", "overdue"]).optional(),
  attentionTeam: z.string().max(64).optional(),
  /** Home (owner decision, 11 Dec 2026): an open next step due today, or overdue since before today */
  next: z.enum(["today", "overdue"]).optional(),
  /**
   * Prospects a person worked in a date range (owner decision, 4 Dec 2026), so every Team
   * performance number opens exactly the prospects it counts: assigned to them, any outcome,
   * Interested or Booked, or Callback, between actFrom and actTo (IST days).
   */
  act: z
    .enum([
      "assigned",
      "worked",
      "interested",
      "callback",
      "closed",
      "unreachable",
      "converted",
      "recycled",
    ])
    .optional(),
  actBy: z.string().max(64).optional(),
  actFrom: z.iso.date().optional(),
  actTo: z.iso.date().optional(),
  /** Assigned before this IST day, for "Needs attention" */
  assignedBefore: z.iso.date().optional(),
  sort: z
    .enum([
      "-createdAt",
      "createdAt",
      "name",
      "-rating",
      "-reviewCount",
      "-lastActivityAt",
      "nextStep",
    ])
    // Left out: newest first, or by the next step's due date on the Follow-ups tab.
    .optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
});
export type ProspectQuery = z.infer<typeof prospectQuerySchema>;

export const lineInputSchema = z.object({
  name: z.string().trim().min(1).max(60),
  stages: z
    .array(lineStageSchema)
    .min(2)
    .max(20)
    .refine((s) => new Set(s.map((x) => x.key)).size === s.length, "Stage keys must be unique.")
    .refine((s) => s.some((x) => x.kind === "won") && s.some((x) => x.kind === "lost"), {
      error: "Keep at least one won and one lost stage.",
    }),
  active: z.boolean().default(true),
  /** Reasons an agent picks for "Not interested" (owner decision, 4 Dec 2026) */
  lostReasons: z.array(z.string().trim().min(1).max(80)).min(1).max(20).optional(),
  /** Which prospects are handed out automatically (owner decision, 5 Dec 2026) */
  websiteRule: websiteRuleSchema.optional(),
});

export const agentInputSchema = z.object({
  businessLineIds: z.array(z.string().min(1).max(64)).max(10).optional(),
  onDuty: z.boolean().optional(),
  sourcingPaused: z.boolean().optional(),
  dailyLimitOverride: z.number().int().min(0).max(500).nullable().optional(),
  /** Phase 8A.1: the agent's call mode; null goes back to the default (§11.5 step 11) */
  callMode: callModeSchema.nullable().optional(),
});

export const assignInputSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(500),
  ownerId: z.string().min(1).max(64).nullable(),
});

const ids500 = z.array(z.string().min(1).max(64)).min(1).max(500);
const lineId = z.string().min(1).max(64);

/**
 * Change business line (owner decision, 5 Dec 2026): keep the moved prospects in the pool, assign
 * them to one person, or split them round-robin among the people ticked in the dialog.
 */
export const changeLineInputSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("pool"), ids: ids500, toLineId: lineId }),
  z.object({
    mode: z.literal("one"),
    ids: ids500,
    toLineId: lineId,
    ownerId: z.string().min(1).max(64),
  }),
  z.object({
    mode: z.literal("split"),
    ids: ids500,
    toLineId: lineId,
    memberIds: z.array(z.string().min(1).max(64)).min(1, "Tick at least one person.").max(100),
  }),
]);

/** Refer a prospect to another line (owner decision, 5 Dec 2026). */
export const referInputSchema = z.object({
  toLineId: lineId,
  note: z.string().trim().max(500).optional(),
});

/** What happens to a reviewed "Run now" (owner decision, 4 Dec 2026). */
export const reviewInputSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("release") }),
  z.object({ action: z.literal("assign"), ownerId: z.string().min(1).max(64) }),
  z.object({ action: z.literal("discard") }),
]);

/** Moves untouched prospects from others to one person, up to their daily limit. */
export const rebalanceInputSchema = z.object({ userId: z.string().min(1).max(64) });

/**
 * The event behind each Team performance number, so its prospect list shows exactly what it
 * counts (owner decision, 4 Dec 2026). Kept in step with performance.ts.
 */
export function actEvent(act: NonNullable<ProspectQuery["act"]>): Prisma.ProspectEventWhereInput {
  switch (act) {
    case "assigned":
      return { kind: "assigned" };
    case "worked":
      return { kind: "outcome" };
    case "interested":
      return { kind: "outcome", detail: { in: ["interested", "booked"] } };
    case "callback":
      return { kind: "outcome", detail: "callback" };
    case "closed":
      return {
        kind: "outcome",
        result: { in: ["not_interested", "wrong_number", "do_not_contact", "unreachable"] },
      };
    case "unreachable":
      return { kind: "outcome", result: "unreachable" };
    case "converted":
      return { kind: "converted" };
    case "recycled":
      return { kind: "recycled" };
  }
}

/**
 * "Needs attention" (5 Dec 2026): one query per item, used both to count it and to list it, so a
 * number never disagrees with the list it opens. Each prospect counts once.
 */
export function attentionWhere(
  kind: "old_untouched" | "recycled" | "overdue",
  ownerIds: string[],
  now: Date,
  attentionAgeDays: number,
): Prisma.ProspectWhereInput {
  switch (kind) {
    case "old_untouched":
      return {
        ownerId: { in: ownerIds },
        status: "assigned",
        assignedAt: { lt: new Date(now.getTime() - attentionAgeDays * DAY_MS) },
      };
    case "recycled":
      return {
        events: {
          some: {
            userId: { in: ownerIds },
            kind: "recycled",
            createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
          },
        },
      };
    case "overdue":
      // A next step overdue since before today: it stays with its agent instead of recycling.
      return {
        ownerId: { in: ownerIds },
        status: { in: ["assigned", "retry", "follow_up"] },
        tasks: { some: { status: "open", dueAt: { lt: istDayStart(istDay(now)) } } },
      };
  }
}

/** The prospect list tabs (owner decision, 5 Dec 2026). */
export function tabWhere(tab: NonNullable<ProspectQuery["tab"]>): Prisma.ProspectWhereInput {
  switch (tab) {
    case "to_call":
      return { status: "assigned" };
    case "retry":
      return { status: "retry" };
    case "follow_ups":
      return { status: "follow_up" };
    case "closed":
      return { status: { in: ["closed", "converted"] } };
  }
}

/**
 * Team performance "Pending now" (owner decision, 5 Dec 2026), each group exclusive so the total
 * is their sum and every number opens exactly what it counts: untouched and retries with no open
 * next step, then open prospects whose next step is due by the end of today (IST), or later.
 */
export function pendingWhere(
  group: NonNullable<ProspectQuery["pending"]>,
  userId: string,
  now: Date,
): Prisma.ProspectWhereInput {
  const endOfToday = new Date(`${istDay(now)}T23:59:59.999+05:30`);
  const open = { ownerId: userId, status: { in: ["assigned", "retry", "follow_up"] } };
  const groups = {
    untouched: { ownerId: userId, status: "assigned", tasks: { none: { status: "open" } } },
    retry: { ownerId: userId, status: "retry", tasks: { none: { status: "open" } } },
    due: { ...open, tasks: { some: { status: "open", dueAt: { lte: endOfToday } } } },
    later: {
      ...open,
      AND: [
        { tasks: { some: { status: "open", dueAt: { gt: endOfToday } } } },
        { tasks: { none: { status: "open", dueAt: { lte: endOfToday } } } },
      ],
    },
  } satisfies Record<string, Prisma.ProspectWhereInput>;
  if (group === "total") return { OR: [groups.untouched, groups.retry, groups.due, groups.later] };
  return groups[group];
}

/** Places per search term for a run: the total split evenly across the terms, or maxPlaces. */
export function placesPerTerm(s: {
  searchTerms: string[];
  maxPlaces: number;
  totalPlaces: number | null;
}): number {
  if (!s.totalPlaces) return s.maxPlaces;
  return Math.max(1, Math.ceil(s.totalPlaces / Math.max(1, s.searchTerms.length)));
}

/**
 * Places per term for a run of this search, sized to fit under the per-run cap with the start
 * fee (owner decision, 11 Dec 2026). Manual runs and refill runs alike.
 */
export function sizedPlacesPerTerm(
  search: Parameters<typeof placesPerTerm>[0] & Parameters<typeof fitPlacesPerTerm>[2],
  s: Pick<SourcingSettings, "runCapUsd" | "pricePer1000Usd" | "filterPricePer1000Usd">,
): number {
  return fitPlacesPerTerm(placesPerTerm(search), effectiveCapMicroUsd(s.runCapUsd), search, s);
}

/** What one run of this search costs, sized to the cap, start fee included. */
function sizedEstimateMicro(
  search: Parameters<typeof sizedPlacesPerTerm>[0] & { maxPlaces: number },
  s: Parameters<typeof sizedPlacesPerTerm>[1],
): number {
  return runCostMicroUsd({ ...search, maxPlaces: sizedPlacesPerTerm(search, s) }, s);
}

const blockLabels = {
  budget_reached: "The monthly Apify budget is used up. No run starts until next month.",
  cap_exceeds_budget:
    "This run's charge cap would go over the monthly Apify budget. Raise the budget or lower the per-run cap.",
  apify_not_configured: "Apify is not connected on this server (APIFY_TOKEN is not set).",
  webhook_not_configured: "APIFY_WEBHOOK_SECRET is not set on this server.",
} as const;

export function createSourcingService(
  prisma: PrismaClient,
  deps: {
    settings: SettingsService;
    notifications: NotificationService;
    apify: ApifyClient | null;
    logger: Logger;
    /** {API_URL}/webhooks/apify/{secret}, or null when the secret is not set */
    webhookUrl: string | null;
    /** A calling provider is connected (keys and webhook base URL), so Automatic can be chosen */
    automaticAvailable: boolean;
  },
) {
  const { settings, notifications, logger } = deps;

  // ---------- Helpers ----------

  /** Apify's real usage this billing cycle, or null when Apify cannot be reached now. */
  async function realUsage(): Promise<ApifyLimits | null> {
    if (!deps.apify) return null;
    try {
      return await deps.apify.limits();
    } catch (err) {
      logger.warn({ err }, "apify usage could not be read; using Leadbase's own ledger");
      return null;
    }
  }

  /**
   * The month's Apify spend checked against the budget (owner decision, 4 Dec 2026): Apify's real
   * usage in its billing cycle, which includes runs started outside Leadbase or from another server
   * on the same account, plus the caps still held by runs in progress. Leadbase's own ledger is
   * the floor, and the only figure when Apify cannot be reached.
   */
  async function spend(db: Db, now: Date, real: ApifyLimits | null) {
    const ledgerMicro = await monthSpentMicro(db, now);
    const held = await db.sourcingRun.aggregate({
      where: { status: { in: ["starting", "running", "importing"] } },
      _sum: { ledgerMicroUsd: true },
    });
    const heldMicro = held._sum.ledgerMicroUsd ?? 0;
    const apifyMicro = real ? Math.round(real.usedUsd * MICRO) : null;
    return {
      ledgerMicro,
      heldMicro,
      apifyMicro,
      spentMicro: Math.max(ledgerMicro, apifyMicro === null ? 0 : apifyMicro + heldMicro),
      cycleEnd: real?.cycleEnd ?? null,
    };
  }

  async function monthSpentMicro(db: Db, now: Date): Promise<number> {
    const month = istMonth(now);
    const rows = await db.budgetLedger.findMany({
      where: { provider: APIFY_PROVIDER, day: { startsWith: month } },
      select: { amount: true },
    });
    return rows.reduce((s, r) => s + Number(r.amount), 0);
  }

  /** Adds (or with a negative amount, releases) spend in today's Apify ledger row (§4.1). */
  async function ledger(db: Db, deltaMicro: number, now: Date) {
    if (!deltaMicro) return;
    const day = istDay(now);
    await db.budgetLedger.upsert({
      where: { provider_day: { provider: APIFY_PROVIDER, day } },
      create: { provider: APIFY_PROVIDER, day, amount: BigInt(deltaMicro) },
      update: { amount: { increment: BigInt(deltaMicro) } },
    });
  }

  async function admins(db: Db) {
    return db.user.findMany({
      where: { status: "active", isBreakGlass: false, roleRef: { name: "Admin" } },
      select: { id: true },
    });
  }

  /** In-app alerts at 80% and 100% of the monthly budget, each once a month (§11.5 step 2). */
  async function budgetAlerts(now: Date) {
    const s = await settings.sourcing();
    const budget = Math.round(s.monthlyBudgetUsd * MICRO);
    const spent = (await spend(prisma, now, await realUsage())).spentMicro;
    const key = `sourcing.budget_alerts.${istMonth(now)}`;
    const row = await prisma.setting.findUnique({ where: { key } });
    const sent = (row?.value ?? {}) as { a80?: boolean; a100?: boolean };
    const level = budget <= 0 || spent >= budget ? 100 : spent >= budget * 0.8 ? 80 : 0;
    if (!level || (level === 100 ? sent.a100 : sent.a80 || sent.a100)) return;
    const next = level === 100 ? { a80: true, a100: true } : { ...sent, a80: true };
    await prisma.setting.upsert({
      where: { key },
      create: { key, value: next },
      update: { value: next },
    });
    for (const a of await admins(prisma))
      await notifications.notify(prisma, {
        userId: a.id,
        kind: "budget_alert",
        title:
          level === 100 ? "Apify: monthly budget used up" : "Apify: 80% of the monthly budget used",
        body: `$${usd(spent).toFixed(2)} of $${s.monthlyBudgetUsd.toFixed(2)} this month.${level === 100 ? " No new runs start until next month." : ""}`,
        link: "/settings/sourcing/",
      });
  }

  /** An agent's lines: their own, or the default line until an admin sets some (2 Dec 2026). */
  function linesOf(u: { businessLineIds: string[] }, s: SourcingSettings): string[] {
    return u.businessLineIds.length ? u.businessLineIds : [s.defaultLineId];
  }

  /** "all", the caller's team, or null when the caller does not manage lead sourcing. */
  function manageScope(auth: AuthContext): "all" | { teamId: string | null } | null {
    if (can(auth.permissions, "sourcing.settings")) return "all";
    const scope = auth.permissions["sourcing.manage"];
    if (scope === "all") return "all";
    if (scope) return { teamId: auth.user.teamId };
    return null;
  }

  /** The lines a team works, for a team lead's view of the unassigned pool. */
  async function teamLines(teamId: string, s: SourcingSettings): Promise<string[]> {
    const members = await prisma.user.findMany({
      where: { teamId, status: "active", roleRef: agentRole },
      select: { businessLineIds: true },
    });
    return [...new Set(members.flatMap((m) => linesOf(m, s)))];
  }

  /**
   * The lines whose searches this person may see, edit and run (owner decision, 2 Dec 2026):
   * null for all (admins, managers); a team lead's team lines; none for a team lead with no team.
   */
  async function searchLines(auth: AuthContext): Promise<string[] | null> {
    const m = manageScope(auth);
    if (m === "all") return null;
    if (!m) throw new AppError("forbidden", "You do not have permission to do this.");
    if (!m.teamId) return [];
    return teamLines(m.teamId, await settings.sourcing());
  }

  /** Returns prospects to the pool, unowned, and closes their open callback tasks. */
  async function unassign(tx: Tx, ids: string[], fromId: string, actorId: string | null) {
    if (!ids.length) return;
    await tx.prospect.updateMany({
      where: { id: { in: ids } },
      data: { ownerId: null, status: "pool", assignedAt: null },
    });
    await tx.prospectEvent.createMany({
      data: ids.map((prospectId) => ({ prospectId, userId: fromId, actorId, kind: "unassigned" })),
    });
    await tx.task.updateMany({
      where: { prospectId: { in: ids }, status: "open" },
      data: { status: "done", completedAt: new Date() },
    });
  }

  /** Tells admins and team leads, once a day, that refill could not keep a pool full. */
  async function refillAlert(lineIdsShort: string[], budgetHit: boolean, now: Date) {
    const key = `sourcing.refill_alert.${istDay(now)}`;
    if (await prisma.setting.findUnique({ where: { key } })) return;
    await prisma.setting.create({ data: { key, value: true } });
    const names = (
      await prisma.businessLine.findMany({
        where: { id: { in: lineIdsShort } },
        select: { name: true },
      })
    ).map((l) => l.name);
    const people = await prisma.user.findMany({
      where: {
        status: "active",
        isBreakGlass: false,
        roleRef: { name: { in: ["Admin", TEAM_LEAD] } },
      },
      select: { id: true },
    });
    const body = [
      budgetHit ? "The monthly Apify budget is used up." : "",
      names.length
        ? `Every area of the automatic searches for ${names.join(", ")} was searched recently. Add areas to a search.`
        : "",
    ]
      .filter(Boolean)
      .join(" ");
    for (const p of people)
      await notifications.notify(prisma, {
        userId: p.id,
        kind: "sourcing",
        title: "The prospect pool could not be refilled",
        body,
        link: "/sourcing/searches/",
      });
  }

  async function lineIds(): Promise<string[]> {
    return (await prisma.businessLine.findMany({ select: { id: true } })).map((l) => l.id);
  }

  /** Each line's website rule (owner decision, 5 Dec 2026). */
  async function lineRules(db: Db = prisma): Promise<Map<string, WebsiteRule>> {
    const rows = await db.businessLine.findMany({ select: { id: true, websiteRule: true } });
    return new Map(rows.map((l) => [l.id, websiteRuleSchema.catch("any").parse(l.websiteRule)]));
  }

  /** People's lines, for the line check on every assignment (owner decision, 5 Dec 2026). */
  async function peopleLines(db: Db, ids: string[], s: SourcingSettings) {
    const rows = await db.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, businessLineIds: true },
    });
    return new Map(rows.map((u) => [u.id, new Set(linesOf(u, s))]));
  }

  /**
   * Where a leaver's prospects go (owner decision, 5 Dec 2026). Untouched prospects and retries
   * return to the pool. Each follow-up goes to the chosen person if they have its line, else to a
   * team lead in the same team who has it, else to the pool. A prospect in a call now stays put.
   */
  async function planHandOver(db: Db, userId: string, toId: string | null, now: Date) {
    const s = await settings.sourcing();
    const held = await db.prospect.findMany({
      where: { ownerId: userId, status: { in: ["assigned", "follow_up", "retry"] } },
      select: { id: true, status: true, businessLineId: true },
    });
    const busy = await inCallIds(
      db,
      held.map((p) => p.id),
      now,
    );
    const user = await db.user.findUnique({ where: { id: userId }, select: { teamId: true } });
    const leads = user?.teamId
      ? await db.user.findMany({
          where: {
            teamId: user.teamId,
            id: { notIn: [userId, ...(toId ? [toId] : [])] },
            status: "active",
            roleRef: { name: TEAM_LEAD },
          },
          orderBy: { name: "asc" },
          select: { id: true, businessLineIds: true },
        })
      : [];
    const chosen = toId
      ? await db.user.findUnique({ where: { id: toId }, select: { businessLineIds: true } })
      : null;
    const chosenLines = chosen ? new Set(linesOf(chosen, s)) : null;
    const back: string[] = [];
    const byTaker = new Map<string, string[]>();
    const counts = { pool: 0, toChosen: 0, toTeamLead: 0, inCall: 0, handedOver: 0 };
    for (const p of held) {
      if (busy.has(p.id)) {
        counts.inCall++;
        continue;
      }
      let to: string | null = null;
      if (p.status === "follow_up") {
        if (toId && chosenLines?.has(p.businessLineId)) {
          to = toId;
          counts.toChosen++;
        } else {
          to = leads.find((l) => linesOf(l, s).includes(p.businessLineId))?.id ?? null;
          if (to) counts.toTeamLead++;
        }
      }
      if (to) byTaker.set(to, [...(byTaker.get(to) ?? []), p.id]);
      else {
        back.push(p.id);
        counts.pool++;
      }
    }
    counts.handedOver = counts.toChosen + counts.toTeamLead;
    return {
      back,
      byTaker,
      counts: {
        ...counts,
        to: toId && counts.toChosen ? toId : (byTaker.keys().next().value ?? null),
      },
    };
  }

  /**
   * One "Needs attention" item as a prospect filter, used both to count it and to list it, so a
   * number never disagrees with the list it opens. "Old untouched" ages in working days (owner
   * decision, 11 Dec 2026): the database can't count them, so candidates load with the calendar
   * bound, are filtered, and the filter is their ids. A line narrows every item.
   */
  async function attentionFilter(
    kind: "old_untouched" | "recycled" | "overdue",
    people: string[],
    now: Date,
    lineId?: string | null,
  ): Promise<Prisma.ProspectWhereInput> {
    const s = await settings.sourcing();
    const line = lineId ? { businessLineId: lineId } : {};
    const where = { ...attentionWhere(kind, people, now, s.attentionAgeDays), ...line };
    if (kind !== "old_untouched") return where;
    const hours = await settings.hours();
    const rows = await prisma.prospect.findMany({
      where,
      select: { id: true, assignedAt: true },
      take: 10_000,
    });
    const ids = rows
      .filter(
        (r) => r.assignedAt && workingDaysBetween(hours, r.assignedAt, now) > s.attentionAgeDays,
      )
      .map((r) => r.id);
    return { id: { in: ids } };
  }

  /** Everyone "Needs attention" watches: people who work prospects, in a team or everyone. */
  async function attentionPeople(teamId: string | null) {
    return prisma.user.findMany({
      where: {
        status: "active",
        isBreakGlass: false,
        roleRef: agentRole,
        ...(teamId ? { teamId } : {}),
      },
      select: { id: true, name: true, onDuty: true, sourcingPaused: true },
    });
  }

  /** The skipped prospects of a bulk action, counted by reason. */
  function tally(skipped: { id: string; reason: MoveSkipReason }[]) {
    const out: Partial<Record<MoveSkipReason, number>> = {};
    for (const x of skipped) out[x.reason] = (out[x.reason] ?? 0) + 1;
    return out;
  }

  /** Agents who may receive prospects now (§11.5 step 5). */
  async function eligibleAgents(s: SourcingSettings) {
    const users = await prisma.user.findMany({
      where: {
        status: "active",
        onDuty: true,
        sourcingPaused: false,
        isBreakGlass: false,
        roleRef: agentRole,
      },
      select: {
        id: true,
        businessLineIds: true,
        dailyLimitOverride: true,
        roleRef: { select: { name: true } },
      },
    });
    const held = await prisma.prospect.groupBy({
      by: ["ownerId"],
      where: { status: "assigned", ownerId: { in: users.map((u) => u.id) } },
      _count: true,
    });
    const untouched = new Map(held.map((h) => [h.ownerId, h._count]));
    return users.map((u) => ({
      id: u.id,
      lines: linesOf(u, s),
      untouched: untouched.get(u.id) ?? 0,
      limit: limitFor(u, s),
    }));
  }

  async function assignTo(
    tx: Tx,
    prospectIds: string[],
    ownerId: string,
    by: "distribution" | "get_more" | "manual",
    actorId: string | null,
    now: Date,
  ) {
    for (const id of prospectIds) {
      await tx.prospect.update({
        where: { id },
        data: {
          ownerId,
          status: "assigned",
          assignedAt: now,
          assignedBy: by,
          lastActivityAt: now,
        },
      });
      await tx.prospectEvent.create({
        data: { prospectId: id, userId: ownerId, actorId, kind: "assigned", detail: by },
      });
    }
  }

  async function markDone(key: string, day: string) {
    await prisma.setting.upsert({
      where: { key },
      create: { key, value: day },
      update: { value: day },
    });
  }
  async function doneToday(key: string, day: string) {
    const row = await prisma.setting.findUnique({ where: { key } });
    return row?.value === day;
  }

  /**
   * Prospect read scope: admins and managers see all; a team lead sees their team's prospects
   * and the unassigned pool in their team's lines; agents see the prospects they own.
   */
  async function scopeWhere(auth: AuthContext): Promise<Prisma.ProspectWhereInput> {
    const m = manageScope(auth);
    if (m === "all") return {};
    if (m?.teamId) {
      const s = await settings.sourcing();
      return {
        OR: [
          { owner: { teamId: m.teamId } },
          { status: "pool", businessLineId: { in: await teamLines(m.teamId, s) } },
        ],
      };
    }
    if (m || can(auth.permissions, "sourcing.work")) return { ownerId: auth.user.id };
    throw new AppError("forbidden", "You do not have permission to do this.");
  }

  /**
   * Whether the user may open a converted prospect's lead, and who owns it. A convert can link an
   * open lead someone else owns (owner decision, 5 Dec 2026), which an agent with "own" lead
   * access cannot open, so the page names the owner instead of sending them to an error.
   */
  async function leadAccess(auth: AuthContext, leadId: string) {
    const lead = await prisma.lead.findUnique({
      where: { id: leadId },
      select: { ownerId: true, owner: { select: { name: true, teamId: true } } },
    });
    const scope = scopeFor(auth, "leads.read");
    return {
      canOpen: Boolean(lead && scope && inScope(auth, scope, lead)),
      owner: lead?.owner ? { name: lead.owner.name } : null,
    };
  }

  async function prospectWhere(
    auth: AuthContext,
    q: Partial<ProspectQuery>,
  ): Promise<Prisma.ProspectWhereInput> {
    const and: Prisma.ProspectWhereInput[] = [await scopeWhere(auth)];
    // Places waiting for review or discarded are shown only when asked for by status.
    if (!q.status?.some((st) => st === "review" || st === "discarded"))
      and.push({ status: { notIn: ["review", "discarded"] } });
    if (q.phoneType) and.push({ phoneType: q.phoneType });
    if (q.website === "yes") and.push({ domain: { not: null } });
    if (q.website === "no") and.push({ domain: null });
    if (q.minRating !== undefined) and.push({ rating: { gte: q.minRating } });
    if (q.minReviews !== undefined) and.push({ reviewCount: { gte: q.minReviews } });
    if (q.category)
      and.push({
        OR: [
          { category: { contains: q.category, mode: "insensitive" } },
          { categories: { has: q.category } },
        ],
      });
    if (q.area)
      and.push({
        OR: [
          { area: { contains: q.area, mode: "insensitive" } },
          { pincode: { startsWith: q.area } },
          { address: { contains: q.area, mode: "insensitive" } },
        ],
      });
    if (q.line) and.push({ businessLineId: q.line });
    if (q.search) and.push({ searchId: q.search });
    if (q.from) and.push({ createdAt: { gte: istDayStart(q.from) } });
    if (q.to) and.push({ createdAt: { lte: istDayEnd(q.to) } });
    if (q.owner === "me") and.push({ ownerId: auth.user.id });
    else if (q.owner === "none") and.push({ ownerId: null });
    else if (q.owner) and.push({ ownerId: q.owner });
    if (q.status?.length) and.push({ status: { in: q.status } });
    if (q.outcome) and.push({ lastOutcome: q.outcome });
    if (q.reason) and.push({ closedReason: q.reason });
    if (q.view === "mine")
      and.push({ ownerId: auth.user.id, status: { in: ["assigned", "follow_up", "retry"] } });
    if (q.view === "pool") and.push({ status: "pool" });
    if (q.assignedBefore) and.push({ assignedAt: { lt: istDayStart(q.assignedBefore) } });
    if (q.act && q.actBy && q.actFrom && q.actTo)
      and.push({
        events: {
          some: {
            userId: q.actBy,
            createdAt: { gte: istDayStart(q.actFrom), lte: istDayEnd(q.actTo) },
            ...actEvent(q.act),
          },
        },
      });
    if (q.view === "follow_ups") and.push({ ownerId: auth.user.id, status: "follow_up" });
    if (q.tab) and.push(tabWhere(q.tab));
    if (q.pending && q.pendingBy) and.push(pendingWhere(q.pending, q.pendingBy, new Date()));
    if (q.next) {
      const today = istDay(new Date());
      and.push({
        tasks: {
          some: {
            status: "open",
            dueAt:
              q.next === "today"
                ? { gte: istDayStart(today), lte: istDayEnd(today) }
                : { lt: istDayStart(today) },
          },
        },
      });
    }
    // "Needs attention" opens exactly what it counts (5 Dec 2026): the same query, for the same
    // people. A team lead sees their own team; admins and managers pick a team or everyone.
    if (q.attention) {
      const m = manageScope(auth);
      const teamId = m === "all" ? (q.attentionTeam ?? null) : m?.teamId ? m.teamId : null;
      const people =
        m === "all" || m?.teamId
          ? (await attentionPeople(teamId)).map((u) => u.id)
          : [auth.user.id];
      and.push(await attentionFilter(q.attention, people, new Date()));
    }
    if (q.q) {
      and.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { website: { contains: q.q, mode: "insensitive" } },
          { address: { contains: q.q, mode: "insensitive" } },
          ...phoneSearch(q.q).map((d) => ({ e164: { contains: d } })),
        ],
      });
    }
    return { AND: and };
  }

  function prospectOrder(
    sort: ProspectQuery["sort"] = "-createdAt",
  ): Prisma.ProspectOrderByWithRelationInput[] {
    switch (sort) {
      case "createdAt":
        return [{ createdAt: "asc" }, { id: "asc" }];
      case "name":
        return [{ name: "asc" }, { id: "asc" }];
      case "-rating":
        return [{ rating: { sort: "desc", nulls: "last" } }, { id: "asc" }];
      case "-reviewCount":
        return [{ reviewCount: { sort: "desc", nulls: "last" } }, { id: "asc" }];
      case "-lastActivityAt":
        return [{ lastActivityAt: { sort: "desc", nulls: "last" } }, { id: "asc" }];
      default:
        return [{ createdAt: "desc" }, { id: "asc" }];
    }
  }

  const prospectSelect = {
    id: true,
    name: true,
    category: true,
    e164: true,
    website: true,
    address: true,
    area: true,
    pincode: true,
    rating: true,
    reviewCount: true,
    mapsUrl: true,
    phoneType: true,
    status: true,
    lastOutcome: true,
    closedReason: true,
    lostReason: true,
    assignedAt: true,
    lastActivityAt: true,
    unansweredAttempts: true,
    qualifiedAt: true,
    convertedLeadId: true,
    createdAt: true,
    owner: { select: { id: true, name: true } },
    businessLine: { select: { id: true, name: true } },
    search: { select: { id: true, name: true } },
  } as const;

  /** The list's extra columns: the next step, and follow-ups outside the owner's lines. */
  const listSelect = {
    ...prospectSelect,
    domain: true,
    owner: { select: { id: true, name: true, businessLineIds: true } },
    tasks: {
      where: { status: "open" },
      orderBy: { dueAt: "asc" },
      take: 1,
      select: { type: true, dueAt: true },
    },
  } as const;

  const service = {
    blockLabels,
    /** Automatic call mode can be chosen only with a calling provider connected (§11.5 step 11) */
    automaticAvailable: deps.automaticAvailable,

    // ---------- Business lines and agents ----------

    async lines() {
      return prisma.businessLine.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
    },

    /** Teams for the Team performance picker. */
    async teams() {
      return prisma.team.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
    },

    async createLine(input: z.infer<typeof lineInputSchema>, meta: AuditMeta) {
      if (await prisma.businessLine.findUnique({ where: { name: input.name } }))
        throw new AppError("validation_failed", "Some fields are invalid.", {
          name: ["A business line with this name exists."],
        });
      const max = await prisma.businessLine.aggregate({ _max: { sortOrder: true } });
      const line = await prisma.businessLine.create({
        data: { ...input, sortOrder: (max._max.sortOrder ?? 0) + 1 },
      });
      await writeAudit(prisma, {
        ...meta,
        action: "business_line.created",
        entity: "business_line",
        entityId: line.id,
        after: input,
      });
      return line;
    },

    async updateLine(id: string, input: z.infer<typeof lineInputSchema>, meta: AuditMeta) {
      const before = await prisma.businessLine.findUnique({ where: { id } });
      if (!before) throw notFound("Business line");
      const clash = await prisma.businessLine.findUnique({ where: { name: input.name } });
      if (clash && clash.id !== id)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          name: ["A business line with this name exists."],
        });
      // A stage that leads still use cannot be removed, or those leads would have no stage.
      const keys = new Set(input.stages.map((s) => s.key));
      const used = await prisma.lead.groupBy({ by: ["stage"], where: { businessLineId: id } });
      const missing = used.map((u) => u.stage).filter((s) => !keys.has(s));
      if (missing.length)
        throw new AppError(
          "conflict",
          `Leads are still in these stages: ${missing.join(", ")}. Move them first.`,
        );
      const line = await prisma.$transaction(async (tx) => {
        const updated = await tx.businessLine.update({ where: { id }, data: input });
        // A rule of "with" or "without" sets every search of the line to match (owner decision,
        // 11 Dec 2026). Existing prospects keep their line; those that no longer match show the
        // "Outside line rule" badge.
        if (input.websiteRule && input.websiteRule !== "any")
          await tx.savedSearch.updateMany({
            where: { businessLineId: id },
            data: { website: searchWebsiteForRule[input.websiteRule] },
          });
        return updated;
      });
      await writeAudit(prisma, {
        ...meta,
        action: "business_line.updated",
        entity: "business_line",
        entityId: id,
        before: {
          name: before.name,
          stages: before.stages,
          active: before.active,
          websiteRule: before.websiteRule,
        },
        after: input,
      });
      return line;
    },

    /** Everyone who can work prospects, with their sourcing fields (Settings → Lead sourcing). */
    async agents(auth: AuthContext) {
      const m = manageScope(auth);
      if (!m) throw new AppError("forbidden", "You do not have permission to do this.");
      const s = await settings.sourcing();
      const users = await prisma.user.findMany({
        where: {
          status: "active",
          isBreakGlass: false,
          roleRef: agentRole,
          ...(m === "all" ? {} : m.teamId ? { teamId: m.teamId } : { id: auth.user.id }),
        },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          email: true,
          onDuty: true,
          mobileE164: true,
          businessLineIds: true,
          sourcingPaused: true,
          dailyLimitOverride: true,
          callMode: true,
          teamId: true,
          roleRef: { select: { name: true } },
          team: { select: { id: true, name: true } },
        },
      });
      const held = await prisma.prospect.groupBy({
        by: ["ownerId"],
        where: { status: "assigned", ownerId: { in: users.map((u) => u.id) } },
        _count: true,
      });
      return users.map(({ roleRef, teamId, ...u }) => ({
        ...u,
        role: roleRef.name,
        /** The lines distribution uses: the agent's own, or the default line */
        effectiveLineIds: linesOf(u, s),
        effectiveLimit: limitFor({ ...u, roleRef }, s),
        /** Untouched prospects held now, for the over-limit confirm (§3.18) */
        untouched: held.find((h) => h.ownerId === u.id)?._count ?? 0,
        /** The mode the agent works in now: their own, the default, or Manual when locked */
        effectiveCallMode: effectiveCallMode(
          (u.callMode as CallMode | null) ?? null,
          s.defaultCallMode,
          deps.automaticAvailable,
        ),
        /** Whether the caller may change this agent's call mode (§8) */
        canSetCallMode: canSetCallMode(
          { id: auth.user.id, teamId: auth.user.teamId, scope: m === "all" ? "all" : "team" },
          { id: u.id, teamId },
        ),
      }));
    },

    /**
     * Each agent's lines, on-duty status and limit override need sourcing.settings; pausing
     * sourcing for a person needs sourcing.manage (§11.5 step 5).
     */
    async updateAgent(
      auth: AuthContext,
      id: string,
      input: z.infer<typeof agentInputSchema>,
      meta: AuditMeta,
    ) {
      const m = manageScope(auth);
      const before = await prisma.user.findUnique({
        where: { id },
        select: {
          businessLineIds: true,
          onDuty: true,
          sourcingPaused: true,
          dailyLimitOverride: true,
          callMode: true,
          teamId: true,
        },
      });
      if (!before) throw notFound("User");
      // Admins and managers edit anyone; a team lead edits people in their own team.
      if (!m || (m !== "all" && (!m.teamId || before.teamId !== m.teamId)))
        throw new AppError("forbidden", "You do not have permission to do this.");
      if (input.callMode !== undefined) {
        // Nobody changes their own call mode (§8): a manager or team lead sets it for them.
        const allowed = canSetCallMode(
          {
            id: auth.user.id,
            teamId: auth.user.teamId,
            scope: m === "all" ? "all" : "team",
          },
          { id, teamId: before.teamId },
        );
        if (!allowed)
          throw new AppError(
            "forbidden",
            id === auth.user.id
              ? "You cannot change your own call mode. Your manager or team lead sets it."
              : "You do not have permission to do this.",
          );
        // Automatic is locked until a calling provider is connected on this server.
        if (input.callMode === "automatic" && !deps.automaticAvailable)
          throw new AppError("conflict", teamCallBlockLabels.automatic_unavailable);
      }
      if (input.businessLineIds) {
        const known = new Set(await lineIds());
        if (input.businessLineIds.some((l) => !known.has(l)))
          throw new AppError("validation_failed", "Some fields are invalid.", {
            businessLineIds: ["Business line not found."],
          });
      }
      const s = await settings.sourcing();
      await prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id }, data: input });
        // A line taken away (owner decision, 5 Dec 2026): the person's untouched prospects and
        // retries in it go back to the pool; their follow-ups stay with them, shown with a "Not
        // your line any more" badge.
        if (input.businessLineIds) {
          const keep = new Set(linesOf({ businessLineIds: input.businessLineIds }, s));
          const removed = linesOf(before, s).filter((l) => !keep.has(l));
          if (removed.length) {
            const back = await tx.prospect.findMany({
              where: {
                ownerId: id,
                status: { in: ["assigned", "retry"] },
                businessLineId: { in: removed },
              },
              select: { id: true },
            });
            await unassign(
              tx,
              back.map((p) => p.id),
              id,
              auth.user.id,
            );
          }
        }
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.agent_updated",
          entity: "user",
          entityId: id,
          before,
          after: input,
        });
      });
      // Putting an agent on duty, resuming them or changing their lines tops them up at once.
      if (input.onDuty === true || input.sourcingPaused === false || input.businessLineIds)
        await this.distribute().catch((err: unknown) => {
          logger.warn({ err }, "distribution after an agent change failed");
        });
    },

    // ---------- Saved searches and runs ----------

    async searches(auth: AuthContext) {
      const lines = await searchLines(auth);
      const rows = await prisma.savedSearch.findMany({
        where: lines ? { businessLineId: { in: lines } } : {},
        orderBy: { createdAt: "desc" },
        include: {
          businessLine: { select: { id: true, name: true } },
          runs: { orderBy: { createdAt: "desc" }, take: 1 },
        },
      });
      const s = await settings.sourcing();
      // The same query as the list the card links to, so the number always matches it (owner
      // decision, 11 Dec 2026).
      const counts = await Promise.all(
        rows.map(async (r) =>
          prisma.prospect.count({ where: await prospectWhere(auth, { search: r.id }) }),
        ),
      );
      // Runs waiting for review, oldest first, with the prospects each holds back (§3.17).
      const pending = await prisma.sourcingRun.findMany({
        where: { searchId: { in: rows.map((r) => r.id) }, review: "pending" },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          searchId: true,
          _count: { select: { prospects: { where: { status: "review" } } } },
        },
      });
      const waiting = (searchId: string) => {
        const runs = pending.filter((p) => p.searchId === searchId);
        return {
          runs: runs.length,
          prospects: runs.reduce((n, p) => n + p._count.prospects, 0),
          firstRunId: runs[0]?.id ?? null,
        };
      };
      return rows.map(({ runs, ...r }, i) => ({
        ...r,
        estimateUsd: usd(sizedEstimateMicro(r, s)),
        nextArea: r.areas.length ? r.areas[r.nextAreaIndex % r.areas.length] : null,
        lastRun: runs[0] ? runView(runs[0]) : null,
        prospects: counts[i] ?? 0,
        waiting: waiting(r.id),
      }));
    },

    /** A search outside a team lead's lines reads as not found, as other scoped records do. */
    async assertSearch(auth: AuthContext, id: string) {
      const row = await prisma.savedSearch.findUnique({
        where: { id },
        select: { businessLineId: true },
      });
      const lines = await searchLines(auth);
      if (!row || (lines && !lines.includes(row.businessLineId))) throw notFound("Search");
    },

    async search(id: string) {
      const row = await prisma.savedSearch.findUnique({
        where: { id },
        include: {
          businessLine: { select: { id: true, name: true } },
          runs: { orderBy: { createdAt: "desc" }, take: 20 },
        },
      });
      if (!row) throw notFound("Search");
      const s = await settings.sourcing();
      return {
        ...row,
        runs: row.runs.map(runView),
        estimateUsd: usd(sizedEstimateMicro(row, s)),
        nextArea: row.areas.length ? row.areas[row.nextAreaIndex % row.areas.length] : null,
      };
    },

    async saveSearch(auth: AuthContext, id: string | null, input: SearchInput, meta: AuditMeta) {
      const lines = await searchLines(auth);
      if (lines && !lines.includes(input.businessLineId))
        throw new AppError(
          "forbidden",
          "You can only manage searches for your team's business lines.",
        );
      const s = await settings.sourcing();
      const line = await prisma.businessLine.findUnique({ where: { id: input.businessLineId } });
      if (!line)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          businessLineId: ["Business line not found."],
        });
      // A line with a website rule sets the search's option whatever the input says (owner
      // decision, 11 Dec 2026). Only a line with rule "any" lets the search choose; a new search
      // then starts with "all" and an edit keeps its own.
      const rule = websiteRuleSchema.catch("any").parse(line.websiteRule);
      const current = id
        ? await prisma.savedSearch.findUnique({ where: { id }, select: { website: true } })
        : null;
      const website =
        rule !== "any"
          ? searchWebsiteForRule[rule]
          : (input.website ?? current?.website ?? searchWebsiteForRule[rule]);
      const data = {
        ...input,
        website,
        maxPlaces: input.maxPlaces ?? s.defaultMaxPlaces,
        // Company-size enrichment stays 0 until the Phase 9 lawyer review turns it on.
        enrichmentRecords: s.companySizeEnrichment ? input.enrichmentRecords : 0,
        actor: GOOGLE_MAPS_ACTOR,
      };
      if (id) {
        const before = await prisma.savedSearch.findUnique({ where: { id } });
        if (!before) throw notFound("Search");
        const row = await prisma.savedSearch.update({ where: { id }, data });
        await writeAudit(prisma, {
          ...meta,
          action: "sourcing.search_updated",
          entity: "saved_search",
          entityId: id,
          before: { ...before, createdAt: undefined, updatedAt: undefined },
          after: data,
        });
        return row;
      }
      // New searches start with the schedule off (§11.5 step 1).
      const row = await prisma.savedSearch.create({
        data: { ...data, schedule: "off", createdById: auth.user.id },
      });
      await writeAudit(prisma, {
        ...meta,
        action: "sourcing.search_created",
        entity: "saved_search",
        entityId: row.id,
        after: data,
      });
      return row;
    },

    async deleteSearch(id: string, meta: AuditMeta) {
      const row = await prisma.savedSearch.findUnique({ where: { id } });
      if (!row) throw notFound("Search");
      await prisma.savedSearch.delete({ where: { id } });
      await writeAudit(prisma, {
        ...meta,
        action: "sourcing.search_deleted",
        entity: "saved_search",
        entityId: id,
        before: { name: row.name },
      });
    },

    /** What a run would cost and whether it may start, shown before every run (§11.5 step 2). */
    async estimate(id: string, now = new Date()) {
      const search = await prisma.savedSearch.findUnique({ where: { id } });
      if (!search) throw notFound("Search");
      const s = await settings.sourcing();
      const sp = await spend(prisma, now, await realUsage());
      const block = !deps.apify
        ? "apify_not_configured"
        : !deps.webhookUrl
          ? "webhook_not_configured"
          : runBlock(sp.spentMicro, s);
      const capMicro = effectiveCapMicroUsd(s.runCapUsd);
      const asked = placesPerTerm(search);
      // The run is sized to the cap at the start (11 Dec 2026), so the estimate is for that size.
      const perTerm = fitPlacesPerTerm(asked, capMicro, search, s);
      const estimate = runCostMicroUsd({ ...search, maxPlaces: perTerm }, s);
      const fit = maxPlacesForCap(capMicro, search, s);
      const area = search.areas.length
        ? (search.areas[search.nextAreaIndex % search.areas.length] ?? null)
        : null;
      const searchedAt = area
        ? ((search.areaSearchedAt ?? {}) as Record<string, string>)[area]
        : undefined;
      // What past runs of this search kept: the share of places that became callable prospects.
      // "created" never includes no-phone places (11 Dec 2026; the migration fixed older runs).
      const past = await prisma.sourcingRun.aggregate({
        where: { searchId: id, status: { in: ["succeeded", "aborted"] } },
        _sum: { placesFound: true, created: true },
      });
      const found = past._sum.placesFound ?? 0;
      const callable = past._sum.created ?? 0;
      return {
        estimateUsd: usd(estimate),
        capUsd: s.runCapUsd,
        /** The search asks for more than the cap pays for, so the run is made smaller */
        capLimitsRun: perTerm < asked,
        /** The most places the per-run cap pays for, start fee included */
        maxPlacesForCap: fit,
        placesAsked: perTerm * search.searchTerms.length,
        placesPerTerm: perTerm,
        /** Share of places found that became callable prospects in past runs, or null */
        pastYield: found ? Math.max(0, callable) / found : null,
        spentUsd: usd(sp.spentMicro),
        apifyUsedUsd: sp.apifyMicro === null ? null : usd(sp.apifyMicro),
        heldUsd: usd(sp.heldMicro),
        cycleEnd: sp.cycleEnd,
        budgetUsd: s.monthlyBudgetUsd,
        remainingUsd: Math.max(0, usd(Math.round(s.monthlyBudgetUsd * MICRO) - sp.spentMicro)),
        area,
        /** When this area was last searched to completion, to warn about paying for duplicates */
        areaSearchedAt: searchedAt ?? null,
        block,
        reason: block ? blockLabels[block] : null,
      };
    },

    /**
     * Starts one run (§11.5 steps 2–3): the next area, Apify's maxTotalChargeUsd set to the
     * per-run cap, an ad-hoc webhook, and the cap held against the monthly budget until Apify
     * reports what it charged. No run starts once the budget is reached.
     */
    async startRun(
      searchId: string,
      trigger: "manual" | "schedule",
      actorId: string | null,
      meta: AuditMeta | null,
      now = new Date(),
      /** Refill: the area to search; the run is sized so its estimate fits under the cap */
      refillAreaName?: string,
    ) {
      const apify = deps.apify;
      if (!apify) throw new AppError("service_unavailable", blockLabels.apify_not_configured);
      if (!deps.webhookUrl)
        throw new AppError("service_unavailable", blockLabels.webhook_not_configured);
      const s = await settings.sourcing();
      const capMicro = effectiveCapMicroUsd(s.runCapUsd);
      // Read outside the lock: an HTTP call must not hold the database lock.
      const real = await realUsage();
      const run = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
        const search = await tx.savedSearch.findUnique({ where: { id: searchId } });
        if (!search) throw notFound("Search");
        if (!search.areas.length) throw new AppError("conflict", "Add an area to this search.");
        const block = runBlock((await spend(tx, now, real)).spentMicro, s);
        if (block) throw new AppError("conflict", blockLabels[block], { block });
        const at = refillAreaName ? search.areas.indexOf(refillAreaName) : -1;
        const index = at >= 0 ? at : search.nextAreaIndex % search.areas.length;
        const area = search.areas[index] ?? "";
        await tx.savedSearch.update({
          where: { id: searchId },
          data: { nextAreaIndex: (index + 1) % search.areas.length },
        });
        // Every run is sized to fit under the cap, start fee included, so it finishes and its
        // area counts as searched (owner decision, 11 Dec 2026).
        const maxPlaces = fitPlacesPerTerm(placesPerTerm(search), capMicro, search, s);
        await ledger(tx, capMicro, now);
        const created = await tx.sourcingRun.create({
          data: {
            searchId,
            area,
            trigger,
            estimateMicroUsd: runCostMicroUsd({ ...search, maxPlaces }, s),
            capMicroUsd: capMicro,
            ledgerMicroUsd: capMicro,
            startedById: actorId,
            // "Run now" waits for review before its prospects go out; the refill does not.
            review: trigger === "manual" ? "pending" : null,
          },
          include: { search: true },
        });
        return { ...created, sizedMaxPlaces: maxPlaces };
      });
      try {
        const started = await apify.startRun({
          actor: run.search.actor,
          input: actorInput(
            { ...run.search, maxPlaces: run.sizedMaxPlaces },
            run.area,
            s.companySizeEnrichment,
          ),
          maxTotalChargeUsd: capMicro / MICRO,
          webhookUrl: deps.webhookUrl,
        });
        await prisma.sourcingRun.update({
          where: { id: run.id },
          data: { providerRunId: started.id, datasetId: started.datasetId, status: "running" },
        });
      } catch (err) {
        // Apify refused the run: nothing was charged, so the hold is released.
        const message =
          err instanceof ApifyError
            ? `${err.message}${err.type !== "error" ? ` (${err.type})` : ""}`
            : err instanceof Error
              ? err.message
              : "Apify refused the run";
        await prisma.$transaction(async (tx) => {
          await tx.sourcingRun.update({
            where: { id: run.id },
            data: {
              status: "refused",
              // Only a run that started can wait for review (owner decision, 11 Dec 2026).
              review: null,
              error: message.slice(0, 500),
              ledgerMicroUsd: 0,
              chargedMicroUsd: 0,
              finishedAt: new Date(),
            },
          });
          await ledger(tx, -capMicro, now);
        });
        logger.warn({ runId: run.id, err }, "apify refused a run");
        if (meta)
          await writeAudit(prisma, {
            ...meta,
            action: "sourcing.run_refused",
            entity: "sourcing_run",
            entityId: run.id,
            after: { searchId, area: run.area, error: message.slice(0, 200) },
          });
        throw new AppError(
          "service_unavailable",
          `Apify refused the run: ${message.slice(0, 300)}`,
        );
      }
      if (meta)
        await writeAudit(prisma, {
          ...meta,
          action: "sourcing.run_started",
          entity: "sourcing_run",
          entityId: run.id,
          after: {
            searchId,
            area: run.area,
            capUsd: capMicro / MICRO,
            estimateUsd: usd(run.estimateMicroUsd),
          },
        });
      await budgetAlerts(now);
      return runView(await prisma.sourcingRun.findUniqueOrThrow({ where: { id: run.id } }));
    },

    /**
     * A stored Apify webhook (§11.5 step 3). The body is never trusted: only the run id is read
     * from it, and the run and its dataset are fetched from Apify with APIFY_TOKEN.
     */
    async processWebhook({ eventId }: { eventId: string }) {
      const event = await prisma.webhookEvent.findUnique({ where: { id: eventId } });
      if (!event || event.status === "processed") return;
      const runId = (event.payload as { runId?: string }).runId ?? "";
      try {
        await this.syncRun(runId);
        await prisma.webhookEvent.update({
          where: { id: eventId },
          data: { status: "processed", processedAt: new Date(), error: null },
        });
      } catch (err) {
        await prisma.webhookEvent.update({
          where: { id: eventId },
          data: {
            status: "failed",
            error: err instanceof Error ? err.message.slice(0, 500) : "Failed",
          },
        });
        throw err;
      }
    },

    /** Fetches one run from Apify and, once it has finished, imports its places. */
    async syncRun(providerRunId: string, now = new Date()) {
      const apify = deps.apify;
      if (!apify) throw new AppError("service_unavailable", blockLabels.apify_not_configured);
      const run = await prisma.sourcingRun.findUnique({ where: { providerRunId } });
      if (!run) {
        logger.warn({ providerRunId }, "apify webhook for an unknown run");
        return;
      }
      if (!["running", "starting"].includes(run.status)) return;
      const remote = await apify.getRun(providerRunId);
      const finished: Record<string, string> = {
        SUCCEEDED: "succeeded",
        FAILED: "failed",
        ABORTED: "aborted",
        "TIMED-OUT": "timed_out",
      };
      const final = finished[remote.status];
      if (!final) {
        await prisma.sourcingRun.update({ where: { id: run.id }, data: { updatedAt: now } });
        return;
      }
      // Claim the run, so a webhook and the sweep never import it twice.
      const claimed = await prisma.sourcingRun.updateMany({
        where: { id: run.id, status: { in: ["running", "starting"] } },
        data: { status: "importing" },
      });
      if (!claimed.count) return;
      const charged = Math.round((remote.usageTotalUsd ?? run.capMicroUsd / MICRO) * MICRO);
      const datasetId = remote.datasetId ?? run.datasetId;
      // A run stopped at its charge cap still has the places it scraped; import them.
      const items = datasetId ? await apify.datasetItems(datasetId, MAX_ITEMS) : [];
      const counts = await this.importPlaces(run.id, items);
      if (final !== "succeeded")
        logger.warn(
          { runId: run.id, providerRunId, status: remote.status },
          "apify run ended early",
        );
      await prisma.$transaction(async (tx) => {
        await tx.sourcingRun.update({
          where: { id: run.id },
          data: {
            ...counts,
            status: final,
            // A failed or timed-out run with nothing new has nothing to review.
            ...((final === "failed" || final === "timed_out") && !counts.created
              ? { review: null }
              : {}),
            datasetId,
            chargedMicroUsd: charged,
            ledgerMicroUsd: charged,
            finishedAt: now,
            error:
              final === "aborted"
                ? "Stopped by Apify, usually at the per-run charge cap. The places found so far were imported."
                : final !== "succeeded"
                  ? `Apify reported ${remote.status}.`
                  : null,
          },
        });
        await ledger(tx, charged - run.ledgerMicroUsd, now);
        // Only a run that finished counts its area as searched; one stopped at the cap is retried.
        if (final === "succeeded") {
          const search = await tx.savedSearch.findUnique({
            where: { id: run.searchId },
            select: { areaSearchedAt: true },
          });
          const dates = { ...((search?.areaSearchedAt ?? {}) as Record<string, string>) };
          dates[run.area] = now.toISOString();
          await tx.savedSearch.update({
            where: { id: run.searchId },
            data: { areaSearchedAt: dates },
          });
        }
      });
      await budgetAlerts(now);
      // A reviewed "Run now" goes out only when someone releases it.
      if (counts.created && run.review !== "pending") await this.distribute(now);
      // A refill run that left its line short starts the next area.
      if (run.trigger === "schedule")
        await this.refill(now).catch((err: unknown) => {
          logger.warn({ err }, "refill after a run failed");
        });
    },

    /**
     * Imports scraped places as prospects (§11.5 step 3): E.164 phones, closed places dropped,
     * de-duplicated on place ID, phone and website domain against prospects and contacts, and a
     * suppressed phone stored closed as "Do not contact". Places with no phone are skipped and
     * recorded on the run (owner decision, 11 Dec 2026).
     */
    async importPlaces(runId: string, items: ApifyPlace[]) {
      const run = await prisma.sourcingRun.findUniqueOrThrow({
        where: { id: runId },
        include: { search: { select: { id: true, businessLineId: true, website: true } } },
      });
      const line = run.search.businessLineId;
      const rows = items.map((p) => ({
        place: p,
        keys: {
          placeId: p.placeId?.trim() || null,
          e164: placePhone(p),
          domain: websiteDomain(p.website),
        },
      }));
      const ids = rows.flatMap((r) => (r.keys.placeId ? [r.keys.placeId] : []));
      const phones = rows.flatMap((r) => (r.keys.e164 ? [r.keys.e164] : []));
      const domains = rows.flatMap((r) => (r.keys.domain ? [r.keys.domain] : []));
      // Duplicates are checked within the run's business line only (owner decision, 4 Dec 2026):
      // a place one line closed can still be a prospect for another. Discarded places count, so
      // a reviewed run that was thrown away is never imported again.
      const sel = { id: true, placeId: true, e164: true, domain: true } as const;
      const [byPlace, byPhone, byDomain, contactPhones, companies, suppressions] =
        await Promise.all([
          prisma.prospect.findMany({
            where: { businessLineId: line, placeId: { in: ids } },
            select: sel,
          }),
          prisma.prospect.findMany({
            where: { businessLineId: line, e164: { in: phones } },
            select: sel,
          }),
          prisma.prospect.findMany({
            where: { businessLineId: line, domain: { in: domains } },
            select: sel,
          }),
          prisma.contactPhone.findMany({
            where: { e164: { in: phones } },
            select: { e164: true, contactId: true },
          }),
          prisma.company.findMany({ where: { website: { not: null } }, select: { website: true } }),
          prisma.suppression.findMany({ where: { e164: { in: phones } }, select: { e164: true } }),
        ]);
      const known: KnownKeys = {
        prospectPlaceIds: new Set(byPlace.flatMap((x) => (x.placeId ? [x.placeId] : []))),
        prospectPhones: new Set(byPhone.flatMap((x) => (x.e164 ? [x.e164] : []))),
        prospectDomains: new Set(byDomain.flatMap((x) => (x.domain ? [x.domain] : []))),
        contactPhones: new Set(contactPhones.map((x) => x.e164)),
        contactDomains: new Set(companies.flatMap((c) => websiteDomain(c.website) ?? [])),
      };
      const existing = [...byPlace, ...byPhone, ...byDomain];
      const matchOf = (keys: DedupKeys, on: MatchedOn) =>
        existing.find((x) =>
          on === "place"
            ? x.placeId === keys.placeId
            : on === "phone"
              ? x.e164 === keys.e164
              : x.domain === keys.domain,
        )?.id ?? null;
      const suppressed = new Set(suppressions.flatMap((x) => (x.e164 ? [x.e164] : [])));
      // The line's website rule decides which places belong to it (owner decision, 11 Dec 2026).
      const lineRule = (await lineRules()).get(line) ?? "any";
      const counts = {
        placesFound: items.length,
        created: 0,
        duplicates: 0,
        existingContact: 0,
        closedDropped: 0,
        suppressed: 0,
        noPhone: 0,
        websiteDropped: 0,
      };
      // A "Run now" waits for review before anything goes out (owner decision, 4 Dec 2026).
      const reviewing = run.review === "pending";
      const data: Prisma.ProspectCreateManyInput[] = [];
      const record: Prisma.SourcingRunPlaceCreateManyInput[] = [];
      for (const { place, keys } of rows) {
        const d = decidePlace(place, keys, known, suppressed, run.search.website, lineRule);
        const base = {
          runId: run.id,
          placeId: keys.placeId,
          name: (place.title ?? "Unnamed place").slice(0, 200),
          e164: keys.e164,
          website: place.website?.slice(0, 500) ?? null,
          category: place.categoryName?.slice(0, 120) ?? null,
        };
        if (d.action === "drop_closed") {
          counts.closedDropped++;
          record.push({ ...base, decision: "closed" });
        } else if (d.action === "no_phone") {
          // Never stored as a prospect (owner decision, 11 Dec 2026); listed on the review page.
          counts.noPhone++;
          record.push({ ...base, decision: "no_phone" });
        } else if (d.action === "website_filter") {
          counts.websiteDropped++;
          record.push({ ...base, decision: "website_filter" });
        } else if (d.action === "existing_contact") {
          counts.existingContact++;
          record.push({
            ...base,
            decision: "existing_contact",
            matchedOn: d.matchedOn,
            contactId:
              contactPhones.find((c) => c.e164 === keys.e164 && d.matchedOn === "phone")
                ?.contactId ?? null,
          });
        } else if (d.action === "duplicate") {
          counts.duplicates++;
          record.push({
            ...base,
            decision: "duplicate",
            matchedOn: d.matchedOn,
            prospectId: matchOf(keys, d.matchedOn),
          });
        } else {
          counts.created++;
          if (d.suppressed) counts.suppressed++;
          record.push({ ...base, decision: "created" });
          data.push({
            businessLineId: line,
            searchId: run.search.id,
            runId: run.id,
            placeId: keys.placeId,
            name: base.name,
            category: base.category,
            categories: (place.categories ?? []).slice(0, 10),
            phoneRaw: (place.phone ?? place.phoneUnformatted)?.slice(0, 40) ?? null,
            e164: keys.e164,
            phoneType: keys.e164 ? phoneType(keys.e164) : null,
            website: base.website,
            domain: keys.domain,
            address: place.address?.slice(0, 300) ?? null,
            area: (place.neighborhood ?? run.area).slice(0, 120),
            pincode: pincodeOf(place),
            rating: typeof place.totalScore === "number" ? place.totalScore : null,
            reviewCount: typeof place.reviewsCount === "number" ? place.reviewsCount : null,
            mapsUrl: place.url?.slice(0, 500) ?? null,
            ...(d.suppressed
              ? { status: "closed", closedReason: "do_not_contact", lastOutcome: "do_not_contact" }
              : reviewing
                ? { status: "review" }
                : {}),
          });
        }
      }
      // skipDuplicates covers a place ID another import stored in the same line at the same moment.
      if (data.length) await prisma.prospect.createMany({ data, skipDuplicates: true });
      if (record.length) await prisma.sourcingRunPlace.createMany({ data: record });
      return counts;
    },

    /** One run with every place it returned and what the import did, for the review page. */
    async runDetail(auth: AuthContext, runId: string) {
      const run = await prisma.sourcingRun.findUnique({
        where: { id: runId },
        include: {
          search: { select: { id: true, name: true, businessLineId: true, website: true } },
          places: { orderBy: [{ decision: "asc" }, { name: "asc" }], take: 2_000 },
        },
      });
      if (!run) throw notFound("Run");
      await this.assertSearch(auth, run.searchId);
      const duplicateIds = run.places.flatMap((p) => (p.prospectId ? [p.prospectId] : []));
      const owners = await prisma.prospect.findMany({
        where: { id: { in: duplicateIds } },
        select: {
          id: true,
          status: true,
          owner: { select: { id: true, name: true } },
          businessLine: { select: { name: true } },
        },
      });
      const prospects = await prisma.prospect.findMany({
        where: { runId: run.id },
        select: {
          id: true,
          placeId: true,
          name: true,
          e164: true,
          phoneType: true,
          status: true,
          website: true,
        },
        orderBy: { name: "asc" },
        take: 2_000,
      });
      return {
        run: runView(run),
        search: run.search,
        review: run.review,
        reviewedAt: run.reviewedAt,
        places: run.places.map((p) => ({
          ...p,
          existing: owners.find((o) => o.id === p.prospectId) ?? null,
        })),
        prospects,
      };
    },

    /**
     * Release, assign to one person, or discard a reviewed "Run now" (owner decision, 4 Dec
     * 2026). Apify charged for every place already, so discarding saves nothing; discarded places
     * are kept so they are never bought and imported again.
     */
    async reviewRun(
      auth: AuthContext,
      runId: string,
      input: z.infer<typeof reviewInputSchema>,
      meta: AuditMeta,
    ) {
      const run = await prisma.sourcingRun.findUnique({ where: { id: runId } });
      if (!run) throw notFound("Run");
      await this.assertSearch(auth, run.searchId);
      if (run.review !== "pending")
        throw new AppError("conflict", "This run has been reviewed already.");
      if (!["succeeded", "aborted", "failed", "timed_out"].includes(run.status))
        throw new AppError("conflict", "Wait for the run to finish before reviewing it.");
      const now = new Date();
      const s = await settings.sourcing();
      let assignee: {
        name: string;
        dailyLimitOverride: number | null;
        roleRef: { name: string };
      } | null = null;
      if (input.action === "assign") {
        const m = manageScope(auth);
        const owner = await prisma.user.findFirst({
          where: {
            id: input.ownerId,
            status: "active",
            roleRef: agentRole,
            ...(m === "all" || !m ? {} : { teamId: m.teamId }),
          },
          select: {
            name: true,
            businessLineIds: true,
            dailyLimitOverride: true,
            roleRef: { select: { name: true } },
          },
        });
        if (!owner)
          throw new AppError("validation_failed", "Some fields are invalid.", {
            ownerId: ["Choose an active colleague who works prospects."],
          });
        assignee = owner;
        // The person must have the search's line (owner decision, 5 Dec 2026).
        const search = await prisma.savedSearch.findUniqueOrThrow({
          where: { id: run.searchId },
          select: { businessLineId: true },
        });
        if (!linesOf(owner, s).includes(search.businessLineId))
          throw new AppError("validation_failed", "Some fields are invalid.", {
            ownerId: ["This person doesn't have this search's business line."],
          });
      }
      const limit = assignee ? limitFor(assignee, s) : 0;
      const result = await prisma.$transaction(async (tx) => {
        let assigned = 0;
        const claimed = await tx.sourcingRun.updateMany({
          where: { id: runId, review: "pending" },
          data: {
            review:
              input.action === "release"
                ? "released"
                : input.action === "assign"
                  ? "assigned"
                  : "discarded",
            reviewedById: auth.user.id,
            reviewedAt: now,
          },
        });
        if (!claimed.count) throw new AppError("conflict", "This run has been reviewed already.");
        const waiting = await tx.prospect.findMany({
          where: { runId, status: "review" },
          select: { id: true, e164: true, domain: true, businessLineId: true },
        });
        if (input.action === "discard") {
          await tx.prospect.updateMany({
            where: { id: { in: waiting.map((p) => p.id) } },
            data: { status: "discarded" },
          });
        } else {
          await tx.prospect.updateMany({
            where: { id: { in: waiting.map((p) => p.id) } },
            data: { status: "pool" },
          });
          if (input.action === "assign") {
            // Only prospects with a phone that match the line's website rule, and only up to the
            // person's room under their limit; the rest stay in the pool (owner decision,
            // 11 Dec 2026). The distribution lock keeps the count right.
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
            const rules = await lineRules(tx);
            const holding = await tx.prospect.count({
              where: { ownerId: input.ownerId, status: "assigned" },
            });
            const room = Math.max(0, limit - holding);
            const callable = waiting
              .filter(
                (p) => p.e164 && matchesWebsiteRule(p.domain, rules.get(p.businessLineId) ?? "any"),
              )
              .slice(0, room)
              .map((p) => p.id);
            await assignTo(tx, callable, input.ownerId, "manual", auth.user.id, now);
            assigned = callable.length;
          }
        }
        await writeAudit(tx, {
          ...meta,
          action: `sourcing.run_${input.action === "release" ? "released" : input.action === "assign" ? "assigned" : "discarded"}`,
          entity: "sourcing_run",
          entityId: runId,
          after: {
            prospects: waiting.length,
            ...(input.action === "assign" ? { ownerId: input.ownerId, assigned } : {}),
          },
        });
        return { prospects: waiting.length, assigned };
      });
      if (input.action === "assign" && input.ownerId !== auth.user.id && result.assigned)
        await notifications.notify(prisma, {
          userId: input.ownerId,
          kind: "sourcing",
          title: `${String(result.assigned)} prospect${result.assigned === 1 ? "" : "s"} assigned to you`,
          link: "/sourcing/prospects/?view=mine",
        });
      if (input.action === "release") await this.distribute(now);
      return {
        prospects: result.prospects,
        ...(assignee
          ? {
              assigned: result.assigned,
              pooled: result.prospects - result.assigned,
              owner: { name: assignee.name, limit },
            }
          : {}),
      };
    },

    /**
     * Apify's first report after a run can still be preliminary (its API docs). A few minutes
     * after a run finishes, its charge is read once more and the ledger corrected.
     */
    async settleCharges(now = new Date()) {
      const apify = deps.apify;
      if (!apify) return;
      const runs = await prisma.sourcingRun.findMany({
        where: {
          providerRunId: { not: null },
          chargeCheckedAt: null,
          finishedAt: { lt: new Date(now.getTime() - POLL_AFTER_MS) },
          status: { in: ["succeeded", "aborted", "failed", "timed_out"] },
        },
        take: 5,
      });
      for (const r of runs) {
        try {
          const remote = await apify.getRun(r.providerRunId ?? "");
          const charged =
            remote.usageTotalUsd === null
              ? r.ledgerMicroUsd
              : Math.round(remote.usageTotalUsd * MICRO);
          await prisma.$transaction(async (tx) => {
            await tx.sourcingRun.update({
              where: { id: r.id },
              data: { chargedMicroUsd: charged, ledgerMicroUsd: charged, chargeCheckedAt: now },
            });
            await ledger(tx, charged - r.ledgerMicroUsd, r.finishedAt ?? now);
          });
        } catch (err) {
          logger.warn({ err, runId: r.providerRunId }, "apify charge check failed; retried later");
        }
      }
    },

    /**
     * Prospects imported before phone types existed get theirs (owner decision, 4 Dec 2026). The
     * type needs libphonenumber's metadata, so it cannot be set in the migration's SQL; the
     * worker fills a batch each minute until none is left.
     */
    async backfillPhoneTypes(batch = 500) {
      const rows = await prisma.prospect.findMany({
        where: { e164: { not: null }, phoneType: null },
        select: { id: true, e164: true },
        take: batch,
      });
      for (const r of rows)
        await prisma.prospect.update({
          where: { id: r.id },
          // A number that no longer parses still gets a value, so it is not picked again.
          data: { phoneType: (r.e164 ? phoneType(r.e164) : null) ?? "other" },
        });
      return rows.length;
    },

    /** Runs still waiting for Apify's webhook are checked directly (a missed webhook). */
    async pollRuns(now = new Date()) {
      const stuck = await prisma.sourcingRun.findMany({
        where: {
          status: "running",
          providerRunId: { not: null },
          updatedAt: { lt: new Date(now.getTime() - POLL_AFTER_MS) },
        },
        take: 5,
        select: { providerRunId: true },
      });
      for (const r of stuck) {
        try {
          await this.syncRun(r.providerRunId ?? "", now);
        } catch (err) {
          logger.warn({ err, runId: r.providerRunId }, "apify run check failed; retried later");
        }
      }
    },

    // ---------- Distribution (§11.5 step 5) ----------

    /**
     * Tops every eligible agent up to their daily limit. Runs after each import, after a review
     * release, on duty-on and daily, on working days only (owner decision, 11 Dec 2026). A
     * manager's manual "Distribute" passes `force` and runs on any day.
     */
    async distribute(now = new Date(), opts: { force?: boolean } = {}) {
      if (!opts.force && !isWorkingDay(await settings.hours(), now)) return { assigned: 0 };
      const s = await settings.sourcing();
      const agents = await eligibleAgents(s);
      if (!agents.length) return { assigned: 0 };
      const room = agents.reduce((n, a) => n + Math.max(0, a.limit - a.untouched), 0);
      if (!room) return { assigned: 0 };
      const rules = await lineRules();
      const result = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
        // Loaded per line, so one line's older pool can't crowd out another line's share of the
        // limit (owner decision, 11 Dec 2026). Each line's website rule is in the query (5 Dec).
        const lineIdsWanted = [...new Set(agents.flatMap((a) => a.lines))];
        const pool = (
          await Promise.all(
            lineIdsWanted.map((lineId) =>
              tx.prospect.findMany({
                where: {
                  status: "pool",
                  e164: { not: null },
                  businessLineId: lineId,
                  ...websiteRuleWhere(rules.get(lineId) ?? "any"),
                },
                orderBy: [{ recycled: "desc" }, { createdAt: "asc" }],
                take: Math.min(room * 4, 5_000),
                select: {
                  id: true,
                  businessLineId: true,
                  recycled: true,
                  previousOwnerIds: true,
                  createdAt: true,
                },
              }),
            ),
          )
        )
          .flat()
          .sort(
            (a, b) =>
              Number(b.recycled) - Number(a.recycled) ||
              a.createdAt.getTime() - b.createdAt.getTime(),
          );
        const last = await tx.setting.findUnique({ where: { key: "sourcing.rr.last" } });
        const plan = planDistribution(
          agents,
          pool,
          typeof last?.value === "string" ? last.value : null,
        );
        const byAgent = new Map<string, string[]>();
        for (const [pid, aid] of plan) byAgent.set(aid, [...(byAgent.get(aid) ?? []), pid]);
        for (const [aid, pids] of byAgent) await assignTo(tx, pids, aid, "distribution", null, now);
        const lastAgent = [...plan.values()].at(-1);
        if (lastAgent)
          await tx.setting.upsert({
            where: { key: "sourcing.rr.last" },
            create: { key: "sourcing.rr.last", value: lastAgent },
            update: { value: lastAgent },
          });
        for (const [aid, pids] of byAgent)
          await notifications.notify(tx, {
            userId: aid,
            kind: "sourcing",
            title: `${String(pids.length)} new prospect${pids.length === 1 ? "" : "s"} to call`,
            link: "/sourcing/prospects/?view=mine",
          });
        return plan.size;
      });
      return { assigned: result };
    },

    /**
     * A prospect with no activity for the set number of working days returns to the pool, marked
     * recycled so it goes out first next time, never to its previous owner (§11.5 step 5; working
     * days from 11 Dec 2026). The database can't count working days, so candidates load with the
     * calendar bound and are then filtered.
     */
    async recycle(now = new Date()) {
      const s = await settings.sourcing();
      const hours = await settings.hours();
      const candidates = await prisma.prospect.findMany({
        where: {
          status: { in: ["assigned", "follow_up", "retry"] },
          lastActivityAt: { lt: new Date(now.getTime() - s.recycleDays * DAY_MS) },
          // An open next step (callback, send info, meeting), due or overdue, keeps the prospect
          // with its agent; an overdue one shows in "Needs attention" instead (4 Dec 2026). A
          // prospect in a call now is never taken away (5 Dec 2026).
          AND: [
            { NOT: { tasks: { some: { status: "open" } } } },
            { NOT: { calls: { some: inCallWhere(now) } } },
          ],
        },
        select: { id: true, ownerId: true, previousOwnerIds: true, lastActivityAt: true },
        take: 5_000,
      });
      const stale = candidates.filter(
        (p) => p.lastActivityAt && isStale(hours, p.lastActivityAt, s.recycleDays, now),
      );
      for (const p of stale) {
        await prisma.$transaction(async (tx) => {
          await tx.prospect.update({
            where: { id: p.id },
            data: {
              status: "pool",
              ownerId: null,
              recycled: true,
              previousOwnerIds: p.ownerId
                ? [...new Set([...p.previousOwnerIds, p.ownerId])]
                : p.previousOwnerIds,
              assignedAt: null,
              lastActivityAt: now,
            },
          });
          await tx.prospectEvent.create({
            data: { prospectId: p.id, userId: p.ownerId, kind: "recycled" },
          });
          await tx.task.updateMany({
            where: { prospectId: p.id, status: "open" },
            data: { status: "done", completedAt: now },
          });
        });
      }
      return { recycled: stale.length };
    },

    /** "Get more" (§11.5 step 5): an agent with no untouched prospects pulls extra. */
    async getMore(auth: AuthContext, meta: AuditMeta, now = new Date()) {
      if (!worksProspects(auth.permissions, auth.user.roleName))
        throw new AppError(
          "forbidden",
          "Only lead-generation agents receive prospects. Admins and managers assign them.",
        );
      const s = await settings.sourcing();
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: auth.user.id },
        select: {
          businessLineIds: true,
          sourcingPaused: true,
          dailyLimitOverride: true,
          roleRef: { select: { name: true } },
        },
      });
      if (user.sourcingPaused)
        throw new AppError("conflict", "Your manager has paused lead sourcing for you.");
      const myLines = linesOf(user, s);
      const assigned = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
        const untouched = await tx.prospect.count({
          where: { ownerId: auth.user.id, status: "assigned" },
        });
        const pulledToday = await tx.prospectEvent.count({
          where: {
            userId: auth.user.id,
            kind: "assigned",
            detail: "get_more",
            createdAt: { gte: istDayStart(istDay(now)) },
          },
        });
        const allowance = getMoreAllowance({ untouched, pulledToday, getMoreMax: s.getMoreMax });
        if (untouched > 0) throw new AppError("conflict", "Work your untouched prospects first.");
        if (!allowance)
          throw new AppError(
            "conflict",
            `You have pulled the daily maximum of ${String(s.getMoreMax)} extra prospects.`,
          );
        const take = Math.min(allowance, limitFor(user, s));
        // Split evenly across the agent's lines, as distribution does (11 Dec 2026).
        const rules = await lineRules(tx);
        const perLine = await Promise.all(
          myLines.map(async (lineId) =>
            (
              await tx.prospect.findMany({
                where: {
                  status: "pool",
                  e164: { not: null },
                  businessLineId: lineId,
                  ...websiteRuleWhere(rules.get(lineId) ?? "any"),
                  NOT: { previousOwnerIds: { has: auth.user.id } },
                },
                orderBy: [{ recycled: "desc" }, { createdAt: "asc" }],
                take,
                select: { id: true },
              })
            ).map((p) => p.id),
          ),
        );
        const picked = pickAcrossLines(perLine, take);
        await assignTo(tx, picked, auth.user.id, "get_more", auth.user.id, now);
        return picked.length;
      });
      await writeAudit(prisma, {
        ...meta,
        action: "sourcing.get_more",
        entity: "prospect",
        after: { assigned },
      });
      return { assigned };
    },

    /** Managers assign and bulk reassign; a null owner returns the prospects to the pool. */
    async assign(auth: AuthContext, input: z.infer<typeof assignInputSchema>, meta: AuditMeta) {
      const m = manageScope(auth);
      if (!m) throw new AppError("forbidden", "You do not have permission to do this.");
      if (m !== "all" && !m.teamId)
        throw new AppError("forbidden", "Join a team in Settings → Teams to assign prospects.");
      const now = new Date();
      if (input.ownerId) {
        const ok = await prisma.user.count({
          where: {
            id: input.ownerId,
            status: "active",
            roleRef: agentRole,
            // A team lead assigns only to people in their own team.
            ...(m === "all" ? {} : { teamId: m.teamId }),
          },
        });
        if (!ok)
          throw new AppError("validation_failed", "Some fields are invalid.", {
            ownerId: ["Choose an active colleague who works prospects."],
          });
      }
      const found = await prisma.prospect.findMany({
        where: {
          AND: [
            { id: { in: input.ids }, status: { notIn: ["closed", "converted"] } },
            await scopeWhere(auth),
          ],
        },
        select: {
          id: true,
          ownerId: true,
          status: true,
          previousOwnerIds: true,
          businessLineId: true,
          e164: true,
        },
      });
      // The owner must have each prospect's line; a prospect in a call stays put (5 Dec 2026).
      // A prospect with no phone (an older import) can't be called, so it is not handed out.
      const skipped: { id: string; reason: MoveSkipReason }[] = [];
      const busy = await inCallIds(
        prisma,
        found.map((p) => p.id),
        now,
      );
      const theirLines = input.ownerId
        ? ((await peopleLines(prisma, [input.ownerId], await settings.sourcing())).get(
            input.ownerId,
          ) ?? new Set<string>())
        : null;
      const rows = found.filter((p) => {
        if (busy.has(p.id)) skipped.push({ id: p.id, reason: "in_call" });
        else if (input.ownerId && !p.e164) skipped.push({ id: p.id, reason: "no_phone" });
        else if (theirLines && !theirLines.has(p.businessLineId))
          skipped.push({ id: p.id, reason: "not_their_line" });
        else return true;
        return false;
      });
      await prisma.$transaction(async (tx) => {
        for (const p of rows) {
          if (p.ownerId === input.ownerId) continue;
          const previous = p.ownerId
            ? [...new Set([...p.previousOwnerIds, p.ownerId])]
            : p.previousOwnerIds;
          await tx.prospect.update({
            where: { id: p.id },
            data: input.ownerId
              ? {
                  ownerId: input.ownerId,
                  // A follow-up or retry stays one with its new owner; the rest are untouched.
                  status: p.status === "pool" ? "assigned" : p.status,
                  assignedAt: now,
                  assignedBy: "manual",
                  lastActivityAt: now,
                  previousOwnerIds: previous,
                }
              : { ownerId: null, status: "pool", assignedAt: null, previousOwnerIds: previous },
          });
          if (p.ownerId)
            await tx.prospectEvent.create({
              data: {
                prospectId: p.id,
                userId: p.ownerId,
                actorId: auth.user.id,
                kind: "unassigned",
              },
            });
          if (input.ownerId)
            await tx.prospectEvent.create({
              data: {
                prospectId: p.id,
                userId: input.ownerId,
                actorId: auth.user.id,
                kind: "assigned",
                detail: "manual",
              },
            });
          await tx.task.updateMany({
            where: { prospectId: p.id, status: "open" },
            data: input.ownerId
              ? { assigneeId: input.ownerId }
              : { status: "done", completedAt: now },
          });
        }
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.prospects_assigned",
          entity: "prospect",
          after: { ids: rows.map((r) => r.id), ownerId: input.ownerId },
        });
      });
      if (input.ownerId && rows.length && input.ownerId !== auth.user.id)
        await notifications.notify(prisma, {
          userId: input.ownerId,
          kind: "sourcing",
          title: `${String(rows.length)} prospect${rows.length === 1 ? "" : "s"} assigned to you`,
          link: "/sourcing/prospects/?view=mine",
        });
      return {
        updated: rows.length,
        skipped: input.ids.length - rows.length,
        skippedBy: tally([
          ...skipped,
          ...input.ids
            .filter((x) => !found.some((p) => p.id === x))
            .map((x) => ({ id: x, reason: "not_found" as const })),
        ]),
      };
    },

    /**
     * Who can receive prospects of a line in a round-robin split (owner decision, 5 Dec 2026):
     * active, working prospects, with the line, not paused, and for a team lead in their team.
     * The dialog lists them all ticked, with whether they are on duty.
     */
    async lineMembers(auth: AuthContext, lineId: string) {
      const m = manageScope(auth);
      if (!m) throw new AppError("forbidden", "You do not have permission to do this.");
      const s = await settings.sourcing();
      const users = await prisma.user.findMany({
        where: {
          status: "active",
          isBreakGlass: false,
          sourcingPaused: false,
          roleRef: agentRole,
          ...(m === "all" ? {} : { teamId: m.teamId ?? "none" }),
        },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          onDuty: true,
          businessLineIds: true,
          dailyLimitOverride: true,
          roleRef: { select: { name: true } },
        },
      });
      const members = users.filter((u) => linesOf(u, s).includes(lineId));
      const held = await prisma.prospect.groupBy({
        by: ["ownerId"],
        where: { status: "assigned", ownerId: { in: members.map((u) => u.id) } },
        _count: true,
      });
      return members.map((u) => ({
        id: u.id,
        name: u.name,
        onDuty: u.onDuty,
        untouched: held.find((h) => h.ownerId === u.id)?._count ?? 0,
        /** The hold limit, shown when a manager's move goes above it (§3.18) */
        limit: limitFor(u, s),
      }));
    },

    /**
     * Change business line (owner decision, 5 Dec 2026), a bulk action under the distribution
     * lock. Each moved prospect starts again in the target line: in the pool, or assigned and
     * untouched, with its outcome, reasons, qualification and first call cleared and its open tasks
     * closed; its unanswered attempts are kept, since they are about the phone. Prospects with no
     * phone move but stay in the pool. Daily limits are ignored and the distribution turn is not
     * changed.
     */
    async changeLine(
      auth: AuthContext,
      input: z.infer<typeof changeLineInputSchema>,
      meta: AuditMeta,
      now = new Date(),
    ) {
      const m = manageScope(auth);
      if (!m) throw new AppError("forbidden", "You do not have permission to do this.");
      if (m !== "all" && !m.teamId)
        throw new AppError("forbidden", "Join a team in Settings → Teams to move prospects.");
      const s = await settings.sourcing();
      const target = await prisma.businessLine.findUnique({ where: { id: input.toLineId } });
      if (!target)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          toLineId: ["Business line not found."],
        });
      // A team lead moves prospects only to lines their team works.
      if (m !== "all" && !(await teamLines(m.teamId ?? "", s)).includes(target.id))
        throw new AppError("forbidden", "You can only move prospects to lines your team works.");
      let people: { id: string; untouched: number }[] = [];
      if (input.mode === "one") {
        // The person needs the target line (rule 6); they may be paused, as with Assign.
        const owner = await prisma.user.findFirst({
          where: {
            id: input.ownerId,
            status: "active",
            roleRef: agentRole,
            ...(m === "all" ? {} : { teamId: m.teamId }),
          },
          select: { id: true, businessLineIds: true },
        });
        if (!owner || !linesOf(owner, s).includes(target.id))
          throw new AppError("validation_failed", "Some fields are invalid.", {
            ownerId: ["Choose an active colleague who has that business line."],
          });
        people = [{ id: owner.id, untouched: 0 }];
      } else if (input.mode === "split") {
        const members = await this.lineMembers(auth, target.id);
        const ok = new Map(members.map((x) => [x.id, x]));
        if (input.memberIds.some((id) => !ok.has(id)))
          throw new AppError("validation_failed", "Some fields are invalid.", {
            memberIds: ["Everyone ticked must be active, unpaused and have that business line."],
          });
        people = input.memberIds.map((id) => ({ id, untouched: ok.get(id)?.untouched ?? 0 }));
      }
      const scope = await scopeWhere(auth);
      const rule = websiteRuleSchema.catch("any").parse(target.websiteRule);
      const result = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
        const rows = await tx.prospect.findMany({
          where: { AND: [{ id: { in: input.ids } }, scope] },
          select: {
            id: true,
            status: true,
            businessLineId: true,
            placeId: true,
            e164: true,
            domain: true,
            ownerId: true,
            previousOwnerIds: true,
          },
        });
        const byId = new Map(rows.map((r) => [r.id, r]));
        const busy = await inCallIds(
          tx,
          rows.map((r) => r.id),
          now,
        );
        // The same place, phone or domain already in the target line, at any status.
        const keysOf = (f: "placeId" | "e164" | "domain") =>
          rows.flatMap((r) => (r[f] ? [r[f]] : []));
        const ors: Prisma.ProspectWhereInput[] = [];
        if (keysOf("placeId").length) ors.push({ placeId: { in: keysOf("placeId") } });
        if (keysOf("e164").length) ors.push({ e164: { in: keysOf("e164") } });
        if (keysOf("domain").length) ors.push({ domain: { in: keysOf("domain") } });
        const there = ors.length
          ? await tx.prospect.findMany({
              where: { businessLineId: target.id, OR: ors },
              select: { placeId: true, e164: true, domain: true },
            })
          : [];
        const taken = {
          placeId: new Set(there.flatMap((x) => (x.placeId ? [x.placeId] : []))),
          e164: new Set(there.flatMap((x) => (x.e164 ? [x.e164] : []))),
          domain: new Set(there.flatMap((x) => (x.domain ? [x.domain] : []))),
        };
        const skipFor = (r: (typeof rows)[number] | undefined): MoveSkipReason | null => {
          if (!r) return "not_found";
          if (r.status === "closed") return "closed";
          if (r.status === "converted") return "converted";
          if (r.status === "review") return "review";
          if (r.status === "discarded") return "discarded";
          if (r.businessLineId === target.id) return "same_line";
          if (busy.has(r.id)) return "in_call";
          if (
            (r.placeId && taken.placeId.has(r.placeId)) ||
            (r.e164 && taken.e164.has(r.e164)) ||
            (r.domain && taken.domain.has(r.domain))
          )
            return "duplicate";
          return null;
        };
        const skipped: { id: string; reason: MoveSkipReason }[] = [];
        const moving: typeof rows = [];
        for (const id of [...new Set(input.ids)]) {
          const r = byId.get(id);
          const reason = skipFor(r);
          if (reason || !r) {
            skipped.push({ id, reason: reason ?? "not_found" });
            continue;
          }
          // An earlier selected prospect with the same keys moves; a later one is a duplicate.
          if (r.placeId) taken.placeId.add(r.placeId);
          if (r.e164) taken.e164.add(r.e164);
          if (r.domain) taken.domain.add(r.domain);
          moving.push(r);
        }
        // Prospects with a phone go to their new owner; those without stay in the pool.
        const owners =
          input.mode === "pool"
            ? new Map<string, string>()
            : planSplit(
                moving.filter((r) => r.e164).map((r) => r.id),
                people,
              );
        const assignedPer = new Map<string, number>();
        let websiteBlocked = 0;
        for (const r of moving) {
          const to = owners.get(r.id) ?? null;
          const tasks = await tx.task.updateMany({
            where: { prospectId: r.id, status: "open" },
            data: { status: "done", completedAt: now },
          });
          await tx.prospect.update({
            where: { id: r.id },
            data: {
              businessLineId: target.id,
              status: to ? "assigned" : "pool",
              ownerId: to,
              assignedAt: to ? now : null,
              assignedBy: to ? "manual" : null,
              lastOutcome: null,
              closedReason: null,
              lostReason: null,
              qualifiedAt: null,
              firstCallAt: null,
              lastActivityAt: now,
              previousOwnerIds: r.ownerId
                ? [...new Set([...r.previousOwnerIds, r.ownerId])]
                : r.previousOwnerIds,
            },
          });
          const events: Prisma.ProspectEventCreateManyInput[] = [
            {
              prospectId: r.id,
              userId: r.ownerId,
              actorId: auth.user.id,
              kind: "line_changed",
              data: { fromLineId: r.businessLineId, toLineId: target.id, tasksClosed: tasks.count },
            },
          ];
          if (r.ownerId)
            events.push({
              prospectId: r.id,
              userId: r.ownerId,
              actorId: auth.user.id,
              kind: "unassigned",
            });
          if (to) {
            events.push({
              prospectId: r.id,
              userId: to,
              actorId: auth.user.id,
              kind: "assigned",
              detail: "manual",
            });
            assignedPer.set(to, (assignedPer.get(to) ?? 0) + 1);
          } else if (r.e164 && !matchesWebsiteRule(r.domain, rule)) websiteBlocked++;
          await tx.prospectEvent.createMany({ data: events });
        }
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.line_changed",
          entity: "prospect",
          after: {
            ids: moving.map((r) => r.id),
            toLineId: target.id,
            mode: input.mode,
            assigned: Object.fromEntries(assignedPer),
            skipped: tally(skipped),
          },
        });
        return { moved: moving.length, assignedPer, skipped, websiteBlocked };
      });
      const names = new Map(
        (
          await prisma.user.findMany({
            where: { id: { in: [...result.assignedPer.keys()] } },
            select: { id: true, name: true },
          })
        ).map((u) => [u.id, u.name]),
      );
      for (const [to, count] of result.assignedPer)
        if (to !== auth.user.id)
          await notifications.notify(prisma, {
            userId: to,
            kind: "sourcing",
            title: `${String(count)} prospect${count === 1 ? "" : "s"} assigned to you`,
            body: `Moved to ${target.name}.`,
            link: "/sourcing/prospects/?view=mine",
          });
      if (input.mode === "pool" && result.moved)
        await this.distribute(now).catch((err: unknown) => {
          logger.warn({ err }, "distribution after a line change failed");
        });
      return {
        moved: result.moved,
        assigned: [...result.assignedPer].map(([id, count]) => ({
          id,
          name: names.get(id) ?? "",
          count,
        })),
        skipped: tally(result.skipped),
        /** Kept in the pool but not handed out automatically: the target line's website rule */
        websiteBlocked: result.websiteBlocked,
        websiteRule: rule,
      };
    },

    /**
     * Refer a prospect to another line (owner decision, 5 Dec 2026): a new prospect in that line's
     * pool from the same place, with a "referred from" event; the original keeps its status and
     * gets a "referred to" event. When the place is a prospect there already, that prospect gets a
     * note and opens instead. Not for businesses closed as Wrong number, DND blocked or Do not
     * contact.
     */
    async refer(
      auth: AuthContext,
      id: string,
      input: z.infer<typeof referInputSchema>,
      meta: AuditMeta,
    ) {
      const p = await prisma.prospect.findFirst({
        where: { AND: [{ id }, await scopeWhere(auth)] },
      });
      if (!p) throw notFound("Prospect");
      // The owner, or a manager or team lead in scope.
      if (p.ownerId !== auth.user.id && !manageScope(auth))
        throw new AppError("forbidden", "Only the prospect's owner or a manager can refer it.");
      if (p.closedReason && (noReferReasons as readonly string[]).includes(p.closedReason))
        throw new AppError(
          "conflict",
          "This business was closed as Wrong number, DND blocked or Do not contact, so it can't be referred.",
        );
      if (p.status === "review" || p.status === "discarded")
        throw new AppError("conflict", "Review the run before referring its places.");
      if (p.businessLineId === input.toLineId)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          toLineId: ["Choose another business line."],
        });
      const target = await prisma.businessLine.findUnique({ where: { id: input.toLineId } });
      if (!target)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          toLineId: ["Business line not found."],
        });
      const ors: Prisma.ProspectWhereInput[] = [];
      if (p.placeId) ors.push({ placeId: p.placeId });
      if (p.e164) ors.push({ e164: p.e164 });
      if (p.domain) ors.push({ domain: p.domain });
      const result = await prisma.$transaction(async (tx) => {
        const existing = ors.length
          ? await tx.prospect.findFirst({
              where: { businessLineId: target.id, OR: ors },
              select: { id: true, ownerId: true },
            })
          : null;
        const data = {
          fromLineId: p.businessLineId,
          fromProspectId: p.id,
          note: input.note ?? null,
        };
        if (existing) {
          await tx.prospectEvent.create({
            data: {
              prospectId: existing.id,
              userId: existing.ownerId,
              actorId: auth.user.id,
              kind: "note",
              detail: "referred",
              data,
            },
          });
          return { prospectId: existing.id, created: false };
        }
        // A suppressed phone is stored closed, as at import.
        const suppressed = p.e164
          ? Boolean(await tx.suppression.findFirst({ where: { e164: p.e164 } }))
          : false;
        const copy = await tx.prospect.create({
          data: {
            businessLineId: target.id,
            placeId: p.placeId,
            name: p.name,
            category: p.category,
            categories: p.categories,
            phoneRaw: p.phoneRaw,
            e164: p.e164,
            phoneType: p.phoneType,
            website: p.website,
            domain: p.domain,
            address: p.address,
            area: p.area,
            pincode: p.pincode,
            rating: p.rating,
            reviewCount: p.reviewCount,
            mapsUrl: p.mapsUrl,
            unansweredAttempts: p.unansweredAttempts,
            ...(suppressed
              ? { status: "closed", closedReason: "do_not_contact", lastOutcome: "do_not_contact" }
              : { status: "pool" }),
          },
        });
        await tx.prospectEvent.createMany({
          data: [
            { prospectId: copy.id, actorId: auth.user.id, kind: "referred_from", data },
            {
              prospectId: p.id,
              userId: p.ownerId,
              actorId: auth.user.id,
              kind: "referred_to",
              data: { toLineId: target.id, toProspectId: copy.id, note: input.note ?? null },
            },
          ],
        });
        return { prospectId: copy.id, created: true };
      });
      await writeAudit(prisma, {
        ...meta,
        action: "sourcing.prospect_referred",
        entity: "prospect",
        entityId: p.id,
        after: { toLineId: target.id, ...result },
      });
      if (result.created)
        await this.distribute().catch((err: unknown) => {
          logger.warn({ err }, "distribution after a referral failed");
        });
      return result;
    },

    // ---------- Prospects ----------

    /**
     * Home's lead-gen figures (owner decision, 11 Dec 2026). Each one is the same query as the
     * list its card opens, so the number always equals the rows there.
     */
    async home(auth: AuthContext, now = new Date()) {
      const today = istDay(now);
      const count = async (q: Partial<ProspectQuery>) =>
        prisma.prospect.count({ where: await prospectWhere(auth, q) });
      const [toCall, retry, dueToday, overdue, workedToday] = await Promise.all([
        count({ view: "mine", tab: "to_call" }),
        count({ view: "mine", tab: "retry" }),
        count({ view: "mine", next: "today" }),
        count({ view: "mine", next: "overdue" }),
        // Worked today includes prospects the outcome closed, so it is not limited to "mine".
        count({ act: "worked", actBy: auth.user.id, actFrom: today, actTo: today }),
      ]);
      return { today, toCall, retry, dueToday, overdue, workedToday };
    },

    async list(auth: AuthContext, q: ProspectQuery) {
      const where = await prospectWhere(auth, q);
      // Follow-ups sort by their next step's due date (owner decision, 5 Dec 2026). Prisma
      // cannot order by a related row, so the ids are sorted here; follow-ups per person are few.
      const sort = q.sort ?? (q.tab === "follow_ups" ? "nextStep" : "-createdAt");
      let rows;
      if (sort === "nextStep") {
        const all = await prisma.prospect.findMany({
          where,
          take: 10_000,
          select: {
            id: true,
            tasks: {
              where: { status: "open" },
              orderBy: { dueAt: "asc" },
              take: 1,
              select: { dueAt: true },
            },
          },
        });
        const due = (x: (typeof all)[number]) => x.tasks[0]?.dueAt.getTime() ?? Infinity;
        const ids = all
          .sort((a, b) => due(a) - due(b) || (a.id < b.id ? -1 : 1))
          .slice((q.page - 1) * q.pageSize, q.page * q.pageSize)
          .map((x) => x.id);
        const page = await prisma.prospect.findMany({
          where: { id: { in: ids } },
          select: listSelect,
        });
        rows = ids.flatMap((id) => page.filter((p) => p.id === id));
      } else
        rows = await prisma.prospect.findMany({
          where,
          select: listSelect,
          orderBy: prospectOrder(sort),
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        });
      const s = await settings.sourcing();
      const rules = await lineRules();
      // The counts on the tabs: the same filters without the tab itself.
      const base = await prospectWhere(auth, { ...q, tab: undefined, status: undefined });
      // The counts on the line chips: the same filters without the line (owner decision, 11 Dec
      // 2026), so each chip's number equals the rows it shows.
      const lineBase = await prospectWhere(auth, { ...q, line: undefined });
      const [total, all, byLine, ...counts] = await Promise.all([
        prisma.prospect.count({ where }),
        prisma.prospect.count({ where: base }),
        prisma.prospect.groupBy({ by: ["businessLineId"], where: lineBase, _count: true }),
        ...(["to_call", "retry", "follow_ups", "closed"] as const).map((t) =>
          prisma.prospect.count({ where: { AND: [base, tabWhere(t)] } }),
        ),
      ]);
      const lines = Object.fromEntries(byLine.map((g) => [g.businessLineId, g._count]));
      return {
        prospects: rows.map(({ tasks, owner, domain, ...p }) => ({
          ...p,
          /**
           * Breaks its line's current website rule (an older import, or the rule changed later), so
           * it is not handed out automatically (owner decision, 11 Dec 2026)
           */
          outsideRule: !matchesWebsiteRule(domain, rules.get(p.businessLine.id) ?? "any"),
          owner: owner ? { id: owner.id, name: owner.name } : null,
          /** The open next step: its type and due date (owner decision, 5 Dec 2026) */
          nextStep: tasks[0] ? { type: tasks[0].type, dueAt: tasks[0].dueAt } : null,
          /** A follow-up its owner keeps after their line was taken away (5 Dec 2026) */
          notTheirLine:
            Boolean(owner) &&
            p.status === "follow_up" &&
            !linesOf(owner ?? { businessLineIds: [] }, s).includes(p.businessLine.id),
        })),
        total,
        /** Per line, and every line together, for the line chips */
        lines,
        linesTotal: byLine.reduce((n, g) => n + g._count, 0),
        tabs: {
          all,
          to_call: counts[0] ?? 0,
          retry: counts[1] ?? 0,
          follow_ups: counts[2] ?? 0,
          closed: counts[3] ?? 0,
        },
      };
    },

    async get(auth: AuthContext, id: string) {
      const p = await prisma.prospect.findFirst({
        where: { AND: [{ id }, await scopeWhere(auth)] },
        select: {
          ...prospectSelect,
          categories: true,
          phoneRaw: true,
          domain: true,
          placeId: true,
          previousOwnerIds: true,
          recycled: true,
          convertedContactId: true,
          run: { select: { id: true, area: true, createdAt: true } },
          events: {
            orderBy: { createdAt: "desc" },
            take: 50,
            select: {
              id: true,
              kind: true,
              detail: true,
              result: true,
              userId: true,
              createdAt: true,
            },
          },
          calls: {
            // A Manual call not saved yet is not a call until its outcome is saved.
            where: { status: { not: "manual_pending" } },
            orderBy: { createdAt: "desc" },
            take: 20,
            select: {
              id: true,
              status: true,
              outcome: true,
              outcomeReason: true,
              nextStep: true,
              notes: true,
              durationSec: true,
              hangupCause: true,
              manual: true,
              startedAt: true,
              createdAt: true,
              agent: { select: { id: true, name: true } },
            },
          },
          tasks: {
            where: { status: "open" },
            orderBy: { dueAt: "asc" },
            select: { id: true, type: true, title: true, dueAt: true },
          },
          businessLine: { select: { id: true, name: true, lostReasons: true } },
        },
      });
      if (!p) throw notFound("Prospect");
      // The same business in another line (owner decision, 4 Dec 2026): allowed, and shown, so
      // two agents calling it for different products know about each other.
      const ors: Prisma.ProspectWhereInput[] = [];
      if (p.e164) ors.push({ e164: p.e164 });
      if (p.domain) ors.push({ domain: p.domain });
      if (p.placeId) ors.push({ placeId: p.placeId });
      const otherLines = ors.length
        ? await prisma.prospect.findMany({
            where: {
              id: { not: p.id },
              businessLineId: { not: p.businessLine.id },
              status: { notIn: ["review", "discarded"] },
              OR: ors,
            },
            take: 5,
            select: {
              id: true,
              status: true,
              lastOutcome: true,
              businessLine: { select: { name: true } },
              owner: { select: { name: true } },
            },
          })
        : [];
      const convertedLead = p.convertedLeadId ? await leadAccess(auth, p.convertedLeadId) : null;
      return { ...p, otherLines, convertedLead };
    },

    /**
     * Convert to lead (§11.5 step 6): only after "Interested" or "Booked". A contact and a lead in
     * the same business line, owned by the same agent, source "Apify prospect", with no consent
     * basis, so they are called only as prospect calls until a basis is recorded.
     */
    async convert(auth: AuthContext, id: string, meta: AuditMeta) {
      const p = await prisma.prospect.findFirst({
        where: { AND: [{ id }, await scopeWhere(auth)] },
      });
      if (!p) throw notFound("Prospect");
      if (p.ownerId !== auth.user.id)
        throw new AppError("forbidden", "Only the prospect's owner can convert it.");
      if (p.status === "converted") throw new AppError("conflict", "Already converted to a lead.");
      // Interested once, then closed later (Not interested, Wrong number, Do not contact): the
      // business is not a lead any more.
      if (p.status === "closed")
        throw new AppError("conflict", "This prospect is closed, so it can't be converted.");
      if (!p.qualifiedAt)
        throw new AppError(
          "conflict",
          "Convert a prospect only after it is marked Interested or Booked.",
        );
      const ownerId = auth.user.id;
      const result = await prisma.$transaction(async (tx) => {
        // A contact who already has this phone gets the lead (owner decision, 5 Dec 2026); if
        // they already have an open lead in the same line, the prospect is linked to it instead.
        const known = p.e164
          ? await tx.contactPhone.findFirst({
              where: { e164: p.e164, contact: { mergedIntoId: null } },
              orderBy: [{ primary: "desc" }, { createdAt: "asc" }],
              select: { contactId: true },
            })
          : null;
        let contactId: string;
        let leadId: string | null = null;
        let linked = false;
        if (known) {
          contactId = known.contactId;
          const line = await tx.businessLine.findUnique({
            where: { id: p.businessLineId },
            select: { stages: true },
          });
          const ended = ((line?.stages ?? []) as { key: string; kind: string }[])
            .filter((x) => x.kind !== "open")
            .map((x) => x.key);
          const open = await tx.lead.findFirst({
            where: { contactId, businessLineId: p.businessLineId, stage: { notIn: ended } },
            orderBy: { createdAt: "desc" },
            select: { id: true },
          });
          if (open) {
            leadId = open.id;
            linked = true;
          }
        } else {
          const company = p.website
            ? await tx.company.create({ data: { name: p.name, website: p.website } })
            : null;
          const contact = await tx.contact.create({
            data: {
              name: p.name,
              source: "apify",
              ownerId,
              companyId: company?.id ?? null,
              phones: p.e164
                ? { create: { e164: p.e164, primary: true, label: "work" } }
                : undefined,
            },
          });
          contactId = contact.id;
        }
        const lead = leadId
          ? { id: leadId }
          : await tx.lead.create({
              data: {
                contactId,
                // No consent basis: called only as a prospect call until one is recorded.
                source: "apify",
                ownerId,
                businessLineId: p.businessLineId,
                serviceInterest: [],
                message: [p.category, p.address].filter(Boolean).join(" · ").slice(0, 5000) || null,
                stageHistory: { create: { toStage: "new", changedById: auth.user.id } },
              },
            });
        const contact = { id: contactId };
        await tx.prospect.update({
          where: { id },
          data: {
            status: "converted",
            convertedContactId: contact.id,
            convertedLeadId: lead.id,
            lastActivityAt: new Date(),
          },
        });
        await tx.prospectEvent.create({
          data: { prospectId: id, userId: ownerId, actorId: auth.user.id, kind: "converted" },
        });
        await tx.call.updateMany({ where: { prospectId: id }, data: { contactId: contact.id } });
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.prospect_converted",
          entity: "prospect",
          entityId: id,
          after: {
            contactId: contact.id,
            leadId: lead.id,
            ownerId,
            existingContact: Boolean(known),
            linkedToOpenLead: linked,
          },
        });
        return {
          contactId: contact.id,
          leadId: lead.id,
          existingContact: Boolean(known),
          linkedToOpenLead: linked,
        };
      });
      const access = await leadAccess(auth, result.leadId);
      return { ...result, canOpenLead: access.canOpen, leadOwner: access.owner };
    },

    async exportCsv(auth: AuthContext, q: ProspectQuery, meta: AuditMeta) {
      if (!can(auth.permissions, "data.export"))
        throw new AppError("forbidden", "You do not have permission to export data.");
      const rows = await prisma.prospect.findMany({
        where: await prospectWhere(auth, q),
        select: {
          ...prospectSelect,
          tasks: {
            where: { status: "open" },
            orderBy: { dueAt: "asc" },
            take: 1,
            select: { type: true, dueAt: true },
          },
        },
        orderBy: prospectOrder(q.sort),
        take: 10_000,
      });
      await writeAudit(prisma, {
        ...meta,
        action: "prospect.exported",
        entity: "prospect",
        after: { rows: rows.length, filters: { ...q, page: undefined, pageSize: undefined } },
      });
      return toCsv([
        [
          "Name",
          "Phone",
          "Website",
          "Category",
          "Area",
          "Pincode",
          "Rating",
          "Reviews",
          "Line",
          "Status",
          "Owner",
          "Next step",
          "Next step due",
          "Imported",
        ],
        ...rows.map((r) => [
          r.name,
          r.e164 ?? "",
          r.website ?? "",
          r.category ?? "",
          r.area ?? "",
          r.pincode ?? "",
          r.rating === null ? "" : String(r.rating),
          r.reviewCount === null ? "" : String(r.reviewCount),
          r.businessLine.name,
          csvStatus(r.status, r.closedReason),
          r.owner?.name ?? "",
          r.tasks[0]
            ? ((taskTypeLabels as Record<string, string | undefined>)[r.tasks[0].type] ??
              r.tasks[0].type)
            : "",
          r.tasks[0] ? istDateTime(r.tasks[0].dueAt) : "",
          istDateTime(r.createdAt),
        ]),
      ]);
    },

    // ---------- Automatic refill (owner decision, 2 Dec 2026) ----------

    /**
     * Keeps each line's pool at the set days of supply for the team, only while "Prospect calls"
     * or "Manual prospect calls" is on (owner decision, 2 Dec 2026). Supply counts every agent with the line who is not paused, on duty or not; an agent
     * with two lines counts half toward each. A line with a run in progress waits for it. Each
     * run searches the next area not searched within the cooldown and not tried in the last 12
     * hours. When a line has no area left or the budget is used up, admins and team leads are told.
     */
    async refill(now = new Date()) {
      const [s, compliance] = await Promise.all([settings.sourcing(), settings.compliance()]);
      if (!refillOn(compliance) || !deps.apify || !deps.webhookUrl) return { started: 0 };
      const users = await prisma.user.findMany({
        where: { status: "active", sourcingPaused: false, isBreakGlass: false, roleRef: agentRole },
        select: {
          businessLineIds: true,
          dailyLimitOverride: true,
          roleRef: { select: { name: true } },
        },
      });
      const need = new Map<string, number>();
      for (const u of users) {
        const lines = linesOf(u, s);
        for (const l of lines)
          need.set(l, (need.get(l) ?? 0) + (limitFor(u, s) / lines.length) * s.refillDays);
      }
      let started = 0;
      const short: string[] = [];
      let budgetHit = false;
      const rules = await lineRules();
      for (const [lineId, target] of need) {
        const inFlight = await prisma.sourcingRun.count({
          where: {
            status: { in: ["starting", "running", "importing"] },
            search: { businessLineId: lineId },
          },
        });
        if (inFlight) continue;
        // Only pool prospects that can be handed out count: a phone and the line's website rule.
        const pool = await prisma.prospect.count({
          where: {
            businessLineId: lineId,
            status: "pool",
            e164: { not: null },
            ...websiteRuleWhere(rules.get(lineId) ?? "any"),
          },
        });
        if (pool >= Math.ceil(target)) continue;
        const searches = await prisma.savedSearch.findMany({
          where: { businessLineId: lineId, autoRefill: true },
          orderBy: { createdAt: "asc" },
          include: {
            runs: {
              where: { createdAt: { gt: new Date(now.getTime() - 12 * 60 * 60 * 1000) } },
              select: { area: true },
            },
          },
        });
        let ran = false;
        for (const search of searches) {
          const area = refillArea(search, s.areaCooldownDays, now);
          if (!area) continue;
          try {
            await this.startRun(search.id, "schedule", null, { actorId: null }, now, area);
            started++;
            ran = true;
          } catch (err) {
            if (err instanceof AppError && err.code === "conflict") budgetHit = true;
            logger.warn({ err, searchId: search.id }, "refill run did not start");
          }
          break;
        }
        if (!ran && !budgetHit) short.push(lineId);
      }
      if (short.length || budgetHit) await refillAlert(short, budgetHit, now);
      return { started };
    },

    /** Someone stopped working prospects (deactivated, or a role without them): return them. */
    async releaseFrom(userId: string, actorId: string | null) {
      await prisma.$transaction(async (tx) => {
        const held = await tx.prospect.findMany({
          where: { ownerId: userId, status: { in: ["assigned", "follow_up", "retry"] } },
          select: { id: true },
        });
        await unassign(
          tx,
          held.map((p) => p.id),
          userId,
          actorId,
        );
      });
    },

    // ---------- The worker's tick (every minute) ----------

    /**
     * Scheduled searches at the scheduled-search time, recycling and distribution at the
     * distribution time, and the "Needs attention" alerts at their time, each once a day (IST).
     * A time missed while the worker was down runs at the next tick that day.
     */
    async tick(now = new Date()) {
      const s = await settings.sourcing();
      const day = istDay(now);
      const time = istTime(now);
      await this.pollRuns(now);
      // Refill, recycling, distribution and the attention alerts run on working days only
      // (owner decision, 11 Dec 2026). Each is still marked done, so a non-working day is skipped,
      // not carried to the next tick.
      const working = isWorkingDay(await settings.hours(), now);
      if (time >= s.searchTime && !(await doneToday("sourcing.done.searches", day))) {
        await markDone("sourcing.done.searches", day);
        if (working)
          await this.refill(now).catch((err: unknown) => {
            logger.warn({ err }, "morning refill failed");
          });
      }
      if (time >= s.distributionTime && !(await doneToday("sourcing.done.distribution", day))) {
        await markDone("sourcing.done.distribution", day);
        if (working) {
          await this.recycle(now);
          await this.distribute(now);
        }
      }
      if (time >= s.attentionTime && !(await doneToday("sourcing.done.attention", day))) {
        await markDone("sourcing.done.attention", day);
        if (working) await this.attentionAlerts(now);
      }
    },

    /** "Needs attention" alerts to each manager about their team (§11.5 step 8). */
    async attentionAlerts(now = new Date()) {
      const managers = await prisma.user.findMany({
        where: {
          status: "active",
          isBreakGlass: false,
          roleRef: { permissions: { some: { permission: "sourcing.manage" } } },
        },
        select: {
          id: true,
          teamId: true,
          roleRef: {
            select: {
              name: true,
              permissions: { where: { permission: "sourcing.manage" }, select: { scope: true } },
            },
          },
        },
      });
      for (const m of managers) {
        // A team lead with no team has no team to watch.
        if (m.roleRef.permissions[0]?.scope === "team" && !m.teamId) continue;
        const list = await this.needsAttention(
          m.roleRef.name === "Admin" || !m.teamId ? null : m.teamId,
          now,
        );
        const n =
          list.noActivity.length +
          list.oldUntouched +
          list.recycledThisWeek +
          list.overdueFollowUps;
        if (!n) continue;
        await notifications.notify(prisma, {
          userId: m.id,
          kind: "sourcing",
          title: "Lead sourcing needs attention",
          body: [
            // The same wording as the Team performance banner (§3.9 of the 11 Dec fixes).
            list.overdueFollowUps
              ? `${String(list.overdueFollowUps)} prospects with a next step overdue since before today.`
              : "",
            list.noActivity.length
              ? `No outcome saved today by: ${list.noActivity.map((a) => a.name).join(", ")} (checked after ${list.attentionTime} IST on working days).`
              : "",
            list.oldUntouched
              ? `${String(list.oldUntouched)} prospects assigned more than ${String(list.oldUntouchedDays)} working days ago and not called yet.`
              : "",
            list.recycledThisWeek
              ? `${String(list.recycledThisWeek)} prospects taken back to the pool in the last 7 days.`
              : "",
          ]
            .filter(Boolean)
            .join(" "),
          link: "/team-performance/",
        });
      }
    },

    /** The "Needs attention" list for a team (null: everyone). */
    async needsAttention(teamId: string | null, now = new Date(), lineId: string | null = null) {
      const s = await settings.sourcing();
      const working = isWorkingDay(await settings.hours(), now);
      const line = lineId ? { businessLineId: lineId } : {};
      const all = await attentionPeople(teamId);
      const agents = all.filter((a) => a.onDuty && !a.sourcingPaused);
      const ids = agents.map((a) => a.id);
      // Old untouched, recycled and overdue cover everyone who works prospects, on duty or not:
      // an off-duty agent's overdue callback still needs someone (owner decision, 5 Dec 2026).
      const everyone = all.map((a) => a.id);
      const today = istDayStart(istDay(now));
      const active = await prisma.prospectEvent.groupBy({
        by: ["userId"],
        where: {
          userId: { in: ids },
          kind: "outcome",
          createdAt: { gte: today },
          ...(lineId ? { prospect: line } : {}),
        },
        _count: true,
      });
      const activeIds = new Set(active.map((a) => a.userId));
      // "No activity" is checked after the attention time on working days only (11 Dec 2026).
      const late = working && istTime(now) >= s.attentionTime;
      const count = async (kind: Parameters<typeof attentionWhere>[0]) =>
        prisma.prospect.count({ where: await attentionFilter(kind, everyone, now, lineId) });
      const [oldUntouched, recycledThisWeek, overdueFollowUps] = await Promise.all([
        count("old_untouched"),
        count("recycled"),
        count("overdue"),
      ]);
      // Only agents who had something to call count as "no activity" (owner decision, 4 Dec
      // 2026): an agent with an empty queue is not a problem to chase.
      const withWork = await prisma.prospect.groupBy({
        by: ["ownerId"],
        where: {
          ownerId: { in: ids },
          status: { in: ["assigned", "retry", "follow_up"] },
          e164: { not: null },
          ...line,
        },
        _count: true,
      });
      const workIds = new Set(withWork.map((w) => w.ownerId));
      return {
        noActivity: late ? agents.filter((a) => !activeIds.has(a.id) && workIds.has(a.id)) : [],
        oldUntouched,
        oldUntouchedDays: s.attentionAgeDays,
        recycledThisWeek,
        overdueFollowUps,
        attentionTime: s.attentionTime,
      };
    },

    /**
     * Rebalance (owner decision, 4 Dec 2026): moves untouched prospects from others in the same
     * lines to one person, up to their daily limit, taking from whoever holds the most first. For
     * someone who joined, came back, or was given a new line. Follow-ups and retries never move.
     */
    async rebalance(
      auth: AuthContext,
      input: z.infer<typeof rebalanceInputSchema>,
      meta: AuditMeta,
    ) {
      const m = manageScope(auth);
      if (!m) throw new AppError("forbidden", "You do not have permission to do this.");
      const s = await settings.sourcing();
      const target = await prisma.user.findFirst({
        where: {
          id: input.userId,
          status: "active",
          isBreakGlass: false,
          roleRef: agentRole,
          ...(m === "all" ? {} : { teamId: m.teamId ?? "none" }),
        },
        select: {
          id: true,
          businessLineIds: true,
          dailyLimitOverride: true,
          roleRef: { select: { name: true } },
        },
      });
      if (!target)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          userId: ["Choose an active colleague who works prospects."],
        });
      const lines = linesOf(target, s);
      const now = new Date();
      // The target's lines, each with its website rule, and nothing in a call now (5 Dec 2026).
      const movable: Prisma.ProspectWhereInput = {
        ...linesWhere(lines, await lineRules()),
        NOT: { calls: { some: inCallWhere(now) } },
      };
      const moved = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
        const holding = await tx.prospect.count({
          where: { ownerId: target.id, status: "assigned" },
        });
        let room = Math.max(0, limitFor(target, s) - holding);
        if (!room) return 0;
        // A team lead takes only from their own team.
        const donors = await tx.prospect.groupBy({
          by: ["ownerId"],
          where: {
            status: "assigned",
            ...movable,
            ownerId: { not: target.id },
            ...(m === "all" ? {} : { owner: { teamId: m.teamId ?? "none" } }),
          },
          _count: true,
          orderBy: { _count: { ownerId: "desc" } },
        });
        let total = 0;
        for (const d of donors) {
          if (!room || !d.ownerId) break;
          // Leave each donor at least half of what they hold, so nobody is emptied.
          const give = Math.min(room, Math.floor(d._count / 2));
          if (!give) continue;
          const picked = await tx.prospect.findMany({
            where: {
              ownerId: d.ownerId,
              status: "assigned",
              AND: [movable, { NOT: { previousOwnerIds: { has: target.id } } }],
            },
            orderBy: { assignedAt: "desc" },
            take: give,
            select: { id: true },
          });
          if (!picked.length) continue;
          const pids = picked.map((p) => p.id);
          await tx.prospect.updateMany({
            where: { id: { in: pids } },
            data: { previousOwnerIds: { push: d.ownerId } },
          });
          await tx.prospectEvent.createMany({
            data: pids.map((prospectId) => ({
              prospectId,
              userId: d.ownerId,
              actorId: auth.user.id,
              kind: "unassigned",
            })),
          });
          await assignTo(tx, pids, target.id, "manual", auth.user.id, now);
          room -= pids.length;
          total += pids.length;
        }
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.rebalanced",
          entity: "user",
          entityId: target.id,
          after: { moved: total },
        });
        return total;
      });
      if (moved && target.id !== auth.user.id)
        await notifications.notify(prisma, {
          userId: target.id,
          kind: "sourcing",
          title: `${String(moved)} prospect${moved === 1 ? "" : "s"} assigned to you`,
          link: "/sourcing/prospects/?view=mine",
        });
      // Prospects that would have moved but are in a call now are reported (rule 11, 5 Dec 2026).
      const inCall = await prisma.prospect.count({
        where: {
          status: "assigned",
          ownerId: { not: target.id },
          ...linesWhere(lines, await lineRules()),
          calls: { some: inCallWhere(now) },
          ...(m === "all" ? {} : { owner: { teamId: m.teamId ?? "none" } }),
        },
      });
      return { moved, inCall };
    },

    /**
     * Someone stops working prospects (deactivated, or a role without them) (owner decision, 4
     * Dec 2026): untouched prospects and retries go back to the pool; follow-ups, with their open
     * tasks, go to the person chosen, else the person's team lead, else the pool. Warm prospects
     * and agreed callback times are never lost.
     */
    async handOver(tx: Tx, userId: string, toId: string | null, actorId: string | null) {
      const now = new Date();
      const plan = await planHandOver(tx, userId, toId, now);
      await unassign(tx, plan.back, userId, actorId);
      for (const [to, ids] of plan.byTaker) {
        const rows = await tx.prospect.findMany({
          where: { id: { in: ids } },
          select: { id: true, previousOwnerIds: true },
        });
        for (const p of rows)
          await tx.prospect.update({
            where: { id: p.id },
            data: {
              ownerId: to,
              assignedAt: now,
              assignedBy: "manual",
              lastActivityAt: now,
              previousOwnerIds: [...new Set([...p.previousOwnerIds, userId])],
            },
          });
        await tx.prospectEvent.createMany({
          data: ids.flatMap((id) => [
            { prospectId: id, userId, actorId, kind: "unassigned" },
            { prospectId: id, userId: to, actorId, kind: "assigned", detail: "manual" },
          ]),
        });
        await tx.task.updateMany({
          where: { prospectId: { in: ids }, status: "open" },
          data: { assigneeId: to, dueNotifiedAt: null },
        });
        await notifications.notify(tx, {
          userId: to,
          kind: "sourcing",
          title: `${String(ids.length)} follow-up${ids.length === 1 ? "" : "s"} handed over to you`,
          link: "/sourcing/prospects/?view=follow_ups",
        });
      }
      return plan.counts;
    },

    /** What a hand-over would do, for the confirm dialog (owner decision, 5 Dec 2026). */
    async handOverPreview(userId: string, toId: string | null) {
      return (await planHandOver(prisma, userId, toId, new Date())).counts;
    },
  };
  return service;
}

/** "2026-12-11 19:35" in IST, for the CSV export. */
function istDateTime(d: Date): string {
  return new Date(d.getTime() + 5.5 * 60 * 60 * 1000).toISOString().slice(0, 16).replace("T", " ");
}

/** A readable status for the CSV: "Closed: Not interested". */
function csvStatus(status: string, closedReason: string | null): string {
  const label = (prospectStatusLabels as Record<string, string | undefined>)[status] ?? status;
  if (!closedReason) return label;
  const reasons = prospectClosedReasonLabels as Record<string, string | undefined>;
  return `${label}: ${reasons[closedReason] ?? closedReason}`;
}

/** Plain wording for a run's stored error; the raw Apify text stays in the database and the log. */
function runErrorLabel(status: string, error: string | null): string | null {
  if (!error) return null;
  if (status === "refused")
    return /below-minimum/i.test(error)
      ? "Apify refused the run because the per-run cap is below its minimum of $0.50. Nothing was charged."
      : "Apify refused the run. Nothing was charged. Try again later.";
  if (status === "aborted")
    return "Stopped at the per-run cap. The places found by then were imported.";
  if (status === "timed_out")
    return "The run took too long and Apify stopped it. The places found by then were imported.";
  if (status === "failed")
    return "Apify could not finish the run. The places found by then were imported.";
  return "Something went wrong with this run. Try again later.";
}

function runView(r: {
  id: string;
  providerRunId: string | null;
  area: string;
  trigger: string;
  status: string;
  estimateMicroUsd: number;
  capMicroUsd: number;
  chargedMicroUsd: number | null;
  placesFound: number;
  created: number;
  duplicates: number;
  existingContact: number;
  closedDropped: number;
  suppressed: number;
  noPhone: number;
  websiteDropped: number;
  review: string | null;
  chargeCheckedAt: Date | null;
  error: string | null;
  createdAt: Date;
  finishedAt: Date | null;
}) {
  return {
    id: r.id,
    /** Apify's run id, for support with Apify */
    providerRunId: r.providerRunId,
    area: r.area,
    trigger: r.trigger,
    status: r.status,
    estimateUsd: usd(r.estimateMicroUsd),
    capUsd: usd(r.capMicroUsd),
    chargedUsd: r.chargedMicroUsd === null ? null : usd(r.chargedMicroUsd),
    /** Apify settled the charge (read again after the run) */
    chargeFinal: Boolean(r.chargeCheckedAt),
    placesFound: r.placesFound,
    created: r.created,
    duplicates: r.duplicates,
    existingContact: r.existingContact,
    closedDropped: r.closedDropped,
    suppressed: r.suppressed,
    noPhone: r.noPhone,
    websiteDropped: r.websiteDropped,
    review: r.review,
    error: runErrorLabel(r.status, r.error),
    createdAt: r.createdAt,
    finishedAt: r.finishedAt,
  };
}

export type SourcingService = ReturnType<typeof createSourcingService>;
