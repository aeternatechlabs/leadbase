import {
  activityPredicates,
  activityProspects,
  historicalLine,
  latestClosures,
  reportScope,
  prospectWorkerRole,
} from "./metrics.js";
import type { Prospect as StoredProspect, SourcingCellHistory } from "@leadbase/db";
import {
  allowance as mailboxAllowance,
  chooseAddress,
  matches,
  eligible as eligibleEmail,
} from "../cold-email/rules.js";
import { configured as mailboxConfigured } from "../cold-email/transport.js";
import type { SarvamClient } from "../../integrations/sarvam.js";
import { chooseCallerNumber } from "../dialer/rules.js";
import { aiProgrammeSchema, lineShareSchema } from "@leadbase/shared";
import {
  sourceCandidates,
  sourceBlock,
  sources,
  structuredInput,
  employer,
  type Source,
} from "./discovery.js";
import {
  istDate,
  istMinutes,
  istNextDayStart,
  nextWorkingDay,
  parseClock,
  stateCode,
  states,
  districtsByState,
} from "@leadbase/shared";
import { createHash } from "node:crypto";
import { allowance, issued, quote } from "./pricing.js";
import {
  rights,
  rightsSchema,
  sourceApprovalSchema,
  fresh,
  allowedSource,
  hasSourceRights,
  sharedNumber,
  internallyAssignable,
  permitted,
  conflictOf,
  digest,
  type NetworkAdapter,
} from "./research.js";
import { filterCount } from "@leadbase/shared";
import { directory } from "./directory.js";
import { checkPhone } from "./network.js";
import { quality } from "./quality.js";
import { comparison } from "./comparison.js";
import { campaigns, budget } from "./campaigns.js";
import {
  ROLLOUT_KEY,
  V2_QUOTE_TTL_MS,
  asMapsPlace,
  filteredNoWebsite,
  countResults,
  mapsRunCapUsd,
  mapsRunEstimateMicro,
  maxCompaniesForCap,
  rolloutOf,
  shapeRows,
  splitAllowance,
  stableStringify,
  upsertMapsResult,
} from "./company.js";
import { guard, policy, eligible, key as B2B_POLICY_KEY, block as heldBack } from "./coverage.js";
import {
  assignmentDay,
  availableOn,
  effectiveProfile,
  profileSelect,
  usedByLine,
  workloadFor,
  type EffectiveProfile,
  type ProfileRow,
} from "./unified/workload.js";
import { lineQuotas, matchesTargeting, splitByShare, targetingWhere } from "./allocation.js";
import {
  buildSearchCells,
  cellAvailability,
  nextSearchDepth,
  rankCells,
  shouldRestCell,
  usableRate,
} from "./planner.js";
import { aiCallingHours } from "../ai-calls/rules.js";
import {
  employeeWorkLines,
  followUpWhere,
  freshPoolWhere,
  ownedStatuses,
  retryWhere,
  untouchedWhere,
  visibleHumanProspect,
} from "./definitions.js";
import { backfillDistricts, districtOf } from "./districts.js";
import {
  applyTransition,
  assignPoolProspects,
  closeOwnership,
  TransitionError,
} from "./unified/transitions.js";
import {
  companySearchDraftSchema,
  COMPANY_LIMIT_MAX,
  companyV2RolloutSchema,
  normalizeCompanySearchDraft,
  strictSchema,
  languageSchema,
  policySchema,
  providers,
  type CompanyLocation,
  type CompanySearchDraft,
  type CompanySearchPreview,
  type StrictSearch,
} from "@leadbase/shared";
import { cost, decodeRow, estimate, norm, proofSchema } from "./strict.js";
import type { Prisma, PrismaClient } from "@leadbase/db";
import {
  GOOGLE_MAPS_ACTOR,
  callModeSchema,
  can,
  industrySchema,
  lineSharesSchema,
  type catalogueInputSchema,
  type Industry,
  type ProfileInput,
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
  apifyErrorMessage,
  type ApifyClient,
  type ApifyLimits,
  type ApifyPlace,
} from "../../integrations/apify.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { toCsv } from "../../lib/csv.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import { phoneType, toE164 } from "../../lib/phone.js";
import { contactOwnerWhere, inScope, ownerWhere, scopeFor, scopeTeamIds } from "../access/scope.js";
import type { AuthContext as RequestAuth } from "../auth/types.js";
type AuthContext = Omit<RequestAuth, "session">;
import type { NotificationService } from "../notifications/service.js";
import type { SettingsService } from "../settings/service.js";
import type { HoursSettings, SourcingSettings } from "../settings/schema.js";
import { istDay } from "../whatsapp/rules.js";
import {
  actorInput,
  canSetCallMode,
  decidePlace,
  effectiveCallMode,
  effectiveCapMicroUsd,
  fitPlacesPerTerm,
  maxPlacesForCap,
  runCostMicroUsd,
  istMonth,
  istTime,
  istWeekday,
  isStale,
  isWorkingDay,
  workingDaysBetween,
  linesWhere,
  matchesWebsiteRule,
  phoneSearch,
  pincodeOf,
  placePhone,
  planDistribution,
  planSplit,
  prospectCallingWindow,
  runBlock,
  websiteDomain,
  type DedupKeys,
  type KnownKeys,
  type MatchedOn,
  type PoolProspect,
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
const POLL_AFTER_MS = 5000;
const MAX_ITEMS = 5_000;

/**
 * People who receive and work prospects (owner decision, 2 Dec 2026): roles with sourcing.work,
 * except Admin, which always holds every permission. Admins and managers supervise.
 */
export const agentRole = prospectWorkerRole;

const prospectAgentFilter = {
  roleRef: agentRole,
  AND: [
    {
      OR: [
        { entraGuestOid: null },
        { team: { active: true }, businessLineIds: { isEmpty: false } },
      ],
    },
  ],
} satisfies Prisma.UserWhereInput;

/**
 * A place's pincode, state and district (OUTREACH-BLUEPRINT §3.4, §3.6). The district comes from
 * the pincode directory; a pincode in another state than the one Apify gave is ignored.
 */
function placeLocation(place: ApifyPlace) {
  const pincode = pincodeOf(place);
  const state = stateCode(place.state ?? place.region, place.address);
  const found = districtOf(pincode, state);

  return {
    pincode,
    stateCode: state ?? found?.stateCode ?? null,
    district: found?.district ?? null,
  };
}

/** A line's catalogue industries (OUTREACH-BLUEPRINT §3.3); invalid entries are dropped. */
export function industriesOf(value: unknown): Industry[] {
  return Array.isArray(value)
    ? value.flatMap((x) => {
        const parsed = industrySchema.safeParse(x);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
}

/** The player-coach role: works prospects and runs sourcing for their team. */
export const TEAM_LEAD = "Lead gen team lead";

/**
 * The daily allowance: the employee's own, else their team's, else the default in
 * OUTREACH-BLUEPRINT §3.2. Team leads are no special case. Used by distribution and by Team
 * performance, so both show the same number.
 */
export function limitFor(u: ProfileRow, s: Pick<SourcingSettings, "defaultLineId">): number {
  return effectiveProfile(u, s.defaultLineId).allowance;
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

export const searchInputSchema = z
  .object({
    name: z.string().trim().min(1, "Name the search.").max(80),
    businessLineId: z.string().min(1, "Choose a business line.").max(64),
    strict: strictSchema.optional(),
    searchTerms: trimmedList(20, 80).default([]),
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
  })
  .refine((x) => x.strict || x.searchTerms.length > 0, {
    path: ["searchTerms"],
    error: "Add at least one search term.",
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
  states: z
    .string()
    .regex(/^(?:[A-Z]{2}|unknown)(?:,(?:[A-Z]{2}|unknown))*$/)
    .max(150)
    .optional(),
  line: z.string().max(64).optional(),
  search: z.string().max(64).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  owner: z.string().max(64).optional(),
  status: csv(z.enum(prospectStatuses)).optional(),
  outcome: z.string().max(40).optional(),
  reason: z.string().max(40).optional(),
  sourceMode: z.enum(["strict", "maps", "confirmed"]).optional(),
  view: z.enum(["mine", "team", "pool", "follow_ups"]).optional(),
  /** List tabs with counts (owner decision, 5 Dec 2026); follow-ups sort by the next step's date */
  tab: z
    .enum([
      "to_call",
      "my_work",
      "unassigned",
      "awaiting",
      "retry",
      "follow_ups",
      "converted",
      "closed",
      "history",
    ])
    .optional(),
  /**
   * Team performance "Pending now" (owner decision, 5 Dec 2026): a person's untouched prospects,
   * retries, or open prospects whose next step is due by today or later. Live, not by dates.
   */
  pending: z
    .enum(["untouched", "retry", "overdue", "today", "due", "later", "follow_up", "total"])
    .optional(),
  pendingBy: z.string().max(64).optional(),
  inventory: z.enum(["active_human"]).optional(),
  handoff: z.enum(["pending"]).optional(),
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
  actReason: z.string().max(64).optional(),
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

export const agentInputSchema = z
  .object({
    onDuty: z.boolean().optional(),
    /** Phase 8A.1: the agent's call mode; null goes back to the default (§11.5 step 11) */
    callMode: callModeSchema.nullable().optional(),
  })
  .strict()
  .refine((input) => Object.keys(input).length > 0, "Nothing to update.");

export const assignInputSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(500),
  ownerId: z.string().min(1).max(64).nullable(),
  workDay: z.union([z.iso.date(), z.literal("next")]).optional(),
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
        ...untouchedWhere,
        ownerId: { in: ownerIds },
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
  // One set of definitions (OUTREACH-BLUEPRINT §9.4), shared with Team performance and Home.
  switch (tab) {
    case "to_call":
      return untouchedWhere;
    case "my_work":
      return { status: { in: [...ownedStatuses] } };
    case "unassigned":
      return { status: "pool" };
    case "awaiting":
      return untouchedWhere;
    case "retry":
      return retryWhere;
    case "follow_ups":
      return followUpWhere;
    case "converted":
      return { status: "converted" };
    case "closed":
      return { status: "closed" };
    case "history":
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
  const open = { ownerId: userId, status: { in: [...ownedStatuses] } };
  const groups = {
    untouched: { ...untouchedWhere, ownerId: userId },
    retry: { ...retryWhere, ownerId: userId },
    follow_up: { ...followUpWhere, ownerId: userId },
    due: { ...open, tasks: { some: { status: "open", dueAt: { lte: endOfToday } } } },
    overdue: { ...open, tasks: { some: { status: "open", dueAt: { lt: now } } } },
    today: {
      ...open,
      tasks: {
        some: { status: "open", dueAt: { gte: now, lte: endOfToday } },
        none: { status: "open", dueAt: { lt: now } },
      },
    },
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

function isBudgetBlock(error: unknown) {
  return error instanceof AppError && error.code === "conflict" && /budget/i.test(error.message);
}

export const companySearchStartSchema = companySearchDraftSchema.extend({
  quoteFingerprint: z.string().min(16).max(128),
  idempotencyKey: z.string().min(8).max(100),
});
export const companyReleaseSchema = z.object({
  assignment: z
    .object({
      key: z.uuid(),
      agentId: z.string().min(1).max(100).optional(),
      workDay: z.union([z.iso.date(), z.literal("next")]).optional(),
      teamId: z.string().min(1).optional(),
    })
    .optional(),
  items: z
    .array(
      z.object({
        resultId: z.string().min(1).max(64),
        phoneId: z.string().min(1).max(64).nullable().optional(),
        revision: z.number().int().min(1),
      }),
    )
    .min(1)
    .max(100),
});
export const enrichmentInputSchema = z.object({
  resultIds: z.array(z.string().min(1).max(64)).max(200).optional(),
});
export const enrichmentStartSchema = enrichmentInputSchema.extend({
  quoteFingerprint: z.string().min(16).max(128),
  idempotencyKey: z.string().min(8).max(100),
});
export const evidenceCorrectionSchema = z.object({
  target: z.enum(["website", "phone"]),
  targetId: z.string().min(1).max(64).optional(),
  evidence: z
    .string()
    .trim()
    .min(2)
    .max(300)
    .refine((value) => {
      const match = value.match(/^(.+?)\s+·\s+(\d{4}-\d{2}-\d{2})$/);
      if (!match || (match[1] ?? "").trim().length < 2) return false;
      const date = match[2];
      if (!date) return false;
      const parsed = new Date(`${date}T00:00:00.000Z`);
      return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
    }, "Enter a source and a valid date."),
  note: z.string().trim().max(500).optional(),
  /** website: own_site_listed | no_own_site_listed | confirmed_absent | unknown; phone: suppressed | confirmed | conflict */
  effective: z.string().trim().min(2).max(40),
  revision: z.number().int().min(1),
});
export const companyRunQuerySchema = z.object({
  cursor: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(COMPANY_LIMIT_MAX).default(50),
});

export function createSourcingService(
  prisma: PrismaClient,
  deps: {
    settings: SettingsService;
    notifications: NotificationService;
    network?: NetworkAdapter;
    apify: ApifyClient | null;
    sarvam?: Pick<SarvamClient, "appId" | "agentNumber" | "connectionId"> | null;
    logger: Logger;
    /** {API_URL}/webhooks/apify/{secret}, or null when the secret is not set */
    webhookUrl: string | null;
    /** A calling provider is connected (keys and webhook base URL), so Automatic can be chosen */
    automaticAvailable: () => Promise<boolean>;
  },
) {
  const { settings, notifications, logger } = deps;
  async function coldAiCanSource(tx: Db = prisma) {
    const sarvam = deps.sarvam;
    if (!sarvam) return false;
    const [compliance, numbers] = await Promise.all([
      settings.compliance(tx),
      settings.numbers(tx),
    ]);
    if (!compliance.aiCallsToCustomers) return false;
    const choice = chooseCallerNumber({
      purpose: "promotional",
      ordinary: sarvam.agentNumber ?? null,
      number140: numbers.sarvam140,
      ordinaryAllowed: compliance.sarvamOrdinaryUntil140,
    });
    return Boolean(
      choice.callerId &&
      (choice.series === "140" ? numbers.sarvam140ConnectionId : sarvam.connectionId),
    );
  }
  async function convertProspect(
    tx: Tx,
    p: StoredProspect,
    ownerId: string | null,
    actorId: string | null,
    meta: AuditMeta,
    auth?: RequestAuth,
  ) {
    const id = p.id;
    const source =
      p.operation === "email" ? "cold_email" : p.operation === "ai" ? "ai_call" : "apify";
    if (
      p.operation !== "human" &&
      ((!p.emailKey && !p.e164) || p.status === "converted" || p.status === "closed")
    )
      heldBack("Prospect is no longer open.");
    if (p.candidateId) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
      if (!p.ownerId) heldBack("Prospect no longer has an eligible owner.");
      await guard(tx, id, p.ownerId, await settings.sourcing(), new Date(), true);
      const latest = await tx.prospect.findUniqueOrThrow({ where: { id } });
      if (!latest.qualifiedAt || latest.status === "converted" || latest.status === "closed")
        heldBack("Already converted or no longer eligible.");
    }
    const { stages: configuredStages } = await tx.businessLine.findUniqueOrThrow({
      where: { id: p.businessLineId },
      select: { stages: true },
    });
    const stages = configuredStages as { key: string; kind: string }[];
    const firstOpen = stages.find((stage) => stage.kind === "open")?.key ?? "new";
    // A contact who already has this phone gets the lead (owner decision, 5 Dec 2026); if
    // they already have an open lead in the same line, the prospect is linked to it instead.
    let known = p.e164
      ? await tx.contactPhone.findFirst({
          where: { e164: p.e164, contact: { mergedIntoId: null } },
          orderBy: [{ primary: "desc" }, { createdAt: "asc" }],
          select: { contactId: true },
        })
      : null;
    if (p.emailKey) {
      const byEmail = await tx.contact.findFirst({
        where: { emailKey: p.emailKey, mergedIntoId: null },
        select: { id: true },
      });
      if (byEmail && known && byEmail.id !== known.contactId)
        heldBack("Phone and email belong to different contacts.");
      if (byEmail) known = { contactId: byEmail.id };
    }
    if (known && p.candidateId) {
      const matched = await tx.contact.findUniqueOrThrow({
        where: { id: known.contactId },
        include: { company: true },
      });
      if (p.contactName) {
        if (matched.name !== p.contactName || matched.company?.name !== p.name)
          heldBack("Contact identity conflict.");
      } else if (!(matched.isOrganization && matched.company?.name === p.name)) {
        // A shared switchboard can belong to an unrelated contact. Never reuse or overwrite it.
        known = null;
      }
    }
    if (known && auth?.user.isGuest) {
      const scope = scopeFor(auth, "contacts.read");
      const allowed =
        scope &&
        (await tx.contact.count({
          where: {
            id: known.contactId,
            ownerId: auth.user.id,
            AND: [contactOwnerWhere(auth, scope)],
          },
        }));
      if (!allowed) heldBack("Ask your manager to review this conversion.");
    }
    let contactId: string;
    let leadId: string | null = null;
    let linked = false;
    if (known) {
      contactId = known.contactId;
      if (p.emailKey)
        await tx.contact.updateMany({
          where: { id: contactId, emailKey: null },
          data: { email: p.emailKey, emailKey: p.emailKey },
        });
      const ended = stages.filter((x) => x.kind !== "open").map((x) => x.key);
      const open = await tx.lead.findFirst({
        where: { contactId, businessLineId: p.businessLineId, stage: { notIn: ended } },
        orderBy: { createdAt: "desc" },
        select: { id: true, ownerId: true },
      });
      if (open) {
        if (auth?.user.isGuest && open.ownerId !== auth.user.id)
          heldBack("Ask your manager to review this conversion.");
        leadId = open.id;
        linked = true;
      }
    } else {
      const company = p.candidateId
        ? await tx.company.upsert({
            where: { employerKey: p.domain ?? (p.name + " " + (p.area ?? "")).toLowerCase() },
            create: {
              name: p.name,
              website: p.website,
              employerKey: p.domain ?? (p.name + " " + (p.area ?? "")).toLowerCase(),
              employeeEvidence: {
                min: p.sizeLow,
                max: p.sizeHigh,
                verified: p.verified,
                candidate: p.candidateId,
                source: p.runId,
                retrieved: p.createdAt.toISOString(),
              },
            },
            update: {},
          })
        : p.website
          ? await tx.company.create({ data: { name: p.name, website: p.website } })
          : null;
      const organisation = !p.contactName;
      const contact = await tx.contact.create({
        data: {
          email: p.emailKey,
          emailKey: p.emailKey,
          name: p.contactName ?? `${p.name} · Main office`,
          jobTitle: p.jobTitle,
          isOrganization: organisation,
          ...(p.preferredLanguage
            ? { language: p.preferredLanguage, languageConfirmedAt: new Date() }
            : {}),
          source,
          ownerId,
          companyId: company?.id ?? null,
          phones: p.e164 ? { create: { e164: p.e164, primary: true, label: "work" } } : undefined,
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
            source,
            ownerId,
            businessLineId: p.businessLineId,
            stage: firstOpen,
            serviceInterest: [],
            message: [p.category, p.address].filter(Boolean).join(" · ").slice(0, 5000) || null,
            stageHistory: { create: { toStage: firstOpen, changedById: actorId } },
          },
        });
    const contact = { id: contactId };
    // Move outstanding commitments into the CRM task workflow in the same transaction. The
    // new CRM task keeps assignee, due time, title and reminder state; the old prospect task is
    // closed as transferred, never as a completed follow-up.
    const openTasks = await tx.task.findMany({
      where: { prospectId: id, status: "open" },
      orderBy: { dueAt: "asc" },
    });
    for (const t of openTasks) {
      const moved = await tx.task.create({
        data: {
          type: t.type,
          title: t.title,
          dueAt: t.dueAt,
          assigneeId: t.assigneeId,
          dueNotifiedAt: t.dueNotifiedAt,
          createdById: t.createdById ?? actorId,
          contactId,
          leadId: lead.id,
          prospectId: null,
        },
      });
      await tx.task.update({
        where: { id: t.id },
        data: { status: "done", completedAt: new Date() },
      });
      await tx.workObligation.upsert({
        where: { taskId: t.id },
        create: {
          prospectId: id,
          taskId: t.id,
          originalDueAt: t.dueAt,
          accountableOwnerId: t.assigneeId,
          state: "transferred",
          completedAt: new Date(),
          movedToCrmTaskId: moved.id,
        },
        update: { state: "transferred", movedToCrmTaskId: moved.id },
      });
    }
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
      data: { prospectId: id, userId: ownerId, actorId: actorId, kind: "converted" },
    });
    if (p.runId) {
      const source = await tx.sourcingRun.findUnique({
        where: { id: p.runId },
        select: { operation: true, planCell: { select: { cellKey: true } } },
      });
      if (source?.planCell)
        await tx.sourcingCellHistory.updateMany({
          where: { operation: source.operation, cellKey: source.planCell.cellKey },
          data: { converted: { increment: 1 } },
        });
    }
    // Converted work leaves active ownership: end the period and record one exit movement.
    await closeOwnership(tx, {
      prospectId: id,
      action: "converted",
      reason: linked ? "linked_existing" : "new_lead",
      actorId: actorId,
      occurredAt: new Date(),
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
  }

  async function saveCells(
    tx: Tx,
    planId: string,
    proposed: ReturnType<typeof buildSearchCells>,
    historyByKey: Map<string, SourcingCellHistory>,
    s: SourcingSettings,
    now: Date,
    operation: "human" | "email" | "ai",
  ) {
    const ranked = rankCells(proposed, historyByKey);
    await tx.sourcingPlanCell.deleteMany({
      where: {
        planId,
        status: { in: ["pending", "budget_used"] },
        runs: { none: {} },
        cellKey: { notIn: ranked.map(({ key }) => key) },
      },
    });
    for (const cell of ranked) {
      const history = historyByKey.get(cell.key) ?? null;
      const availability = cellAvailability(history, now, s.areaCooldownDays);
      const requestedPlaces = Math.min(
        s.defaultMaxPlaces,
        Math.max(history?.nextSearchPlaces ?? 1, Math.ceil(cell.target / usableRate(history))),
      );
      const status = availability === "available" ? "pending" : availability;
      const reason =
        availability === "cooldown"
          ? `Cell searched within ${String(s.areaCooldownDays)} days`
          : availability === "exhausted"
            ? "Cell rests for low new-place yield"
            : null;
      await tx.sourcingPlanCell.upsert({
        where: { planId_cellKey: { planId: planId, cellKey: cell.key } },
        create: {
          planId: planId,
          cellKey: cell.key,
          operation,
          businessLineId: cell.lineId,
          industryId: cell.industry.id,
          industryName: cell.industry.name,
          keywords: cell.keywords,
          stateCode: cell.stateCode,
          district: cell.district,
          employeeIds: cell.employeeIds,
          employeeTargets: cell.employeeTargets,
          targetPlaces: cell.target,
          requestedPlaces,
          status,
          reason,
        },
        update: {
          employeeIds: cell.employeeIds,
          employeeTargets: cell.employeeTargets,
          targetPlaces: cell.target,
          requestedPlaces,
        },
      });
      if (status === "pending")
        await tx.sourcingPlanCell.updateMany({
          where: { planId, cellKey: cell.key, status: "budget_used", runs: { none: {} } },
          data: { status: "pending", reason: null },
        });
    }
    return ranked;
  }

  async function startedCellKeys(tx: Tx, planId: string) {
    const cells = await tx.sourcingPlanCell.findMany({
      where: { planId, OR: [{ runs: { some: {} } }, { status: "failed" }] },
      select: { cellKey: true },
    });
    return new Set(cells.map(({ cellKey }) => cellKey));
  }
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
      where: {
        OR: [{ stage: null }, { stage: { not: "verification" } }],
        status: { in: ["starting", "running", "importing", "uncertain"] },
      },
      _sum: { ledgerMicroUsd: true },
    });
    const heldMicro = held._sum.ledgerMicroUsd ?? 0;
    const apifyMicro = real ? Math.round(real.usedUsd * MICRO) : null;
    // Account-wide usage is a backstop. Remove only real spend of other
    // operations from the legacy human meter so their ledger is never counted twice.
    const emailSpentMicro = await monthSpentMicro(db, now, "apify_email");
    const aiSpentMicro = await monthSpentMicro(db, now, "apify_ai");
    const totalMicro = Math.max(
      ledgerMicro + emailSpentMicro + aiSpentMicro,
      (apifyMicro ?? 0) + heldMicro,
    );

    return {
      ledgerMicro,
      emailSpentMicro,
      aiSpentMicro,
      totalMicro,
      heldMicro,
      apifyMicro,
      spentMicro: Math.max(
        ledgerMicro,
        apifyMicro === null ? 0 : apifyMicro + heldMicro - emailSpentMicro - aiSpentMicro,
      ),
      cycleEnd: real?.cycleEnd ?? null,
    };
  }

  async function monthSpentMicro(db: Db, now: Date, provider = APIFY_PROVIDER): Promise<number> {
    const month = istMonth(now);
    const rows = await db.budgetLedger.findMany({
      where: { provider, day: { startsWith: month } },
      select: { amount: true },
    });
    return rows.reduce((s, r) => s + Number(r.amount), 0);
  }

  async function operationSourcingLimits(db: Db) {
    const [email, ai] = await Promise.all([
      db.coldEmailSettings.findUnique({ where: { id: "email" } }),
      settings.aiCalls(db),
    ]);
    return { email: email?.monthlyBudgetUsd ?? 10, ai: ai.monthlyBudgetUsd };
  }

  /** Adds (or with a negative amount, releases) spend in today's Apify ledger row (§4.1). */
  async function ledger(db: Db, deltaMicro: number, now: Date, operation = "human") {
    const provider =
      operation === "email" ? "apify_email" : operation === "ai" ? "apify_ai" : APIFY_PROVIDER;
    if (!deltaMicro) return;
    const day = istDay(now);
    await db.budgetLedger.upsert({
      where: { provider_day: { provider, day } },
      create: { provider, day, amount: BigInt(deltaMicro) },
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
    const spent = await monthSpentMicro(prisma, now);
    const month = istMonth(now);
    const key = `sourcing.budget_alerts.${month}`;
    const row = await prisma.setting.findUnique({ where: { key } });
    const sent = (row?.value ?? {}) as { a80?: boolean; a100?: boolean };
    const b = await policy(prisma);
    const inr = cost(b, spent / MICRO);
    const ratio = Math.max(budget <= 0 ? 1 : spent / budget, b.enabled ? inr / b.inr : 0);
    const level = ratio >= 1 ? 100 : ratio >= 0.8 ? 80 : 0;
    const state = { month, level, usedUsd: usd(spent), limitUsd: s.monthlyBudgetUsd };
    if (!level || (level === 100 ? sent.a100 : sent.a80 || sent.a100)) return state;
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
        body:
          (b.enabled
            ? "₹" + inr.toFixed(2) + " of ₹" + b.inr.toFixed(2) + " including reserves. "
            : "") +
          `$${usd(spent).toFixed(2)} of $${s.monthlyBudgetUsd.toFixed(2)} this month.${level === 100 ? " No new runs start until next month." : ""}`,
        link: "/settings/sourcing/",
      });
    return state;
  }

  /** An agent's lines: their own, or the default line until an admin sets some (2 Dec 2026). */
  function linesOf(u: { businessLineIds: string[] }, s: SourcingSettings): string[] {
    return u.businessLineIds.length ? u.businessLineIds : [s.defaultLineId];
  }

  /**
   * "all", the caller's teams, or null when the caller does not manage lead sourcing. `teamIds`
   * is the caller's own team and the teams they manage (OUTREACH-BLUEPRINT §3.2).
   */
  function manageScope(
    auth: AuthContext,
  ): "all" | { teamId: string | null; teamIds: string[] } | null {
    if (can(auth.permissions, "sourcing.settings")) return "all";
    const scope = auth.permissions["sourcing.manage"];
    if (scope === "all") return "all";
    if (scope)
      return { teamId: auth.user.teamId, teamIds: scope === "team" ? scopeTeamIds(auth) : [] };
    return null;
  }

  /** Get more works only during the employee's own shift, on their working days (§3.7). */
  function assertOwnShift(profile: EffectiveProfile, hours: HoursSettings, now: Date) {
    const day = istDay(now);
    const minutes = istMinutes(now);
    const open =
      availableOn(profile, day) &&
      isWorkingDay(hours, now) &&
      minutes >= parseClock(profile.shiftStart) &&
      minutes < parseClock(profile.shiftEnd);
    if (!open)
      throw new AppError(
        "conflict",
        `Outside your shift (${profile.shiftStart}–${profile.shiftEnd} IST on your working days). Get more is available during your next shift.`,
      );
  }

  /** The lines a team works, for a team lead's view of the unassigned pool. */
  async function teamLines(teamIds: string | string[], s: SourcingSettings): Promise<string[]> {
    const members = await prisma.user.findMany({
      where: {
        teamId: { in: Array.isArray(teamIds) ? teamIds : [teamIds] },
        status: "active",
        ...prospectAgentFilter,
      },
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
    if (!m.teamIds.length) return [];
    const lines = await teamLines(m.teamIds, await settings.sourcing());
    const assigned = auth.user.businessLineIds ?? [];
    const active = await prisma.businessLine.findMany({
      where: {
        active: true,
        id: { in: assigned.length ? lines.filter((id) => assigned.includes(id)) : lines },
      },
      select: { id: true },
    });
    return active.map((line) => line.id);
  }

  async function searchScope(auth: AuthContext): Promise<Prisma.SavedSearchWhereInput> {
    const lines = await searchLines(auth);
    if (!lines) return {};
    const scope = manageScope(auth);
    const teamIds = scope === "all" ? [] : (scope?.teamIds ?? []);
    if (auth.user.isGuest)
      return { kind: "company_v2", businessLineId: { in: lines }, strictTeamId: { in: teamIds } };
    return {
      businessLineId: { in: lines },
      OR: [{ strictTeamId: { in: teamIds } }, { strictTeamId: null, kind: { not: "company_v2" } }],
    };
  }

  /** True when now is inside the configured lead generation staff shift. */
  async function workShiftStatus(now: Date) {
    const hours = await settings.hours();
    const minutes = istMinutes(now);
    const day = istDay(now);
    const working =
      hours.staffShift.days.includes(istWeekday(now)) && !hours.holidays.includes(day);
    const start = parseClock(hours.staffShift.start);
    const end = parseClock(hours.staffShift.end);
    const open = working && start < end && minutes >= start && minutes < end;
    return {
      open,
      working,
      minutes,
      start,
      end,
      startTime: hours.staffShift.start,
      endTime: hours.staffShift.end,
      day,
    };
  }

  /** Blocks new ordinary assignments outside the shift; transfer and removal stay allowed. */
  async function assertShift(now: Date) {
    const status = await workShiftStatus(now);
    if (!status.open) {
      throw new AppError(
        "conflict",
        `Outside staff shift (${status.startTime}–${status.endTime} IST on configured days). Get more is available during the next shift.`,
      );
    }
  }

  /** Returns prospects to the pool through the unified transition service (§4.2). */
  async function unassign(tx: Tx, ids: string[], _fromId: string, actorId: string | null) {
    if (!ids.length) return;
    const now = new Date();
    for (const prospectId of ids)
      await applyTransition(tx, {
        prospectId,
        action: "remove",
        actorId,
        reason: "returned",
        cancelOpenTasksReason: "returned",
        occurredAt: now,
      });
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
      select: { id: true, status: true, businessLineId: true, candidateId: true },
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
            entraGuestOid: null,
            roleRef: { name: TEAM_LEAD },
          },
          orderBy: { name: "asc" },
          select: { id: true, businessLineIds: true },
        })
      : [];
    const chosen = toId
      ? await db.user.findFirst({
          where: { id: toId, ...prospectAgentFilter },
          select: { businessLineIds: true },
        })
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
      if (to && p.candidateId) {
        const row = await db.prospect.findUniqueOrThrow({ where: { id: p.id } });
        if (
          !isWorkingDay(await settings.hours(), now) ||
          !(await eligible(db, row, s, now)).some(
            (x) => x.id === to && x.room > (byTaker.get(x.id)?.length ?? 0),
          )
        ) {
          if (to === toId) counts.toChosen--;
          else counts.toTeamLead--;
          to = null;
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
  async function attentionPeople(teamId: string | string[] | null) {
    return prisma.user.findMany({
      where: {
        status: "active",
        isBreakGlass: false,
        ...prospectAgentFilter,
        ...(teamId ? { teamId: Array.isArray(teamId) ? { in: teamId } : teamId } : {}),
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
  async function eligibleAgents(
    tx: Tx,
    s: SourcingSettings,
    now: Date,
    day: string,
    teamId?: string,
    scheduled = false,
    userId?: string,
  ) {
    const strictTeams = (await policy(tx)).strictTeams;
    const users = await tx.user.findMany({
      where: {
        status: "active",
        ...(userId ? { id: userId } : {}),
        ...(teamId ? { teamId } : scheduled ? { teamId: { not: null } } : {}),
        OR: [{ teamId: null }, { teamId: { notIn: strictTeams } }],
        sourcingPaused: false,
        isBreakGlass: false,
        ...prospectAgentFilter,
      },
      select: {
        id: true,
        name: true,
        teamId: true,
        ...profileSelect,
        team: { select: { ...profileSelect.team.select, name: true } },
      },
    });
    const rules = await lineRules(tx);
    const activeLines = new Set(
      (await tx.businessLine.findMany({ where: { active: true }, select: { id: true } })).map(
        ({ id }) => id,
      ),
    );
    return Promise.all(
      users.map(async (u) => {
        const workload = await workloadFor(tx, u, s, day, istDay(now), now);
        const effective = workload.profile ?? effectiveProfile(u, s.defaultLineId);
        const profile = {
          ...effective,
          shares: effective.shares.filter((l) => activeLines.has(l.lineId)),
        };
        const inShift =
          istMinutes(now) >= parseClock(profile.shiftStart) &&
          istMinutes(now) < parseClock(profile.shiftEnd);
        const room =
          profile.shares.length &&
          (!scheduled || day !== istDay(now) || istTime(now) < s.distributionTime || inShift)
            ? workload.room
            : 0;
        // Room is 0 on leave, on a non-working day and in an inactive team (OUTREACH-BLUEPRINT
        // §3.2, §3.4). The room is split by share; slots used that day count on their own line.
        const quotas = lineQuotas(
          workload.limit,
          room,
          profile.shares,
          await usedByLine(tx, workload.used),
        );
        const targeting = new Map(profile.shares.map((l) => [l.lineId, l]));
        return {
          id: u.id,
          name: u.name,
          teamId: u.teamId,
          teamName: u.team?.name ?? null,
          profile,
          workload,
          lines: profile.shares.map((l) => l.lineId),
          untouched: 0,
          limit: room,
          quotas,
          matches: (p: PoolProspect) => {
            const t = targeting.get(p.businessLineId);
            return Boolean(
              t &&
              matchesTargeting(
                {
                  stateCode: p.stateCode ?? null,
                  district: p.district ?? null,
                  industryId: p.industryId ?? null,
                  domain: p.domain ?? null,
                },
                t,
                rules.get(p.businessLineId) ?? "any",
              ),
            );
          },
        };
      }),
    );
  }

  async function humanPool(
    tx: Db,
    agents: Awaited<ReturnType<typeof eligibleAgents>>,
    now: Date,
    excludedPhones: string[] = [],
  ): Promise<(PoolProspect & { createdAt: Date; sourcePlanId: string | null })[]> {
    const room = agents.reduce((sum, agent) => sum + agent.limit, 0);
    if (!room) return [];
    const rules = await lineRules(tx);
    // Exclude these before taking each target's stock window so blocked older rows do not hide
    // suitable stock farther down the pool. Existing cross-line work keeps its owners.
    const blockedPhones = (
      await tx.$queryRaw<{ e164: string }[]>`
        SELECT DISTINCT pool.e164
        FROM prospects AS pool
        WHERE pool.operation = 'human' AND pool.status = 'pool' AND pool.e164 IS NOT NULL
          AND (
            EXISTS (
              SELECT 1 FROM suppressions
              WHERE e164 = pool.e164 AND 'call' = ANY(channels)
            ) OR EXISTS (
              SELECT 1 FROM prospects AS work
              WHERE work.e164 = pool.e164 AND work.status IN ('assigned', 'retry', 'follow_up')
            )
          )
      `
    ).map(({ e164 }) => e164);
    const rows = (
      await Promise.all(
        agents.flatMap((agent) =>
          agent.limit > 0
            ? agent.profile.shares.map((line) =>
                tx.prospect.findMany({
                  where: {
                    ...freshPoolWhere,
                    operation: "human",
                    candidateId: null,
                    e164: { not: null, notIn: [...blockedPhones, ...excludedPhones] },
                    businessLineId: line.lineId,
                    OR: [
                      { strictTeamId: null },
                      ...(agent.teamId ? [{ strictTeamId: agent.teamId }] : []),
                    ],
                    AND: [
                      targetingWhere(line, rules.get(line.lineId) ?? "any"),
                      { NOT: { previousOwnerIds: { has: agent.id } } },
                      { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
                    ],
                  },
                  orderBy: [{ recycled: "desc" }, { createdAt: "asc" }],
                  // Each targeted query may need to supply the whole shared room when employees'
                  // targeting overlaps. The union is deduplicated below, so each prospect still
                  // counts once across every employee.
                  take: Math.min(room, 5_000),
                  select: {
                    id: true,
                    e164: true,
                    businessLineId: true,
                    strictTeamId: true,
                    recycled: true,
                    previousOwnerIds: true,
                    createdAt: true,
                    stateCode: true,
                    district: true,
                    industryId: true,
                    domain: true,
                    run: { select: { planCell: { select: { planId: true } } } },
                  },
                }),
              )
            : [],
        ),
      )
    ).flat();
    return [
      ...new Map(
        rows.map(({ run, ...prospect }) => [
          prospect.id,
          { ...prospect, sourcePlanId: run?.planCell?.planId ?? null },
        ]),
      ).values(),
    ].sort(
      (a, b) =>
        Number(b.recycled) - Number(a.recycled) || a.createdAt.getTime() - b.createdAt.getTime(),
    );
  }

  async function assignTo(
    tx: Tx,
    prospectIds: string[],
    ownerId: string,
    by: "distribution" | "get_more" | "manual",
    actorId: string | null,
    now: Date,
    workDay?: string,
  ) {
    let assigned = 0;
    const requireFresh = by === "distribution" || by === "get_more";
    for (const id of prospectIds) {
      const before = await tx.prospect.findUnique({
        where: { id },
        select: { ownerId: true },
      });
      if (!before || before.ownerId === ownerId || (requireFresh && before.ownerId)) continue;
      const result = await applyTransition(tx, {
        prospectId: id,
        action: before.ownerId ? "transfer" : "assign",
        actorId,
        toOwnerId: ownerId,
        method: by,
        requireFresh,
        occurredAt: now,
        workDay,
        lastActivityAt: now,
      });
      if (result.status === "changed") assigned++;
    }
    return assigned;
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
    // Retain historical attribution, but never expose expired v2 research through the prospect endpoints.
    const owner = await ownerScope(auth);
    const assigned = auth.user.businessLineIds ?? [];
    const restricted = manageScope(auth) !== "all" && (auth.user.isGuest || assigned.length > 0);
    return {
      AND: [
        visibleHumanProspect(new Date()),
        ...(restricted
          ? [{ businessLineId: { in: assigned }, businessLine: { active: true } }]
          : []),
        owner,
      ],
    };
  }
  async function ownerScope(auth: AuthContext): Promise<Prisma.ProspectWhereInput> {
    const m = manageScope(auth);
    if (m === "all") return {};
    if (m && m.teamIds.length > 0) {
      const s = await settings.sourcing();
      return {
        OR: [
          { owner: { teamId: { in: m.teamIds } } },
          {
            status: "pool",
            OR: [{ strictTeamId: null }, { strictTeamId: { in: m.teamIds } }],
            businessLineId: { in: await teamLines(m.teamIds, s) },
          },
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
  async function leadAccess(auth: RequestAuth, leadId: string) {
    const scope = scopeFor(auth, "leads.read");
    if (auth.user.isGuest && !scope) return { canOpen: false, owner: null };
    const lead = await prisma.lead.findFirst({
      where: {
        id: leadId,
        ...(auth.user.isGuest && scope ? { AND: [ownerWhere(auth, scope)] } : {}),
      },
      select: { ownerId: true, owner: { select: { name: true, teamId: true } } },
    });
    return {
      canOpen: Boolean(lead && scope && inScope(auth, scope, lead)),
      owner: lead?.owner ? { name: lead.owner.name } : null,
    };
  }

  async function reportMember(auth: AuthContext, id: string) {
    if (id === auth.user.id) return;
    const scope = reportScope(auth);
    if (scope === "all") return;
    const member =
      scope === "team" &&
      (await prisma.user.findFirst({
        where: { id, teamId: { in: scopeTeamIds(auth) } },
        select: { id: true },
      }));
    if (!member)
      throw new AppError("forbidden", "You can only view your own or managed team activity.");
  }

  async function prospectWhere(
    auth: AuthContext,
    q: Partial<ProspectQuery>,
  ): Promise<Prisma.ProspectWhereInput> {
    const now = new Date();
    const { act, actBy, actFrom, actTo } = q;
    const activity = act && actBy && actFrom && actTo;
    const and: Prisma.ProspectWhereInput[] = [];
    if (act || actBy || actFrom || actTo) {
      if (!act || !actBy || !actFrom || !actTo || actFrom > actTo)
        throw new AppError(
          "validation_failed",
          "Choose an employee and ordered dates for activity.",
        );
      await reportMember(auth, actBy);
      const range = { gte: istDayStart(actFrom), lte: istDayEnd(actTo) };
      const visible = activityProspects(auth, now);
      const events = await prisma.prospectEvent.findMany({
        where: { userId: actBy, createdAt: range, prospect: visible },
        select: {
          id: true,
          kind: true,
          detail: true,
          result: true,
          data: true,
          prospectId: true,
          createdAt: true,
        },
      });
      const selected = events.filter(activityPredicates[act]);
      const callbacks =
        act === "callback"
          ? await prisma.task.findMany({
              where: { type: "callback", createdAt: range, assigneeId: actBy, prospect: visible },
              select: { prospectId: true, createdAt: true },
            })
          : [];
      const candidates = [...selected, ...callbacks];
      const lineAt = q.line
        ? await historicalLine(prisma, [
            ...new Set(candidates.flatMap((row) => (row.prospectId ? [row.prospectId] : []))),
          ])
        : null;
      const inLine = (row: { prospectId: string | null; createdAt: Date }) =>
        !lineAt || (row.prospectId !== null && lineAt(row.prospectId, row.createdAt) === q.line);
      const matched =
        act === "closed" && q.actReason
          ? latestClosures(selected.filter(inLine)).filter((event) => event.result === q.actReason)
          : candidates.filter(inLine);
      const ids = matched.flatMap((row) => (row.prospectId ? [row.prospectId] : []));
      and.push(visible, { id: { in: [...new Set(ids)] } });
    } else if (q.pending && q.pendingBy) {
      await reportMember(auth, q.pendingBy);
      and.push(activityProspects(auth, now));
    } else {
      and.push(await scopeWhere(auth));
    }
    // Places waiting for review or discarded are shown only when asked for by status.
    if (!q.status?.some((st) => st === "review" || st === "discarded"))
      and.push({ status: { notIn: ["review", "discarded"] } });
    if (q.sourceMode)
      and.push(
        q.sourceMode === "maps"
          ? { candidateId: null }
          : {
              candidateId: { not: null },
              ...(q.sourceMode === "confirmed" ? { verified: true } : {}),
            },
      );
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
    if (q.states) {
      const codes = q.states.split(",");
      and.push({
        OR: [
          { stateCode: { in: codes } },
          ...codes
            .filter((c) => c !== "unknown")
            .map((c) => ({ locationEvidence: { array_contains: [{ stateCode: c }] } })),
          ...(codes.includes("unknown") ? [{ stateCode: null }] : []),
        ],
      });
    }
    if (q.area)
      and.push({
        OR: [
          { businessCity: { contains: q.area, mode: "insensitive" } },
          { area: { contains: q.area, mode: "insensitive" } },
          { pincode: { startsWith: q.area } },
          { address: { contains: q.area, mode: "insensitive" } },
        ],
      });
    if (q.inventory === "active_human") and.push({ businessLine: { active: true } });
    if (q.handoff === "pending")
      and.push({
        ownerId: { not: null },
        qualifiedAt: { not: null },
        convertedLeadId: null,
        status: { in: [...ownedStatuses] },
      });
    if (q.line && !activity) and.push({ businessLineId: q.line });
    if (q.search) and.push({ searchId: q.search });
    if (q.from) and.push({ createdAt: { gte: istDayStart(q.from) } });
    if (q.to) and.push({ createdAt: { lte: istDayEnd(q.to) } });
    if (q.owner === "me") and.push({ ownerId: auth.user.id });
    else if (q.owner === "none") and.push({ ownerId: null });
    else if (q.owner) and.push({ ownerId: q.owner });
    if (q.status?.length) and.push({ status: { in: q.status } });
    if (q.outcome) and.push({ lastOutcome: q.outcome });
    if (q.reason) and.push({ closedReason: q.reason });
    if (q.view === "mine") and.push({ ownerId: auth.user.id });
    if (q.view === "team" && !manageScope(auth))
      throw new AppError("forbidden", "You do not have permission to view team prospects.");
    if (q.view === "pool") and.push({ status: "pool" });
    if (q.assignedBefore) and.push({ assignedAt: { lt: istDayStart(q.assignedBefore) } });

    if (q.view === "follow_ups") and.push({ ownerId: auth.user.id, ...tabWhere("follow_ups") });
    if (q.tab)
      and.push(
        q.tab === "my_work" ? { ...tabWhere(q.tab), ownerId: auth.user.id } : tabWhere(q.tab),
      );
    if (q.pending && q.pendingBy) {
      const employee = await prisma.user.findUnique({
        where: { id: q.pendingBy },
        select: { businessLineIds: true },
      });
      and.push(
        pendingWhere(q.pending, q.pendingBy, now),
        employeeWorkLines(employee?.businessLineIds ?? []),
      );
    }
    if (q.next) and.push(pendingWhere(q.next, auth.user.id, now));
    // "Needs attention" opens exactly what it counts (5 Dec 2026): the same query, for the same
    // people. A team lead sees their own team; admins and managers pick a team or everyone.
    if (q.attention) {
      const m = manageScope(auth);
      const teamId = m === "all" ? (q.attentionTeam ?? null) : m?.teamIds.length ? m.teamIds : null;
      const people =
        m === "all" || (m && m.teamIds.length > 0)
          ? (await attentionPeople(teamId)).map((u) => u.id)
          : [auth.user.id];
      and.push(await attentionFilter(q.attention, people, new Date()));
    }
    if (q.q) {
      and.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { contactName: { contains: q.q, mode: "insensitive" } },
          { jobTitle: { contains: q.q, mode: "insensitive" } },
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

  // Only join secondary evidence after applying prospect ownership and line scope.
  async function businessPhones(rows: { id: string; e164: string | null }[]) {
    const numbers = new Map<string, string[]>();
    if (!rows.length) return numbers;
    const now = new Date();
    const results = await prisma.sourcingCompanyResult.findMany({
      where: { existingProspectIds: { hasSome: rows.map((r) => r.id) }, expiresAt: { gt: now } },
      include: { phones: true },
    });
    if (!results.length) return numbers;
    const suppressed = new Set(
      (
        await prisma.suppression.findMany({
          where: {
            e164: { in: results.flatMap((r) => r.phones.flatMap((p) => (p.e164 ? [p.e164] : []))) },
          },
          select: { e164: true },
        })
      ).map((p) => p.e164),
    );
    for (const r of results) {
      const phones: string[] = [];
      if (!r.phones.some((p) => p.suppressed || suppressed.has(p.e164 ?? ""))) {
        for (const phone of r.phones) {
          if (
            !phone.e164 ||
            phone.expiresAt <= now ||
            phone.verification === "conflict" ||
            !(await allowedSource(prisma, r, phone)) ||
            (await sharedNumber(prisma, r, phone.e164, now))
          )
            continue;
          phones.push(phone.e164);
        }
      }
      for (const id of r.existingProspectIds) numbers.set(id, phones);
    }
    return numbers;
  }
  const prospectSelect = {
    contactName: true,
    jobTitle: true,
    sizeLow: true,
    sizeHigh: true,
    preferredLanguage: true,
    verified: true,
    expiresAt: true,
    recommendation: true,
    territoryId: true,
    roleKey: true,
    industryId: true,
    operation: true,
    id: true,
    name: true,
    category: true,
    e164: true,
    website: true,
    address: true,
    businessCity: true,
    stateCode: true,
    district: true,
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
    workDay: true,
    lastActivityAt: true,
    firstCallAt: true,
    unansweredAttempts: true,
    qualifiedAt: true,
    convertedLeadId: true,
    createdAt: true,
    owner: { select: { id: true, name: true } },
    businessLine: { select: { id: true, name: true, industries: true } },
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

  // ---------- Company search v2 (blueprint 17 Dec 2026) ----------
  const locLabel = (l: CompanyLocation) =>
    [l.locality, l.pin, l.city, l.state, l.country].filter(Boolean).join(", ");
  const v2Lock = (tx: Tx) =>
    tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;

  function manualDiscovery(draft: CompanySearchDraft) {
    return draft.policyVersion === 3 && !draft.refillBelow && !draft.verifyMobiles;
  }

  async function manualSourceCard(db: Tx, provider: Source) {
    const approval = await rights(db);
    const rates = await policy(db);
    return digest(
      stableStringify({
        provider,
        approved: hasSourceRights(approval, provider),
        retentionDays: approval?.retentionDays,
        ...(provider !== "maps"
          ? { rates: rates[provider], rateDate: rates.rateDate, enabled: rates.enabled }
          : {}),
      }),
    );
  }

  async function v2Context(auth: AuthContext, draft: CompanySearchDraft) {
    const s = await settings.sourcing();
    const lines = await searchLines(auth);
    const lineId = draft.businessLineId ?? s.defaultLineId;
    if (lines && !lines.includes(lineId))
      throw new AppError("forbidden", "You can only search your team's business lines.");
    const line = await prisma.businessLine.findUnique({ where: { id: lineId } });
    if (!line || !line.active)
      throw new AppError("validation_failed", "Choose an active business line.", {
        businessLineId: ["Business line not found."],
      });
    const rule = websiteRuleSchema.catch("any").parse(line.websiteRule);
    const scope = manageScope(auth);
    let teamId =
      draft.teamId === undefined
        ? (auth.user.teamId ?? (scope !== "all" ? scope?.teamIds[0] : null) ?? null)
        : draft.teamId;
    if (scope !== "all")
      teamId =
        draft.teamId && scope?.teamIds.includes(draft.teamId)
          ? draft.teamId
          : (scope?.teamId ?? null);
    if (draft.teamId) {
      const team = await prisma.team.findUnique({ where: { id: draft.teamId } });
      if (!team)
        throw new AppError("validation_failed", "Choose an existing team.", {
          teamId: ["Team not found."],
        });
      if (scope !== "all" && !scope?.teamIds.includes(draft.teamId))
        throw new AppError("forbidden", "You can only search for your own team.");
    }
    const team = teamId
      ? await prisma.team.findUnique({
          where: { id: teamId, active: true },
          select: { id: true, name: true },
        })
      : null;
    if (scope !== "all" && !team)
      throw new AppError("forbidden", "Choose an active team you manage.");
    if (!team) teamId = null;
    return { s, line, rule, teamId, team };
  }

  // One Maps run can search several keywords at the same location. Group equal
  // per-keyword quantities so the sum of the requested listings stays exact.
  function discoveryJobs(draft: CompanySearchDraft, provider: Source, total: number) {
    const jobs: { terms: string[]; loc: CompanyLocation; n: number; perTerm: number }[] = [];
    if (provider !== "maps") {
      const loc = draft.locations[0];
      if (loc) jobs.push({ terms: draft.terms, loc, n: total, perTerm: total });
      return jobs;
    }
    const allocations = splitAllowance(total, draft.terms.length * draft.locations.length);
    let index = 0;
    for (const loc of draft.locations) {
      const byQuantity = new Map<number, string[]>();
      for (const term of draft.terms) {
        const n = allocations[index++] ?? 0;
        if (!n) continue;
        if (!manualDiscovery(draft)) {
          jobs.push({ terms: [term], loc, n, perTerm: n });
          continue;
        }
        const terms = byQuantity.get(n) ?? [];
        terms.push(term);
        byQuantity.set(n, terms);
      }
      for (const [perTerm, terms] of byQuantity) {
        jobs.push({ terms, loc, n: perTerm * terms.length, perTerm });
      }
    }
    return jobs;
  }

  async function v2Preview(
    auth: AuthContext,
    input: unknown,
    now = new Date(),
    accepted?: string,
  ): Promise<
    CompanySearchPreview & { price: number; card: string; provider: Source; actor: string }
  > {
    const draft = normalizeCompanySearchDraft(companySearchDraftSchema.parse(input));
    const rollout = await rolloutOf(prisma);
    const { s, line, rule, teamId, team } = await v2Context(auth, draft);
    const blockers: string[] = [];
    const warnings: string[] = [];
    const a = await rights(prisma);
    const pricing = await policy(prisma);
    const candidates = sourceCandidates(draft);
    const failures: string[] = [];
    let selected: Source | undefined;
    let providerLimit = COMPANY_LIMIT_MAX;
    if (!rollout.discovery) blockers.push("Company search is not enabled yet.");
    else if (!deps.apify) blockers.push("Ask an admin to connect Apify.");
    else if (!deps.webhookUrl) blockers.push("Ask an admin to finish connecting Apify.");
    for (const candidate of blockers.length ? [] : candidates) {
      const unsupported = sourceBlock(candidate, draft, rule);
      if (unsupported) {
        failures.push(unsupported);
        continue;
      }
      if (
        !hasSourceRights(a, candidate) ||
        (candidate !== "maps" &&
          ((!manualDiscovery(draft) && !pricing.enabled) || !pricing[candidate].approved))
      ) {
        failures.push(
          candidate === "maps"
            ? "Google Maps needs approval in Lead Generation settings."
            : draft.source === candidate
              ? `${sources[candidate].name} needs source approval and confirmed rates in Lead Generation settings.`
              : "Ask an admin to enable a company or contact source for these filters.",
        );
        continue;
      }
      if (candidate !== "maps") {
        const rate = pricing[candidate];
        if (
          !fresh(pricing.rateDate, now) ||
          !rate.perThousand ||
          !rate.minimum ||
          !deps.apify?.validateInput
        ) {
          failures.push("Ask an admin to confirm the source and its rates.");
          continue;
        }
        const account = await deps.apify.me().catch(() => null);
        const plan = account?.plan.trim().toUpperCase();
        if (!plan || (candidate === "crafter" && plan === "FREE")) {
          failures.push(
            plan
              ? "Leads Finder needs a paid Apify plan for CRM searches."
              : "Could not confirm source access. Try again shortly.",
          );
          continue;
        }
        if (draft.namedRequired && !manualDiscovery(draft)) {
          failures.push(
            "Named mobiles are unavailable for assignment. Search for business numbers.",
          );
          continue;
        }
        const cap = candidate === "b2bsearch" ? (plan === "FREE" ? 25 : 10_000) : COMPANY_LIMIT_MAX;
        const quantity = Math.min(cap, draft.rawLimit ?? draft.companyLimit);
        const maxCharge =
          Math.ceil(
            Math.max(
              rate.minimum,
              rate.start + (quantity * (rate.perThousand + rate.mobilePerThousand)) / 1_000,
            ) * 100,
          ) / 100;
        if (!manualDiscovery(draft) && maxCharge > s.runCapUsd) {
          failures.push(
            `The estimated charge is $${maxCharge.toFixed(2)}. The configured per-run budget is $${s.runCapUsd.toFixed(2)}. Adjust the quantity or spending limit.`,
          );
          continue;
        }
        try {
          await deps.apify.validateInput(
            providers[candidate],
            structuredInput(candidate, draft, quantity),
          );
        } catch (error) {
          failures.push("The source rejected these filters. " + apifyErrorMessage(error));
          continue;
        }
        providerLimit = cap;
      }
      selected = candidate;
      break;
    }
    const firstFailure = failures[0];
    if (!selected && firstFailure) {
      const uniqueFailures = [...new Set(failures)];
      const filterFailure = uniqueFailures.find(
        (failure) =>
          failure.startsWith("Company search cannot use") ||
          failure.startsWith("This search’s business line requires"),
      );
      const companyServiceUnavailable = uniqueFailures.some((failure) =>
        failure.startsWith("Ask an admin to enable a company or contact source"),
      );
      blockers.push(
        filterFailure ??
          (companyServiceUnavailable
            ? "No company search service is enabled for these filters. Ask an admin to enable one."
            : uniqueFailures.length === 1
              ? firstFailure
              : `No available search can run this combination. ${uniqueFailures.join(" ")}`),
      );
    }
    const provider = selected ?? candidates[0];
    const manual = manualDiscovery(draft);
    const actor = provider === "maps" ? GOOGLE_MAPS_ACTOR : providers[provider];
    const rate = provider === "maps" ? null : pricing[provider];
    if (selected && provider !== "maps")
      warnings.push(
        "The source searches contact locations. Employer headquarters are checked after delivery.",
      );
    if (draft.refillBelow || draft.autoAssign) {
      if (
        !team ||
        draft.policyVersion !== 3 ||
        (provider !== "maps" && !pricing.enabled) ||
        !rollout.manualAssignment
      )
        blockers.push("Choose a team and enable internal assignment first.");
      if (draft.refillBelow && !rollout.refill)
        blockers.push("Automatic refill is off in Lead Generation settings.");
      if (draft.autoAssign && !rollout.autoAssign)
        blockers.push("Automatic assignment is off in Lead Generation settings.");
      if (
        draft.refillBelow &&
        (await prisma.savedSearch.count({
          where: {
            businessLineId: line.id,
            paused: false,
            kind: { not: "company_v2" },
            OR: [{ autoRefill: true }, { schedule: { not: "off" } }],
          },
        }))
      )
        blockers.push("Pause overlapping schedules for this line before enabling refill.");
    }
    if (draft.policyVersion === 3) {
      if (selected && !rollout.manualAssignment)
        warnings.unshift(
          "Adding results to Prospects is off. Enable it in Lead Generation settings.",
        );
    }
    const effectiveWebsite =
      rule === "without" ? "without" : rule === "with" ? "listed" : draft.filters.website;
    if (
      rule !== "any" &&
      draft.filters.website !== "any" &&
      searchWebsiteForRule[rule] !== (draft.filters.website === "listed" ? "with" : "without")
    )
      blockers.push(
        `This business line requires searches ${rule === "without" ? "without a website" : "with a website"}.`,
      );
    const price = rate
      ? rate.perThousand + rate.mobilePerThousand
      : Math.ceil(s.pricePer1000Usd * 1000) / 1000 +
        filterCount({
          categories: draft.filters.categories,
          website: effectiveWebsite === "any" ? "all" : effectiveWebsite,
          skipClosed: false,
          minRating: draft.filters.minimumRating ?? null,
        }) *
          Math.max(s.filterPricePer1000Usd, (a?.filterMicro ?? 1000) / 1000);
    if (!rate && (!s.pricePer1000Usd || (!manual && a && ![50, 200].includes(a.startMicro))))
      blockers.push("Review the Maps rate card before starting.");
    const combinations = rate ? 1 : draft.terms.length * draft.locations.length;
    const wanted = draft.rawLimit ?? draft.companyLimit;
    const effectiveLimit = Math.min(
      wanted,
      rate || manual ? providerLimit : maxCompaniesForCap(price, s.runCapUsd) * combinations,
    );
    if (effectiveLimit < combinations)
      blockers.push(
        `Use at least ${combinations} listings to cover every keyword and location combination.`,
      );
    if (effectiveLimit < wanted)
      warnings.push(
        `The current provider plan or budget allows ${effectiveLimit} of the requested ${wanted} listings.`,
      );
    const jobs = discoveryJobs(draft, provider, effectiveLimit);
    const groups = jobs.length;
    const structuredEstimate = rate
      ? Math.ceil(rate.start * MICRO + effectiveLimit * price * 1000)
      : 0;
    const maximumMicroUsd = rate
      ? Math.ceil(Math.max(rate.minimum * MICRO, structuredEstimate) / 10000) * 10000
      : jobs.reduce((n, job) => n + Math.round(mapsRunCapUsd(job.n, price) * MICRO), 0);
    if (!manual && maximumMicroUsd > s.runCapUsd * MICRO && rate)
      blockers.push("Reduce the number of leads to fit the spending limit.");
    const estimateMicroUsd = rate
      ? structuredEstimate
      : jobs.reduce((n, job) => n + mapsRunEstimateMicro(job.n, price), 0);
    // Every manually confirmed search sends its quoted maximum to Apify.
    // CRM automation and verification budgets apply to unattended/extra paid operations.
    const real = selected && !manual ? await realUsage() : null;
    const sp = manual ? null : await spend(prisma, now, real);
    const funds = sp
      ? await allowance(
          prisma,
          now,
          real,
          sp.ledgerMicro,
          s.monthlyBudgetUsd,
          maximumMicroUsd,
          false,
          sp.heldMicro,
        )
      : null;
    const card = funds?.card ?? (await manualSourceCard(prisma, provider));
    const verification =
      draft.verifyMobiles &&
      draft.policyVersion === 3 &&
      deps.network &&
      pricing.enabled &&
      a?.network &&
      a.networkBudgetMicro > 0 &&
      (!deps.network.unitMicro || deps.network.unitMicro === a.networkMicro)
        ? {
            limit: effectiveLimit,
            unit: a.networkMicro,
            maximum: effectiveLimit * a.networkMicro,
            provider: deps.network.provider,
          }
        : undefined;
    if (draft.verifyMobiles && !verification)
      blockers.push("Mobile checks are unavailable. Turn them off to search.");
    if (verification && sp && funds) {
      const networkFunds = await allowance(
        prisma,
        now,
        real,
        sp.ledgerMicro + maximumMicroUsd,
        s.monthlyBudgetUsd,
        verification.maximum,
        true,
        sp.heldMicro,
      );
      blockers.push(...networkFunds.blockers);
      funds.maximumInr = networkFunds.maximumInr;
      warnings.push(
        "Includes up to " +
          String(verification.limit) +
          " individual mobile checks. A network check does not confirm ownership.",
      );
    }
    if (selected && funds) blockers.push(...funds.blockers);
    const prior = await prisma.savedSearch.findMany({
      where: {
        kind: "company_v2",
        actor,
        businessLineId: line.id,
        strictTeamId: teamId,
        searchTerms: { equals: draft.terms },
        areas: { equals: draft.locations.map(locLabel) },
        website:
          effectiveWebsite === "any" ? "all" : effectiveWebsite === "listed" ? "with" : "without",
      },
      include: {
        runs: { where: { stage: "discovery", status: "succeeded" } },
        _count: { select: { prospects: true } },
      },
      take: 20,
      orderBy: { createdAt: "desc" },
    });
    const measured = prior.reduce((n, x) => n + x.runs.reduce((v, r) => v + r.deliveredRows, 0), 0);
    const released = prior.reduce((n, x) => n + x._count.prospects, 0);
    if (measured)
      warnings.push(
        "Past releases for this segment: " +
          String(released) +
          " of " +
          String(measured) +
          " raw rows. " +
          (released
            ? "At this rate the target would take about " +
              String(Math.ceil((draft.companyLimit * measured) / released)) +
              " rows."
            : "No yield estimate available."),
      );
    warnings.push(
      draft.refillBelow
        ? "Refill uses this same plan."
        : "Some listings may have no phone or already be in Prospects.",
    );
    const filters = [
      (provider === "maps" ? "Business location. Target " : "Employer location. Target ") +
        String(draft.companyLimit) +
        " new qualified companies. " +
        String(effectiveLimit) +
        " raw rows in " +
        String(groups) +
        " jobs.",
      `Business type: ${draft.terms.join(", ")}`,
      `Location: ${draft.locations.map(locLabel).join("; ")}`,
      `Website: ${effectiveWebsite === "without" ? "No website listed" : effectiveWebsite === "listed" ? "Website listed" : "Any"}${rule !== "any" ? " (required by line)" : ""}`,
      ...(draft.filters.minimumRating != null
        ? [`Rating: ${String(draft.filters.minimumRating)}+`]
        : []),
      ...(draft.filters.categories.length
        ? [`Categories: ${draft.filters.categories.join(", ")}`]
        : []),
      ...(draft.filters.exclude.length ? [`Exclude: ${draft.filters.exclude.join(", ")}`] : []),
    ];
    if (draft.refillBelow)
      warnings.unshift(
        "Below " +
          String(draft.refillBelow) +
          " ready businesses, repeat this quantity at most once per working day after " +
          s.searchTime +
          " IST. Same maximum per order. Monthly workspace cap $" +
          String(s.monthlyBudgetUsd) +
          ".",
      );
    const t = issued(now, accepted);
    const quoteFingerprint = quote(t, {
      verification,
      provider,
      actor,
      estimateMicroUsd,
      schedule: s.searchTime,
      draft,
      effectiveWebsite,
      effectiveLimit,
      maximumMicroUsd,
      lineId: line.id,
      teamId,
      price,
      cap: manual ? maximumMicroUsd / MICRO : s.runCapUsd,
      card,
      rollout,
      user: auth.user.id,
    });
    return {
      ...(verification ? { verification } : {}),
      provider,
      actor,
      price,
      card,
      maximumInr: funds?.maximumInr ?? null,
      rateDate: a?.rateDate ?? "",
      request: draft,
      filters,
      plan: !selected
        ? "No source available"
        : sources[provider].name +
          (provider === "maps"
            ? " · Contact details when available"
            : " · Employer details checked after delivery"),
      steps: [
        {
          label: "Find companies",
          detail: `${String(effectiveLimit)} companies across ${String(groups)} search ${groups === 1 ? "job" : "jobs"}`,
        },
      ],
      warnings,
      blockers,
      estimateMicroUsd,
      maximumMicroUsd,
      availableMicroUsd: real ? (funds?.available ?? null) : null,
      effectiveLimit,
      requestedLimit: draft.companyLimit,
      quoteFingerprint,
      quoteExpiresAt: new Date(+now + V2_QUOTE_TTL_MS).toISOString(),
      line: { id: line.id, name: line.name, websiteRule: rule },
      team,
    };
  }

  async function v2Create(
    auth: AuthContext,
    input: CompanySearchDraft & { quoteFingerprint: string; idempotencyKey: string },
    meta: AuditMeta,
    now = new Date(),
    scheduled?: { id: string; card: string; actor: string; cap: number; time: string },
  ) {
    if (!deps.apify || !deps.webhookUrl)
      throw new AppError("service_unavailable", "Apify is not connected on this server.");
    const draft = normalizeCompanySearchDraft(companySearchDraftSchema.parse(input));
    await v2Context(auth, draft);
    const requestHash = createHash("sha256")
      .update(stableStringify({ draft, user: auth.user.id }))
      .digest("hex");
    const existing = await prisma.sourcingBatch.findUnique({
      where: { requestKey: input.idempotencyKey },
    });
    if (existing) {
      if (existing.requestHash !== requestHash)
        throw new AppError("conflict", "This request key was used for a different search.");
      const version = await prisma.searchVersion.findUniqueOrThrow({
        where: { id: existing.versionId },
      });
      await service.assertSearch(auth, version.searchId);
      return {
        searchId: version.searchId,
        batchId: existing.id,
        rootRunId: existing.rootRunId ?? "",
        runs: await prisma.sourcingRun.findMany({ where: { batchId: existing.id } }),
      };
    }
    const preview = await v2Preview(auth, draft, now, input.quoteFingerprint);
    if (preview.blockers.length || preview.quoteFingerprint !== input.quoteFingerprint)
      heldBack(preview.blockers[0] ?? "The plan changed. Preview again.");
    const manual = manualDiscovery(draft);
    const { s, line, rule, teamId } = await v2Context(auth, draft);
    const effectiveWebsite =
      rule === "without" ? "without" : rule === "with" ? "listed" : draft.filters.website;
    const groups = discoveryJobs(draft, preview.provider, preview.effectiveLimit);
    const real = manual ? null : await realUsage();
    const created = await prisma.$transaction(
      async (tx) => {
        await v2Lock(tx);
        if (scheduled) {
          const parent = await tx.savedSearch.findUniqueOrThrow({ where: { id: scheduled.id } });
          if (
            !parent.autoRefill ||
            parent.paused ||
            scheduled.time !== s.searchTime ||
            !(await rolloutOf(tx)).refill ||
            scheduled.card !== preview.card ||
            scheduled.actor !== preview.actor ||
            scheduled.cap < preview.maximumMicroUsd ||
            parent.businessLineId !== line.id ||
            parent.strictTeamId !== teamId
          )
            heldBack("Schedule changed. Review the plan.");
        }
        const again = await tx.sourcingBatch.findUnique({
          where: { requestKey: input.idempotencyKey },
        });
        if (again && again.requestHash !== requestHash) heldBack("Request key already used.");
        if (again)
          return { batchId: again.id, rootRunId: again.rootRunId ?? "", runs: [] as never[] };
        const currentLine = await tx.businessLine.findUnique({ where: { id: line.id } });
        const liveFlags = await rolloutOf(tx);
        if (
          !currentLine?.active ||
          currentLine.websiteRule !== rule ||
          (draft.autoAssign && !liveFlags.autoAssign) ||
          (draft.refillBelow && !liveFlags.refill)
        )
          heldBack("Line or automation settings changed.");
        if (!liveFlags.discovery) heldBack("Lead search is off.");
        if (manual) {
          const approval = await rights(tx);
          if (
            !hasSourceRights(approval, preview.provider) ||
            (await manualSourceCard(tx, preview.provider)) !== preview.card
          )
            heldBack("Source approval or rates changed. Preview again.");
        } else {
          const sp = await spend(tx, now, real);
          const funds = await allowance(
            tx,
            now,
            real,
            sp.ledgerMicro,
            s.monthlyBudgetUsd,
            preview.maximumMicroUsd,
            false,
            sp.heldMicro,
          );
          if (preview.verification) {
            const net = await allowance(
              tx,
              now,
              real,
              sp.ledgerMicro + preview.maximumMicroUsd,
              s.monthlyBudgetUsd,
              preview.verification.maximum,
              true,
              sp.heldMicro,
            );
            if (net.blockers.length) heldBack("Verification budget changed.");
          }
          if (funds.blockers.length || funds.card !== preview.card)
            heldBack("Budget or approval changed. Preview again.");
          await budget(
            tx,
            real,
            sp.spentMicro / MICRO,
            preview.maximumMicroUsd / MICRO,
            now,
            sp.heldMicro / MICRO,
          );
        }
        const label = `${draft.terms[0] ?? "Companies"} · ${draft.locations[0] ? locLabel(draft.locations[0]) : ""}`;
        const search = await tx.savedSearch.create({
          data: {
            kind: "company_v2",
            name: label.slice(0, 120),
            businessLineId: line.id,
            strictTeamId: teamId,
            strict: undefined,
            website:
              effectiveWebsite === "without"
                ? "without"
                : effectiveWebsite === "listed"
                  ? "with"
                  : "all",
            actor: preview.actor,
            searchTerms: draft.terms,
            categories: draft.filters.categories,
            areas: draft.locations.map(locLabel),
            maxPlaces: preview.effectiveLimit,
            totalPlaces: preview.effectiveLimit,
            autoRefill: !!draft.refillBelow && !scheduled,
            schedule: "off",
            createdById: auth.user.id,
          },
        });
        const snapshot = {
          kind: "company_v2",
          draft,
          lineId: line.id,
          teamId,
          websiteRule: rule,
          effectiveWebsite,
          effectiveLimit: preview.effectiveLimit,
          requestedLimit: draft.companyLimit,
          scheduleTime: s.searchTime,
          parent: scheduled?.id ?? null,
          mapping: 1,
          provider: preview.provider,
          actor: preview.actor,
          groups,
        };
        const version = await tx.searchVersion.create({
          data: {
            searchId: search.id,
            snapshot,
            author: auth.user.id,
          },
        });
        await tx.savedSearch.update({ where: { id: search.id }, data: { versionId: version.id } });
        const batch = await tx.sourcingBatch.create({
          data: {
            versionId: version.id,
            segmentId: null,
            requestKey: input.idempotencyKey,
            requestHash,
            quote: preview,
            state: "running",
            createdById: auth.user.id,
          },
        });
        const runs: Awaited<ReturnType<typeof tx.sourcingRun.create>>[] = [];
        let totalCap = 0;
        for (const [i, g] of groups.entries()) {
          const capMicro =
            preview.provider === "maps"
              ? Math.round(mapsRunCapUsd(g.n, preview.price) * MICRO)
              : preview.maximumMicroUsd;
          totalCap += capMicro;
          const inputJson =
            preview.provider !== "maps"
              ? structuredInput(preview.provider, draft, g.n)
              : actorInput(
                  {
                    searchTerms: g.terms,
                    maxPlaces: g.perTerm,
                    categories: draft.filters.categories,
                    website: effectiveWebsite === "listed" ? "with" : effectiveWebsite,
                    skipClosed: false,
                    minRating: draft.filters.minimumRating ?? null,
                    enrichmentRecords: 0,
                  },
                  locLabel(g.loc),
                  false,
                );
          runs.push(
            await tx.sourcingRun.create({
              data: {
                kind: "company_v2",
                versionId: version.id,
                batchId: batch.id,
                stage: "discovery",
                ordinal: i,
                jobKey: `${batch.id}:discovery:${String(i)}`,
                requested: g.n,
                provider: preview.provider,
                searchId: search.id,
                trigger: "company_search",
                area: locLabel(g.loc),
                startedById: auth.user.id,
                fingerprint: createHash("sha256").update(JSON.stringify(inputJson)).digest("hex"),
                estimateMicroUsd:
                  preview.provider === "maps"
                    ? mapsRunEstimateMicro(g.n, preview.price)
                    : preview.estimateMicroUsd,
                capMicroUsd: capMicro,
                ledgerMicroUsd: capMicro,
                status: "starting",
                createdAt: now,
              },
            }),
          );
        }
        await ledger(tx, totalCap, now);
        const rootRunId = runs[0]?.id ?? null;
        if (rootRunId) {
          await tx.sourcingBatch.update({ where: { id: batch.id }, data: { rootRunId } });
          await tx.sourcingRun.updateMany({ where: { batchId: batch.id }, data: { rootRunId } });
        }
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.company_search_start",
          entity: "sourcing_batch",
          entityId: batch.id,
          after: {
            searchId: search.id,
            effectiveLimit: preview.effectiveLimit,
            maximumMicroUsd: preview.maximumMicroUsd,
            jobs: groups.length,
          },
        });
        return { batchId: batch.id, rootRunId: rootRunId ?? "", runs };
      },
      { timeout: 30000 },
    );
    // Start each planned job. A definite refusal releases its hold; an uncertain start keeps it.
    let stop = false;
    for (const run of created.runs) {
      const liveRights = await rights(prisma);
      const authorized =
        preview.provider === "maps"
          ? liveRights?.maps
          : liveRights?.structured &&
            liveRights.discoverySources.includes(preview.provider) &&
            (await policy(prisma))[preview.provider].approved;
      if (
        stop ||
        !(await rolloutOf(prisma)).discovery ||
        !authorized ||
        !(await prisma.savedSearch.count({ where: { id: run.searchId, paused: false } })) ||
        (scheduled &&
          !(await prisma.savedSearch.count({
            where: { id: scheduled.id, autoRefill: true, paused: false },
          })))
      ) {
        await prisma.$transaction(async (tx) => {
          await v2Lock(tx);
          const cancelled = await tx.sourcingRun.updateMany({
            where: { id: run.id, status: "starting", providerRunId: null },
            data: {
              status: "refused",
              outcome: "cancelled",
              chargedMicroUsd: 0,
              chargeCheckedAt: now,
              ledgerMicroUsd: 0,
              finishedAt: now,
            },
          });
          if (cancelled.count) await ledger(tx, -run.ledgerMicroUsd, run.createdAt, run.operation);
        });
        continue;
      }
      const snapshot = (
        await prisma.searchVersion.findUniqueOrThrow({ where: { id: run.versionId ?? "" } })
      ).snapshot as unknown as {
        groups: ReturnType<typeof discoveryJobs>;
        effectiveWebsite: string;
        draft: CompanySearchDraft;
      };
      const g = snapshot.groups[run.ordinal];
      if (!g) continue;
      const inputJson =
        preview.provider !== "maps"
          ? structuredInput(preview.provider, snapshot.draft, g.n)
          : actorInput(
              {
                searchTerms: g.terms,
                maxPlaces: g.perTerm,
                categories: snapshot.draft.filters.categories,
                website:
                  snapshot.effectiveWebsite === "listed" ? "with" : snapshot.effectiveWebsite,
                skipClosed: false,
                minRating: snapshot.draft.filters.minimumRating ?? null,
                enrichmentRecords: 0,
              },
              locLabel(g.loc),
              false,
            );
      let submitted = false;
      try {
        await deps.apify.validateInput?.(preview.actor, inputJson);
        submitted = true;
        const remote = await deps.apify.startRun({
          actor: preview.actor,
          input: inputJson,
          maxTotalChargeUsd: run.capMicroUsd / MICRO,
          webhookUrl: deps.webhookUrl,
        });
        await prisma.sourcingRun.update({
          where: { id: run.id },
          data: {
            providerRunId: remote.id,
            datasetId: remote.datasetId,
            status: "running",
            build: remote.build ?? null,
          },
        });
        logger.info(
          { runId: run.id, accepted: run.createdAt, submitted: new Date() },
          "Discovery submitted",
        );
      } catch (error) {
        stop = true;
        const detail = apifyErrorMessage(error);
        const refused =
          !submitted ||
          (error instanceof ApifyError &&
            error.status >= 400 &&
            error.status < 500 &&
            error.status !== 408);
        await prisma.$transaction(async (tx) => {
          await v2Lock(tx);
          await tx.sourcingRun.update({
            where: { id: run.id },
            data: {
              status: refused ? "refused" : "uncertain",
              outcome: refused ? "input_rejected" : null,
              error: detail,
              ...(refused
                ? { ledgerMicroUsd: 0, chargedMicroUsd: 0, finishedAt: now, chargeCheckedAt: now }
                : {}),
            },
          });
          if (refused) await ledger(tx, -run.ledgerMicroUsd, run.createdAt, run.operation);
        });
      }
    }
    const runs = await prisma.sourcingRun.findMany({
      where: { batchId: created.batchId },
      orderBy: { ordinal: "asc" },
    });
    if (runs.length && runs.every((r) => r.status === "refused"))
      await prisma.sourcingBatch.update({
        where: { id: created.batchId },
        data: { state: "failed" },
      });
    return {
      searchId: runs[0]?.searchId ?? "",
      batchId: created.batchId,
      rootRunId: created.rootRunId,
      runs,
    };
  }

  async function v2Finish(
    run: Awaited<ReturnType<typeof prisma.sourcingRun.findUniqueOrThrow>>,
    final: string,
    datasetId: string | null,
    charge: number | null,
    now: Date,
  ) {
    if (!deps.apify) return;
    const batch = await prisma.sourcingBatch.findUniqueOrThrow({
      where: { id: run.batchId ?? "" },
    });
    const snapshot = (
      await prisma.searchVersion.findUniqueOrThrow({ where: { id: batch.versionId } })
    ).snapshot as unknown as {
      draft: CompanySearchDraft;
      lineId: string;
      websiteRule: "any" | "with" | "without";
      effectiveWebsite: string;
    };
    const p = await policy(prisma);
    const a = await rights(prisma);
    const recovery =
      !!a?.maps && p.enabled && p.b2bsearch.approved && (await rolloutOf(prisma)).enrichment;
    const expiresAt = new Date(
      +run.createdAt + DAY_MS * Math.min(p.retentionDays, p.expiryDays, a?.retentionDays ?? 1),
    );
    let offset = run.cursor;
    let diagnostics = 0;
    let delivered = 0;
    let seenData = run.deliveredRows;
    let excluded = 0;
    const reasons = { ...(run.rejectionCounts as Record<string, number>) };
    let duplicates = 0;
    let malformed = 0;
    let unsupported = 0;
    let inputProblem: string | null = null;
    let accessDenied: string | null = null;
    let actorError: string | null = null;
    let noContactNote: { message: string; count: number | null } | null = null;
    let sawEmpty = false;
    let error: string | null = null;
    let outcome: string | null = null;
    let outcomeNote: string | null = null;
    const PAGE = 50;
    const allowance = Math.max(run.requested * 4, run.requested + 100);
    const MAX_PAGES = Math.ceil(allowance / PAGE) + 1;
    try {
      if (!datasetId) throw Error("No dataset for this run.");
      let pages = 0;
      for (;;) {
        if (pages >= MAX_PAGES || offset - run.cursor >= allowance) {
          unsupported += 1;
          break;
        }
        const items = await deps.apify.datasetItems(datasetId, PAGE, offset);
        pages += 1;
        if (!items.length) {
          if (offset === 0) sawEmpty = true;
          break;
        }
        const places: { row: number; place: ReturnType<typeof asMapsPlace> }[] = [];
        for (const [i, item] of items.entries()) {
          const source =
            run.provider === "crafter" || run.provider === "b2bsearch" ? run.provider : "maps";
          const unified = snapshot.draft.policyVersion === 3;
          const listing = source === "maps" && unified ? asMapsPlace(item, true) : null;
          const d = decodeRow(
            listing?.placeId && !listing.title
              ? { ...(item as object), title: listing.placeId }
              : item,
            source,
          );
          if (d.kind === "data") {
            const place = source === "maps" ? (listing ?? asMapsPlace(item)) : employer(item, d);
            if (place) {
              delivered += 1;
              seenData += 1;
              if (seenData <= run.requested) places.push({ row: offset + i, place });
              else {
                excluded++;
                reasons["Over requested quantity"] = (reasons["Over requested quantity"] ?? 0) + 1;
              }
            } else malformed += 1;
          } else if (d.kind === "diagnostic") {
            diagnostics += 1;
            if (d.code === "skipped_no_contact")
              noContactNote = { message: d.message, count: d.reportedCount };
          } else if (d.kind === "input_problem") {
            diagnostics += 1;
            inputProblem ??= d.message;
          } else if (d.kind === "access_denied") {
            diagnostics += 1;
            accessDenied ??= d.message;
          } else if (d.kind === "error") {
            diagnostics += 1;
            actorError ??= d.message;
          } else if (d.kind === "malformed") malformed += 1;
          else unsupported += 1;
        }
        await prisma.$transaction(
          async (tx) => {
            await v2Lock(tx);
            for (const { row, place } of places) {
              if (!place) continue;
              const source =
                run.provider === "crafter" || run.provider === "b2bsearch" ? run.provider : "maps";
              if (
                (source === "maps"
                  ? !a?.maps
                  : !a?.structured ||
                    !a.discoverySources.includes(source) ||
                    !p[source].approved) ||
                expiresAt <= now
              ) {
                excluded++;
                reasons["Outside authorized scope"] =
                  (reasons["Outside authorized scope"] ?? 0) + 1;
                continue;
              }
              const res = await upsertMapsResult(tx, {
                batchId: batch.id,
                runId: run.id,
                place,
                draft: snapshot.draft,
                row,
                recovery,
                lineWebsite: snapshot.websiteRule,
                expiresAt,
                observedAt: run.createdAt,
                sourceKey: source,
                source: sources[source].name,
              });
              if (res.duplicate) duplicates++;
              if (res.reason) {
                excluded++;
                reasons[res.reason] = (reasons[res.reason] ?? 0) + 1;
              }
              if (snapshot.draft.policyVersion === 3 && !res.resultId) continue;
              await tx.sourcingObservation.upsert({
                where: {
                  runId_rowIndex_itemIndex: { runId: run.id, rowIndex: row, itemIndex: 0 },
                },
                create: {
                  runId: run.id,
                  rowIndex: row,
                  itemIndex: 0,
                  resultId: res.resultId,
                  kind: res.decision,
                },
                update: { resultId: res.resultId, kind: res.decision },
              });
            }
            await tx.sourcingRun.update({
              where: { id: run.id, cursor: offset, status: "importing" },
              data: {
                cursor: offset + items.length,
                duplicates: { increment: duplicates },
                excluded: { increment: excluded },
                rejectionCounts: reasons,
                diagnosticRows: { increment: diagnostics },
                deliveredRows: { increment: delivered },
              },
            });
            diagnostics = 0;
            duplicates = 0;
            excluded = 0;
            delivered = 0;
          },
          { timeout: 30000 },
        );
        if (offset === 0)
          logger.info({ runId: run.id, firstPageCommitted: new Date() }, "Discovery progress");
        offset += items.length;
        if (items.length < PAGE) break;
      }
    } catch (cause) {
      logger.warn({ runId: run.id }, "company search import failed");
      if (!(cause instanceof ApifyError) && run.failures < 2 && datasetId) {
        await prisma.sourcingRun.updateMany({
          where: { id: run.id, status: "importing" },
          data: { status: "running", failures: { increment: 1 } },
        });
        return;
      }
      error = "Dataset incomplete or contract changed. Review provider.";
      final = "failed";
      outcome = "contract_error";
    }
    const results = await prisma.sourcingCompanyResult.count({ where: { batchId: batch.id } });
    if (!outcome) {
      if (results === 0) {
        if (accessDenied) {
          final = "failed";
          outcome = "access_denied";
          outcomeNote = "Lead Finder API access is unavailable on this plan.";
        } else if (inputProblem) {
          final = "failed";
          outcome = "input_rejected";
          error = `Provider reported: ${inputProblem}`;
          outcomeNote = /countr/i.test(inputProblem)
            ? "The source rejected the country format. Review the location."
            : "The source rejected the request input. Review the location and filters.";
        } else if (actorError) {
          final = "failed";
          outcome = "actor_error";
          error = `Provider reported: ${actorError}`;
          outcomeNote = "The source could not finish this request. No new search was started.";
        } else if (noContactNote) {
          final = "succeeded";
          outcome = "no_contacts";
          outcomeNote = `${noContactNote.count !== null ? `${String(noContactNote.count)} people matched. ` : ""}None met the source’s phone and email requirements.`;
        } else if (sawEmpty) {
          final = "succeeded";
          outcome = "empty";
          outcomeNote = "The source returned no records for these filters.";
        } else if (unsupported || malformed) {
          final = "failed";
          outcome = "contract_error";
          outcomeNote = "We couldn’t read the result. No new search was started.";
        } else {
          final = "succeeded";
          outcome = "empty";
          outcomeNote = "The source returned no records for these filters.";
        }
      } else if (unsupported > 0) {
        final = "failed";
        outcome = "contract_error";
        outcomeNote = "Some rows could not be read. Review this run before using it.";
      } else {
        outcome = malformed > 0 || actorError || inputProblem ? "partial" : "completed";
        if (outcome === "partial")
          outcomeNote = "Some rows could not be read. The rest was imported.";
      }
    }
    const actual = charge === null ? run.capMicroUsd : Math.round(charge * MICRO);
    const ok = final === "succeeded" && actual <= run.capMicroUsd && outcome !== "contract_error";
    if (actual > run.capMicroUsd) outcome = "over_cap";
    const noteForRun = outcomeNote ?? error ?? null;
    await prisma.$transaction(async (tx) => {
      await v2Lock(tx);
      await tx.sourcingRun.update({
        where: { id: run.id, status: "importing" },
        data: {
          status: ok ? final : "failed",
          finishedAt: now,
          datasetId,
          outcome,
          outcomeNote: noteForRun,
          datasetExpiresAt: new Date(Math.min(+expiresAt, +now + DAY_MS)),
          placesFound: (await tx.sourcingRun.findUniqueOrThrow({ where: { id: run.id } }))
            .deliveredRows,
          chargedMicroUsd: charge === null ? null : actual,
          ledgerMicroUsd: actual,
          error: error ?? (ok ? null : (noteForRun ?? "Incomplete or over cap")),
        },
      });
      await ledger(tx, actual - run.ledgerMicroUsd, run.createdAt);
      const active = await tx.sourcingRun.count({
        where: {
          batchId: batch.id,
          id: { not: run.id },
          status: { in: ["starting", "running", "importing", "uncertain"] },
        },
      });
      await tx.sourcingBatch.update({
        where: { id: batch.id },
        data: {
          state: active
            ? "running"
            : snapshot.draft.verifyMobiles && ok && charge !== null
              ? "checking"
              : "completed",
        },
      });
    });
  }

  async function v2BatchOf(auth: AuthContext, id: string) {
    const run = await prisma.sourcingRun.findUnique({ where: { id } });
    const batch = await prisma.sourcingBatch.findUnique({
      where: { id: run?.batchId ?? run?.rootRunId ?? id },
    });
    if (!batch) throw notFound("Search");
    const version = await prisma.searchVersion.findUnique({ where: { id: batch.versionId } });
    if (!version || (version.snapshot as { kind?: string }).kind !== "company_v2")
      throw notFound("Search");
    await service.assertSearch(auth, version.searchId);
    if (batch.state === "archived")
      heldBack("This search has been archived. Assigned prospects remain in Prospects.");
    return { batch, version };
  }

  // ---------- Optional B2BSearch contact lookup for matched companies (blueprint §4, §6) ----------
  async function enrichmentTargets(
    db: Db,
    batchId: string,
    resultIds?: string[],
    now = new Date(),
  ) {
    const a = await rights(db);
    const rows = await db.sourcingCompanyResult.findMany({
      where: { batchId, expiresAt: { gt: now } },
      include: { phones: true },
      orderBy: { id: "asc" },
    });
    const chosen = resultIds ? rows.filter((r) => resultIds.includes(r.id)) : rows;
    if (resultIds && (!resultIds.length || chosen.length !== resultIds.length))
      heldBack("Invalid company selection.");
    const candidates = [];
    for (const r of chosen) {
      if (
        !r.domain ||
        r.matchState !== "match" ||
        r.lookupRunId ||
        rows.filter((x) => x.domain === r.domain).length !== 1 ||
        !(r.sourceKey === "maps" ? a?.maps : r.sourceKey === a?.directory) ||
        r.phones.some((p) => p.personId || p.suppressed || p.verification === "conflict") ||
        (await conflictOf(db, r))
      )
        continue;
      const key = digest("people:" + r.domain);
      if (await db.sourcingPurchase.findFirst({ where: { key, expiresAt: { gt: now } } })) continue;
      candidates.push({ id: r.id, revision: r.revision, domain: r.domain, key });
    }
    return {
      candidates,
      domains: candidates.map((c) => c.domain),
      skipped: chosen.length - candidates.length,
    };
  }

  async function v2EnrichPreview(
    auth: AuthContext,
    id: string,
    input: z.infer<typeof enrichmentInputSchema>,
    now = new Date(),
    accepted?: string,
  ) {
    const { batch, version } = await v2BatchOf(auth, id);
    const snapshot = version.snapshot as unknown as { kind?: string };
    if (snapshot.kind !== "company_v2") throw notFound("Search");
    const lines = await searchLines(auth);
    const search = await prisma.savedSearch.findUnique({
      where: { id: version.searchId },
      select: { businessLineId: true, strictTeamId: true, paused: true, businessLine: true },
    });
    const scope = manageScope(auth);
    if (search?.strictTeamId && scope !== "all" && !scope?.teamIds.includes(search.strictTeamId))
      throw notFound("Search");
    if (!search || (lines && !lines.includes(search.businessLineId))) throw notFound("Search");
    const rollout = await rolloutOf(prisma);
    const p = await policy(prisma);
    const targets = await enrichmentTargets(prisma, batch.id, input.resultIds, now);
    const blockers: string[] = [];
    if (
      batch.state !== "completed" ||
      search.paused ||
      !search.businessLine.active ||
      (snapshot as { websiteRule?: string }).websiteRule !== search.businessLine.websiteRule
    )
      blockers.push("Check discovery status and line rules.");
    if (!rollout.enrichment) blockers.push("Contact lookup is not enabled yet.");
    if (!p.enabled || !p.b2bsearch.approved)
      blockers.push("B2BSearch is not approved for this workspace.");
    if (!(Date.parse(p.rateDate) <= +now && +now - Date.parse(p.rateDate) < 31 * DAY_MS))
      blockers.push("Confirm current provider rates.");
    if (!deps.apify) blockers.push("Apify is not connected on this server.");
    if (!deps.webhookUrl) blockers.push("The Apify webhook is not configured.");
    if (!targets.domains.length)
      blockers.push(
        "None of the selected companies has a unique website domain to look up. Contact details cannot be fetched.",
      );
    const maxResults = targets.domains.length * 2;
    const estimated = targets.domains.length
      ? estimate(p, { provider: "b2bsearch" } as StrictSearch, maxResults)
      : 0;
    const capUsd = targets.domains.length
      ? Math.ceil(Math.max(p.b2bsearch.minimum, estimated) * 100) / 100
      : 0;
    const maximumMicroUsd = Math.round(capUsd * MICRO);
    const real = rollout.enrichment && p.enabled && p.b2bsearch.approved ? await realUsage() : null;
    const sp = await spend(prisma, now, real),
      s = await settings.sourcing();
    const funds = await allowance(
      prisma,
      now,
      real,
      sp.ledgerMicro,
      s.monthlyBudgetUsd,
      maximumMicroUsd,
      false,
      sp.heldMicro,
    );
    const availableMicroUsd = funds.available;
    blockers.push(...funds.blockers);
    if (capUsd > s.runCapUsd) blockers.push("The contact lookup exceeds the per-run cap.");
    const quoteFingerprint = quote(issued(now, accepted), {
      batchId: batch.id,
      targets,
      maxResults,
      maximumMicroUsd,
      phoneRequired: true,
      provider: "b2bsearch",
      card: funds.card,
      cap: s.runCapUsd,
      user: auth.user.id,
    });
    return {
      targets: targets.candidates,
      card: funds.card,
      maximumInr: funds.maximumInr,
      companies: targets.candidates.length,
      domains: targets.domains,
      skipped: targets.skipped,
      maxResults,
      estimateMicroUsd: Math.round(estimated * MICRO),
      maximumMicroUsd,
      availableMicroUsd,
      blockers,
      quoteFingerprint,
      quoteExpiresAt: new Date(+now + V2_QUOTE_TTL_MS).toISOString(),
    };
  }

  async function v2EnrichStart(
    auth: AuthContext,
    id: string,
    input: z.infer<typeof enrichmentStartSchema>,
    meta: AuditMeta,
    now = new Date(),
  ) {
    if (!deps.apify || !deps.webhookUrl)
      throw new AppError("service_unavailable", "Apify is not connected on this server.");
    const { batch } = await v2BatchOf(auth, id);
    const existing = await prisma.sourcingRun.findUnique({
      where: { jobKey: `${batch.id}:enrich:${input.idempotencyKey}` },
    });
    if (existing) {
      await service.assertSearch(auth, existing.searchId);
      if (
        existing.startedById !== auth.user.id ||
        existing.attemptKey !== digest(input.quoteFingerprint)
      )
        heldBack("Lookup key already used.");
      return { run: runView(existing), batchId: batch.id };
    }
    const preview = await v2EnrichPreview(auth, id, input, now, input.quoteFingerprint);
    if (preview.blockers.length) throw new AppError("conflict", preview.blockers[0] ?? "Blocked.");
    if (preview.quoteFingerprint !== input.quoteFingerprint)
      throw new AppError("conflict", "The plan changed. Review the fresh summary and try again.", {
        preview,
      });

    const version = await prisma.searchVersion.findUniqueOrThrow({
      where: { id: batch.versionId },
    });
    const real = await realUsage();
    const inputJson = {
      companyDomains: preview.domains,
      phoneRequired: true,
      includeSocialLinks: false,
      maxPerCompany: 2,
      maxResults: preview.maxResults,
    };
    const created = await prisma.$transaction(async (tx) => {
      await v2Lock(tx);
      const sp = await spend(tx, now, real);
      const funds = await allowance(
        tx,
        now,
        real,
        sp.ledgerMicro,
        (await settings.sourcing()).monthlyBudgetUsd,
        preview.maximumMicroUsd,
        false,
        sp.heldMicro,
      );
      if (
        funds.card !== preview.card ||
        funds.blockers.length ||
        !(await rolloutOf(tx)).enrichment ||
        stableStringify(
          (await enrichmentTargets(tx, batch.id, input.resultIds, now)).candidates,
        ) !== stableStringify(preview.targets)
      )
        heldBack("Selection, budget or permissions changed.");
      await budget(
        tx,
        real,
        sp.spentMicro / MICRO,
        preview.maximumMicroUsd / MICRO,
        now,
        sp.heldMicro / MICRO,
      );
      const count = await tx.sourcingRun.count({ where: { batchId: batch.id } });
      const run = await tx.sourcingRun.create({
        data: {
          kind: "company_v2",
          batchId: batch.id,
          versionId: batch.versionId,
          rootRunId: batch.rootRunId,
          parentRunId: batch.rootRunId,
          stage: "enrichment",
          attemptKey: digest(input.quoteFingerprint),
          selectedIds: preview.targets.map((x) => x.id),
          ordinal: count,
          jobKey: `${batch.id}:enrich:${input.idempotencyKey}`,
          requested: preview.maxResults,
          provider: "b2bsearch",
          searchId: version.searchId,
          trigger: "company_enrichment",
          area: "Contact details",
          startedById: auth.user.id,
          fingerprint: createHash("sha256").update(JSON.stringify(inputJson)).digest("hex"),
          estimateMicroUsd: preview.estimateMicroUsd,
          capMicroUsd: preview.maximumMicroUsd,
          ledgerMicroUsd: preview.maximumMicroUsd,
          status: "starting",
          createdAt: now,
        },
      });
      for (const c of preview.targets) {
        const row = await tx.sourcingCompanyResult.update({
          where: { id: c.id, revision: c.revision, lookupRunId: null },
          data: { lookupRunId: run.id },
        });
        await tx.sourcingPurchase.upsert({
          where: { key: c.key },
          create: { key: c.key, runId: run.id, expiresAt: row.retentionUntil ?? row.expiresAt },
          update: { runId: run.id, expiresAt: row.retentionUntil ?? row.expiresAt },
        });
      }
      await ledger(tx, preview.maximumMicroUsd, now);
      await tx.sourcingBatch.update({
        where: { id: batch.id },
        data: { state: "running" },
      });
      await writeAudit(tx, {
        ...meta,
        action: "sourcing.company_enrichment_start",
        entity: "sourcing_run",
        entityId: run.id,
        after: { domains: preview.domains.length, maximumMicroUsd: preview.maximumMicroUsd },
      });
      return run;
    });
    try {
      await deps.apify.validateInput?.(providers.b2bsearch, inputJson);
      const remote = await deps.apify.startRun({
        actor: providers.b2bsearch,
        input: inputJson,
        maxTotalChargeUsd: preview.maximumMicroUsd / MICRO,
        webhookUrl: deps.webhookUrl,
      });
      const run = await prisma.sourcingRun.update({
        where: { id: created.id },
        data: {
          providerRunId: remote.id,
          datasetId: remote.datasetId,
          status: "running",
          build: remote.build ?? null,
        },
      });
      return { run: runView(run), batchId: batch.id };
    } catch (error) {
      const detail = apifyErrorMessage(error);
      const refused =
        error instanceof ApifyError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 408;
      await prisma.$transaction(async (tx) => {
        await v2Lock(tx);
        await tx.sourcingRun.update({
          where: { id: created.id },
          data: {
            status: refused ? "refused" : "uncertain",
            error: detail,
            ...(refused
              ? { ledgerMicroUsd: 0, chargedMicroUsd: 0, finishedAt: now, chargeCheckedAt: now }
              : {}),
          },
        });
        if (refused) {
          await ledger(tx, -created.ledgerMicroUsd, created.createdAt);
          await discardMisses(tx, created.id);
        }
        const active = await tx.sourcingRun.count({
          where: {
            batchId: batch.id,
            id: { not: created.id },
            status: { in: ["starting", "running", "importing", "uncertain"] },
          },
        });
        if (refused && !active)
          await tx.sourcingBatch.update({ where: { id: batch.id }, data: { state: "completed" } });
      });
      if (refused) throw new AppError("conflict", `Contact lookup not started. ${detail}`);
      return {
        run: runView(await prisma.sourcingRun.findUniqueOrThrow({ where: { id: created.id } })),
        batchId: batch.id,
      };
    }
  }

  async function v2EnrichFinish(
    run: Awaited<ReturnType<typeof prisma.sourcingRun.findUniqueOrThrow>>,
    final: string,
    datasetId: string | null,
    charge: number | null,
    now: Date,
  ) {
    if (!deps.apify) return;
    const batch = await prisma.sourcingBatch.findUniqueOrThrow({
      where: { id: run.batchId ?? "" },
    });
    const p = await policy(prisma);
    const a = await rights(prisma);
    let delivered = 0,
      matched = 0,
      diagnostics = 0;
    let error: string | null = null,
      outcome: string | null = null,
      outcomeNote: string | null = null;
    try {
      if (!datasetId) throw Error();
      // The quote bounds the dataset. Read the complete page before writing any person.
      const items = await deps.apify.datasetItems(datasetId, run.requested + 1, 0);
      if (items.length > run.requested)
        throw new ApifyError(400, "contract", "Unexpected row count");
      const decoded = items.map((item) => decodeRow(item, "b2bsearch"));
      diagnostics = decoded.filter((d) => d.kind !== "data").length;
      delivered = items.length - diagnostics;
      if (decoded.some((d) => d.kind !== "diagnostic" && d.kind !== "data")) {
        outcome = decoded.some((d) => d.kind === "input_problem")
          ? "input_rejected"
          : "contract_error";
        final = "failed";
      } else if (!delivered && diagnostics) outcome = "no_contacts";
      if (
        final === "succeeded" &&
        charge !== null &&
        Math.round(charge * MICRO) <= run.capMicroUsd &&
        p.b2bsearch.approved &&
        a
      ) {
        await prisma.$transaction(
          async (tx) => {
            await v2Lock(tx);
            const rows = await tx.sourcingCompanyResult.findMany({
              where: {
                batchId: batch.id,
                id: { in: run.selectedIds },
                lookupRunId: run.id,
                matchState: "match",
                expiresAt: { gt: now },
              },
              include: { phones: true },
            });
            for (const [rowIndex, item] of items.entries()) {
              if (decoded[rowIndex]?.kind !== "data") continue;
              const r = item as Record<string, unknown>;
              const str = (k: string) => (typeof r[k] === "string" ? r[k].trim() : "");
              const domain = (str("companyDomain") || str("company_domain"))
                .toLowerCase()
                .replace(/^www\./, "");
              const result = rows.find(
                (x) =>
                  domain &&
                  x.domain === domain &&
                  norm(x.displayName) === norm(str("companyName") || str("company_name")),
              );
              if (
                !result ||
                r._employerUnconfirmed === true ||
                (await conflictOf(tx, result)) ||
                !(result.sourceKey === "maps" ? a.maps : a.directory === result.sourceKey)
              )
                continue;
              if (await tx.sourcingObservation.findFirst({ where: { runId: run.id, rowIndex } })) {
                matched++;
                continue;
              }
              const name =
                str("fullName") ||
                str("full_name") ||
                [str("firstName"), str("lastName")].join(" ").trim();
              const role = str("jobTitle") || str("job_title");
              const current = r.currentEmployment === true && !!name && !!role;
              const office = toE164(str("company_phone"));
              const nums = [
                ...new Set(
                  [
                    str("mobile_number"),
                    str("phone"),
                    ...(Array.isArray(r.phones)
                      ? r.phones.map((x: unknown) =>
                          typeof x === "string"
                            ? x
                            : ((x as { number?: string } | null)?.number ?? ""),
                        )
                      : []),
                  ].flatMap((n) => (typeof n === "string" ? (toE164(n) ?? []) : [])),
                ),
              ].filter((n) => n !== office && phoneType(n) === "mobile");
              if (!office && !nums.length) continue;
              const expiresAt = new Date(
                Math.min(
                  +(result.retentionUntil ?? result.expiresAt),
                  +now + DAY_MS * Math.min(a.retentionDays, p.retentionDays, p.expiryDays),
                ),
              );
              const person =
                name && nums.length
                  ? await tx.sourcingPerson.create({
                      data: {
                        resultId: result.id,
                        name,
                        role: role || null,
                        employerEvidence: current ? "current" : "unconfirmed",
                      },
                    })
                  : null;
              for (const n of [...nums, ...(office ? [office] : [])]) {
                if (await tx.suppression.findFirst({ where: { e164: n } })) continue;
                const previous = await tx.sourcingPhone.findFirst({
                  where: { resultId: result.id, e164: n },
                });
                if (previous) {
                  if (previous.personId)
                    await tx.sourcingPhone.update({
                      where: { id: previous.id },
                      data: { verification: "conflict", attribution: "shared", personId: null },
                    });
                  continue;
                }
                const personal = n !== office && person;
                await tx.sourcingPhone.create({
                  data: {
                    resultId: result.id,
                    personId: personal ? personal.id : null,
                    phoneKey: n,
                    e164: n,
                    phoneType: phoneType(n),
                    source: "B2BSearch",
                    attribution: n === office ? "company" : personal ? "person" : "unknown",
                    verification: n !== office && !current ? "conflict" : "reported",
                    observedAt: now,
                    expiresAt,
                  },
                });
              }
              await tx.sourcingObservation.create({
                data: {
                  runId: run.id,
                  rowIndex,
                  itemIndex: 0,
                  resultId: result.id,
                  kind: "enrichment",
                },
              });
              await tx.sourcingCompanyResult.update({
                where: { id: result.id },
                data: { revision: { increment: 1 }, expiresAt },
              });
              matched++;
            }
          },
          { timeout: 30000 },
        );
      }
    } catch (cause) {
      if (!(cause instanceof ApifyError) && run.failures < 2 && datasetId) {
        await prisma.sourcingRun.updateMany({
          where: { id: run.id, status: "importing" },
          data: { status: "running", failures: { increment: 1 } },
        });
        return;
      }
      final = "failed";
      outcome = "contract_error";
    }
    outcome ??= matched > 0 ? "completed" : delivered ? "partial" : "empty";
    if (!matched) outcomeNote = "No usable contact details were added.";
    const actual = charge === null ? run.capMicroUsd : Math.round(charge * MICRO);
    const ok = final === "succeeded" && actual <= run.capMicroUsd && outcome !== "contract_error";
    if (actual > run.capMicroUsd) outcome = "over_cap";
    if (!ok) error = "Contact lookup could not finish. The company results are unchanged.";
    await prisma.$transaction(async (tx) => {
      await v2Lock(tx);
      await tx.sourcingRun.update({
        where: { id: run.id, status: "importing" },
        data: {
          status: ok ? final : "failed",
          finishedAt: now,
          datasetId,
          outcome,
          outcomeNote: outcomeNote ?? error ?? null,
          placesFound: delivered,
          diagnosticRows: diagnostics,
          deliveredRows: delivered,
          cursor: delivered + diagnostics,
          datasetExpiresAt: new Date(+now + DAY_MS),
          chargedMicroUsd: charge === null ? null : actual,
          ledgerMicroUsd: actual,
          error: ok ? null : (error ?? "Incomplete or over cap"),
        },
      });
      await ledger(tx, actual - run.ledgerMicroUsd, run.createdAt);
      await discardMisses(tx, run.id);
      const active = await tx.sourcingRun.count({
        where: {
          batchId: batch.id,
          status: { in: ["running", "uncertain", "starting", "importing"] },
        },
      });
      await tx.sourcingBatch.update({
        where: { id: batch.id },
        data: { state: active ? "running" : "completed" },
      });
    });
  }

  async function discardMisses(tx: Tx, lookupRunId: string) {
    const misses = await tx.sourcingCompanyResult.findMany({
      where: {
        lookupRunId,
        phones: {
          none: { e164: { not: null }, suppressed: false, verification: { not: "conflict" } },
        },
      },
      select: { id: true },
    });
    if (!misses.length) return;
    const ids = misses.map((r) => r.id);
    await tx.sourcingEvidenceCorrection.deleteMany({ where: { resultId: { in: ids } } });
    await tx.sourcingObservation.deleteMany({ where: { resultId: { in: ids } } });
    await tx.sourcingCompanyResult.deleteMany({ where: { id: { in: ids } } });
    await tx.sourcingRun.update({
      where: { id: lookupRunId },
      data: { noPhone: misses.length, rejectionCounts: { "Recovery missed": misses.length } },
    });
  }
  const strict = campaigns(prisma, settings, deps.apify, deps.webhookUrl, ledger, spend, realUsage);

  async function planRecipients(planId: string, db: Db, workspace: boolean) {
    const teams = await db.sourcingPlanEmployee.findMany({
      where: { planId, teamId: { not: null } },
      distinct: ["teamId"],
      select: { teamId: true },
    });
    const teamIds = teams.flatMap((row) => (row.teamId ? [row.teamId] : []));
    const [supervisors, teamManagers] = await Promise.all([
      db.user.findMany({
        where: {
          status: "active",
          isBreakGlass: false,
          roleRef: { name: { in: ["Admin", "Manager"] } },
        },
        select: { id: true },
      }),
      teamIds.length && !workspace
        ? db.teamManager.findMany({
            where: { teamId: { in: teamIds }, user: { status: "active" } },
            select: { userId: true },
          })
        : [],
    ]);
    return [
      ...new Set([...supervisors.map((user) => user.id), ...teamManagers.map((x) => x.userId)]),
    ];
  }

  async function dailyOutreachSummary(day: string, now: Date) {
    const range = { gte: istDayStart(day), lt: istNextDayStart(day) };
    const [plan, overdue, events, mail, ai, charges, conflicts] = await Promise.all([
      prisma.sourcingDailyPlan.findUnique({
        where: { day_operation: { day, operation: "human" } },
        include: { employees: true },
      }),
      prisma.task.count({
        where: { status: "open", dueAt: { lt: now }, prospect: { operation: "human" } },
      }),
      prisma.prospectEvent.groupBy({
        by: ["result"],
        where: {
          kind: "assigned",
          detail: "distribution",
          createdAt: range,
          prospect: { operation: "human" },
        },
        _count: { _all: true },
      }),
      prisma.coldMessage.groupBy({
        by: ["status"],
        where: { sentAt: range, status: { in: ["sent", "bounce", "unknown"] } },
        _count: { _all: true },
      }),
      prisma.call.groupBy({
        by: ["status"],
        where: {
          channel: "ai",
          campaign: { programmeId: { not: null }, testOnly: false },
          createdAt: range,
        },
        _count: { _all: true },
      }),
      prisma.budgetLedger.findMany({
        where: { day, provider: { in: ["apify", "apify_email", "apify_ai"] } },
        select: { provider: true, amount: true },
      }),
      prisma.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) FROM (
          SELECT e164 FROM prospects
          WHERE e164 IS NOT NULL AND operation = 'human'
            AND status IN ('assigned', 'retry', 'follow_up')
          GROUP BY e164 HAVING count(*) > 1
        ) AS duplicates
      `,
    ]);
    if (!plan) return;
    const fresh = events.find((event) => event.result === "assigned")?._count._all ?? 0;
    const retries = events.find((event) => event.result === "retry")?._count._all ?? 0;
    const mailCount = (status: string) =>
      mail.find((group) => group.status === status)?._count._all ?? 0;
    const spent = charges.map(
      (entry) => `${entry.provider} $${usd(Number(entry.amount)).toFixed(2)}`,
    );
    await notifyPlanOnce(
      plan.id,
      "daily_summary",
      "Daily outreach summary",
      [
        `${day} IST. Automatic human assignments: ${fresh} fresh and ${retries} retries. ${overdue} prospect follow-ups overdue.`,
        `${String(conflicts[0]?.count ?? 0)} phone numbers have multiple open prospects and require review.`,
        `Email: ${mailCount("sent")} sent, ${mailCount("bounce")} bounced, ${mailCount("unknown")} unconfirmed.`,
        `Cold AI: ${ai.reduce((sum, group) => sum + group._count._all, 0)} call records, ${ai.find((group) => group.status === "connected")?._count._all ?? 0} connected.`,
        spent.length ? `Leadbase sourcing ledger today: ${spent.join(", ")}.` : "",
      ]
        .filter(Boolean)
        .join(" "),
      true,
    );
  }

  async function notifyPlanOnce(
    planId: string,
    suffix: string,
    title: string,
    body: string,
    workspace = false,
  ) {
    await prisma.$transaction(async (tx) => {
      const claimed = await tx.setting.createMany({
        data: [{ key: `sourcing.plan_alert.${planId}.${suffix}`, value: true }],
        skipDuplicates: true,
      });
      if (!claimed.count) return;
      for (const userId of await planRecipients(planId, tx, workspace))
        await notifications.notify(tx, {
          userId,
          kind: "sourcing",
          title,
          body,
          link: "/sourcing/daily-plan/",
        });
    });
  }

  async function refreshPlanState(planId: string) {
    const plan = await prisma.sourcingDailyPlan.findUnique({
      where: { id: planId },
      include: { employees: true, cells: { include: { runs: true } } },
    });
    if (!plan) return;
    const budgetBlock = plan.cells.find((cell) => cell.status === "budget_used");
    const waitingOnBudget =
      !!budgetBlock && !plan.cells.some((cell) => ["starting", "running"].includes(cell.status));
    for (const employee of plan.employees) {
      const remaining = employee.shortage;
      if (!remaining) {
        if (employee.shortageReason)
          await prisma.sourcingPlanEmployee.update({
            where: { id: employee.id },
            data: { shortageReason: null },
          });
        continue;
      }
      const cells = plan.cells.filter((cell) => cell.employeeIds.includes(employee.userId));
      const statuses = new Set(cells.map((cell) => cell.status));
      const blocked =
        cells.find((cell) => cell.status === "budget_used") ??
        (waitingOnBudget && statuses.has("pending") ? budgetBlock : undefined);
      const reasons = cells
        .map((cell) => cell.reason ?? "")
        .join(" ")
        .toLowerCase();
      const shortageReason = reasons.includes("location")
        ? "Unresolved location"
        : blocked
          ? blocked.reason === blockLabels.budget_reached
            ? "Budget used up"
            : (blocked.reason ?? "Sourcing budget unavailable")
          : statuses.has("running") || statuses.has("starting") || statuses.has("pending")
            ? "Runs pending"
            : statuses.has("failed")
              ? "Run failed"
              : statuses.has("partial")
                ? "Partial result"
                : "No cells left";
      if (employee.shortageReason !== shortageReason)
        await prisma.sourcingPlanEmployee.update({
          where: { id: employee.id },
          data: { shortageReason },
        });
    }
    const active =
      !waitingOnBudget &&
      plan.cells.some((cell) => ["pending", "starting", "running"].includes(cell.status));
    const unresolved = plan.employees.reduce((sum, employee) => sum + employee.shortage, 0);
    await prisma.sourcingDailyPlan.update({
      where: { id: plan.id },
      data: { status: waitingOnBudget ? "blocked" : active ? "running" : "complete" },
    });
    if (!active && unresolved) {
      const statuses = new Set(plan.cells.map((cell) => cell.status));
      const reason = statuses.has("budget_used")
        ? "budget"
        : statuses.has("failed")
          ? "failed"
          : "shortage";
      await notifyPlanOnce(
        plan.id,
        reason,
        reason === "budget"
          ? "Daily plan stopped by the Apify budget"
          : reason === "failed"
            ? "Daily planner run failed"
            : "Daily plan has an unresolved shortage",
        `${String(unresolved)} human prospect slot${unresolved === 1 ? " remains" : "s remain"} short for ${plan.day}.`,
      );
    }
  }

  const service = {
    async providerIndustries(provider: string) {
      if (provider !== "crafter" && provider !== "b2bsearch")
        throw new AppError("bad_request", "Unknown provider.");
      if (!deps.apify?.inputIndustries) return { industries: [] };
      try {
        return { industries: await deps.apify.inputIndustries(providers[provider]) };
      } catch (error) {
        throw new AppError(
          "service_unavailable",
          `Unable to load provider industries. ${apifyErrorMessage(error)}`,
        );
      }
    },
    async reportEvidence(auth: AuthContext, id: string, body: unknown, meta: AuditMeta) {
      const change = z
        .discriminatedUnion("kind", [
          z.object({ kind: z.literal("language"), language: languageSchema }),
          z.object({
            kind: z.enum([
              "wrong_person",
              "left_company",
              "size_mismatch",
              "wrong_number",
              "correct_business",
              "decision_maker",
            ]),
          }),
        ])
        .parse(body);
      const where = await scopeWhere(auth);
      const s = await settings.sourcing();
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
        const p = await tx.prospect.findFirst({
          where: {
            AND: [
              where,
              {
                id,
                candidateId: { not: null },
                status: { in: ["assigned", "retry", "follow_up", "pool"] },
              },
            ],
          },
        });
        if (!p?.candidateId) throw notFound("Prospect");
        if (change.kind === "correct_business" || change.kind === "decision_maker") {
          if (!p.firstCallAt || p.ownerId !== auth.user.id)
            heldBack("Record a call before confirming who answered.");
        } else if (change.kind === "language") {
          const row = await tx.prospect.update({
            where: { id },
            data: { preferredLanguage: change.language },
          });
          if (
            p.ownerId &&
            !(await eligible(tx, row, s, new Date(), true)).some((x) => x.id === p.ownerId)
          )
            await unassign(tx, [p.id], p.ownerId, auth.user.id);
        } else {
          await tx.sourcingCandidate.update({
            where: { id: p.candidateId },
            data: { state: "rejected", decision: "FAIL", reasons: [change.kind] },
          });
          await tx.prospect.update({
            where: { id },
            data: {
              status: "closed",
              qualifiedAt: null,
              closedReason: change.kind,
              expiresAt: new Date(),
            },
          });
          await tx.task.updateMany({
            where: { prospectId: id, status: "open" },
            data: { status: "done", completedAt: new Date() },
          });
        }
        await tx.prospectEvent.create({
          data: {
            prospectId: id,
            kind: "evidence",
            detail: change.kind,
            actorId: auth.user.id,
            userId: p.ownerId,
          },
        });
        await writeAudit(tx, {
          ...meta,
          entity: "prospect",
          entityId: id,
          action: "sourcing.evidence",
          after: change,
        });
      });
    },
    async reconcile(id: string, body: unknown, meta: AuditMeta) {
      const input = z
        .object({
          reference: z.string().trim().min(5).max(240),
          chargeUsd: z.number().min(0).max(1000),
        })
        .parse(body);
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
        const r = await tx.sourcingRun.findUniqueOrThrow({ where: { id } });
        if (
          r.stage === "verification" ||
          r.providerRunId ||
          !(
            r.status === "uncertain" ||
            (r.status === "starting" && Date.now() - +r.createdAt > 600000)
          )
        )
          heldBack("Only uncertain submissions can be reconciled.");
        await tx.searchSegment.updateMany({
          where: { leaseRunId: id },
          data: {
            leaseRunId: null,
            leaseUntil: null,
            paused: true,
            reason: "Reconciled. Review before reset.",
          },
        });
        const amount = Math.ceil(input.chargeUsd * MICRO);
        await ledger(tx, amount - r.ledgerMicroUsd, r.createdAt, r.operation);
        await tx.sourcingRun.update({
          where: { id },
          data: {
            chargedMicroUsd: amount,
            ledgerMicroUsd: amount,
            status: "failed",
            finishedAt: new Date(),
            chargeCheckedAt: new Date(),
            error: "Reconciled by administrator. No import.",
          },
        });
        await writeAudit(tx, {
          ...meta,
          entity: "sourcing_run",
          entityId: id,
          action: "sourcing.reconciled",
          after: input,
        });
      });
    },
    async compare(auth: AuthContext) {
      return comparison(prisma, await searchScope(auth), await settings.sourcing(), new Date());
    },
    async policy(auth: AuthContext) {
      const p = await policy(prisma);
      const m = manageScope(auth);
      if (!m) throw notFound("Settings");
      if (can(auth.permissions, "sourcing.settings")) return p;
      return {
        ...p,
        approval: "",
        territories: p.territories.filter(
          (t) => m === "all" || t.teams.some((x) => m.teamIds.includes(x)),
        ),
      };
    },
    async configure(input: unknown, meta: AuditMeta) {
      await strict.configure(policySchema.parse(input), meta);
    },
    async control(auth: AuthContext, id: string, input: unknown, meta: AuditMeta) {
      await this.assertSearch(auth, id);
      const { action, segment } = z
        .object({
          action: z.enum(["pause", "resume", "skip", "reset"]),
          segment: z.string().optional(),
        })
        .parse(input);
      const search = await prisma.savedSearch.findUniqueOrThrow({ where: { id } });
      if (search.kind === "company_v2") {
        if (action !== "pause" || segment || !search.autoRefill)
          heldBack("Only active refills can be stopped here.");
        await prisma.$transaction(async (tx) => {
          await v2Lock(tx);
          await tx.savedSearch.update({ where: { id }, data: { autoRefill: false } });
          await writeAudit(tx, {
            ...meta,
            action: "sourcing.stop_refill",
            entity: "saved_search",
            entityId: id,
          });
        });
        return;
      }
      if (search.kind !== "strict_v1") heldBack("Select a strict campaign.");
      if (Boolean(segment) !== ["skip", "reset"].includes(action))
        heldBack("Select a segment for this action.");
      await prisma.$transaction(async (tx) => {
        if (segment) {
          if (
            !(
              await tx.searchSegment.updateMany({
                where: { id: segment, leaseRunId: null, versionId: search.versionId ?? "" },
                data: {
                  paused: action === "skip",
                  due: action === "reset" ? null : undefined,
                  lastAttempt: action === "reset" ? new Date() : undefined,
                  reason: null,
                },
              })
            ).count
          )
            heldBack("Unknown or leased segment.");
        } else await tx.savedSearch.update({ where: { id }, data: { paused: action === "pause" } });
        await writeAudit(tx, {
          ...meta,
          action: "sourcing." + action,
          entity: "saved_search",
          entityId: id,
          after: { segment },
        });
      });
    },
    async decide(auth: AuthContext, id: string, input: unknown) {
      const row = await prisma.sourcingCandidate.findUnique({ where: { id } });
      if (!row) throw notFound("Candidate");
      const r = await prisma.sourcingRun.findUniqueOrThrow({ where: { id: row.runId } });
      await this.assertSearch(auth, r.searchId);
      const data = z
        .object({ action: z.enum(["verify", "reject", "release"]), proof: proofSchema.optional() })
        .parse(input);
      if (data.action === "verify" && !data.proof) heldBack("Independent evidence required.");
      if (r.kind !== "strict_v1") heldBack("Use company evidence review.");
      return strict.review(id, data.action, auth.user.id, data.proof);
    },
    blockLabels,
    /** Automatic call mode can be chosen only with a calling provider connected (§11.5 step 11) */
    automaticAvailable: deps.automaticAvailable,
    async emailBudget(now = new Date()) {
      const config = await prisma.coldEmailSettings.findUnique({ where: { id: "email" } });
      const usedUsd = (await monthSpentMicro(prisma, now, "apify_email")) / MICRO;
      return { usedUsd, limitUsd: config?.monthlyBudgetUsd ?? 10, month: istMonth(now) };
    },
    async aiBudget(now = new Date()) {
      const usedUsd = (await monthSpentMicro(prisma, now, "apify_ai")) / MICRO;
      return {
        usedUsd,
        limitUsd: (await settings.aiCalls()).monthlyBudgetUsd,
        month: istMonth(now),
      };
    },
    checkBudgetAlerts: (now = new Date()) => budgetAlerts(now),
    async apifyCreditBudget(now: Date) {
      if (!deps.apify) return null;
      try {
        const [account, usage] = await Promise.all([deps.apify.me(), deps.apify.limits()]);
        const creditUsd = account.monthlyUsageCreditsUsd ?? 0;
        const cycleStart = Date.parse(usage.cycleStart);
        if (
          !account.accountId ||
          !Number.isFinite(creditUsd) ||
          creditUsd <= 0 ||
          !Number.isFinite(usage.usedUsd) ||
          !(cycleStart <= +now && +now < Date.parse(usage.cycleEnd))
        )
          return null;
        // Apify credits are included by the plan. Its hard spending limit can be higher.
        const used = Math.round(usage.usedUsd * MICRO);
        const credits = Math.round(creditUsd * MICRO);
        const level = used >= credits ? 100 : used >= 0.8 * credits ? 80 : 0;
        return {
          accountId: account.accountId,
          cycleStart,
          level,
          usedUsd: usage.usedUsd,
          creditUsd,
        };
      } catch (err) {
        logger.warn({ err }, "Apify plan credit usage could not be checked");
        return null;
      }
    },

    // ---------- Business lines and agents ----------

    async lines() {
      return prisma.businessLine.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
    },

    /** Teams for the Team performance picker. */
    async teams(auth?: AuthContext) {
      return prisma.team.findMany({
        where: auth?.user.isGuest ? { id: { in: scopeTeamIds(auth) }, active: true } : {},
        orderBy: { name: "asc" },
        select: { id: true, name: true },
      });
    },

    async createLine(input: z.infer<typeof lineInputSchema>, meta: AuditMeta) {
      if (await prisma.businessLine.findUnique({ where: { name: input.name } }))
        throw new AppError("validation_failed", "Some fields are invalid.", {
          name: ["A business line with this name exists."],
        });
      return prisma.$transaction(async (tx) => {
        const max = await tx.businessLine.aggregate({ _max: { sortOrder: true } });
        const line = await tx.businessLine.create({
          data: {
            ...input,
            sortOrder: (max._max.sortOrder ?? 0) + 1,
            salesRoutingRule: { create: { mode: "unassigned", userIds: [] } },
          },
        });
        await writeAudit(tx, {
          ...meta,
          action: "business_line.created",
          entity: "business_line",
          entityId: line.id,
          after: input,
        });
        return line;
      });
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
      const assigned = auth.user.businessLineIds ?? [];
      const automaticAvailable = await deps.automaticAvailable();
      const users = await prisma.user.findMany({
        where: {
          status: "active",
          isBreakGlass: false,
          ...prospectAgentFilter,
          ...(m === "all"
            ? {}
            : m.teamIds.length
              ? { teamId: { in: m.teamIds } }
              : { id: auth.user.id }),
          ...(m !== "all" && assigned.length ? { businessLineIds: { hasSome: assigned } } : {}),
        },
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          email: true,
          onDuty: true,
          mobileE164: true,
          workingLanguages: true,
          callMode: true,
          teamId: true,
          roleRef: { select: { name: true } },
          ...profileSelect,
          team: { select: { ...profileSelect.team.select, name: true } },
        },
      });
      const held = await prisma.prospect.groupBy({
        by: ["ownerId"],
        where: { ...tabWhere("awaiting"), ownerId: { in: users.map((u) => u.id) } },
        _count: true,
      });
      return users.map(({ roleRef, teamId, ...u }) => ({
        ...u,
        role: roleRef.name,
        /** The lines distribution uses: the agent's own, or the default line */
        effectiveLineIds: linesOf(u, s),
        effectiveLimit: limitFor(u, s),
        /** Allowance, holding capacity, shift, days, shares and targeting in effect (§3.4) */
        profile: effectiveProfile(u, s.defaultLineId),
        /** Untouched prospects held now, for the over-limit confirm (§3.18) */
        untouched: held.find((h) => h.ownerId === u.id)?._count ?? 0,
        /** The mode the agent works in now: their own, the default, or Manual when locked */
        effectiveCallMode: effectiveCallMode(
          (u.callMode as CallMode | null) ?? null,
          s.defaultCallMode,
          automaticAvailable,
        ),
        /** Whether the caller may change this agent's call mode (§8) */
        canSetCallMode: canSetCallMode(
          {
            id: auth.user.id,
            teamId: auth.user.teamId,
            teamIds: scopeTeamIds(auth),
            scope: m === "all" ? "all" : "team",
          },
          { id: u.id, teamId },
        ),
      }));
    },

    /** On-duty and call mode stay in the legacy settings panel; O2 profile fields use Employees. */
    async updateAgent(
      auth: AuthContext,
      id: string,
      input: z.infer<typeof agentInputSchema>,
      meta: AuditMeta,
    ) {
      const m = manageScope(auth);
      const before = await prisma.user.findUnique({
        where: { id },
        select: { onDuty: true, callMode: true, teamId: true },
      });
      if (!before) throw notFound("User");
      if (!m || (m !== "all" && (!before.teamId || !m.teamIds.includes(before.teamId))))
        throw new AppError("forbidden", "You do not have permission to do this.");
      if (input.callMode !== undefined) {
        // Nobody changes their own call mode (§8): a manager or team lead sets it for them.
        const allowed = canSetCallMode(
          {
            id: auth.user.id,
            teamId: auth.user.teamId,
            teamIds: scopeTeamIds(auth),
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
        if (input.callMode === "automatic" && !(await deps.automaticAvailable()))
          throw new AppError("conflict", teamCallBlockLabels.automatic_unavailable);
      }
      await prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id }, data: input });
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.agent_updated",
          entity: "user",
          entityId: id,
          before,
          after: input,
        });
      });
    },

    // ---------- Employee profiles and line catalogues (OUTREACH-BLUEPRINT §3.3, §3.4) ----------

    /**
     * Lead sourcing → Employees: a manager edits an employee's lines, shares, targeting,
     * allowance, holding capacity, shift, working days, leave and automatic on or off. Nobody
     * edits their own profile except an admin. Changes apply from the next planning run; owned
     * prospects and scheduled work never change.
     */
    async updateProfile(auth: AuthContext, id: string, input: ProfileInput, meta: AuditMeta) {
      const m = manageScope(auth);
      const before = await prisma.user.findFirst({
        where: {
          id,
          status: "active",
          isBreakGlass: false,
          ...prospectAgentFilter,
        },
        select: { teamId: true, workingLanguages: true, ...profileSelect },
      });
      if (!before || !m || (m !== "all" && (!before.teamId || !m.teamIds.includes(before.teamId))))
        throw notFound("Employee");
      const assigned = auth.user.businessLineIds ?? [];
      if (
        m !== "all" &&
        assigned.length &&
        [...before.businessLineIds, ...(input.lineShares?.map((share) => share.lineId) ?? [])].some(
          (lineId) => !assigned.includes(lineId),
        )
      )
        throw new AppError(
          "forbidden",
          "Only a manager covering all of these business lines can edit this employee.",
        );
      if (id === auth.user.id && auth.user.roleName !== "Admin")
        throw new AppError(
          "forbidden",
          "You cannot edit your own profile. Use Request a change on your Prospects page.",
        );
      if (input.lineShares?.length) {
        const lines = await prisma.businessLine.findMany({
          where: { id: { in: input.lineShares.map((l) => l.lineId) } },
          select: { id: true, active: true, industries: true },
        });
        for (const share of input.lineShares) {
          const line = lines.find((l) => l.id === share.lineId);
          if (!line?.active)
            throw new AppError("validation_failed", "Some fields are invalid.", {
              lineShares: ["Choose active business lines."],
            });
          for (const target of share.states) {
            const knownDistricts = districtsByState[target.code] ?? [];
            if (target.districts.some((district) => !knownDistricts.includes(district)))
              throw new AppError("validation_failed", "Some fields are invalid.", {
                lineShares: [`Choose districts listed for ${target.code}.`],
              });
          }
          const known = new Set(industriesOf(line.industries).map((i) => i.id));
          if (share.industryIds.some((i) => !known.has(i)))
            throw new AppError("validation_failed", "Some fields are invalid.", {
              lineShares: ["Choose industries from the line's catalogue."],
            });
        }
      }
      const data = {
        ...(input.workingLanguages ? { workingLanguages: input.workingLanguages } : {}),
        ...(input.lineShares
          ? {
              lineShares: input.lineShares as Prisma.InputJsonValue,
              businessLineIds: input.lineShares.map((l) => l.lineId),
            }
          : {}),
        ...(input.dailyLimitOverride !== undefined
          ? { dailyLimitOverride: input.dailyLimitOverride }
          : {}),
        ...(input.holdingCapacityOverride !== undefined
          ? { holdingCapacityOverride: input.holdingCapacityOverride }
          : {}),
        ...(input.shiftStart !== undefined ? { shiftStart: input.shiftStart } : {}),
        ...(input.shiftEnd !== undefined ? { shiftEnd: input.shiftEnd } : {}),
        ...(input.workingDays ? { workingDays: [...new Set(input.workingDays)].sort() } : {}),
        ...(input.leaveDays ? { leaveDays: [...new Set(input.leaveDays)].sort() } : {}),
        ...(input.automatic !== undefined ? { sourcingPaused: !input.automatic } : {}),
      };
      const s = await settings.sourcing();
      const profile = effectiveProfile(
        { ...before, ...data, lineShares: input.lineShares ?? before.lineShares },
        s.defaultLineId,
      );
      if (profile.shiftStart >= profile.shiftEnd)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          shiftEnd: ["The shift must end after it starts."],
        });
      await prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id }, data });
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.profile_updated",
          entity: "user",
          entityId: id,
          before: {
            workingLanguages: before.workingLanguages,
            lineShares: before.lineShares,
            dailyLimitOverride: before.dailyLimitOverride,
            holdingCapacityOverride: before.holdingCapacityOverride,
            shiftStart: before.shiftStart,
            shiftEnd: before.shiftEnd,
            workingDays: before.workingDays,
            leaveDays: before.leaveDays,
            automatic: !before.sourcingPaused,
          },
          after: input,
        });
      });
      return profile;
    },

    /** The employee's own targeting, shown read-only on their Prospects page (§3.4). */
    async myProfile(auth: AuthContext) {
      if (!can(auth.permissions, "sourcing.work"))
        throw new AppError("forbidden", "You do not have permission to do this.");
      const s = await settings.sourcing();
      const [user, lines] = await Promise.all([
        prisma.user.findUniqueOrThrow({
          where: { id: auth.user.id },
          select: {
            workingLanguages: true,
            ...profileSelect,
            team: { select: { ...profileSelect.team.select, name: true } },
          },
        }),
        prisma.businessLine.findMany({
          select: { id: true, name: true, industries: true, websiteRule: true },
        }),
      ]);
      const profile = effectiveProfile(user, s.defaultLineId);
      return {
        team: user.team ? { id: user.team.id, name: user.team.name } : null,
        languages: user.workingLanguages,
        ...profile,
        shares: profile.shares.map((share) => {
          const line = lines.find((l) => l.id === share.lineId);
          const industries = industriesOf(line?.industries);
          return {
            ...share,
            lineName: line?.name ?? share.lineId,
            industries: share.industryIds.map((i) => industries.find((x) => x.id === i)?.name ?? i),
            websiteRule: share.website ?? websiteRuleSchema.catch("any").parse(line?.websiteRule),
          };
        }),
      };
    },

    /**
     * "Request a change" (§3.4, decision 11): a task for each of the employee's team managers, or
     * for the admins when the team has no manager. There is no approval engine.
     */
    async requestChange(auth: AuthContext, message: string, meta: AuditMeta) {
      if (!can(auth.permissions, "sourcing.work"))
        throw new AppError("forbidden", "You do not have permission to do this.");
      const me = await prisma.user.findUniqueOrThrow({
        where: { id: auth.user.id },
        select: {
          name: true,
          team: {
            select: { managers: { select: { userId: true, user: { select: { status: true } } } } },
          },
        },
      });
      let to = (me.team?.managers ?? [])
        .filter((x) => x.user.status === "active" && x.userId !== auth.user.id)
        .map((x) => x.userId);
      if (!to.length)
        to = (
          await prisma.user.findMany({
            where: { status: "active", isBreakGlass: false, roleRef: { name: "Admin" } },
            select: { id: true },
          })
        ).map((u) => u.id);
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        for (const assigneeId of to) {
          await tx.task.create({
            data: {
              type: "other",
              title: `Targeting change requested by ${me.name}: ${message}`,
              dueAt: new Date(now.getTime() + DAY_MS),
              assigneeId,
              createdById: auth.user.id,
            },
          });
          await notifications.notify(tx, {
            userId: assigneeId,
            kind: "sourcing",
            title: `${me.name} asked for a change to their targeting`,
            body: message,
            link: `/sourcing/employees/?id=${auth.user.id}`,
          });
        }
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.change_requested",
          entity: "user",
          entityId: auth.user.id,
          after: { message, assignees: to },
        });
      });
      return { requested: to.length };
    },

    /** A line's catalogue (§3.3): industries with keywords and Google categories, and products. */
    async updateCatalogue(
      id: string,
      input: z.infer<typeof catalogueInputSchema>,
      meta: AuditMeta,
    ) {
      const before = await prisma.businessLine.findUnique({ where: { id } });
      if (!before) throw notFound("Business line");
      const nextIds = new Set(input.industries.map((industry) => industry.id));
      const removed = new Set(
        industriesOf(before.industries)
          .map((industry) => industry.id)
          .filter((industryId) => !nextIds.has(industryId)),
      );
      if (removed.size) {
        const profiles = await prisma.user.findMany({
          where: { businessLineIds: { has: id } },
          select: { name: true, lineShares: true },
        });
        const affected = profiles.filter((user) => {
          const shares = lineSharesSchema.safeParse(user.lineShares).data ?? [];
          return shares.some(
            (share) =>
              share.lineId === id &&
              share.industryIds.some((industryId) => removed.has(industryId)),
          );
        });
        if (affected.length)
          throw new AppError(
            "conflict",
            `These industries are still used by employee profiles: ${affected
              .slice(0, 5)
              .map((user) => user.name)
              .join(", ")}. Update those profiles first.`,
          );
      }
      const line = await prisma.businessLine.update({
        where: { id },
        data: { industries: input.industries, products: input.products },
      });
      await writeAudit(prisma, {
        ...meta,
        action: "business_line.catalogue_updated",
        entity: "business_line",
        entityId: id,
        before: { industries: before.industries, products: before.products },
        after: input,
      });
      return line;
    },

    // ---------- Saved searches and runs ----------

    async searches(auth: AuthContext) {
      const archived = (
        await prisma.sourcingBatch.findMany({
          where: { state: "archived" },
          select: { versionId: true },
        })
      ).map((r) => r.versionId);
      const rows = (
        await prisma.savedSearch.findMany({
          where: await searchScope(auth),
          orderBy: { createdAt: "desc" },
          include: {
            businessLine: { select: { id: true, name: true } },
            runs: { orderBy: { createdAt: "desc" }, take: 1 },
          },
        })
      ).filter((r) => !r.versionId || !archived.includes(r.versionId));
      const s = await settings.sourcing();
      const prices = await policy(prisma);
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
        estimateUsd:
          r.kind === "strict_v1" && r.versionId && r.strict
            ? estimate(prices, strictSchema.parse(r.strict), r.maxPlaces)
            : usd(sizedEstimateMicro(r, s)),
        nextArea: r.areas.length ? r.areas[r.nextAreaIndex % r.areas.length] : null,
        lastRun: runs[0] ? runView(runs[0]) : null,
        prospects: counts[i] ?? 0,
        waiting: waiting(r.id),
      }));
    },

    /**
     * Campaign history for Lead Generation: runs of saved searches this person may manage,
     * newest first with a stable id tie-break. Server filters run before paging; page size is 25
     * by default and at most 100. Only stored fields are returned. A missing charge is null, so
     * the UI can label it "Unavailable" instead of showing zero.
     */
    async runHistory(
      auth: AuthContext,
      q: {
        search?: string;
        status?: string;
        line?: string;
        from?: string;
        to?: string;
        page?: number;
        pageSize?: number;
        mapsOnly?: boolean;
      },
    ) {
      const scope = manageScope(auth);
      const pageSize = Math.min(100, Math.max(1, Math.floor(q.pageSize ?? 25)));
      const page = Math.max(1, Math.floor(q.page ?? 1));
      const searchWhere: Prisma.SavedSearchWhereInput = await searchScope(auth);
      if (q.line) searchWhere.AND = [{ businessLineId: q.line }];
      if (q.search) searchWhere.name = { contains: q.search, mode: "insensitive" };
      if (scope !== "all" && scope) searchWhere.strictTeamId = { in: scope.teamIds };
      const where: Prisma.SourcingRunWhereInput = {
        parentRunId: null,
        search: searchWhere,
        ...(q.mapsOnly
          ? {
              OR: [
                { provider: "maps" },
                { provider: null, kind: "maps_v1" },
                { provider: null, kind: null, search: { kind: "maps_v1" } },
              ],
            }
          : {}),
      };
      const statuses = [
        "starting",
        "running",
        "importing",
        "succeeded",
        "failed",
        "aborted",
        "timed_out",
      ];
      if (q.status && statuses.includes(q.status)) where.status = q.status;
      if (q.from || q.to) {
        const createdAt: Prisma.DateTimeFilter = {};
        // Calendar dates in the UI are IST days: [start of date IST, start of next date IST).
        // Full ISO timestamps are kept as instants for older API callers.
        if (q.from) {
          const from = q.from.includes("T")
            ? new Date(q.from)
            : new Date(`${q.from}T00:00:00+05:30`);
          if (!Number.isNaN(from.getTime())) createdAt.gte = from;
        }
        if (q.to) {
          if (q.to.includes("T")) {
            const to = new Date(q.to);
            if (!Number.isNaN(to.getTime())) createdAt.lte = to;
          } else {
            const start = new Date(`${q.to}T00:00:00+05:30`);
            if (!Number.isNaN(start.getTime())) {
              createdAt.lt = new Date(start.getTime() + 86_400_000);
            }
          }
        }
        if (createdAt.gte || createdAt.lte || createdAt.lt) where.createdAt = createdAt;
      }
      const [total, rows] = await Promise.all([
        prisma.sourcingRun.count({ where }),
        prisma.sourcingRun.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: (page - 1) * pageSize,
          take: pageSize,
          select: {
            id: true,
            searchId: true,
            status: true,
            outcome: true,
            kind: true,
            area: true,
            trigger: true,
            review: true,
            createdAt: true,
            finishedAt: true,
            placesFound: true,
            created: true,
            duplicates: true,
            estimateMicroUsd: true,
            chargedMicroUsd: true,
            chargeCheckedAt: true,
            search: {
              select: {
                name: true,
                businessLineId: true,
                businessLine: { select: { name: true } },
              },
            },
          },
        }),
      ]);
      // Campaign history totals (T06): Added, Ever assigned and Currently owned, computed from
      // the prospects of these runs so a later removal never changes what the run added.
      const runIds = rows.map((r) => r.id);
      const runProspects = runIds.length
        ? await prisma.prospect.findMany({
            where: { runId: { in: runIds } },
            select: {
              id: true,
              runId: true,
              status: true,
              ownerId: true,
              assignedAt: true,
              previousOwnerIds: true,
            },
          })
        : [];
      const everAssignedIds = new Set(
        runProspects
          .filter((p) => p.assignedAt || p.ownerId || p.previousOwnerIds.length > 0)
          .map((p) => p.id),
      );
      if (runProspects.length) {
        const events = await prisma.prospectEvent.findMany({
          where: { kind: "assigned", prospectId: { in: runProspects.map((p) => p.id) } },
          distinct: ["prospectId"],
          select: { prospectId: true },
        });
        for (const e of events) everAssignedIds.add(e.prospectId);
      }
      const runCounts = new Map<
        string,
        { added: number; everAssigned: number; currentlyOwned: number }
      >();
      for (const p of runProspects) {
        if (!p.runId || p.status === "review" || p.status === "discarded") continue;
        const c = runCounts.get(p.runId) ?? { added: 0, everAssigned: 0, currentlyOwned: 0 };
        c.added++;
        if (everAssignedIds.has(p.id)) c.everAssigned++;
        if (p.ownerId && ["assigned", "retry", "follow_up"].includes(p.status)) c.currentlyOwned++;
        runCounts.set(p.runId, c);
      }
      // Campaign spend summary over the selected filters (§7.1): settled charges against
      // distinct prospects added, pending held estimates shown separately.
      const allRuns = await prisma.sourcingRun.findMany({
        where,
        select: {
          id: true,
          status: true,
          chargedMicroUsd: true,
          estimateMicroUsd: true,
          placesFound: true,
        },
      });
      const allIds = allRuns.map((r) => r.id);
      const allAdded = allIds.length
        ? await prisma.prospect.groupBy({
            by: ["runId"],
            where: { runId: { in: allIds }, status: { notIn: ["review", "discarded"] } },
            _count: { _all: true },
          })
        : [];
      const addedTotal = allAdded.reduce((n, g) => n + g._count._all, 0);
      const settledMicro = allRuns.reduce((n, r) => n + (r.chargedMicroUsd ?? 0), 0);
      const pendingMicro = allRuns.reduce(
        (n, r) =>
          n + (["starting", "running", "importing"].includes(r.status) ? r.estimateMicroUsd : 0),
        0,
      );
      const deliveredRows = allRuns.reduce((n, r) => n + r.placesFound, 0);
      return {
        total,
        page,
        pageSize,
        pages: Math.max(1, Math.ceil(total / pageSize)),
        spend: {
          currency: "USD",
          runs: allRuns.length,
          settledUsd: usd(settledMicro),
          pendingUsd: usd(pendingMicro),
          addedProspects: addedTotal,
          deliveredRows,
          costPerAddedUsd: addedTotal > 0 ? usd(Math.round(settledMicro / addedTotal)) : null,
          source:
            "Settled charges and held estimates for the filtered runs; added counts prospects retained in inventory",
        },
        runs: rows.map((r) => ({
          id: r.id,
          searchId: r.searchId,
          searchName: r.search.name,
          lineId: r.search.businessLineId,
          lineName: r.search.businessLine.name,
          status: r.status,
          outcome: r.outcome,
          kind: r.kind,
          area: r.area,
          trigger: r.trigger,
          review: r.review,
          createdAt: r.createdAt,
          finishedAt: r.finishedAt,
          placesFound: r.placesFound,
          created: r.created,
          added: runCounts.get(r.id)?.added ?? 0,
          everAssigned: runCounts.get(r.id)?.everAssigned ?? 0,
          currentlyOwned: runCounts.get(r.id)?.currentlyOwned ?? 0,
          duplicates: r.duplicates,
          estimateUsd: usd(r.estimateMicroUsd),
          chargedUsd: r.chargedMicroUsd === null ? null : usd(r.chargedMicroUsd),
          chargeFinal: Boolean(r.chargeCheckedAt),
        })),
      };
    },

    /** A search outside a team lead's lines reads as not found, as other scoped records do. */
    async assertSearch(auth: AuthContext, id: string) {
      const row = await prisma.savedSearch.findFirst({
        where: { id, AND: [await searchScope(auth)] },
        select: { id: true },
      });
      if (!row) throw notFound("Search");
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
        segments:
          row.kind === "strict_v1" && row.versionId && row.strict
            ? (await prisma.searchSegment.findMany({ where: { versionId: row.versionId } })).map(
                (x) => ({
                  ...x,
                  area: row.areas[
                    strictSchema.parse(row.strict).territories.indexOf(x.territoryId)
                  ],
                }),
              )
            : [],
        runs: row.runs.map(runView),
        estimateUsd:
          row.kind === "strict_v1" && row.versionId && row.strict
            ? estimate(await policy(prisma), strictSchema.parse(row.strict), row.maxPlaces)
            : usd(sizedEstimateMicro(row, s)),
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
        ? await prisma.savedSearch.findUnique({
            where: { id },
            select: { website: true, versionId: true, kind: true },
          })
        : null;
      if (current?.kind === "company_v2")
        heldBack("Company searches cannot be edited as legacy searches.");
      const website =
        rule !== "any"
          ? searchWebsiteForRule[rule]
          : (input.website ?? current?.website ?? searchWebsiteForRule[rule]);
      if (input.strict) {
        const scope = manageScope(auth);
        if (scope !== "all" && !scope?.teamIds.includes(input.strict.team)) throw notFound("Team");
        if (input.website && input.website !== website)
          heldBack("Website conflicts with business line.");
        return strict.save(id, input.strict, input.name, line.id, website, auth.user.id, meta);
      }
      if (current?.versionId) heldBack("Keep strict searches separate.");
      const legacy = { ...input };
      delete legacy.strict;
      const data = {
        ...legacy,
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

    async archiveCompany(auth: AuthContext, id: string, meta: AuditMeta, commit: boolean) {
      await this.assertSearch(auth, id);
      return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
        await v2Lock(tx);
        const search = await tx.savedSearch.findUniqueOrThrow({ where: { id } });
        if (search.kind !== "company_v2" || !search.versionId) throw notFound("Search");
        const batch = await tx.sourcingBatch.findFirstOrThrow({
          where: { versionId: search.versionId },
        });
        const pending = await tx.sourcingRun.count({
          where: {
            searchId: id,
            OR: [
              { status: { in: ["starting", "running", "importing", "uncertain"] } },
              { chargedMicroUsd: null, ledgerMicroUsd: { gt: 0 } },
            ],
          },
        });
        const results = await tx.sourcingCompanyResult.findMany({
          where: { batchId: batch.id, existingProspectIds: { isEmpty: true } },
          select: { id: true },
        });
        const linked = await tx.sourcingCandidate.findMany({
          where: { resultId: { in: results.map((r) => r.id) } },
          select: { resultId: true },
        });
        const ids = results.map((r) => r.id).filter((i) => !linked.some((l) => l.resultId === i));
        const preview = {
          pending,
          removable: ids.length,
          protected: await tx.prospect.count({ where: { searchId: id } }),
        };
        if (commit && batch.state !== "archived") {
          await tx.savedSearch.update({
            where: { id },
            data: { autoRefill: false, paused: true, schedule: "off" },
          });
          if (!pending) {
            await tx.sourcingBatch.update({ where: { id: batch.id }, data: { state: "archived" } });
            await tx.sourcingEvidenceCorrection.deleteMany({ where: { resultId: { in: ids } } });
            await tx.sourcingObservation.deleteMany({ where: { resultId: { in: ids } } });
            await tx.sourcingCompanyResult.deleteMany({ where: { id: { in: ids } } });
          }
          await writeAudit(tx, {
            ...meta,
            action: pending ? "sourcing.archive_deferred" : "sourcing.archived",
            entity: "saved_search",
            entityId: id,
            after: preview,
          });
        }
        return preview;
      });
    },
    async exportCompanies(auth: AuthContext, id: string, meta: AuditMeta, filter?: unknown) {
      if (!can(auth.permissions, "data.export"))
        throw new AppError("forbidden", "Export permission required.");
      const detail = await this.companyRun(auth, id, { cursor: 0, limit: COMPANY_LIMIT_MAX });
      const selection = z
        .object({ ids: z.string().max(7000).optional() })
        .parse(filter ?? {})
        .ids?.split(",");
      const rows = detail.rows.filter(
        (r) => (!selection || selection.includes(r.id)) && !r.existing && r.phones.length,
      );
      if (!rows.length) heldBack("No new businesses available for export.");
      await writeAudit(prisma, {
        ...meta,
        action: "sourcing.results_exported",
        entity: "sourcing_batch",
        entityId: detail.batch.id,
        after: { rows: rows.length },
      });
      return toCsv([
        ["Business", "Phones", "City", "State", "Website", "Status"],
        ...rows.map((r) => [
          r.name,
          r.phones.map((p) => p.display).join(" / "),
          r.city ?? "",
          r.stateCode ?? "",
          r.website ?? "",
          r.state,
        ]),
      ]);
    },
    async deleteSearch(id: string, meta: AuditMeta) {
      const row = await prisma.savedSearch.findUnique({ where: { id } });
      if (!row) throw notFound("Search");
      if (row.versionId) heldBack("Pause strict searches to retain billing and history.");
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
      if (search.kind === "company_v2") heldBack("Use the company search preview.");
      if (search.kind === "strict_v1") {
        const a = await strict.preview(search, now);
        return {
          strict: a,
          estimateUsd: a.estimated ?? 0,
          capUsd: a.reserve ?? 0,
          capLimitsRun: false,
          maxPlacesForCap: null,
          placesAsked: a.n ?? 0,
          placesPerTerm: a.n ?? 0,
          pastYield: null,
          spentUsd: usd(sp.spentMicro),
          apifyUsedUsd: sp.apifyMicro === null ? null : usd(sp.apifyMicro),
          heldUsd: usd(sp.heldMicro),
          cycleEnd: sp.cycleEnd,
          budgetUsd: s.monthlyBudgetUsd,
          remainingUsd: Math.max(0, s.monthlyBudgetUsd - usd(sp.spentMicro)),
          area: a.area ?? null,
          areaSearchedAt: null,
          block: a.reason ? "strict" : null,
          reason: a.reason,
        };
      }
      const capMicro = effectiveCapMicroUsd(s.runCapUsd);
      const limits = await operationSourcingLimits(prisma);
      const combinedLimit = Math.round((s.monthlyBudgetUsd + limits.email + limits.ai) * MICRO);
      const block = !deps.apify
        ? "apify_not_configured"
        : !deps.webhookUrl
          ? "webhook_not_configured"
          : sp.totalMicro + capMicro > combinedLimit
            ? "cap_exceeds_budget"
            : runBlock(sp.ledgerMicro, s);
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
        spentUsd: usd(sp.ledgerMicro),
        apifyUsedUsd: sp.apifyMicro === null ? null : usd(sp.apifyMicro),
        heldUsd: usd(sp.heldMicro),
        cycleEnd: sp.cycleEnd,
        budgetUsd: s.monthlyBudgetUsd,
        remainingUsd: Math.max(0, usd(Math.round(s.monthlyBudgetUsd * MICRO) - sp.ledgerMicro)),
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
      /** Legacy callers may still choose a specific area; O3 removes the old refill scheduler. */
      refillAreaName?: string,
      /** Automatic planner: cell ownership, operation and retry lineage. */
      planner?: {
        cellId: string;
        operation: "human" | "ai" | "email";
        retryOfId?: string;
        retryCount?: number;
      },
    ) {
      const apify = deps.apify;
      if (!apify) throw new AppError("service_unavailable", blockLabels.apify_not_configured);
      if (!deps.webhookUrl)
        throw new AppError("service_unavailable", blockLabels.webhook_not_configured);
      const s = await settings.sourcing();
      const found = await prisma.savedSearch.findUnique({
        where: { id: searchId },
        select: { versionId: true, kind: true },
      });
      if (found?.kind === "company_v2")
        heldBack("Company searches cannot be started as legacy searches.");
      if (found?.kind === "strict_v1") {
        const result = await strict.start(searchId, trigger, actorId, now);
        await budgetAlerts(now);
        return runView(result);
      }
      // Read outside the lock: an HTTP call must not hold the database lock.
      const real = await realUsage();
      if (
        planner &&
        (!real ||
          !(Date.parse(real.cycleStart) <= +now && +now < Date.parse(real.cycleEnd)) ||
          !Number.isFinite(real.usedUsd) ||
          !Number.isFinite(real.maxUsd) ||
          real.maxUsd <= 0)
      )
        throw new AppError(
          "conflict",
          "Apify account budget is unavailable. Retrying after refresh.",
        );
      const run = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
        if (planner) {
          const previous = await tx.sourcingRun.findFirst({
            where: planner.retryOfId
              ? { retryOfId: planner.retryOfId }
              : { planCellId: planner.cellId },
            select: { id: true },
          });
          if (previous)
            throw new AppError("conflict", "This plan cell has already started this run.", {
              block: "plan_run_exists",
            });
          const inFlight = await tx.sourcingRun.count({
            where: {
              OR: [
                { status: { in: ["starting", "running", "importing"] } },
                { status: "uncertain", updatedAt: { gte: new Date(Date.now() - 10 * 60_000) } },
              ],
            },
          });
          if (inFlight >= s.maxParallelRuns)
            throw new AppError("conflict", "All sourcing run slots are in use.", {
              block: "planner_parallel_limit",
            });
        }
        const search = await tx.savedSearch.findUnique({ where: { id: searchId } });
        if (!search) throw notFound("Search");
        if (!search.areas.length) throw new AppError("conflict", "Add an area to this search.");
        if (search.versionId) heldBack("Reload campaign.");
        const operation = planner?.operation ?? "human";
        const requested = placesPerTerm(search);
        const estimate = (maxPlaces: number) =>
          runCostMicroUsd({ ...search, maxPlaces }, s) +
          (operation === "email" ? 2000 * maxPlaces * search.searchTerms.length : 0);
        // Include contact scraping when deciding whether the entire cell fits a $1 reservation.
        const smallCell = planner && (operation !== "human" || estimate(requested) <= MICRO);
        const capMicro = effectiveCapMicroUsd(smallCell ? Math.min(s.runCapUsd, 1) : s.runCapUsd);
        const accounting = await spend(tx, now, real);
        if (planner && operation !== "human") {
          const cell = await tx.sourcingPlanCell.findUniqueOrThrow({
            where: { id: planner.cellId },
            select: { employeeIds: true, plan: { select: { day: true } } },
          });
          let ready = cell.plan.day >= istDay(now);
          if (ready && operation === "ai") {
            ready =
              (await coldAiCanSource(tx)) &&
              Boolean(
                await tx.aiProgramme.count({
                  where: {
                    id: { in: cell.employeeIds },
                    appId: { notIn: ["", deps.sarvam?.appId ?? ""] },
                    appVersion: { gt: 0 },
                    dailyNew: { gt: 0 },
                    active: true,
                    businessLine: { active: true },
                    campaigns: { none: { programmeDay: cell.plan.day } },
                  },
                }),
              );
          } else if (ready) {
            const [mailboxes, campaigns, config] = await Promise.all([
              tx.coldMailbox.findMany({ where: { pausedReason: null } }),
              tx.coldCampaign.count({ where: { id: { in: cell.employeeIds }, status: "active" } }),
              tx.coldEmailSettings.findUnique({ where: { id: "email" } }),
            ]);
            ready = Boolean(
              config?.postalAddress && campaigns && mailboxes.some(mailboxConfigured),
            );
          }
          if (!ready)
            throw new AppError(
              "conflict",
              "This outreach channel is not ready for paid sourcing.",
              {
                block: "channel_not_ready",
              },
            );
        }
        if (
          planner &&
          real &&
          real.usedUsd + (accounting.heldMicro + capMicro) / MICRO > real.maxUsd
        )
          throw new AppError("conflict", "Apify account budget would be exceeded.", {
            block: "cap_exceeds_budget",
          });
        const limits = await operationSourcingLimits(tx);
        const meter =
          operation === "email"
            ? accounting.emailSpentMicro
            : operation === "ai"
              ? accounting.aiSpentMicro
              : accounting.ledgerMicro;
        if (
          accounting.totalMicro + capMicro >
          Math.round((s.monthlyBudgetUsd + limits.email + limits.ai) * MICRO)
        )
          throw new AppError("conflict", "Total Apify budget exceeded.");
        await budget(
          tx,
          real,
          accounting.totalMicro / MICRO,
          capMicro / MICRO,
          now,
          accounting.heldMicro / MICRO,
        );
        const block = runBlock(meter, {
          monthlyBudgetUsd: operation === "human" ? s.monthlyBudgetUsd : limits[operation],
          runCapUsd: capMicro / MICRO,
        });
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
        let maxPlaces = fitPlacesPerTerm(requested, capMicro, search, s);
        if (operation === "email") {
          while (maxPlaces > 0 && estimate(maxPlaces) > capMicro) maxPlaces--;
          if (!maxPlaces)
            throw new AppError("conflict", "Email contact add-on exceeds the run budget.");
        }
        const submittedPlaces = maxPlaces * search.searchTerms.length;
        if (planner) {
          const cell = await tx.sourcingPlanCell.findUniqueOrThrow({
            where: { id: planner.cellId },
          });
          const history = await tx.sourcingCellHistory.findUnique({
            where: { operation_cellKey: { operation, cellKey: cell.cellKey } },
          });
          if (cellAvailability(history, now, s.areaCooldownDays) !== "available")
            throw new AppError("conflict", "This area is on cooldown.", {
              block: "planner_cooldown",
            });
          if (history?.nextSearchPlaces && submittedPlaces < history.nextSearchPlaces)
            throw new AppError("conflict", "The deeper search exceeds the per-run charge cap.", {
              block: "planner_depth_cap",
            });
          const overlapping = await tx.sourcingRun.count({
            where: { searchId, status: { in: ["starting", "running", "importing", "uncertain"] } },
          });
          if (overlapping)
            throw new AppError("conflict", "A search for this area is already in progress.", {
              block: "planner_parallel_limit",
            });
        }
        await ledger(tx, capMicro, now, operation);
        const created = await tx.sourcingRun.create({
          data: {
            kind: "maps_v1",
            searchId,
            area,
            trigger,
            estimateMicroUsd: estimate(maxPlaces),
            capMicroUsd: capMicro,
            ledgerMicroUsd: capMicro,
            startedById: actorId,
            operation: planner?.operation ?? "human",
            planCellId: planner?.cellId,
            retryOfId: planner?.retryOfId,
            retryCount: planner?.retryCount ?? 0,
            requested: planner ? submittedPlaces : 0,
            createdAt: now,
            // "Run now" waits for review before its prospects go out; automated runs do not.
            review: trigger === "manual" ? "pending" : null,
          },
          include: { search: true },
        });
        return { ...created, sizedMaxPlaces: maxPlaces };
      });
      const capMicro = run.capMicroUsd;
      let started: Awaited<ReturnType<typeof apify.startRun>>;
      // Once the provider request may be sent, a crash can no longer prove there was no charge.
      const submitting = await prisma.sourcingRun.updateMany({
        where: { id: run.id, status: "starting" },
        data: { status: "uncertain" },
      });
      if (!submitting.count)
        throw new AppError("conflict", "The sourcing reservation has expired.");
      try {
        started = await apify.startRun({
          actor: run.search.actor,
          input: {
            ...actorInput(
              { ...run.search, maxPlaces: run.sizedMaxPlaces },
              run.area,
              s.companySizeEnrichment,
            ),
            ...(run.operation === "email"
              ? { scrapeContacts: true, scrapePlaceDetailPage: true }
              : {}),
          },
          maxTotalChargeUsd: capMicro / MICRO,
          webhookUrl: deps.webhookUrl,
        });
      } catch (err) {
        const refused =
          err instanceof ApifyError && err.status >= 400 && err.status < 500 && err.status !== 408;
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
              status: refused ? "refused" : "uncertain",
              // Only a run that started can wait for review (owner decision, 11 Dec 2026).
              review: null,
              error: message.slice(0, 500),
              ...(refused ? { ledgerMicroUsd: 0, chargedMicroUsd: 0, finishedAt: new Date() } : {}),
            },
          });
          if (refused) await ledger(tx, -capMicro, now, run.operation);
          else
            for (const admin of await admins(tx))
              await notifications.notify(tx, {
                userId: admin.id,
                kind: "sourcing",
                title: "Apify submission needs reconciliation",
                body: "The submission outcome is uncertain. The reservation remains held until the provider charge is confirmed.",
                link: `/sourcing/searches/run/?id=${run.id}`,
              });
        });
        logger.warn({ runId: run.id, refused }, "Apify run did not return an ID");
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
          refused
            ? `Apify refused the run: ${message.slice(0, 300)}`
            : "Apify submission is uncertain. The budget remains reserved.",
        );
      }
      await prisma.sourcingRun.update({
        where: { id: run.id },
        data: { providerRunId: started.id, datasetId: started.datasetId, status: "running" },
      });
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
        logger.info({ eventId, received: new Date() }, "Search callback");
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
    async syncRun(
      providerRunId: string,
      now = new Date(),
      recovery?: {
        runId: string;
        fingerprint: string;
        datasetId: string;
        chargedMicroUsd: number;
        status: string;
      },
    ) {
      const apify = deps.apify;
      if (!apify) throw new AppError("service_unavailable", blockLabels.apify_not_configured);
      const s = await settings.sourcing();
      const run = await prisma.sourcingRun.findUnique({ where: { providerRunId } });
      if (
        recovery &&
        (!run ||
          run.id !== recovery.runId ||
          !recovery.fingerprint ||
          run.fingerprint !== recovery.fingerprint)
      )
        heldBack("Verify local run and input fingerprint.");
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
      if (
        (run.kind === "company_v2" || run.kind === "strict_v1" || recovery) &&
        (remote.id !== providerRunId ||
          (run.datasetId && remote.datasetId && run.datasetId !== remote.datasetId) ||
          (remote.usageTotalUsd !== null &&
            (!Number.isFinite(remote.usageTotalUsd) || remote.usageTotalUsd < 0)))
      )
        heldBack("Verify remote identity, dataset and charge.");
      const final = finished[remote.status];
      if (
        recovery &&
        (!final ||
          remote.status !== recovery.status ||
          !recovery.datasetId ||
          remote.datasetId !== recovery.datasetId ||
          remote.usageTotalUsd === null ||
          Math.round(remote.usageTotalUsd * MICRO) !== recovery.chargedMicroUsd)
      )
        heldBack("Verify terminal status, dataset and actual charge before recovery.");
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
      if (run.kind === "company_v2") {
        if (run.stage === "enrichment")
          await v2EnrichFinish(run, final, datasetId, remote.usageTotalUsd, now);
        else {
          logger.info(
            { runId: run.id, providerFinished: remote.finishedAt, importStarted: new Date() },
            "Discovery import",
          );
          await v2Finish(run, final, datasetId, remote.usageTotalUsd, now);
          logger.info({ runId: run.id, completed: new Date() }, "Discovery settled");
        }
        await budgetAlerts(now);
        return;
      }
      if (run.kind === "strict_v1") {
        await strict.finish(run, final, datasetId, remote.usageTotalUsd, now);
        await budgetAlerts(now);
        return;
      }
      // A run stopped at its charge cap still has the places it scraped; import them.
      const items = datasetId ? await apify.datasetItems(datasetId, MAX_ITEMS) : [];
      const places = items.filter((item): item is ApifyPlace => {
        if (typeof item !== "object" || !item || Array.isArray(item)) return false;
        const x = item as Record<string, unknown>;
        return (
          [
            "placeId",
            "title",
            "categoryName",
            "phone",
            "phoneUnformatted",
            "website",
            "address",
            "state",
            "region",
            "country",
            "countryCode",
            "neighborhood",
            "postalCode",
            "city",
            "url",
          ].every((k) => x[k] == null || typeof x[k] === "string") &&
          (x.categories == null ||
            (Array.isArray(x.categories) && x.categories.every((v) => typeof v === "string"))) &&
          ["totalScore", "reviewsCount"].every((k) => x[k] == null || typeof x[k] === "number")
        );
      });
      if (final !== "succeeded")
        logger.warn(
          { runId: run.id, providerRunId, status: remote.status },
          "apify run ended early",
        );
      const cell = await this.importPlaces(run.id, places, async (tx, counts) => {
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
        await ledger(tx, charged - run.ledgerMicroUsd, run.createdAt, run.operation);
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
        const cell = run.planCellId
          ? await tx.sourcingPlanCell.findUnique({ where: { id: run.planCellId } })
          : null;
        if (cell) {
          const unique = Math.max(
            0,
            counts.placesFound - counts.duplicates - counts.workedByAnotherOperation,
          );
          const exhausted = shouldRestCell(unique, counts.placesFound, s.exhaustionPercent / 100);
          const usable = await tx.prospect.count({
            where: { runId: run.id, operation: run.operation, status: "pool" },
          });
          const historyKey = { operation: run.operation, cellKey: cell.cellKey };
          const prior = await tx.sourcingCellHistory.findUnique({
            where: { operation_cellKey: historyKey },
          });
          const continuation =
            final === "succeeded" && !exhausted
              ? nextSearchDepth(
                  Boolean(prior?.nextSearchPlaces),
                  run.requested,
                  counts.placesFound,
                  usable,
                  cell.targetPlaces,
                  s.defaultMaxPlaces,
                )
              : null;
          if (final === "succeeded" || counts.placesFound > 0)
            await tx.sourcingCellHistory.upsert({
              where: { operation_cellKey: historyKey },
              create: {
                ...historyKey,
                businessLineId: cell.businessLineId,
                industryId: cell.industryId,
                stateCode: cell.stateCode,
                district: cell.district,
                lastSearchedAt: final === "succeeded" ? now : null,
                nextSearchPlaces: continuation,
                restUntil: exhausted
                  ? new Date(now.getTime() + s.exhaustionRestDays * DAY_MS)
                  : null,
                placesFound: counts.placesFound,
                uniquePlaces: unique,
                usablePlaces: usable,
              },
              update: {
                lastSearchedAt: final === "succeeded" ? now : undefined,
                nextSearchPlaces: final === "succeeded" || exhausted ? continuation : undefined,
                restUntil: exhausted
                  ? new Date(now.getTime() + s.exhaustionRestDays * DAY_MS)
                  : undefined,
                placesFound: { increment: counts.placesFound },
                uniquePlaces: { increment: unique },
                usablePlaces: { increment: usable },
              },
            });
          const cellStatus =
            final === "succeeded"
              ? usable < cell.targetPlaces
                ? "partial"
                : "complete"
              : "failed";
          await tx.sourcingPlanCell.update({
            where: { id: cell.id },
            data: {
              status: cellStatus,
              reason:
                cellStatus === "partial"
                  ? `Partial result: ${String(usable)} usable of ${String(cell.targetPlaces)} needed`
                  : cellStatus === "failed"
                    ? `Run failed: Apify reported ${remote.status}`
                    : null,
            },
          });
        }
        return cell;
      });
      if (cell) {
        const planDay = (await prisma.sourcingDailyPlan.findUnique({ where: { id: cell.planId } }))
          ?.day;
        if (!planDay || planDay >= istDay(now))
          await (
            run.operation === "ai" && planDay
              ? this.planAiDay(planDay, now)
              : run.operation === "email" && planDay
                ? this.planEmailDay(planDay, now)
                : this.planHumanDay(now, { day: planDay })
          ).catch(async (err: unknown) => {
            logger.warn({ err, planId: cell.planId }, "planner continuation failed");
            await refreshPlanState(cell.planId);
          });
      }
      await budgetAlerts(now);
      // A reviewed manual run goes out only when someone releases it.
    },

    /**
     * Imports scraped places as prospects (§11.5 step 3): E.164 phones, closed places dropped,
     * de-duplicated on place ID, phone and website domain against prospects and contacts, and a
     * suppressed phone stored closed as "Do not contact". Places with no phone are skipped and
     * recorded on the run (owner decision, 11 Dec 2026).
     */
    async importPlaces<T>(
      runId: string,
      items: ApifyPlace[],
      settle: (
        tx: Tx,
        counts: {
          placesFound: number;
          created: number;
          duplicates: number;
          existingContact: number;
          workedByAnotherOperation: number;
          closedDropped: number;
          suppressed: number;
          noPhone: number;
          websiteDropped: number;
        },
      ) => Promise<T>,
    ) {
      const run = await prisma.sourcingRun.findUniqueOrThrow({
        where: { id: runId },
        include: {
          search: { select: { id: true, businessLineId: true, website: true } },
          planCell: {
            select: {
              id: true,
              industryId: true,
              stateCode: true,
              district: true,
              planId: true,
              employeeIds: true,
              employeeTargets: true,
            },
          },
        },
      });
      if (run.versionId) heldBack("Strict records must be staged.");
      const line = run.search.businessLineId;
      const config =
        run.operation === "email"
          ? await prisma.coldEmailSettings.findUnique({ where: { id: "email" } })
          : null;
      const rows = items.map((p) => ({
        place: p,
        keys: {
          placeId: p.placeId?.trim() || null,
          e164: placePhone(p),
          domain: websiteDomain(p.website),
        },
      }));
      const addresses = new Map<ApifyPlace, string>();
      const selected = new Set<string>();
      if (run.operation === "email") {
        for (const { place, keys } of rows) {
          const country = place.countryCode ?? place.country ?? "India";
          if (country && !/^(IN|India)$/i.test(country)) continue;
          const address = await chooseAddress(
            keys.domain,
            place.emails,
            config?.namedAllowed ?? false,
            new Date(),
          );
          if (
            address &&
            !selected.has(address) &&
            !(await prisma.prospect.findFirst({ where: { emailKey: address } })) &&
            !(await prisma.contact.findFirst({
              where: { emailKey: address, mergedIntoId: null },
            })) &&
            !(await prisma.suppression.findFirst({
              where: { emailKey: address, channels: { has: "email" } },
            })) &&
            !(await prisma.coldSequence.findUnique({ where: { address } }))
          ) {
            addresses.set(place, address);
            selected.add(address);
          }
        }
      }
      const ids = rows.flatMap((r) => (r.keys.placeId ? [r.keys.placeId] : []));
      const phones = rows.flatMap((r) => (r.keys.e164 ? [r.keys.e164] : []));
      const domains = rows.flatMap((r) => (r.keys.domain ? [r.keys.domain] : []));
      // Duplicates are checked within the run's business line only (owner decision, 4 Dec 2026):
      // a place one line closed can still be a prospect for another. Discarded places count, so
      // a reviewed run that was thrown away is never imported again.
      const sel = { id: true, placeId: true, e164: true, domain: true } as const;
      const [byPlace, byPhone, byDomain, otherOperation, contactPhones, companies, suppressions] =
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
          prisma.prospect.findMany({
            where: {
              ...(run.operation === "email" ? {} : { operation: { not: run.operation } }),
              status: { in: ["review", "pool", "assigned", "follow_up", "retry"] },
              OR: [{ placeId: { in: ids } }, { e164: { in: phones } }, { domain: { in: domains } }],
            },
            select: sel,
          }),
          prisma.contactPhone.findMany({
            where: { e164: { in: phones } },
            select: { e164: true, contactId: true },
          }),
          prisma.company.findMany({ where: { website: { not: null } }, select: { website: true } }),
          prisma.suppression.findMany({
            where: { e164: { in: phones } },
            select: { e164: true, channels: true },
          }),
        ]);
      const known: KnownKeys = {
        prospectPlaceIds: new Set(byPlace.flatMap((x) => (x.placeId ? [x.placeId] : []))),
        prospectPhones: new Set(byPhone.flatMap((x) => (x.e164 ? [x.e164] : []))),
        prospectDomains: new Set(byDomain.flatMap((x) => (x.domain ? [x.domain] : []))),
        otherOperationPlaceIds: new Set(
          otherOperation.flatMap((x) => (x.placeId ? [x.placeId] : [])),
        ),
        otherOperationPhones: new Set(otherOperation.flatMap((x) => (x.e164 ? [x.e164] : []))),
        otherOperationDomains: new Set(otherOperation.flatMap((x) => (x.domain ? [x.domain] : []))),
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
      const suppressed = new Map(
        (
          [
            ["human", "call"],
            ["ai", "ai_call"],
            ["email", "email"],
          ] as const
        ).map(
          ([operation, channel]) =>
            [
              operation,
              new Set(
                suppressions.flatMap((item) =>
                  item.e164 && item.channels.includes(channel) ? [item.e164] : [],
                ),
              ),
            ] as const,
        ),
      );
      // The line's website rule decides which places belong to it (owner decision, 11 Dec 2026).
      const lineRule = (await lineRules()).get(line) ?? "any";
      const counts = {
        placesFound: items.length,
        created: 0,
        duplicates: 0,
        existingContact: 0,
        workedByAnotherOperation: 0,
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
        const location = placeLocation(place);
        const emailKey = addresses.get(place);
        const otherCountry =
          run.operation === "email" &&
          Boolean(place.countryCode || place.country) &&
          !/^(IN|India)$/i.test(place.countryCode || place.country || "");
        const operation = run.operation === "email" && !emailKey ? "human" : run.operation;
        // Route phone-only fallback through the human line policy, including its website filter.
        const d = otherCountry
          ? { action: "website_filter" as const }
          : decidePlace(
              place,
              keys,
              known,
              suppressed.get(operation as "human" | "ai" | "email") ?? new Set(),
              emailKey ? "with" : run.operation === "email" ? "all" : run.search.website,
              emailKey ? "any" : lineRule,
              emailKey,
            );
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
        } else if (d.action === "worked_by_another_operation") {
          counts.workedByAnotherOperation++;
          record.push({
            ...base,
            decision: "worked_by_another_operation",
            matchedOn: d.matchedOn,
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
            operation,
            emailKey,
            businessLineId: line,
            industryId: run.planCell?.industryId ?? null,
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
            businessCity: place.city?.slice(0, 120) ?? null,
            pincode: location.pincode,
            stateCode: location.stateCode ?? run.planCell?.stateCode ?? null,
            district: location.district ?? run.planCell?.district ?? null,
            businessCountry: place.countryCode ?? place.country ?? null,
            area: (place.neighborhood ?? run.area).slice(0, 120),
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
      return prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
          const active = await tx.sourcingRun.findFirst({
            where: { id: runId, status: "importing" },
            select: { id: true },
          });
          if (!active) return null;
          if (data.length) {
            const claimed = await tx.prospect.findMany({
              where: {
                AND: [
                  {
                    OR: [
                      { businessLineId: line },
                      {
                        ...(run.operation === "email" ? {} : { operation: { not: run.operation } }),
                        status: { in: ["review", "pool", "assigned", "follow_up", "retry"] },
                      },
                    ],
                  },
                  {
                    OR: [
                      { placeId: { in: ids } },
                      { e164: { in: phones } },
                      { domain: { in: domains } },
                    ],
                  },
                ],
              },
              select: {
                id: true,
                operation: true,
                businessLineId: true,
                e164: true,
                domain: true,
                placeId: true,
              },
            });
            const alreadyTaken = new Set(
              (
                await tx.prospect.findMany({
                  where: { emailKey: { in: [...selected] } },
                  select: { emailKey: true },
                })
              ).map((p) => p.emailKey),
            );
            const safe = data.filter((item) => {
              if (item.emailKey && alreadyTaken.has(item.emailKey)) {
                counts.created--;
                counts.duplicates++;
                return false;
              }
              const matchedOn = (existing: (typeof claimed)[number]): MatchedOn | null =>
                existing.placeId && existing.placeId === item.placeId
                  ? "place"
                  : existing.e164 && existing.e164 === item.e164
                    ? "phone"
                    : existing.domain && existing.domain === item.domain
                      ? "website"
                      : null;
              const otherOperation = claimed.find(
                (existing) => existing.operation !== item.operation && matchedOn(existing),
              );
              const duplicate = claimed.find(
                (existing) => existing.businessLineId === line && matchedOn(existing),
              );
              const existing = otherOperation ?? duplicate;
              if (!existing) return true;
              const event = record.find(
                (x) =>
                  x.decision === "created" && x.placeId === item.placeId && x.e164 === item.e164,
              );
              if (event) {
                event.decision = otherOperation ? "worked_by_another_operation" : "duplicate";
                event.matchedOn = matchedOn(existing);
                event.prospectId = existing.id;
              }
              counts.created--;
              if (otherOperation) counts.workedByAnotherOperation++;
              else counts.duplicates++;
              return false;
            });
            if (safe.length) await tx.prospect.createMany({ data: safe, skipDuplicates: true });
          }
          if (record.length) await tx.sourcingRunPlace.createMany({ data: record });
          return settle(tx, counts);
        },
        { timeout: 20_000 },
      );
    },

    /** One run with every place it returned and what the import did, for the review page. */
    // ---------- Company search v2 (blueprint 17 Dec 2026) ----------
    async recordReview(auth: AuthContext, id: string, body: unknown, meta: AuditMeta) {
      const { minutes } = z.object({ minutes: z.number().int().min(0).max(6000) }).parse(body);
      const { batch } = await v2BatchOf(auth, id);
      await prisma.$transaction(async (tx) => {
        await tx.sourcingBatch.update({
          where: { id: batch.id },
          data: { summary: { reviewMinutes: minutes } },
        });
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.review_time",
          entity: "sourcing_batch",
          entityId: batch.id,
          after: { minutes },
        });
      });
    },
    async directoryImport(auth: AuthContext, input: unknown, meta: AuditMeta) {
      return directory(prisma, auth.user.id, input, (d) => v2Context(auth, d), meta);
    },
    async networkCheck(auth: AuthContext, id: string, input: unknown) {
      const { batch } = await v2BatchOf(auth, id);
      if (!deps.network || !(await rights(prisma))?.network)
        heldBack("Mobile verification is disabled.");
      const real = await realUsage(),
        s = await settings.sourcing();
      return checkPhone(
        prisma,
        deps.network,
        input,
        batch.id,
        auth.user.id,
        real,
        s.monthlyBudgetUsd,
        async (tx) => (await spend(tx, new Date(), real)).spentMicro,
      );
    },
    async companyPreview(auth: AuthContext, input: unknown) {
      return v2Preview(auth, input);
    },

    /** One scoped read model for Settings: source status, rollout, spend and holds. */
    async capabilities(auth: AuthContext, now = new Date()) {
      const p = await policy(prisma);
      const rollout = await rolloutOf(prisma);
      const s = await settings.sourcing();
      const a = await rights(prisma);
      const real = await realUsage();
      const sp = await spend(prisma, now, real);
      const monthly = Math.round(s.monthlyBudgetUsd * MICRO);
      const apify = Boolean(deps.apify);
      const stale = !(
        Date.parse(p.rateDate) <= +now && +now - Date.parse(p.rateDate) < 31 * DAY_MS
      );
      const state = (approved: boolean) =>
        !apify
          ? "not_connected"
          : !approved
            ? "needs_approval"
            : stale
              ? "rates_out_of_date"
              : "ready";
      const crafter = !apify
        ? "not_connected"
        : (await strict.providerAllowed("crafter"))
          ? stale
            ? "rates_out_of_date"
            : "ready"
          : "plan_unavailable";
      return {
        sources: {
          maps: !apify ? "not_connected" : !a?.maps ? "needs_approval" : "ready",
          crafter:
            crafter === "ready"
              ? state(p.crafter.approved && hasSourceRights(a, "crafter"))
              : crafter,
          b2bsearch: state(p.b2bsearch.approved && hasSourceRights(a, "b2bsearch")),
          companyDirectory:
            a?.directory && a.structured
              ? fresh(a.rateDate, now)
                ? "ready"
                : "rates_out_of_date"
              : "unavailable",
        },
        networkCheck: Boolean(deps.network && a?.network),
        addToProspects: !!a && !!rollout.manualAssignment,
        rollout,
        sourceApproval:
          auth.user.roleName === "Admin" && can(auth.permissions, "sourcing.settings")
            ? {
                ...(a
                  ? sourceApprovalSchema.parse(a)
                  : {
                      approval: "",
                      rateDate: "",
                      retentionDays: p.retentionDays,
                      maps: false,
                      discoverySources: [],
                    }),
                allowCalls: p.enabled && p.outreach,
              }
            : null,
        sourceRates:
          auth.user.roleName === "Admin" && can(auth.permissions, "sourcing.settings")
            ? { crafter: p.crafter, b2bsearch: p.b2bsearch }
            : null,
        spending: {
          monthlyBudgetUsd: s.monthlyBudgetUsd,
          runCapUsd: s.runCapUsd,
          spentThisMonthMicroUsd: sp.spentMicro,
          providerLimitUsd: real?.maxUsd ?? null,
          providerUsedUsd: real?.usedUsd ?? null,
          pendingMicroUsd: sp.heldMicro,
          availableMicroUsd: !real
            ? null
            : Math.max(
                0,
                Math.min(
                  monthly - sp.ledgerMicro,
                  Math.floor(real.maxUsd * MICRO) - Math.round(real.usedUsd * MICRO) - sp.heldMicro,
                ),
              ),
        },
        canManage: Boolean(auth.permissions["sourcing.settings"]),
      };
    },

    async enrichmentPreview(
      auth: AuthContext,
      id: string,
      input: z.infer<typeof enrichmentInputSchema>,
      now = new Date(),
    ) {
      return v2EnrichPreview(auth, id, input, now);
    },

    async startCompanyEnrichment(
      auth: AuthContext,
      id: string,
      input: z.infer<typeof enrichmentStartSchema>,
      meta: AuditMeta,
      now = new Date(),
    ) {
      return v2EnrichStart(auth, id, input, meta, now);
    },

    async setCompanyRollout(input: unknown, meta: AuditMeta) {
      const value = companyV2RolloutSchema.parse(input);
      await prisma.setting.upsert({
        where: { key: ROLLOUT_KEY },
        create: { key: ROLLOUT_KEY, value },
        update: { value },
      });
      await writeAudit(prisma, {
        ...meta,
        action: "sourcing.v2_rollout",
        entity: "setting",
        entityId: ROLLOUT_KEY,
        after: value,
      });
      return value;
    },

    async setSourceApproval(input: unknown, meta: AuditMeta) {
      const { rates, allowCalls, ...approval } = sourceApprovalSchema
        .extend({
          rates: z
            .object({
              crafter: policySchema.shape.crafter,
              b2bsearch: policySchema.shape.b2bsearch,
            })
            .optional(),
          allowCalls: z.boolean().optional(),
        })
        .parse(input);
      if (!fresh(approval.rateDate, new Date()))
        heldBack("Enter a prices-checked date within the last 30 days.");
      return prisma.$transaction(async (tx) => {
        await v2Lock(tx);
        const before = await rights(tx);
        const value = rightsSchema.parse({
          ...before,
          ...approval,
          structured: before?.structured || !!approval.discoverySources?.length,
        });
        await tx.setting.upsert({
          where: { key: "sourcing.v2.rights" },
          create: { key: "sourcing.v2.rights", value },
          update: { value },
        });
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.v2_source_approval",
          entity: "setting",
          entityId: "sourcing.v2.rights",
          before,
          after: value,
        });
        if (approval.discoverySources !== undefined || rates || allowCalls !== undefined) {
          const existing = await policy(tx);
          const next = policySchema.parse({
            ...existing,
            rateDate: approval.rateDate,
            ...(allowCalls !== undefined
              ? {
                  enabled: existing.enabled || allowCalls,
                  outreach: allowCalls,
                  approval: existing.approval || approval.approval,
                }
              : {}),
            crafter: {
              ...(rates?.crafter ?? existing.crafter),
              approved:
                value.discoverySources.includes("crafter") ||
                (!before?.discoverySources.includes("crafter") && existing.crafter.approved),
            },
            b2bsearch: {
              ...(rates?.b2bsearch ?? existing.b2bsearch),
              approved:
                value.discoverySources.includes("b2bsearch") ||
                (!before?.discoverySources.includes("b2bsearch") && existing.b2bsearch.approved),
            },
          });
          await tx.setting.upsert({
            where: { key: B2B_POLICY_KEY },
            create: { key: B2B_POLICY_KEY, value: next },
            update: { value: next },
          });
          await writeAudit(tx, {
            ...meta,
            action: "sourcing.source_rates",
            entity: "setting",
            entityId: B2B_POLICY_KEY,
            before: existing,
            after: next,
          });
        }
        return { sourceApproval: sourceApprovalSchema.parse(value) };
      });
    },

    async createCompanySearch(
      auth: AuthContext,
      input: z.infer<typeof companySearchStartSchema>,
      meta: AuditMeta,
    ) {
      return v2Create(auth, input, meta);
    },

    async companyRun(
      auth: AuthContext,
      id: string,
      query: z.infer<typeof companyRunQuerySchema> = { cursor: 0, limit: 50 },
    ) {
      const { batch, version } = await v2BatchOf(auth, id);
      const snapshot = version.snapshot as unknown as {
        kind?: string;
        draft: CompanySearchDraft;
        lineId: string;
        teamId?: string | null;
        websiteRule: "any" | "with" | "without";
        effectiveWebsite: string;
        effectiveLimit: number;
        requestedLimit: number;
      };
      if (snapshot.kind !== "company_v2") throw notFound("Search");
      const search = await prisma.savedSearch.findUniqueOrThrow({
        where: { id: version.searchId },
        select: { id: true, name: true, businessLineId: true, website: true },
      });
      const line = await prisma.businessLine.findUnique({
        where: { id: snapshot.lineId },
        select: { id: true, name: true, websiteRule: true },
      });
      const runs = await prisma.sourcingRun.findMany({
        where: { batchId: batch.id },
        orderBy: { ordinal: "asc" },
      });
      const filteredRunIds = new Set(
        snapshot.draft.policyVersion === 3 && snapshot.effectiveWebsite === "without"
          ? runs.filter((run) => run.provider === "maps").map((run) => run.id)
          : [],
      );
      const shaped = await shapeRows(prisma, batch.id, snapshot.lineId, {
        internal:
          snapshot.draft.policyVersion === 3 && !!(await rolloutOf(prisma)).manualAssignment,
        cursor: query.cursor,
        limit: query.limit,
        filteredRunIds,
      });
      if (shaped.rows.length)
        logger.info({ batchId: batch.id, visible: new Date() }, "Discovery rows served");
      const counts = await countResults(
        prisma,
        batch.id,
        batch.rootRunId,
        runs.reduce((a, r) => a + r.excluded, 0),
        shaped.all,
      );
      const active = runs.some((r) =>
        ["starting", "running", "importing", "uncertain"].includes(r.status),
      );
      return {
        batch: {
          id: batch.id,
          state: active ? "running" : batch.state,
          unified: snapshot.draft.policyVersion === 3,
          manualEnabled: !!(await rolloutOf(prisma)).manualAssignment && !!(await rights(prisma)),
          searchId: search.id,
          rootRunId: batch.rootRunId,
          line,
          teamId: snapshot.teamId ?? snapshot.draft.teamId ?? null,
          effectiveLimit: snapshot.effectiveLimit,
          requestedLimit: snapshot.requestedLimit,
          createdAt: batch.createdAt,
        },
        search,
        request: snapshot.draft,
        runs: runs.map(runView),
        counts,
        quality: await quality(
          prisma,
          runs,
          shaped.all,
          counts,
          (batch.summary as { reviewMinutes?: number } | null)?.reviewMinutes ?? 0,
        ),
        rows: shaped.rows,
        total: shaped.total,
        cursor: query.cursor,
        nextCursor:
          query.cursor + shaped.rows.length < shaped.total
            ? query.cursor + shaped.rows.length
            : null,
      };
    },

    async releaseCompanies(
      auth: AuthContext,
      id: string,
      input: z.infer<typeof companyReleaseSchema>,
      meta: AuditMeta,
      now = new Date(),
    ) {
      const { batch, version } = await v2BatchOf(auth, id);
      const snapshot = version.snapshot as unknown as {
        kind?: string;
        draft: CompanySearchDraft;
        lineId: string;
        teamId?: string | null;
        websiteRule: "any" | "with" | "without";
        effectiveWebsite?: string;
      };
      if (snapshot.kind !== "company_v2") throw notFound("Search");
      const rollout = await rolloutOf(prisma);
      // The team resolved at start decides who can receive released prospects, even when the
      // caller did not name a team in the draft.
      const releaseTeamId = snapshot.teamId ?? snapshot.draft.teamId ?? null;
      const p = await policy(prisma);
      const direct = snapshot.draft.policyVersion === 3;
      const scope = manageScope(auth);
      if (direct && scope !== "all" && (!releaseTeamId || !scope?.teamIds.includes(releaseTeamId)))
        heldBack("This search is not assigned to your team.");
      const assignment = input.assignment;
      if (assignment && (!direct || (assignment.teamId ?? null) !== releaseTeamId))
        heldBack("Check the receiving team and refresh the search.");
      const config = await settings.sourcing();
      const day = assignment
        ? assignmentDay(now, await settings.hours(), assignment.workDay)
        : null;
      if (assignment && !day) heldBack("Choose today or an upcoming working day.");
      const disabled = direct
        ? !rollout.manualAssignment ||
          (!meta.actorId && snapshot.draft.source !== "maps" && !p.enabled)
        : !p.enabled || !rollout.release || !p.release;
      type Outcome = {
        resultId: string;
        status: "added" | "existing" | "blocked" | "stale";
        reason: string | null;
        prospectId: string | null;
        assigned?: boolean;
      };
      if (disabled)
        return {
          released: 0,
          outcomes: input.items.map((i): Outcome => ({
            resultId: i.resultId,
            status: "blocked",
            reason: "Results saved. Adding to Prospects is disabled for this workspace.",
            prospectId: null,
          })),
        };
      const rootRunId = batch.rootRunId;
      if (!rootRunId) throw new AppError("conflict", "This search has no discovery run.");
      const outcomes = await prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
          const hash = digest(stableStringify({ input, id, user: auth.user.id }));
          if (assignment) {
            const receipt = await tx.assignmentReceipt.findUnique({
              where: { key: assignment.key },
            });
            if (receipt) {
              if (receipt.hash !== hash) heldBack("Assignment request changed.");
              return receipt.outcomes as unknown as Outcome[];
            }
          }
          const out: Outcome[] = [];
          let released = 0;
          const assignedThisRequest = new Map<string, number>();
          await v2Lock(tx);
          const line = await tx.businessLine.findUniqueOrThrow({ where: { id: snapshot.lineId } });
          const search = await tx.savedSearch.findUniqueOrThrow({
            where: { id: version.searchId },
          });
          const current = await policy(tx);
          const root = await tx.sourcingRun.findUniqueOrThrow({ where: { id: rootRunId } });
          const filteredRunIds = new Set(
            direct && snapshot.effectiveWebsite === "without"
              ? (
                  await tx.sourcingRun.findMany({
                    where: { batchId: batch.id, provider: "maps" },
                    select: { id: true },
                  })
                ).map((run) => run.id)
              : [],
          );
          if (
            ["checking", "archived"].includes(
              (await tx.sourcingBatch.findUniqueOrThrow({ where: { id: batch.id } })).state,
            ) ||
            (!meta.actorId &&
              direct &&
              (!(await rolloutOf(tx)).autoAssign || !snapshot.draft.autoAssign)) ||
            ((!direct || (!meta.actorId && root.provider !== "maps")) && !current.enabled) ||
            (direct
              ? !(await rolloutOf(tx)).manualAssignment
              : !current.release || !(await rolloutOf(tx)).release) ||
            !line.active ||
            line.websiteRule !== snapshot.websiteRule ||
            search.paused ||
            search.businessLineId !== line.id ||
            search.strictTeamId !== releaseTeamId ||
            (releaseTeamId && !(await tx.team.findUnique({ where: { id: releaseTeamId } }))) ||
            root.status !== "succeeded" ||
            root.chargedMicroUsd === null ||
            (await tx.sourcingRun.count({
              where: {
                batchId: batch.id,
                stage: "discovery",
                OR: [{ status: { not: "succeeded" } }, { chargedMicroUsd: null }],
              },
            }))
          )
            heldBack("Review current team, line, permissions and settlement.");
          let remaining =
            snapshot.draft.companyLimit -
            (await tx.prospect.count({ where: { runId: rootRunId } }));
          for (const item of input.items) {
            const result = await tx.sourcingCompanyResult.findUnique({
              where: { id: item.resultId },
              include: { phones: true, people: true },
            });
            if (!result || result.batchId !== batch.id) {
              out.push({
                resultId: item.resultId,
                status: "stale",
                reason: "This company is not part of this search.",
                prospectId: null,
              });
              continue;
            }
            if (result.revision !== item.revision || result.expiresAt <= now) {
              out.push({
                resultId: item.resultId,
                status: "stale",
                reason: "This company changed or expired. Reload the results.",
                prospectId: null,
              });
              continue;
            }
            const filteredWebsite = filteredNoWebsite(result, filteredRunIds);
            if (result.matchState !== "match" && !filteredWebsite) {
              out.push({
                resultId: item.resultId,
                status: "blocked",
                reason: "This company needs confirmation before it can be added.",
                prospectId: null,
              });
              continue;
            }
            if (
              snapshot.websiteRule === "without" &&
              result.websiteEvidence === "own_site_listed"
            ) {
              out.push({
                resultId: item.resultId,
                status: "blocked",
                reason: "This business line requires companies without a website.",
                prospectId: null,
              });
              continue;
            }
            const phone = item.phoneId
              ? result.phones.find((x) => x.id === item.phoneId)
              : result.phones.length === 1
                ? result.phones[0]
                : undefined;
            const placeId = result.listingIds[0] ?? null;
            const conflict = await conflictOf(tx, result);
            if (conflict) {
              out.push({
                resultId: item.resultId,
                status: conflict === "Suppressed" ? "blocked" : "existing",
                reason: conflict,
                prospectId: null,
              });
              continue;
            }
            if (
              remaining <= 0 ||
              !phone?.e164 ||
              !(direct ? internallyAssignable : permitted)(phone, result.namedRequired, now) ||
              !(await allowedSource(tx, result, phone, direct)) ||
              (phone.source === "B2BSearch" && !current.b2bsearch.approved) ||
              (await sharedNumber(tx, result, phone.e164, now)) ||
              result.sourceRefs === null ||
              (line.websiteRule === "without" &&
                !filteredWebsite &&
                !["no_own_site_listed", "confirmed_absent"].includes(result.websiteEvidence)) ||
              (line.websiteRule === "with" && result.websiteEvidence !== "own_site_listed")
            ) {
              out.push({
                resultId: item.resultId,
                status: "blocked",
                reason:
                  remaining <= 0
                    ? "Qualified target reached"
                    : "No permitted phone selected or evidence incomplete.",
                prospectId: null,
              });
              continue;
            }
            const person = phone.personId
              ? result.people.find((x) => x.id === phone.personId)
              : undefined;
            const last = await tx.sourcingCandidate.findFirst({
              where: { runId: rootRunId },
              orderBy: { row: "desc" },
              select: { row: true },
            });
            const row = (last?.row ?? -1) + 1;
            const candidate = await tx.sourcingCandidate.create({
              data: {
                runId: rootRunId,
                resultId: result.id,
                phoneId: phone.id,
                row,
                employer: result.legalKey ?? result.domain,
                mobile: phone.e164,
                facts: {
                  company: result.displayName,
                  person: person?.name ?? "",
                  title: person?.role ?? "",
                  domain: result.domain ?? "",
                  website: result.website ?? "",
                  industry: "",
                  size: "",
                  city: result.businessCity ?? (result.locations as string[])[0] ?? "",
                  state: result.stateCode ?? "",
                  country: result.businessCountry ?? "",
                  locality: "",
                  sizeScope: "employer",
                  sizeEvidence: "unknown",
                  observedAt: null,
                  mobile: phone.e164,
                  shared: false,
                  conflict: false,
                  closed: false,
                  placeId: placeId ?? "",
                  v2: true,
                  phoneType: phone.phoneType,
                  attribution: phone.attribution,
                  source: phone.source,
                },
                decision: "PASS",
                reasons: [direct ? "INTERNAL_ASSIGNMENT" : "V2_RELEASE"],
                state: "released",
                expiresAt: result.expiresAt,
              },
            });
            const prospect = await tx.prospect.create({
              data: {
                candidateId: candidate.id,
                strictTeamId: releaseTeamId,
                businessLineId: snapshot.lineId,
                searchId: version.searchId,
                runId: rootRunId,
                placeId,
                name: result.displayName,
                categories: [],
                phoneRaw: phone.raw,
                e164: phone.e164,
                phoneType: phone.phoneType,
                sizeLow: result.sizeLow,
                sizeHigh: result.sizeHigh,
                website: result.website,
                domain: result.domain,
                businessCity: result.businessCity,
                stateCode: result.stateCode,
                businessCountry: result.businessCountry,
                locationEvidence: result.locationEvidence ?? undefined,
                area: (result.locations as string[])[0] ?? "",
                contactName: person?.name ?? null,
                jobTitle: person?.role ?? null,
                status: "pool",
                verified: false,
                expiresAt: result.expiresAt,
              },
            });
            let assigned = false;
            if (assignment && day) {
              const target = (await eligible(tx, prospect, config, now, false, day, true))
                .filter((a) => a.room > 0 && (!assignment.agentId || a.id === assignment.agentId))
                .sort(
                  (a, b) =>
                    (assignedThisRequest.get(a.id) ?? 0) - (assignedThisRequest.get(b.id) ?? 0),
                )[0];
              if (target) {
                await assignTo(tx, [prospect.id], target.id, "manual", auth.user.id, now, day);
                assignedThisRequest.set(target.id, (assignedThisRequest.get(target.id) ?? 0) + 1);
                assigned = true;
              }
            }
            remaining--;
            const claims = [
              `phone:${phone.e164}`,
              `company:${result.domain ?? norm(result.displayName + " " + ((result.locations as string[])[0] ?? ""))}`,
              ...(person?.name ? [`person:${norm(person.name + " " + result.displayName)}`] : []),
            ];
            await tx.identityClaim.createMany({
              data: claims.map((identity) => ({
                identity,
                lineId: snapshot.lineId,
                prospectId: prospect.id,
              })),
              skipDuplicates: true,
            });
            await tx.sourcingCompanyResult.update({
              where: { id: result.id },
              data: { existingProspectIds: { push: prospect.id } },
            });
            released += 1;
            out.push({
              resultId: item.resultId,
              status: "added",
              reason:
                assignment && !assigned
                  ? "Saved to Unassigned. No eligible agent had capacity."
                  : null,
              prospectId: prospect.id,
              assigned,
            });
          }
          await writeAudit(tx, {
            ...meta,
            action: direct ? "sourcing.company_assign" : "sourcing.company_release",
            entity: "sourcing_batch",
            entityId: batch.id,
            after: { released, outcomes: out },
          });
          if (assignment)
            await tx.assignmentReceipt.create({
              data: { key: assignment.key, hash, outcomes: out },
            });
          return out;
        },
        { timeout: 30000 },
      );
      return { released: outcomes.filter((o) => o.status === "added").length, outcomes };
    },

    async correctCompanyEvidence(
      auth: AuthContext,
      id: string,
      companyId: string,
      input: z.infer<typeof evidenceCorrectionSchema>,
      meta: AuditMeta,
    ) {
      const { batch, version } = await v2BatchOf(auth, id);
      const snapshot = version.snapshot as unknown as {
        kind?: string;
        websiteRule: "any" | "with" | "without";
        effectiveWebsite?: string;
      };
      if (snapshot.kind !== "company_v2") throw notFound("Search");
      return prisma.$transaction(async (tx) => {
        await v2Lock(tx);
        const result = await tx.sourcingCompanyResult.findUnique({
          where: { id: companyId },
          include: { phones: true },
        });
        if (!result || result.batchId !== batch.id || result.expiresAt <= new Date())
          throw notFound("Company");
        if (result.revision !== input.revision)
          throw new AppError("conflict", "This company changed. Reload the results.");
        await tx.sourcingEvidenceCorrection.create({
          data: {
            resultId: result.id,
            target: input.target,
            targetId: input.targetId ?? null,
            evidence: input.evidence,
            note: input.note ?? null,
            effective: input.effective,
            reviewer: auth.user.id,
          },
        });
        if (input.target === "website") {
          const allowed = ["own_site_listed", "no_own_site_listed", "confirmed_absent", "unknown"];
          if (!allowed.includes(input.effective))
            throw new AppError("validation_failed", "Choose a valid website evidence value.");
          const effective =
            snapshot.effectiveWebsite ??
            (snapshot.websiteRule === "without"
              ? "without"
              : snapshot.websiteRule === "with"
                ? "listed"
                : "any");
          const conflict =
            (effective === "without" &&
              (input.effective === "own_site_listed" ||
                input.effective === "unknown" ||
                !!result.domain)) ||
            (effective === "listed" && input.effective !== "own_site_listed");
          const updated = await tx.sourcingCompanyResult.update({
            where: { id: result.id },
            data: {
              websiteEvidence: input.effective,
              matchState:
                conflict ||
                result.reasons.some((x) => x !== "website" && !x.startsWith("Website evidence"))
                  ? "review"
                  : "match",
              reasons: [
                ...result.reasons.filter(
                  (x) => x !== "website" && !x.startsWith("Website evidence"),
                ),
                ...(conflict ? ["Website evidence conflicts with the search"] : []),
              ],
              expiresAt: conflict
                ? new Date(Math.min(+result.expiresAt, Date.now() + 7 * DAY_MS))
                : result.expiresAt,
              revision: { increment: 1 },
            },
          });
          await writeAudit(tx, {
            ...meta,
            action: "sourcing.company_evidence",
            entity: "sourcing_company_result",
            entityId: result.id,
            after: { target: input.target, effective: input.effective },
          });
          return {
            company: { id: updated.id, revision: updated.revision, state: updated.matchState },
          };
        }
        const allowed = ["suppressed", "confirmed", "conflict"];
        if (!allowed.includes(input.effective))
          throw new AppError("validation_failed", "Choose a valid phone evidence value.");
        const phone = result.phones.find((p) => p.id === input.targetId);
        if (!phone || phone.expiresAt <= new Date()) throw notFound("Phone");
        if (
          input.effective === "confirmed" &&
          (phone.verification === "conflict" || (await conflictOf(tx, result)))
        )
          heldBack("Conflicting or suppressed phone.");
        await tx.sourcingPhone.update({
          where: { id: phone.id },
          data: {
            associationAt: input.effective === "confirmed" ? new Date() : null,
            suppressed: input.effective === "suppressed" ? true : phone.suppressed,
            verification:
              input.effective === "suppressed"
                ? phone.verification
                : input.effective === "confirmed"
                  ? "confirmed"
                  : "conflict",
          },
        });
        const updated = await tx.sourcingCompanyResult.update({
          where: { id: result.id },
          data: { revision: { increment: 1 } },
        });
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.company_evidence",
          entity: "sourcing_phone",
          entityId: phone.id,
          after: { target: input.target, effective: input.effective },
        });
        return {
          company: { id: updated.id, revision: updated.revision, state: updated.matchState },
        };
      });
    },

    async runDetail(auth: AuthContext, runId: string) {
      const v2 = await prisma.sourcingRun.findUnique({
        where: { id: runId },
        select: { kind: true, batchId: true },
      });
      if (
        v2?.kind === "company_v2" ||
        (!v2 && (await prisma.sourcingBatch.findUnique({ where: { id: runId } })))
      )
        return this.companyRun(auth, runId);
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
        provider: run.provider,
        batchId: run.batchId,
        requested: run.requested,
        candidates: run.versionId
          ? await prisma.sourcingCandidate.findMany({ where: { runId }, orderBy: { row: "asc" } })
          : [],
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
      if (run.versionId) heldBack("Review strict candidates individually.");
      if (run.review !== "pending")
        throw new AppError("conflict", "This run has been reviewed already.");
      if (!["succeeded", "aborted", "failed", "timed_out"].includes(run.status))
        throw new AppError("conflict", "Wait for the run to finish before reviewing it.");
      const now = new Date();
      const s = await settings.sourcing();
      let assignee: (ProfileRow & { name: string }) | null = null;
      if (input.action === "assign") {
        const m = manageScope(auth);
        const owner = await prisma.user.findFirst({
          where: {
            id: input.ownerId,
            status: "active",
            ...prospectAgentFilter,
            ...(m === "all" || !m ? {} : { teamId: { in: m.teamIds } }),
          },
          select: { name: true, ...profileSelect },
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
            const agent = await tx.user.findUniqueOrThrow({
              where: { id: input.ownerId },
              include: { roleRef: true },
            });
            const workDay = assignmentDay(now, await settings.hours());
            const room = workDay ? (await workloadFor(tx, agent, s, workDay, istDay(now))).room : 0;
            const callable = waiting
              .filter(
                (p) => p.e164 && matchesWebsiteRule(p.domain, rules.get(p.businessLineId) ?? "any"),
              )
              .slice(0, room)
              .map((p) => p.id);
            await assignTo(
              tx,
              callable,
              input.ownerId,
              "manual",
              auth.user.id,
              now,
              workDay ?? undefined,
            );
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
      if (input.action === "release" && result.prospects) {
        const scope = manageScope(auth);
        if (scope === "all") await this.distribute(now);
        else for (const teamId of scope?.teamIds ?? []) await this.distribute(now, { teamId });
      }

      return {
        prospects: result.prospects,
        ...(assignee
          ? {
              assigned: result.assigned,
              pooled: result.prospects - result.assigned,
              owner: { name: assignee.name, limit: limitFor(assignee, s) },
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
          if (
            remote.id !== r.providerRunId ||
            (r.datasetId && remote.datasetId && remote.datasetId !== r.datasetId) ||
            (remote.usageTotalUsd !== null &&
              (!Number.isFinite(remote.usageTotalUsd) || remote.usageTotalUsd < 0))
          )
            continue;
          const charged =
            remote.usageTotalUsd === null
              ? r.ledgerMicroUsd
              : Math.round(remote.usageTotalUsd * MICRO);
          await prisma.$transaction(async (tx) => {
            if (remote.usageTotalUsd === null) return;
            const changed = await tx.sourcingRun.updateMany({
              where: { id: r.id, chargeCheckedAt: null },
              data: { chargedMicroUsd: charged, ledgerMicroUsd: charged, chargeCheckedAt: now },
            });
            if (changed.count)
              await ledger(
                tx,
                charged - r.ledgerMicroUsd,
                r.versionId ? r.createdAt : (r.finishedAt ?? now),
              );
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
    /** Fills in districts on existing prospects from their pincode, once per district table. */
    async backfillDistricts() {
      return backfillDistricts(prisma);
    },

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
    async checkNextMobile() {
      const network = deps.network;
      if (!network) return;
      const batch = await prisma.sourcingBatch.findFirst({
        where: { state: "checking" },
        orderBy: { updatedAt: "asc" },
      });
      if (!batch) return;
      const finish = async (state: string) => {
        await prisma.sourcingBatch.updateMany({
          where: { id: batch.id, state: "checking" },
          data: { state },
        });
      };
      try {
        const terms = batch.quote as { verification?: { limit: number } };
        const limit = terms.verification?.limit;
        if (
          !limit ||
          !(await prisma.savedSearch.count({
            where: { versionId: batch.versionId, paused: false },
          })) ||
          !batch.createdById ||
          !(await prisma.user.count({
            where: {
              id: batch.createdById,
              status: "active",
              roleRef: { permissions: { some: { permission: "sourcing.manage" } } },
            },
          }))
        ) {
          await finish("partial");
          return;
        }
        const runs = await prisma.sourcingRun.findMany({
          where: { batchId: batch.id },
          select: { status: true, stage: true, chargedMicroUsd: true },
        });
        if (runs.some((r) => r.status !== "succeeded" || r.chargedMicroUsd === null)) {
          await finish("partial");
          return;
        }
        if (runs.filter((r) => r.stage === "verification").length >= limit) {
          await finish("completed");
          return;
        }
        const phones = await prisma.sourcingPhone.findMany({
          where: {
            attempts: 0,
            phoneType: "mobile",
            suppressed: false,
            expiresAt: { gt: new Date() },
            result: { batchId: batch.id, matchState: "match", expiresAt: { gt: new Date() } },
          },
          include: { result: { select: { revision: true } } },
          orderBy: { id: "asc" },
          take: 100,
        });
        const real = await realUsage();
        const monthly = (await settings.sourcing()).monthlyBudgetUsd;
        for (const phone of phones) {
          if (!phone.e164 || !network.supports(phone.e164)) continue;
          const request = { phoneId: phone.id, revision: phone.result.revision };
          const spent = async (tx: Tx) => (await spend(tx, new Date(), real)).spentMicro;
          const preview = await checkPhone(
            prisma,
            network,
            request,
            batch.id,
            batch.createdById,
            real,
            monthly,
            spent,
            true,
          ).catch(() => null);
          if (!preview) continue;
          await checkPhone(
            prisma,
            network,
            { ...request, quoteFingerprint: preview.quoteFingerprint },
            batch.id,
            batch.createdById,
            real,
            monthly,
            spent,
            true,
          );
          return;
        }
        await finish("completed");
      } catch {
        await finish("partial");
      }
    },
    async pollRuns(now = new Date()) {
      // Planner runs stuck for ten minutes are terminal. The budget hold and cell are released in
      // one transaction; repeated recovery after a restart is harmless because only active rows
      // match (OUTREACH-BLUEPRINT §3.7).
      const abandoned = await prisma.sourcingRun.findMany({
        where: {
          planCellId: { not: null },
          status: { in: ["starting", "importing"] },
          updatedAt: { lt: new Date(now.getTime() - 10 * 60 * 1000) },
        },
        select: {
          id: true,
          operation: true,
          status: true,
          ledgerMicroUsd: true,
          planCellId: true,
          createdAt: true,
        },
      });
      for (const run of abandoned) {
        const failed = await prisma.$transaction(async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
          const changed = await tx.sourcingRun.updateMany({
            where: {
              id: run.id,
              status: { in: ["starting", "importing"] },
              updatedAt: { lt: new Date(now.getTime() - 10 * 60 * 1000) },
            },
            data: {
              status: "failed",
              error: `Run stuck in ${run.status} for 10 minutes.`,
              ledgerMicroUsd: 0,
              finishedAt: now,
            },
          });
          if (!changed.count) return false;
          await ledger(tx, -run.ledgerMicroUsd, run.createdAt, run.operation);
          if (run.planCellId)
            await tx.sourcingPlanCell.update({
              where: { id: run.planCellId },
              data: { status: "failed", reason: `Run stuck in ${run.status} for 10 minutes` },
            });
          return true;
        });
        if (!failed) continue;
        for (const admin of await admins(prisma))
          await notifications.notify(prisma, {
            userId: admin.id,
            kind: "sourcing",
            title: "Daily planner run failed",
            body: `A run was stuck in ${run.status} for 10 minutes. Its budget hold was released.`,
            link: "/sourcing/daily-plan/",
          });
      }
      await prisma.sourcingRun.updateMany({
        where: {
          versionId: { not: null },
          status: "importing",
          updatedAt: { lt: new Date(+now - 600000) },
        },
        data: { status: "running" },
      });
      const stuck = await prisma.sourcingRun.findMany({
        where: {
          status: "running",
          providerRunId: { not: null },
          updatedAt: { lt: new Date(now.getTime() - POLL_AFTER_MS) },
        },
        take: 5,
        orderBy: { updatedAt: "asc" },
        select: { id: true, updatedAt: true, createdAt: true, providerRunId: true },
      });
      for (const r of stuck) {
        try {
          const age = +now - +r.createdAt;
          if (age > 120000 && +now - +r.updatedAt < 30000) continue;
          const claim = await prisma.sourcingRun.updateMany({
            where: { id: r.id, status: "running", updatedAt: r.updatedAt },
            data: { updatedAt: now },
          });
          if (claim.count) await this.syncRun(r.providerRunId ?? "", now);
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
    async distribute(
      now = new Date(),
      opts: { force?: boolean; strictOnly?: boolean; teamId?: string; scheduled?: boolean } = {},
    ) {
      const hours = await settings.hours();
      const s = await settings.sourcing();
      if (!opts.force && (!isWorkingDay(hours, now) || istTime(now) < s.distributionTime))
        return { assigned: 0 };
      const day = assignmentDay(now, hours);
      if (!day) return { assigned: 0 };
      const b2b = await policy(prisma);
      let strictAssigned = 0;
      if (b2b.enabled) {
        strictAssigned = await prisma.$transaction(
          async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
            const scheduledRoster = opts.scheduled
              ? new Set(
                  (
                    await tx.user.findMany({
                      where: {
                        status: "active",
                        ...(opts.teamId ? { teamId: opts.teamId } : {}),
                        team: { active: true },
                        ...prospectAgentFilter,
                      },
                      select: { id: true, ...profileSelect },
                    })
                  ).flatMap((user) => {
                    const profile = effectiveProfile(user, s.defaultLineId);
                    return istMinutes(now) >= parseClock(profile.shiftStart) &&
                      istMinutes(now) < parseClock(profile.shiftEnd)
                      ? [user.id]
                      : [];
                  }),
                )
              : null;
            const eligibleSlots = async (prospect: StoredProspect) =>
              (await eligible(tx, prospect, s, now, false, day, false, opts.teamId)).filter(
                ({ id }) => !scheduledRoster || scheduledRoster.has(id),
              );
            const rows = await tx.prospect.findMany({
              where: {
                ...freshPoolWhere,
                candidateId: { not: null },
                expiresAt: { gt: now },
                ...(opts.strictOnly ? { search: { kind: "strict_v1" } } : {}),
              },
              orderBy: [{ recycled: "desc" }, { createdAt: "asc" }],
            });
            let n = 0;
            const scarcity = new Map<string, number>();
            for (const p of rows) scarcity.set(p.id, (await eligibleSlots(p)).length);
            for (const p of rows.sort(
              (a, b) => (scarcity.get(a.id) ?? 0) - (scarcity.get(b.id) ?? 0),
            )) {
              const target = (await eligibleSlots(p))[0];
              if (target) {
                n += await assignTo(tx, [p.id], target.id, "distribution", null, now, day);
              }
            }
            return n;
          },
          { timeout: 30000 },
        );
      }
      if (opts.strictOnly) return { assigned: strictAssigned };
      const result = await prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
          const agents = await eligibleAgents(tx, s, now, day, opts.teamId, opts.scheduled);
          const room = agents.reduce((sum, agent) => sum + agent.limit, 0);
          if (!room) return 0;
          const pool = await humanPool(tx, agents, now);
          const last = await tx.setting.findUnique({ where: { key: "sourcing.rr.last" } });
          const plan = planDistribution(
            agents,
            pool,
            typeof last?.value === "string" ? last.value : null,
          );
          const byAgent = new Map<string, string[]>();
          for (const [pid, aid] of plan) byAgent.set(aid, [...(byAgent.get(aid) ?? []), pid]);
          const issued = new Set<string>();
          for (const [aid, pids] of byAgent) {
            const assigned = await assignPoolProspects(tx, pids, aid, now, day);
            if (!assigned.length) continue;
            for (const id of assigned) issued.add(id);
            await notifications.notify(tx, {
              userId: aid,
              kind: "sourcing",
              title: `${String(assigned.length)} new prospect${assigned.length === 1 ? "" : "s"} to call`,
              link: "/sourcing/prospects/?view=mine",
            });
          }
          const lastAgent = [...plan].findLast(([id]) => issued.has(id))?.[1];
          if (lastAgent)
            await tx.setting.upsert({
              where: { key: "sourcing.rr.last" },
              create: { key: "sourcing.rr.last", value: lastAgent },
              update: { value: lastAgent },
            });
          return issued.size;
        },
        { timeout: 30_000 },
      );
      return { assigned: result + strictAssigned };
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
          operation: "human",
          status: { in: ["assigned", "follow_up", "retry"] },
          OR: [{ workDay: null }, { workDay: { lte: istDay(now) } }],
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
      let recycled = 0;
      for (const p of stale) {
        await prisma.$transaction(async (tx) => {
          const outcome = await applyTransition(tx, {
            prospectId: p.id,
            action: "recycle",
            actorId: null,
            reason: "inactive",
            occurredAt: now,
            lastActivityAt: now,
          });
          if (outcome.status === "changed") recycled++;
        });
      }
      return { recycled };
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
        select: { teamId: true, ...profileSelect },
      });
      const assigned = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
        const work = await workloadFor(tx, { id: auth.user.id }, s, istDay(now), istDay(now));
        const profile = work.profile ?? effectiveProfile(user, s.defaultLineId);
        if (!profile.automatic)
          throw new AppError("conflict", "Your manager has paused lead sourcing for you.");
        if (!profile.teamActive)
          throw new AppError("conflict", "Your team is inactive, so it receives no new prospects.");
        assertOwnShift(profile, await settings.hours(tx), now);
        const take = work.room;
        if (!take)
          throw new AppError(
            "conflict",
            "Your new-prospect allowance for today is full, or your holding capacity is reached.",
          );
        const agent = (
          await eligibleAgents(
            tx,
            s,
            now,
            istDay(now),
            user.teamId ?? undefined,
            false,
            auth.user.id,
          )
        ).find((candidate) => candidate.id === auth.user.id);
        const team = user.teamId;
        const strictTeam = (await policy(tx)).strictTeams.includes(team ?? "");
        const strictIds: string[] = [];
        if (team && isWorkingDay(await settings.hours(), now)) {
          for (const p of await tx.prospect.findMany({
            where: {
              ...freshPoolWhere,
              candidateId: { not: null },
              strictTeamId: team,
              expiresAt: { gt: now },
            },
            orderBy: { createdAt: "asc" },
          })) {
            const slot = (await eligible(tx, p, s, now)).find((x) => x.id === auth.user.id);
            if (slot && slot.room > strictIds.length) strictIds.push(p.id);
            if (strictIds.length === take) break;
          }
        }
        const left = take - strictIds.length;
        const strictPhones = (
          await tx.prospect.findMany({ where: { id: { in: strictIds } }, select: { e164: true } })
        ).flatMap(({ e164 }) => (e164 ? [e164] : []));
        const candidate = agent && { ...agent, limit: Math.min(agent.limit, left) };
        const ordinary =
          strictTeam || !candidate?.limit
            ? []
            : [
                ...planDistribution(
                  [candidate],
                  await humanPool(tx, [candidate], now, strictPhones),
                ).keys(),
              ];
        const picked = [...strictIds, ...ordinary];
        return assignTo(tx, picked, auth.user.id, "get_more", auth.user.id, now);
      });
      await writeAudit(prisma, {
        ...meta,
        action: "sourcing.get_more",
        entity: "prospect",
        after: { assigned },
      });
      return { assigned };
    },

    async assignmentCapacity(auth: AuthContext, userId: string, requested?: string) {
      const scope = manageScope(auth);
      if (!scope || (scope !== "all" && !scope.teamIds.length)) throw notFound("Agent");
      const assigned = auth.user.businessLineIds ?? [];
      const person = await prisma.user.findFirst({
        where: {
          id: userId,
          status: "active",
          sourcingPaused: false,
          isBreakGlass: false,
          ...prospectAgentFilter,
          ...(scope === "all" ? {} : { teamId: { in: scope.teamIds } }),
          ...(scope !== "all" && assigned.length ? { businessLineIds: { hasSome: assigned } } : {}),
        },
        include: { roleRef: { select: { name: true } } },
      });
      if (!person) throw notFound("Agent");
      const day = await this.assignmentDate(requested);
      const { limit, holdingLimit, open, untouched, room, used } = await workloadFor(
        prisma,
        person,
        await settings.sourcing(),
        day,
      );
      return {
        day,
        limit,
        holdingLimit,
        untouched,
        open,
        room,
        used: used.size,
        hasOverride: person.dailyLimitOverride !== null,
      };
    },

    async checkManagerTransition(
      auth: AuthContext,
      prospectId: string,
      ownerId?: string | null,
      requested?: string,
    ) {
      if (!manageScope(auth)) throw notFound("Prospect");
      const prospect = await prisma.prospect.findFirst({
        where: { AND: [{ id: prospectId }, await scopeWhere(auth)] },
        select: { id: true, businessLineId: true },
      });
      if (!prospect) throw notFound("Prospect");
      if (!ownerId) return undefined;
      const { day } = await this.assignmentCapacity(auth, ownerId, requested);
      const config = await settings.sourcing();
      if (
        !(await peopleLines(prisma, [ownerId], config)).get(ownerId)?.has(prospect.businessLineId)
      )
        heldBack("Choose someone who works this business line.");
      await guard(prisma, prospect.id, ownerId, config, new Date(), false, day, true);
      return day;
    },

    async assignmentDate(requested?: string) {
      const day = assignmentDay(new Date(), await settings.hours(), requested);
      if (!day) throw new AppError("conflict", "Choose today or an upcoming working day.");
      return day;
    },

    /** Managers assign and bulk reassign; a null owner returns the prospects to the pool. */
    async assign(auth: AuthContext, input: z.infer<typeof assignInputSchema>, meta: AuditMeta) {
      const m = manageScope(auth);
      if (!m) throw new AppError("forbidden", "You do not have permission to do this.");
      if (m !== "all" && !m.teamIds.length)
        throw new AppError("forbidden", "Join a team in Settings → Teams to assign prospects.");
      const now = new Date();
      const day = input.ownerId ? assignmentDay(now, await settings.hours(), input.workDay) : null;
      if (input.ownerId && !day) heldBack("Choose today or an upcoming working day.");
      if (input.ownerId) {
        const ok = await prisma.user.count({
          where: {
            id: input.ownerId,
            status: "active",
            sourcingPaused: false,
            isBreakGlass: false,
            ...prospectAgentFilter,
            // A team lead assigns only to people in their own and managed teams.
            ...(m === "all" ? {} : { teamId: { in: m.teamIds } }),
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
        else if (p.status === "review" || p.status === "discarded")
          skipped.push({ id: p.id, reason: p.status });
        else if (input.ownerId && !p.e164) skipped.push({ id: p.id, reason: "no_phone" });
        else if (input.ownerId && p.previousOwnerIds.includes(input.ownerId))
          skipped.push({ id: p.id, reason: "previous_owner" });
        else if (theirLines && !theirLines.has(p.businessLineId))
          skipped.push({ id: p.id, reason: "not_their_line" });
        else return true;
        return false;
      });
      await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
        for (const p of rows) {
          if (p.ownerId === input.ownerId) continue;
          if (input.ownerId)
            await guard(
              tx,
              p.id,
              input.ownerId,
              await settings.sourcing(),
              now,
              false,
              day ?? undefined,
              true,
            );
          try {
            await applyTransition(tx, {
              prospectId: p.id,
              action: input.ownerId ? (p.ownerId ? "transfer" : "assign") : "remove",
              actorId: auth.user.id,
              toOwnerId: input.ownerId ?? null,
              method: "manual",
              workDay: day ?? undefined,
              reason: input.ownerId ? undefined : "returned",
              cancelOpenTasksReason: input.ownerId ? undefined : "returned",
              occurredAt: now,
              preserveStatus: true,
              lastActivityAt: now,
            });
          } catch (error) {
            if (!(error instanceof TransitionError) || error.code !== "capacity") throw error;
            skipped.push({ id: p.id, reason: "capacity" });
            continue;
          }
          // Keep the old owner's unassigned event for historical attribution (§7).
          if (input.ownerId && p.ownerId)
            await tx.prospectEvent.create({
              data: {
                prospectId: p.id,
                userId: p.ownerId,
                actorId: auth.user.id,
                kind: "unassigned",
              },
            });
        }
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.prospects_assigned",
          entity: "prospect",
          after: { ids: rows.map((r) => r.id), ownerId: input.ownerId },
        });
      });
      const updated = rows.length - skipped.filter((item) => item.reason === "capacity").length;
      if (input.ownerId && updated && input.ownerId !== auth.user.id)
        await notifications.notify(prisma, {
          userId: input.ownerId,
          kind: "sourcing",
          title: `${String(updated)} prospect${updated === 1 ? "" : "s"} assigned to you`,
          link: "/sourcing/prospects/?view=mine",
        });
      return {
        updated,
        skipped: input.ids.length - updated,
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
          ...prospectAgentFilter,
          ...(m === "all" ? {} : { teamId: { in: m.teamIds } }),
        },
        orderBy: { name: "asc" },
        select: { id: true, name: true, onDuty: true, ...profileSelect },
      });
      const members = users.filter((u) => linesOf(u, s).includes(lineId));
      const held = await prisma.prospect.groupBy({
        by: ["ownerId"],
        where: { ...tabWhere("awaiting"), ownerId: { in: members.map((u) => u.id) } },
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
     * lock. Each moved prospect starts again in the target line: in the pool, assigned for a first
     * attempt, or awaiting a retry if previously worked. Its outcome, reasons, qualification and
     * first call are cleared and its open tasks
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
      if (m !== "all" && !m.teamIds.length)
        throw new AppError("forbidden", "Join a team in Settings → Teams to move prospects.");
      const s = await settings.sourcing();
      const workDay = assignmentDay(now, await settings.hours());
      if (
        await prisma.prospect.count({
          where: { id: { in: input.ids }, candidateId: { not: null } },
        })
      )
        heldBack("Strict prospects require a new line-specific review.");
      const target = await prisma.businessLine.findUnique({ where: { id: input.toLineId } });
      if (!target)
        throw new AppError("validation_failed", "Some fields are invalid.", {
          toLineId: ["Business line not found."],
        });
      // A team lead moves prospects only to lines their team works.
      if (m !== "all" && !(await teamLines(m.teamIds, s)).includes(target.id))
        throw new AppError("forbidden", "You can only move prospects to lines your team works.");
      let people: { id: string; untouched: number }[] = [];
      if (input.mode === "one") {
        // The person needs the target line (rule 6); they may be paused, as with Assign.
        const owner = await prisma.user.findFirst({
          where: {
            id: input.ownerId,
            status: "active",
            ...prospectAgentFilter,
            ...(m === "all" ? {} : { teamId: { in: m.teamIds } }),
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
          let to = owners.get(r.id) ?? null;
          if (to && to !== r.ownerId) {
            const agent = await tx.user.findUniqueOrThrow({
              where: { id: to },
              include: { roleRef: true },
            });
            if (!workDay || !(await workloadFor(tx, agent, s, workDay, istDay(now))).room)
              to = null;
          }
          // Every line move goes through the one transition service (§4.2): it ends old
          // responsibility, starts the new period, logs line transfer out/in with one
          // transition ID, closes open tasks as cancelled obligations and writes the events.
          await applyTransition(tx, {
            prospectId: r.id,
            action: "line_move",
            toLineId: target.id,
            toOwnerId: to,
            workDay: workDay ?? undefined,
            actorId: auth.user.id,
            occurredAt: now,
            lineId: r.businessLineId,
          });
          if (to) assignedPer.set(to, (assignedPer.get(to) ?? 0) + 1);
          else if (r.e164 && !matchesWebsiteRule(r.domain, rule)) websiteBlocked++;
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
      if (p.candidateId) heldBack("Strict referrals require line-specific review.");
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
            stateCode: p.stateCode,
            district: p.district,
            area: p.area,
            pincode: p.pincode,
            rating: p.rating,
            reviewCount: p.reviewCount,
            mapsUrl: p.mapsUrl,
            firstCallAt: p.firstCallAt,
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
      return result;
    },

    // ---------- Prospects ----------

    /**
     * Home's lead-gen figures (owner decision, 11 Dec 2026). Each one is the same query as the
     * list its card opens, so the number always equals the rows there.
     */
    async overviewWhere(auth: AuthContext, q: { team?: string; line?: string }) {
      const scope = await scopeWhere(auth);
      const teams = q.team ? [q.team] : [];
      return {
        AND: [
          scope,
          {
            businessLine: { active: true },
            ...(q.line ? { businessLineId: q.line } : {}),
            status: { notIn: ["review", "discarded"] },
          },
          ...(teams.length
            ? [
                {
                  OR: [
                    { owner: { teamId: { in: teams } } },
                    {
                      status: "pool" as const,
                      OR: [{ strictTeamId: null }, { strictTeamId: { in: teams } }],
                      businessLineId: { in: await teamLines(teams, await settings.sourcing()) },
                    },
                  ],
                },
              ]
            : []),
        ],
      } satisfies Prisma.ProspectWhereInput;
    },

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
      const sort =
        q.sort ?? (q.tab === "follow_ups" || q.tab === "my_work" ? "nextStep" : "-createdAt");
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
          where: { AND: [where, { id: { in: ids } }] },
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
      const tabKeys = [
        "to_call",
        "my_work",
        "unassigned",
        "awaiting",
        "retry",
        "follow_ups",
        "converted",
        "closed",
        "history",
      ] as const;
      const [total, all, byLine, ...counts] = await Promise.all([
        prisma.prospect.count({ where }),
        prisma.prospect.count({ where: base }),
        prisma.prospect.groupBy({ by: ["businessLineId"], where: lineBase, _count: true }),
        ...tabKeys.map((t) =>
          prisma.prospect.count({
            where: {
              AND: [
                base,
                t === "my_work" ? { ...tabWhere(t), ownerId: auth.user.id } : tabWhere(t),
              ],
            },
          }),
        ),
      ]);
      const allowed = q.act
        ? new Set(
            (
              await prisma.prospect.findMany({
                where: {
                  AND: [await scopeWhere(auth), { id: { in: rows.map((row) => row.id) } }],
                },
                select: { id: true },
              })
            ).map((row) => row.id),
          )
        : null;
      const numbers = await businessPhones(
        allowed ? rows.filter((row) => allowed.has(row.id)) : rows,
      );
      const lines = Object.fromEntries(byLine.map((g) => [g.businessLineId, g._count]));
      return {
        prospects: rows.map(({ tasks, owner, domain, businessLine, ...p }) =>
          allowed && !allowed.has(p.id)
            ? { id: p.id, historicalOnly: true, name: "Historical prospect" }
            : {
                ...p,
                businessLine: { id: businessLine.id, name: businessLine.name },
                industry:
                  industriesOf(businessLine.industries).find(
                    (industry) => industry.id === p.industryId,
                  )?.name ?? null,
                suitabilityTags: [
                  domain ? "Has website" : "No website",
                  ...(p.reviewCount !== null && p.reviewCount >= 100 ? ["100+ reviews"] : []),
                  ...(industriesOf(businessLine.industries).find(
                    (industry) => industry.id === p.industryId,
                  )?.name
                    ? [
                        industriesOf(businessLine.industries).find(
                          (industry) => industry.id === p.industryId,
                        )?.name ?? "",
                      ]
                    : []),
                ],
                additionalPhones: numbers.get(p.id)?.filter((n) => n !== p.e164),
                /**
                 * Breaks its line's current website rule (an older import, or the rule changed later), so
                 * it is not handed out automatically (owner decision, 11 Dec 2026)
                 */
                outsideRule: !matchesWebsiteRule(domain, rules.get(businessLine.id) ?? "any"),
                owner: owner ? { id: owner.id, name: owner.name } : null,
                /** The open next step: its type and due date (owner decision, 5 Dec 2026) */
                nextStep: tasks[0] ? { type: tasks[0].type, dueAt: tasks[0].dueAt } : null,
                /** A follow-up its owner keeps after their line was taken away (5 Dec 2026) */
                notTheirLine:
                  Boolean(owner) &&
                  p.status === "follow_up" &&
                  !linesOf(owner ?? { businessLineIds: [] }, s).includes(businessLine.id),
              },
        ),
        total,
        /** Per line, and every line together, for the line chips */
        lines,
        linesTotal: byLine.reduce((n, g) => n + g._count, 0),
        tabs: {
          all,
          to_call: counts[0] ?? 0,
          my_work: counts[1] ?? 0,
          unassigned: counts[2] ?? 0,
          awaiting: counts[3] ?? 0,
          retry: counts[4] ?? 0,
          follow_ups: counts[5] ?? 0,
          converted: counts[6] ?? 0,
          closed: counts[7] ?? 0,
          history: counts[8] ?? 0,
        },
      };
    },

    async get(auth: RequestAuth, id: string) {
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
          businessLine: { select: { id: true, name: true, lostReasons: true, industries: true } },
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
              ...(auth.user.isGuest ? { AND: [await scopeWhere(auth)] } : {}),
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
      const numbers = await businessPhones([p]);
      const catalogue = industriesOf(p.businessLine.industries);
      const industry = catalogue.find((item) => item.id === p.industryId)?.name ?? null;
      return {
        ...p,
        businessLine: {
          id: p.businessLine.id,
          name: p.businessLine.name,
          lostReasons: p.businessLine.lostReasons,
        },
        industry,
        suitabilityTags: [
          p.domain ? "Has website" : "No website",
          ...(p.reviewCount !== null && p.reviewCount >= 100 ? ["100+ reviews"] : []),
          ...(industry ? [industry] : []),
        ],
        additionalPhones: numbers.get(p.id)?.filter((n) => n !== p.e164),
        otherLines,
        convertedLead,
      };
    },

    /**
     * Convert to lead (§11.5 step 6): only after "Interested" or "Booked". A contact and a lead in
     * the same business line, owned by the same agent, source "Apify prospect", with no consent
     * basis, so they are called only as prospect calls until a basis is recorded.
     */
    convertProspect,
    async convert(auth: RequestAuth, id: string, meta: AuditMeta) {
      const p = await prisma.prospect.findFirst({
        where: { AND: [{ id }, await scopeWhere(auth)] },
      });
      if (!p) throw notFound("Prospect");
      if (p.operation !== "human" || p.ownerId !== auth.user.id)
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
        return convertProspect(tx, p, ownerId, auth.user.id, meta, auth);
      });
      const access = await leadAccess(auth, result.leadId);
      return { ...result, canOpenLead: access.canOpen, leadOwner: access.owner };
    },

    async exportCsv(auth: AuthContext, q: ProspectQuery, meta: AuditMeta) {
      if (!can(auth.permissions, "data.export"))
        throw new AppError("forbidden", "You do not have permission to export data.");
      const rows = await prisma.prospect.findMany({
        where: { AND: [await prospectWhere(auth, q), await scopeWhere(auth)] },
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
      const numbers = await businessPhones(rows);
      const suppressed = new Set(
        (
          await prisma.suppression.findMany({
            where: { e164: { in: rows.flatMap((p) => (p.e164 ? [p.e164] : [])) } },
            select: { e164: true },
          })
        ).map((p) => p.e164),
      );
      const permittedRows = rows.filter(
        (r) =>
          (!r.expiresAt || r.expiresAt > new Date()) &&
          !suppressed.has(r.e164 ?? "") &&
          (!numbers.has(r.id) || numbers.get(r.id)?.includes(r.e164 ?? "")),
      );
      await writeAudit(prisma, {
        ...meta,
        action: "prospect.exported",
        entity: "prospect",
        after: {
          rows: permittedRows.length,
          filters: { ...q, page: undefined, pageSize: undefined },
        },
      });
      return toCsv([
        [
          "Name",
          "Contact",
          "Designation",
          "Minimum employees",
          "Maximum employees",
          "Evidence",
          "Language",
          "Discovery question",
          "Phone",
          "Additional phones",
          "Website",
          "Category",
          "Area",
          "City",
          "State",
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
        ...permittedRows.map((r) => [
          r.name,
          r.contactName ?? "",
          r.jobTitle ?? "",
          String(r.sizeLow ?? ""),
          String(r.sizeHigh ?? ""),
          r.contactName ? (r.verified ? "confirmed" : "reported") : "",
          r.preferredLanguage ?? "",
          r.recommendation ?? "",
          r.e164 ?? "",
          numbers
            .get(r.id)
            ?.filter((n) => n !== r.e164)
            .join(" / ") ?? "",
          r.website ?? "",
          r.category ?? "",
          r.area ?? "",
          r.businessCity ?? "",
          r.stateCode ?? "",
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

    // ---------- Daily planner (OUTREACH-BLUEPRINT §3.7) ----------

    async launchCells(planId: string, now: Date, retryFailed: boolean) {
      const s = await settings.sourcing();
      if (retryFailed) {
        const failed = await prisma.sourcingRun.findMany({
          where: {
            planCell: { planId: planId },
            status: { in: ["failed", "timed_out", "refused"] },
            retryCount: 0,
          },
          orderBy: { createdAt: "asc" },
        });
        for (const run of failed) await this.retryPlanRun(run.id, null, now).catch(() => undefined);
      }

      let inFlight = await prisma.sourcingRun.count({
        where: { status: { in: ["starting", "running", "importing"] } },
      });
      let started = 0;
      const pending = await prisma.sourcingPlanCell.findMany({
        where: { planId: planId, status: "pending", runs: { none: {} } },
        orderBy: [{ createdAt: "asc" }, { cellKey: "asc" }],
      });
      for (const cell of pending) {
        if (inFlight >= s.maxParallelRuns) break;
        const stateName = states[cell.stateCode as keyof typeof states];
        if (!stateName) {
          await prisma.sourcingPlanCell.update({
            where: { id: cell.id },
            data: { status: "failed", reason: "Unresolved location: unknown state" },
          });
          continue;
        }
        const area = `${cell.district}, ${stateName}, India`;
        const terms = cell.keywords.length ? cell.keywords : [cell.industryName];
        const search = await prisma.savedSearch.upsert({
          where: { plannerCellKey: cell.cellKey },
          create: {
            plannerCellKey: cell.cellKey,
            kind: "maps_v1",
            name: `Daily planner: ${cell.industryName} · ${cell.district}`.slice(0, 80),
            businessLineId: cell.businessLineId,
            searchTerms: terms,
            categories: [],
            areas: [area],
            website: cell.operation === "email" ? "with" : "all",
            maxPlaces: Math.max(1, Math.ceil(cell.requestedPlaces / terms.length)),
            totalPlaces: cell.requestedPlaces,
            skipClosed: false,
            minRating: null,
            enrichmentRecords: 0,
            schedule: "off",
            autoRefill: false,
          },
          update: {
            searchTerms: terms,
            areas: [area],
            maxPlaces: Math.max(1, Math.ceil(cell.requestedPlaces / terms.length)),
            totalPlaces: cell.requestedPlaces,
          },
        });
        try {
          const claim = await prisma.sourcingPlanCell.updateMany({
            where: { id: cell.id, status: "pending" },
            data: { status: "starting", reason: null },
          });
          if (!claim.count) continue;
          await this.startRun(search.id, "schedule", null, null, now, area, {
            cellId: cell.id,
            operation: cell.operation as "human" | "email" | "ai",
          });
          await prisma.sourcingPlanCell.updateMany({
            where: { id: cell.id, status: "starting" },
            data: { status: "running" },
          });
          started++;
          inFlight++;
        } catch (error) {
          const block =
            error instanceof AppError && (error.details as { block?: string } | undefined)?.block;
          if (block === "plan_run_exists") continue;
          if (block === "planner_parallel_limit" || block === "channel_not_ready") {
            await prisma.sourcingPlanCell.updateMany({
              where: { id: cell.id, status: "starting", runs: { none: {} } },
              data: { status: "pending" },
            });
            break;
          }
          if (block === "planner_depth_cap")
            await prisma.sourcingCellHistory.updateMany({
              where: { operation: cell.operation, cellKey: cell.cellKey },
              data: { nextSearchPlaces: null },
            });
          const budgetUsed = isBudgetBlock(error);
          await prisma.sourcingPlanCell.update({
            where: { id: cell.id },
            data: {
              status: budgetUsed
                ? "budget_used"
                : block === "planner_cooldown"
                  ? "cooldown"
                  : "failed",
              reason: apifyErrorMessage(error),
            },
          });
          if (budgetUsed) break;
        }
      }
      await refreshPlanState(planId);
      return started;
    },
    async planAiDay(day: string, now: Date, retryFailed = false) {
      if (!deps.apify || !deps.webhookUrl || !(await coldAiCanSource())) return;
      const [s, hours, rules] = await Promise.all([
        settings.sourcing(),
        settings.hours(),
        settings.aiCalls(),
      ]);
      const effective = aiCallingHours(hours, rules);
      if (
        !effective.outbound.days.includes(new Date(`${day}T00:00:00Z`).getUTCDay()) ||
        effective.holidays.includes(day)
      )
        return;
      const planId = await prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.plan'))`;
          const programmes = await tx.aiProgramme.findMany({
            where: {
              active: true,
              dailyNew: { gt: 0 },
              appId: { not: null },
              appVersion: { gt: 0 },
              businessLine: { active: true },
            },
            orderBy: { id: "asc" },
            include: { businessLine: true },
          });
          if (!programmes.length) return null;
          const alreadyPrepared = await tx.campaign.findMany({
            where: { programmeDay: day, programmeId: { in: programmes.map((p) => p.id) } },
            select: { programmeId: true },
          });
          const prepared = new Set(alreadyPrepared.map((c) => c.programmeId));
          const ready = programmes.filter(
            (p) => p.appId && p.appId !== deps.sarvam?.appId && !prepared.has(p.id),
          );
          if (!ready.length || !(await coldAiCanSource(tx))) return null;
          const plan = await tx.sourcingDailyPlan.upsert({
            where: { day_operation: { day, operation: "ai" } },
            create: { day, operation: "ai", bufferPercent: s.planningBufferPercent },
            update: {},
          });
          const pool = await tx.prospect.findMany({
            where: {
              operation: "ai",
              status: "pool",
              e164: { not: null },
              businessLineId: { in: ready.map((p) => p.businessLineId) },
              calls: { none: { channel: "ai" } },
            },
            orderBy: { id: "asc" },
          });
          const suppressed = new Set(
            (
              await tx.suppression.findMany({
                where: {
                  e164: { in: pool.flatMap((p) => (p.e164 ? [p.e164] : [])) },
                  channels: { has: "ai_call" },
                },
                select: { e164: true },
              })
            ).map((row) => row.e164),
          );
          const used = new Set<string>();
          const demand = ready.map((p) => {
            const target = aiProgrammeSchema.parse({
              ...p,
              lineId: p.businessLineId,
              states: p.targets,
            });
            const website = target.website ?? websiteRuleSchema.parse(p.businessLine.websiteRule);
            let need = p.dailyNew;
            for (const row of pool) {
              if (!need) break;
              if (
                row.e164 &&
                row.businessLineId === p.businessLineId &&
                !used.has(row.e164) &&
                !suppressed.has(row.e164) &&
                matchesTargeting(row, target, website)
              ) {
                used.add(row.e164);
                need--;
              }
            }
            return {
              employee: {
                id: p.id,
                teamId: null,
                lines: [lineShareSchema.parse({ ...target, website, share: 100 })],
              },
              byLine: new Map([[p.businessLineId, need]]),
            };
          });
          const catalogues = new Map(
            ready.map((p) => [p.businessLineId, industriesOf(p.businessLine.industries)]),
          );
          const history = new Map(
            (await tx.sourcingCellHistory.findMany({ where: { operation: "ai" } })).map((h) => [
              h.cellKey,
              h,
            ]),
          );
          const started = await startedCellKeys(tx, plan.id);
          const cells = buildSearchCells(
            demand,
            catalogues,
            s.planningBufferPercent,
            (key) =>
              !started.has(`ai:${key}`) &&
              cellAvailability(history.get(`ai:${key}`) ?? null, now, s.areaCooldownDays) ===
                "available",
            true,
          );
          for (const cell of cells) cell.key = `ai:${cell.key}`;
          await saveCells(tx, plan.id, cells, history, s, now, "ai");
          return plan.id;
        },
        { timeout: 60_000 },
      );
      if (planId) await this.launchCells(planId, now, retryFailed);
    },
    async planEmailDay(day: string, now: Date, retryFailed = false) {
      if (!deps.apify || !deps.webhookUrl) return;
      const cfg = await prisma.coldEmailSettings.findUnique({ where: { id: "email" } });
      const [s, hours] = await Promise.all([settings.sourcing(), settings.hours()]);
      if (
        !cfg?.postalAddress ||
        hours.holidays.includes(day) ||
        !cfg.weekdays.includes(new Date(day + "T00:00:00Z").getUTCDay())
      )
        return;
      const planId = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.plan'))`;
        const campaigns = await tx.coldCampaign.findMany({
          where: { status: "active", dailyNew: { gt: 0 } },
          orderBy: { id: "asc" },
        });
        if (!campaigns.length) return null;
        const boxes = (await tx.coldMailbox.findMany({ where: { pausedReason: null } })).filter(
          mailboxConfigured,
        );
        const start = istDayStart(day);
        const end = new Date(+start + cfg.endMinute * 60_000);
        if (!boxes.length || now >= end) return null;
        const capacity = await Promise.all(
          boxes.map(async (box) => {
            const [sent, due] = await Promise.all([
              tx.coldMessage.count({
                where: {
                  mailboxId: box.id,
                  sentAt: { gte: start, lt: end },
                  status: { not: "retry" },
                },
              }),
              tx.coldSequence.count({
                where: {
                  mailboxId: box.id,
                  status: "active",
                  nextStep: { gt: 0 },
                  dueAt: { lt: end },
                  campaignId: { in: campaigns.map((c) => c.id) },
                },
              }),
            ]);
            return Math.max(0, mailboxAllowance(box.startedAt, box.dailyCap, start) - sent - due);
          }),
        );
        const plan = await tx.sourcingDailyPlan.upsert({
          where: { day_operation: { day, operation: "email" } },
          create: { day, operation: "email", bufferPercent: s.planningBufferPercent },
          update: {},
        });
        const lines = await tx.businessLine.findMany({
          where: { active: true, id: { in: campaigns.map((c) => c.businessLineId) } },
        });
        const catalogues = new Map(lines.map((l) => [l.id, industriesOf(l.industries)]));
        const pool = await tx.prospect.findMany({
          where: {
            operation: "email",
            status: "pool",
            coldSequence: null,
            emailKey: { not: null },
            domain: { not: null },
          },
        });
        const suppressions = await tx.suppression.findMany({
          where: {
            OR: [
              { emailKey: { in: pool.flatMap((p) => (p.emailKey ? [p.emailKey] : [])) } },
              { e164: { in: pool.flatMap((p) => (p.e164 ? [p.e164] : [])) } },
            ],
            channels: { has: "email" },
          },
          select: { emailKey: true, e164: true },
        });
        const blocked = new Set(suppressions.map((row) => row.emailKey));
        const blockedPhones = new Set(suppressions.flatMap((row) => (row.e164 ? [row.e164] : [])));
        const priorAddresses = await tx.coldSequence.findMany({
          where: { address: { in: pool.flatMap((p) => (p.emailKey ? [p.emailKey] : [])) } },
          select: { address: true },
        });
        for (const { address } of priorAddresses) blocked.add(address);
        const newToday = new Map(
          (
            await tx.coldSequence.groupBy({
              by: ["campaignId"],
              where: {
                campaignId: { in: campaigns.map(({ id }) => id) },
                startedAt: { gte: istDayStart(day), lt: istNextDayStart(day) },
              },
              _count: { _all: true },
            })
          ).map(({ campaignId, _count }) => [campaignId, _count._all]),
        );
        const reserved = new Set<string>();
        // Reserve a matching address once even where campaign targets overlap.
        const eligibleCapacity = capacity.reduce((total, count) => total + count, 0);
        // First reserve eligible stock for each campaign. Allocate paid demand only from the
        // mailbox capacity left after those existing prospects and scheduled follow-ups.
        const covered = new Map<string, number>();
        const gaps = campaigns.map((c) => {
          let need = Math.max(0, c.dailyNew - (newToday.get(c.id) ?? 0));
          if (!catalogues.has(c.businessLineId)) need = 0;
          const target = need;
          for (const p of pool) {
            if (!need) break;
            if (
              !p.emailKey ||
              reserved.has(p.emailKey) ||
              !matches(p, c) ||
              !eligibleEmail(p.emailKey, p.domain, cfg.namedAllowed, now) ||
              blocked.has(p.emailKey) ||
              (p.e164 && blockedPhones.has(p.e164))
            )
              continue;
            reserved.add(p.emailKey);
            need--;
          }
          covered.set(c.id, target - need);
          const share = lineShareSchema.parse({
            lineId: c.businessLineId,
            industryIds: c.industryIds,
            share: 100,
            states: c.targets,
            website: "with",
          });
          return {
            employee: { id: c.id, teamId: null, lines: [share] },
            lineId: c.businessLineId,
            need,
          };
        });
        let remainingCapacity = Math.max(
          0,
          eligibleCapacity - [...covered.values()].reduce((sum, count) => sum + count, 0),
        );
        const demand = gaps.map(({ employee, lineId, need }) => {
          const shortage = Math.min(need, remainingCapacity);
          remainingCapacity -= shortage;
          return { employee, byLine: new Map([[lineId, shortage]]) };
        });
        const history = new Map(
          (await tx.sourcingCellHistory.findMany({ where: { operation: "email" } })).map((h) => [
            h.cellKey,
            h,
          ]),
        );
        const started = await startedCellKeys(tx, plan.id);
        const cells = buildSearchCells(
          demand,
          catalogues,
          0,
          (key) =>
            !started.has("email:" + key) &&
            cellAvailability(history.get("email:" + key) ?? null, now, s.areaCooldownDays) ===
              "available",
          true,
        );
        for (const cell of cells) cell.key = "email:" + cell.key;
        await saveCells(tx, plan.id, cells, history, s, now, "email");
        return plan.id;
      });
      if (planId) await this.launchCells(planId, now, retryFailed);
    },
    async planHumanDay(now = new Date(), options: { day?: string; retryFailed?: boolean } = {}) {
      const [s, compliance, hours] = await Promise.all([
        settings.sourcing(),
        settings.compliance(),
        settings.hours(),
      ]);
      const today = istDay(now);
      const day =
        options.day ??
        (istTime(now) >= s.planTime
          ? nextWorkingDay(istDate(istNextDayStart(today)), hours.outbound.days, hours.holidays)
          : nextWorkingDay(today, hours.outbound.days, hours.holidays));
      if (!day) return { day: today, employees: 0, shortage: 0, cells: 0, started: 0 };
      if (!refillOn(compliance) || !deps.apify || !deps.webhookUrl) {
        const reason = !refillOn(compliance)
          ? "Human prospect calling is off"
          : !deps.apify
            ? "Apify is not configured"
            : "Apify webhook is not configured";
        const existing = await prisma.sourcingDailyPlan.upsert({
          where: { day_operation: { day, operation: "human" } },
          create: {
            day,
            operation: "human",
            status: "blocked",
            bufferPercent: s.planningBufferPercent,
          },
          update: { status: "blocked", bufferPercent: s.planningBufferPercent },
        });
        await prisma.sourcingPlanEmployee.updateMany({
          where: { planId: existing.id, shortage: { gt: 0 } },
          data: { shortageReason: reason },
        });
        return { day, employees: 0, shortage: 0, cells: 0, started: 0 };
      }

      const calculation = await prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.plan'))`;
          const plan = await tx.sourcingDailyPlan.upsert({
            where: { day_operation: { day, operation: "human" } },
            create: {
              day,
              operation: "human",
              status: "planning",
              bufferPercent: s.planningBufferPercent,
            },
            update: { status: "planning", bufferPercent: s.planningBufferPercent },
          });
          await tx.sourcingPlanCell.updateMany({
            where: { planId: plan.id, status: "starting", runs: { none: {} } },
            data: { status: "pending", reason: null },
          });
          const agents = (await eligibleAgents(tx, s, now, day, undefined, true)).filter(
            (agent) => agent.profile.automatic && agent.workload.available,
          );
          const pool = await humanPool(tx, agents, now);
          const last = await tx.setting.findUnique({ where: { key: "sourcing.rr.last" } });
          const assignment = planDistribution(
            agents,
            pool,
            typeof last?.value === "string" ? last.value : null,
          );
          const assignedByEmployee = new Map<string, typeof pool>();
          for (const [prospectId, userId] of assignment) {
            const prospect = pool.find((item) => item.id === prospectId);
            if (prospect)
              assignedByEmployee.set(userId, [...(assignedByEmployee.get(userId) ?? []), prospect]);
          }
          const shortages = agents.map((agent) => {
            const assigned = assignedByEmployee.get(agent.id) ?? [];
            const filledFromPool = assigned.filter(
              (prospect) => prospect.sourcePlanId !== plan.id,
            ).length;
            const bought = assigned.filter((prospect) => prospect.sourcePlanId === plan.id).length;
            const shortage = Math.max(0, agent.limit - assigned.length);
            const quotaLeft = agent.profile.shares.map((share) => ({
              lineId: share.lineId,
              left: Math.max(
                0,
                (agent.quotas.get(share.lineId) ?? 0) -
                  assigned.filter((prospect) => prospect.businessLineId === share.lineId).length,
              ),
            }));
            const quotaShortage = quotaLeft.reduce((sum, item) => sum + item.left, 0);
            const remaining = shortage - quotaShortage;
            if (remaining > 0) {
              const extra = splitByShare(remaining, agent.profile.shares);
              for (const item of quotaLeft) item.left += extra.get(item.lineId) ?? 0;
            }
            // Other lines' eligible stock can already have filled part of these quotas.
            const byLine =
              remaining < 0
                ? splitByShare(
                    shortage,
                    quotaLeft.map(({ lineId, left }) => ({ lineId, share: left })),
                  )
                : new Map(quotaLeft.map(({ lineId, left }) => [lineId, left]));
            const preAssigned = agent.workload.used.size;
            const carryover = Math.max(0, agent.workload.open - preAssigned);
            return {
              agent,
              assigned,
              filledFromPool,
              bought,
              shortage,
              byLine,
              preAssigned,
              carryover,
            };
          });
          for (const item of shortages) {
            await tx.sourcingPlanEmployee.upsert({
              where: { planId_userId: { planId: plan.id, userId: item.agent.id } },
              create: {
                planId: plan.id,
                userId: item.agent.id,
                teamId: item.agent.teamId,
                employeeName: item.agent.name,
                teamName: item.agent.teamName,
                allowance: item.agent.workload.limit,
                carryover: item.carryover,
                preAssigned: item.preAssigned,
                filledFromPool: item.filledFromPool,
                bought: item.bought,
                shortage: item.shortage,
                shortageReason: item.shortage ? "Planning cells" : null,
                lineShortages: Object.fromEntries(item.byLine),
                plannedShares: item.agent.profile.shares,
              },
              update: {
                teamId: item.agent.teamId,
                employeeName: item.agent.name,
                teamName: item.agent.teamName,
                allowance: item.agent.workload.limit,
                carryover: item.carryover,
                preAssigned: item.preAssigned,
                filledFromPool: item.filledFromPool,
                bought: item.bought,
                shortage: item.shortage,
                lineShortages: Object.fromEntries(item.byLine),
                plannedShares: item.agent.profile.shares,
              },
            });
          }
          const currentIds = agents.map((agent) => agent.id);
          await tx.sourcingPlanEmployee.deleteMany({
            where: { planId: plan.id, userId: { notIn: currentIds.length ? currentIds : [""] } },
          });
          const lines = await tx.businessLine.findMany({
            where: { id: { in: [...new Set(agents.flatMap((agent) => agent.lines))] } },
            select: { id: true, industries: true },
          });
          const catalogues = new Map(lines.map((line) => [line.id, industriesOf(line.industries)]));
          const histories = await tx.sourcingCellHistory.findMany({
            where: { operation: "human" },
          });
          const historyByKey = new Map(histories.map((history) => [history.cellKey, history]));
          const started = await startedCellKeys(tx, plan.id);
          const availableCell = (key: string) =>
            !started.has(key) &&
            cellAvailability(historyByKey.get(key) ?? null, now, s.areaCooldownDays) ===
              "available";
          const proposed = buildSearchCells(
            shortages
              .filter((item) => item.shortage > 0)
              .map((item) => ({
                employee: {
                  id: item.agent.id,
                  teamId: item.agent.teamId,
                  lines: item.agent.profile.shares,
                },
                byLine: item.byLine,
              })),
            catalogues,
            s.planningBufferPercent,
            availableCell,
          );
          const ranked = await saveCells(tx, plan.id, proposed, historyByKey, s, now, "human");
          return {
            planId: plan.id,
            day,
            employees: agents.length,
            shortage: shortages.reduce((sum, item) => sum + item.shortage, 0),
            cells: ranked.length,
          };
        },
        { timeout: 30_000 },
      );

      const started = await this.launchCells(calculation.planId, now, !!options.retryFailed);
      return { ...calculation, started };
    },

    async dailyPlan(auth: AuthContext, requestedDay?: string) {
      const scope = manageScope(auth);
      if (!scope)
        throw new AppError("forbidden", "You do not have permission to view daily plans.");
      const latest = requestedDay
        ? await prisma.sourcingDailyPlan.findUnique({
            where: { day_operation: { day: requestedDay, operation: "human" } },
          })
        : await prisma.sourcingDailyPlan.findFirst({
            where: { operation: "human" },
            orderBy: { day: "desc" },
          });
      if (!latest)
        return {
          day: requestedDay ?? null,
          status: "not_planned",
          bufferPercent: (await settings.sourcing()).planningBufferPercent,
          teams: [],
          cells: [],
          budget: {
            usedUsd: 0,
            heldUsd: 0,
            limitUsd: (await settings.sourcing()).monthlyBudgetUsd,
          },
        };
      const employees = await prisma.sourcingPlanEmployee.findMany({
        where: {
          planId: latest.id,
          ...(scope === "all" ? {} : { teamId: { in: scope.teamIds } }),
        },
        orderBy: [{ teamName: "asc" }, { employeeName: "asc" }],
      });
      const employeeIds = employees.map((employee) => employee.userId);
      const cells = employeeIds.length
        ? await prisma.sourcingPlanCell.findMany({
            where: { planId: latest.id, employeeIds: { hasSome: employeeIds } },
            orderBy: [{ status: "asc" }, { industryName: "asc" }, { district: "asc" }],
            include: {
              runs: {
                orderBy: { createdAt: "desc" },
                select: {
                  id: true,
                  status: true,
                  retryCount: true,
                  retryOfId: true,
                  chargedMicroUsd: true,
                  ledgerMicroUsd: true,
                  placesFound: true,
                  created: true,
                  error: true,
                  createdAt: true,
                  finishedAt: true,
                },
              },
            },
          })
        : [];
      const histories = await prisma.sourcingCellHistory.findMany({
        where: { operation: "human", cellKey: { in: cells.map((cell) => cell.cellKey) } },
      });
      const historyByKey = new Map(histories.map((history) => [history.cellKey, history]));
      const byTeam = new Map<
        string,
        { id: string | null; name: string; employees: Record<string, unknown>[] }
      >();
      for (const employee of employees) {
        const key = employee.teamId ?? "unassigned";
        const team = byTeam.get(key) ?? {
          id: employee.teamId,
          name: employee.teamName ?? "No team",
          employees: [],
        };
        const short = employee.shortage;
        team.employees.push({
          id: employee.userId,
          name: employee.employeeName,
          allowance: employee.allowance,
          carryover: employee.carryover,
          preAssigned: employee.preAssigned,
          filledFromPool: employee.filledFromPool,
          bought: employee.bought,
          short,
          shortageReason: short ? (employee.shortageReason ?? "No cells left") : null,
        });
        byTeam.set(key, team);
      }
      const s = await settings.sourcing();
      const accounting = await spend(prisma, new Date(), null);
      return {
        day: latest.day,
        status: latest.status,
        bufferPercent: latest.bufferPercent,
        teams: [...byTeam.values()],
        cells: cells.map((cell) => {
          const history = historyByKey.get(cell.cellKey);
          return {
            id: cell.id,
            lineId: cell.businessLineId,
            industry: cell.industryName,
            district: cell.district,
            stateCode: cell.stateCode,
            keywords: cell.keywords,
            targetPlaces: cell.targetPlaces,
            requestedPlaces: cell.requestedPlaces,
            status: cell.status,
            reason: cell.reason,
            learningFlag: Boolean(history && history.calls >= 200 && history.interested === 0),
            runs: cell.runs.map((run) => ({
              id: run.id,
              status: run.status,
              retryable:
                ["failed", "timed_out", "refused"].includes(run.status) &&
                run.retryCount === 0 &&
                !cell.runs.some((candidate) => candidate.retryOfId === run.id),
              spendUsd: run.chargedMicroUsd === null ? null : usd(run.chargedMicroUsd),
              heldUsd: usd(run.ledgerMicroUsd),
              placesFound: run.placesFound,
              created: run.created,
              error: run.error ? apifyErrorMessage(new Error(run.error)) : null,
              createdAt: run.createdAt,
              finishedAt: run.finishedAt,
            })),
          };
        }),
        budget: {
          usedUsd: usd(accounting.ledgerMicro),
          heldUsd: usd(accounting.heldMicro),
          limitUsd: s.monthlyBudgetUsd,
        },
      };
    },

    async retryPlanRun(
      runId: string,
      actorId: string | null,
      now = new Date(),
      auth?: AuthContext,
    ) {
      const run = await prisma.sourcingRun.findUnique({
        where: { id: runId },
        include: { search: true, planCell: true },
      });
      if (auth && run?.planCell) {
        const scope = manageScope(auth);
        if (!scope)
          throw new AppError("forbidden", "You do not have permission to retry this run.");
        if (
          scope !== "all" &&
          !(await prisma.sourcingPlanEmployee.count({
            where: {
              planId: run.planCell.planId,
              userId: { in: run.planCell.employeeIds },
              teamId: { in: scope.teamIds },
            },
          }))
        )
          throw notFound("Run");
      }
      if (
        !run?.planCell ||
        !["failed", "timed_out", "refused"].includes(run.status) ||
        run.retryCount >= 1
      )
        throw new AppError("conflict", "This run cannot be retried again.");
      if (await prisma.sourcingRun.count({ where: { retryOfId: run.id } }))
        throw new AppError("conflict", "This run has already been retried.");
      await prisma.sourcingPlanCell.update({
        where: { id: run.planCell.id },
        data: { status: "starting", reason: null },
      });
      try {
        const retried = await this.startRun(
          run.searchId,
          "schedule",
          actorId,
          actorId ? { actorId } : null,
          now,
          run.area,
          {
            cellId: run.planCell.id,
            operation: run.operation as "human" | "ai" | "email",
            retryOfId: run.id,
            retryCount: 1,
          },
        );
        await prisma.sourcingPlanCell.update({
          where: { id: run.planCell.id },
          data: { status: "running" },
        });
        return retried;
      } catch (error) {
        await prisma.sourcingPlanCell.updateMany({
          where: {
            id: run.planCell.id,
            status: "starting",
            runs: {
              none: {
                retryOfId: run.id,
                status: { in: ["starting", "running", "importing", "succeeded"] },
              },
            },
          },
          data: {
            status: isBudgetBlock(error) ? "budget_used" : "failed",
            reason: apifyErrorMessage(error),
          },
        });
        throw error;
      }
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

    /** Unified work clock (§5.1): effective window and current state. */
    async workShift(now = new Date()) {
      const status = await workShiftStatus(now);
      const hours = await settings.hours();
      const nextDay = status.open
        ? null
        : status.working && status.minutes < status.start
          ? status.day
          : nextWorkingDay(
              istDate(istNextDayStart(status.day)),
              hours.staffShift.days,
              hours.holidays,
            );
      return {
        nextOpen: nextDay ? `${nextDay}T${hours.staffShift.start}:00+05:30` : null,
        asOf: now.toISOString(),
        day: status.day,
        workingDay: status.working,
        open: status.open,
        effectiveStartMinutes: status.start,
        effectiveEndMinutes: status.end,
        effectiveStart: `${String(Math.floor(status.start / 60)).padStart(2, "0")}:${String(status.start % 60).padStart(2, "0")}`,
        effectiveEnd: `${String(Math.floor(status.end / 60)).padStart(2, "0")}:${String(status.end % 60).padStart(2, "0")}`,
        window: hours.outbound,
        prospectWindow: prospectCallingWindow(hours),
        shift: { start: hours.staffShift.start, end: hours.staffShift.end },
        holiday: hours.holidays.includes(status.day),
      };
    },
    async tick(now = new Date()) {
      const s = await settings.sourcing();
      const hours = await settings.hours();
      const day = istDay(now);
      const time = istTime(now);
      const working = isWorkingDay(hours, now);
      await this.pollRuns(now);

      const runSteps = async (key: string, steps: (() => Promise<unknown>)[]) => {
        const errors: unknown[] = [];
        for (const step of steps) {
          try {
            await step();
          } catch (err) {
            errors.push(err);
          }
        }
        if (errors.length) {
          logger.warn({ errors, key }, "Daily sourcing step will retry on the next tick");
          return;
        }
        await markDone(key, day);
      };

      // 18:30 on the previous working day: freeze tomorrow's employee demand and start cells.
      if (time >= s.planTime && !(await doneToday("sourcing.done.plan", day))) {
        const tomorrow = istDate(istNextDayStart(day));
        await runSteps("sourcing.done.plan", [
          async () => {
            const cfg = await prisma.coldEmailSettings.findUnique({
              where: { id: "email" },
              select: { weekdays: true },
            });
            const target = cfg && nextWorkingDay(tomorrow, cfg.weekdays, hours.holidays);
            if (target) await this.planEmailDay(target, now);
          },
          async () => {
            const effective = aiCallingHours(hours, await settings.aiCalls());
            const target = nextWorkingDay(tomorrow, effective.outbound.days, effective.holidays);
            if (target) await this.planAiDay(target, now);
          },
          async () => {
            const target = nextWorkingDay(tomorrow, hours.outbound.days, hours.holidays);
            if (working && target) await this.planHumanDay(now, { day: target });
          },
          async () => {
            if (working) await dailyOutreachSummary(day, now);
          },
        ]);
      }

      // 07:00: recompute from live pool/profile facts and retry each failed run at most once.
      if (time >= s.topUpTime && !(await doneToday("sourcing.done.topup", day))) {
        await runSteps("sourcing.done.topup", [
          () => this.planEmailDay(day, now, true),
          () => this.planAiDay(day, now, true),
          async () => {
            if (working) await this.planHumanDay(now, { day, retryFailed: true });
          },
        ]);
      }

      // Credits and shared run slots can recover between the fixed planning times.
      const resumeBefore = new Date(+now - 15 * 60_000);
      const resumable = await prisma.sourcingDailyPlan.findMany({
        where: {
          day: { gte: day },
          cells: {
            some: {
              updatedAt: { lte: resumeBefore },
              OR: [
                { status: { in: ["pending", "budget_used", "starting"] }, runs: { none: {} } },
                {
                  status: "budget_used",
                  runs: {
                    some: { status: { in: ["failed", "timed_out", "refused"] }, retryCount: 0 },
                    none: { retryCount: { gt: 0 } },
                  },
                },
              ],
            },
          },
        },
        orderBy: [{ day: "asc" }, { operation: "asc" }],
        select: { id: true, day: true, operation: true },
      });
      for (const plan of resumable) {
        // Leave tomorrow's plan eligible overnight. Today's work expires when its window ends.
        if (plan.day === day) {
          if (time < s.topUpTime) continue;
          if (plan.operation === "email") {
            const config = await prisma.coldEmailSettings.findUnique({ where: { id: "email" } });
            if (!config || istMinutes(now) >= config.endMinute) continue;
          } else {
            const effective =
              plan.operation === "ai" ? aiCallingHours(hours, await settings.aiCalls()) : hours;
            if (time >= effective.outbound.end) continue;
          }
        }
        try {
          await prisma.sourcingPlanCell.updateMany({
            where: {
              planId: plan.id,
              status: "starting",
              updatedAt: { lte: resumeBefore },
              runs: { none: {} },
            },
            data: { status: "pending", reason: null },
          });
          if (plan.operation === "email") await this.planEmailDay(plan.day, now, true);
          else if (plan.operation === "ai") await this.planAiDay(plan.day, now, true);
          else if (working || plan.day !== day)
            await this.planHumanDay(now, { day: plan.day, retryFailed: true });
        } catch (err) {
          logger.warn({ err, planId: plan.id }, "Daily sourcing continuation will retry");
        }
      }

      // Refill on a schedule and after imports, using the same targeted stock as the planner.
      if (working && time >= s.distributionTime && time < hours.outbound.end) {
        const key = "sourcing.done.distribution";
        const marker = (await prisma.setting.findUnique({ where: { key } }))?.value;
        const checkpoint = z
          .object({ day: z.string(), importedRuns: z.number(), slot: z.number().optional() })
          .safeParse(marker).data;
        const previousImports = checkpoint?.importedRuns ?? 0;
        const recycled = marker === day || checkpoint?.day === day;
        const slot = Math.floor(istMinutes(now) / 15);
        const due = !recycled || checkpoint?.slot !== slot;
        const importedRuns = await prisma.sourcingRun.count({
          where: { operation: "human", created: { gt: 0 }, planCell: { plan: { day } } },
        });
        const midday = time >= s.middayTime && !(await doneToday("sourcing.done.midday", day));
        if (due || midday || importedRuns > previousImports) {
          if (!recycled) await this.recycle(now);
          await this.distribute(now, { scheduled: true });
          if (due || midday) await this.planHumanDay(now, { day });
          const value = { day, importedRuns, slot };
          await prisma.setting.upsert({
            where: { key },
            create: { key, value },
            update: { value },
          });
          if (midday) await markDone("sourcing.done.midday", day);
        }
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
          ...prospectAgentFilter,
          ...(m === "all" ? {} : { teamId: { in: m.teamIds } }),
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
      await assertShift(now);
      // The target's lines, each with its website rule, and nothing in a call now (5 Dec 2026).
      const movable: Prisma.ProspectWhereInput = {
        ...linesWhere(lines, await lineRules()),
        NOT: { calls: { some: inCallWhere(now) } },
      };
      const moved = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
        let room = (await workloadFor(tx, target, s, istDay(now), istDay(now))).room;
        if (!room) return 0;
        // A team lead takes only from their own team.
        const donors = await tx.prospect.groupBy({
          by: ["ownerId"],
          where: {
            ...untouchedWhere,
            ...movable,
            ownerId: { not: target.id },
            ...(m === "all" ? {} : { owner: { teamId: { in: m.teamIds } } }),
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
          const possible = await tx.prospect.findMany({
            where: {
              ...untouchedWhere,
              ownerId: d.ownerId,
              candidateId: { not: null },
              AND: [movable],
            },
          });
          const strictIds: string[] = [];
          if (isWorkingDay(await settings.hours(), now))
            for (const p of possible) {
              const slot = (await eligible(tx, p, s, now)).find((x) => x.id === target.id);
              if (slot && slot.room > strictIds.length) strictIds.push(p.id);
            }
          const picked = await tx.prospect.findMany({
            where: {
              ...untouchedWhere,
              OR: [{ candidateId: null }, { id: { in: strictIds } }],
              ownerId: d.ownerId,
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
          for (const pid of pids) await guard(tx, pid, target.id, s, now);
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
          ...(m === "all" ? {} : { owner: { teamId: { in: m.teamIds } } }),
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
        for (const pid of ids) await guard(tx, pid, to, await settings.sourcing(), now);
        for (const pid of ids) {
          const outcome = await applyTransition(tx, {
            prospectId: pid,
            action: "transfer",
            actorId,
            toOwnerId: to,
            reason: "handover",
            method: "transfer",
            occurredAt: now,
            lastActivityAt: now,
          });
          // Keep the old owner's unassigned event for historical attribution (§7).
          if (outcome.status === "changed" && outcome.fromOwnerId)
            await tx.prospectEvent.create({
              data: {
                prospectId: pid,
                userId: outcome.fromOwnerId,
                actorId,
                kind: "unassigned",
              },
            });
        }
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
/** Plain wording for a typed run outcome (§5, 17 Dec 2026). */
function runOutcomeLabel(outcome: string | null, note: string | null): string | null {
  switch (outcome) {
    case "no_contacts":
      return note ?? "None met the source’s phone and email requirements.";
    case "empty":
      return "The source returned no records for these filters.";
    case "input_rejected":
      return note ?? "The source rejected the request input. Review the location and filters.";
    case "access_denied":
      return "Lead Finder API access is unavailable on this plan.";
    case "actor_error":
      return "The source could not finish this request. No new search was started.";
    case "contract_error":
      return note ?? "We couldn’t read the result. No new search was started.";
    case "partial":
      return note ?? "Some rows could not be read. The rest was imported.";
    case "over_cap":
      return "The charge passed the per-run cap. Review this run.";
    default:
      return null;
  }
}

function runErrorLabel(status: string, error: string | null): string | null {
  if (!error) return null;
  if (status === "failed" && error.startsWith("Provider reported:"))
    return apifyErrorMessage(new Error(error));
  if (status === "uncertain")
    return `Submission uncertain. Check Apify runs and billing before retrying. ${apifyErrorMessage(new Error(error))}`;
  if (status === "refused")
    return `Run not started. Nothing was charged. ${apifyErrorMessage(new Error(error))}`;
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
  outcome?: string | null;
  outcomeNote?: string | null;
  diagnosticRows?: number;
  deliveredRows?: number;
  providerRunId: string | null;
  provider?: string | null;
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
    provider: r.provider ?? null,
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
    /** Typed terminal outcome: completed | empty | no_contacts | input_rejected | access_denied |
     * actor_error | contract_error | partial | over_cap; null while unfinished */
    outcome: r.outcome ?? null,
    /** Redacted plain-language explanation for a zero or partial outcome */
    outcomeNote: runOutcomeLabel(r.outcome ?? null, r.outcomeNote ?? null),
    /** Provider diagnostic rows read for this run (never lead data) */
    diagnosticRows: r.diagnosticRows ?? 0,
    deliveredRows: r.deliveredRows ?? 0,
    error:
      runErrorLabel(r.status, r.error) ?? runOutcomeLabel(r.outcome ?? null, r.outcomeNote ?? null),
    createdAt: r.createdAt,
    finishedAt: r.finishedAt,
  };
}

export type SourcingService = ReturnType<typeof createSourcingService>;
