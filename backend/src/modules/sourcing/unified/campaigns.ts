import type { Prisma, PrismaClient } from "@leadbase/db";
import {
  estimateRawRows,
  forecastSupply,
  providerOrderKey,
  rotatePairs,
  shouldHoldPair,
  type YieldEstimate,
} from "@leadbase/shared";
import { z } from "zod";
import { writeAudit, type AuditMeta } from "../../../lib/audit.js";
import { AppError } from "../../../lib/errors.js";
import { ApifyError, type ApifyClient } from "../../../integrations/apify.js";
import { scopeTeamIds } from "../../access/scope.js";
import type { AuthContext } from "../../auth/types.js";
import type { SettingsService } from "../../settings/service.js";
import { effectiveProfile, profileSelect } from "./workload.js";

// Unified sourcing campaign plans and automated supply (docs/LEADBASE-UNIFIED-WORKFLOW.md §6).
// This is separate from the CRM outreach Campaign model. Paid dispatch uses an injected provider
// adapter; the default adapter is a deterministic fake that never contacts a real provider.

export const CAMPAIGN_SWITCH_KEY = "sourcing.unified.campaigns";
const switchSchema = z.object({ enabled: z.boolean().default(false) });
const WORKSPACE_BUDGET_KEY = "sourcing.unified.campaignWorkspaceBudgetMicroUsd";

export const campaignSegmentSchema = z.object({
  industry: z.string().trim().min(1).max(120),
  location: z.string().trim().min(1).max(120),
  pincode: z.string().trim().max(12).optional(),
});
export const campaignInputSchema = z.object({
  id: z.string().max(64).optional(),
  name: z.string().trim().min(1).max(160),
  businessLineId: z.string().min(1).max(64),
  teamId: z.string().max(64).nullable().optional(),
  mode: z.enum(["one_time", "assisted", "automatic"]),
  savedSearchId: z.string().max(64).optional(),
  versionId: z.string().max(64).optional(),
  provider: z.string().max(40).default("apify"),
  maxListingsPerBatch: z.coerce.number().int().min(1).max(100).default(20),
  maxPaidBatchesPerDay: z.coerce.number().int().min(0).max(100).default(1),
  dailyBudgetMicroUsd: z.coerce.number().int().min(0).nullable().optional(),
  monthlyBudgetMicroUsd: z.coerce.number().int().min(0).nullable().optional(),
  segments: z.array(campaignSegmentSchema).min(1).max(200),
  schedule: z
    .object({
      reserveDays: z.coerce.number().int().min(1).max(30).optional(),
      dailySlots: z.coerce.number().int().min(0).max(5000).optional(),
      rateMicroUsd: z.coerce.number().int().min(0).optional(),
      lineMonthlyBudgetMicroUsd: z.coerce.number().int().min(0).optional(),
      holidays: z.array(z.iso.date()).max(366).optional(),
      weeklyDays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
      personRequirement: z.string().max(200).optional(),
    })
    .default({}),
});
export type CampaignInput = z.infer<typeof campaignInputSchema>;
export type CampaignSchedule = CampaignInput["schedule"];

export type CampaignBlocker = { code: string; message: string };

export type CampaignProvider = {
  dispatch(input: {
    orderKey: string;
    planId: string;
    industry: string;
    location: string;
    pincode?: string;
    maxListings: number;
    /** Approved maximum charge for this order, in micro-USD. */
    amountMicroUsd?: number;
  }): Promise<{
    status: "dispatched" | "uncertain" | "rejected";
    providerOrderId?: string;
    reason?: string;
  }>;
};

/** Deterministic in-process provider adapter: no network, no spending. */
export const fakeCampaignProvider: CampaignProvider = {
  dispatch: (input) =>
    Promise.resolve({ status: "dispatched", providerOrderId: `fake-${input.orderKey}` }),
};

/**
 * Real Apify adapter (§6). Dispatches one bounded Maps order with a hard charge ceiling and the
 * stable order key as the provider correlation. It never retries: a refusal is `rejected` when
 * Apify clearly refused (4xx except timeout), and anything ambiguous is `uncertain` so the
 * order stays held for reconciliation. Wiring is explicit in services.ts; tests use the fake.
 */
export function createApifyCampaignProvider(deps: {
  client: Pick<ApifyClient, "startRun">;
  actor: string;
  webhookUrl: string;
  buildInput?: (input: {
    industry: string;
    location: string;
    pincode?: string;
    maxListings: number;
  }) => Record<string, unknown>;
}): CampaignProvider {
  const buildInput =
    deps.buildInput ??
    ((input: { industry: string; location: string; pincode?: string; maxListings: number }) => ({
      searchStringsArray: [`${input.industry} ${input.location}`.trim()],
      locationQuery: input.pincode ? `${input.location} ${input.pincode}`.trim() : input.location,
      maxCrawledPlacesPerSearch: input.maxListings,
      skipClosedPlaces: true,
    }));
  return {
    async dispatch(input) {
      const maxTotalChargeUsd = Math.max(0.01, (input.amountMicroUsd ?? 0) / 1_000_000);
      try {
        const run = await deps.client.startRun({
          actor: deps.actor,
          input: buildInput(input),
          maxTotalChargeUsd,
          webhookUrl: deps.webhookUrl,
        });
        if (!run.id) {
          return { status: "uncertain", reason: "Provider did not return a run ID." };
        }
        return { status: "dispatched", providerOrderId: run.id };
      } catch (error) {
        const refused =
          error instanceof ApifyError &&
          error.status >= 400 &&
          error.status < 500 &&
          error.status !== 408;
        return {
          status: refused ? "rejected" : "uncertain",
          reason: error instanceof Error ? error.message.slice(0, 300) : "Provider error",
        };
      }
    },
  };
}

export type LeaseObservation = {
  state: "settled" | "partial" | "rejected" | "dispatched";
  providerRunId?: string;
  deliveredBusinessRows?: number;
  diagnosticRows?: number;
  newUsableFirms?: number;
  duplicateBusinessRows?: number;
  reason?: string;
};

const DAY_MS = 86_400_000;

function istDayOf(now: Date): string {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00+05:30`);
}

function dayOfWeek(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

function isWorkingDay(day: string, schedule: CampaignSchedule): boolean {
  const dow = dayOfWeek(day);
  if (schedule.holidays?.includes(day)) return false;
  if (schedule.weeklyDays?.length) return schedule.weeklyDays.includes(dow);
  return dow !== 0;
}

function nextWorkingDays(today: string, count: number, schedule: CampaignSchedule): string[] {
  const out: string[] = [];
  let cursor = dayStart(today).getTime();
  for (let i = 0; i < 370 && out.length < count; i++) {
    const day = new Date(cursor + 330 * 60_000).toISOString().slice(0, 10);
    if (isWorkingDay(day, schedule)) out.push(day);
    cursor += DAY_MS;
  }
  return out;
}

function pairKeyOf(segment: {
  industry: string;
  location: string;
  pincode?: string | null;
}): string {
  const base = `${segment.industry.trim().toLowerCase()}|${segment.location.trim().toLowerCase()}`;
  return segment.pincode ? `${base}|${segment.pincode.trim()}` : base;
}

function canManage(auth: AuthContext): boolean {
  return Boolean(auth.permissions["sourcing.manage"] || auth.permissions["sourcing.settings"]);
}

function managesAll(auth: AuthContext): boolean {
  return auth.user.roleName === "Admin" || auth.permissions["sourcing.manage"] === "all";
}

function assertManager(auth: AuthContext) {
  if (!canManage(auth)) {
    throw new AppError("forbidden", "You do not have permission to manage campaigns.");
  }
}

function campaignScope(auth: AuthContext): Prisma.SourcingCampaignPlanWhereInput {
  if (managesAll(auth)) return {};
  const teams = auth.permissions["sourcing.manage"] === "team" ? scopeTeamIds(auth) : [];
  const lines = auth.user.businessLineIds ?? [];
  return {
    teamId: { in: teams },
    ...(auth.user.isGuest || lines.length ? { businessLineId: { in: lines } } : {}),
  };
}

type PlanRow = Prisma.SourcingCampaignPlanGetPayload<{ include: { segments: true } }>;

export type CampaignFunds = { known: boolean; remainingMicroUsd: number | null };

export function createUnifiedCampaigns(
  prisma: PrismaClient,
  deps: {
    settings: SettingsService;
    provider?: CampaignProvider;
    /** Provider account funds check. Without it, funds are assumed not to block. */
    fundsProvider?: () => Promise<CampaignFunds>;
  },
) {
  async function funds(): Promise<CampaignFunds> {
    if (!deps.fundsProvider) return { known: true, remainingMicroUsd: null };
    try {
      return await deps.fundsProvider();
    } catch {
      return { known: false, remainingMicroUsd: null };
    }
  }

  async function automationEnabled(): Promise<boolean> {
    const row = await prisma.setting.findUnique({ where: { key: CAMPAIGN_SWITCH_KEY } });
    return switchSchema.parse(row?.value ?? {}).enabled;
  }

  async function workspaceBudget(): Promise<number | null> {
    const row = await prisma.setting.findUnique({ where: { key: WORKSPACE_BUDGET_KEY } });
    const parsed = z.object({ microUsd: z.number().int().min(0) }).safeParse(row?.value);
    return parsed.success ? parsed.data.microUsd : null;
  }

  function scheduleOf(plan: { schedule: Prisma.JsonValue }): CampaignSchedule {
    const parsed = campaignInputSchema.shape.schedule.safeParse(plan.schedule);
    return parsed.success ? parsed.data : {};
  }

  async function audit(
    auth: AuthContext | null,
    action: string,
    entityId: string,
    before: unknown,
    after: unknown,
    meta?: AuditMeta,
  ) {
    await writeAudit(prisma, {
      actorId: auth?.user.id ?? meta?.actorId ?? null,
      action,
      entity: "sourcing_campaign_plan",
      entityId,
      before,
      after,
      ip: meta?.ip,
      userAgent: meta?.userAgent,
    });
  }

  async function capacityPerDay(
    plan: Pick<PlanRow, "teamId" | "businessLineId">,
    schedule: CampaignSchedule,
  ): Promise<number> {
    if (schedule.dailySlots !== undefined) return schedule.dailySlots;
    const s = await deps.settings.sourcing();
    const agents = await prisma.user.findMany({
      where: {
        status: "active",
        isBreakGlass: false,
        sourcingPaused: false,
        roleRef: { name: { in: ["Lead gen agent", "Lead gen team lead"] } },
        businessLineIds: { has: plan.businessLineId },
        ...(plan.teamId ? { teamId: plan.teamId } : {}),
      },
      select: profileSelect,
    });
    return agents.reduce((sum, u) => sum + effectiveProfile(u, s.defaultLineId).allowance, 0);
  }

  async function estimateFor(plan: PlanRow, shortage: number): Promise<YieldEstimate> {
    const linked = plan.savedSearchId
      ? await prisma.sourcingRun.findMany({
          where: { searchId: plan.savedSearchId, status: "succeeded" },
          orderBy: { createdAt: "desc" },
          take: 10,
          select: { created: true, deliveredRows: true, placesFound: true, diagnosticRows: true },
        })
      : [];
    const batches = linked
      .map((r) => ({
        newUsableFirms: r.created,
        deliveredBusinessRows: r.deliveredRows > 0 ? r.deliveredRows : r.placesFound,
        diagnosticRows: r.diagnosticRows,
      }))
      .reverse();
    return estimateRawRows({ batches, shortage });
  }

  async function forecastFor(plan: PlanRow, today: string) {
    const schedule = scheduleOf(plan);
    const reserveDays = schedule.reserveDays ?? 2;
    const workingDays = nextWorkingDays(today, reserveDays, schedule);
    const daily = await capacityPerDay(plan, schedule);
    const openOwned = await prisma.prospect.count({
      where: {
        businessLineId: plan.businessLineId,
        operation: "human",
        status: { in: ["assigned", "retry", "follow_up"] },
        ...(plan.teamId ? { owner: { teamId: plan.teamId } } : {}),
      },
    });
    const unfilled = workingDays.map((_, i) => (i === 0 ? Math.max(0, daily - openOwned) : daily));
    // Compatible stock only: the line's website rule and not expired (§6, T14).
    const line = await prisma.businessLine.findUnique({
      where: { id: plan.businessLineId },
      select: { websiteRule: true },
    });
    const websiteFilter =
      line?.websiteRule === "with"
        ? { domain: { not: null } }
        : line?.websiteRule === "without"
          ? { domain: null }
          : {};
    const usableInStock = await prisma.prospect.count({
      where: {
        businessLineId: plan.businessLineId,
        operation: "human",
        status: "pool",
        ...websiteFilter,
        AND: [
          { OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
          ...(plan.teamId ? [{ OR: [{ strictTeamId: null }, { strictTeamId: plan.teamId }] }] : []),
        ],
      },
    });
    const pendingReview = await prisma.prospect.count({
      where: {
        businessLineId: plan.businessLineId,
        operation: "human",
        status: "review",
        ...(plan.teamId ? { search: { strictTeamId: plan.teamId } } : {}),
      },
    });
    const supply = forecastSupply({
      unfilledSlotsByDay: unfilled,
      usableInStock,
      pendingReview,
    });
    const estimate = await estimateFor(plan, supply.shortage);
    const now = new Date();
    const rotation = rotatePairs(
      plan.segments
        .filter((s) => s.enabled && !s.held)
        .map((s) => ({
          id: s.id,
          pairKey: s.pairKey,
          lastSearchedAt: s.lastSearchedAt,
          usableYield: null,
          costPerUsable: null,
        })),
    );
    const held = plan.segments
      .filter((s) => s.held)
      .map((s) => ({ segmentId: s.id, pairKey: s.pairKey, reason: s.holdReason ?? "Held" }));
    return {
      asOf: now.toISOString(),
      today,
      workingDays,
      capacityPerDay: daily,
      unfilledSlotsByDay: unfilled,
      usableInStock,
      pendingReview,
      demand: supply.demand,
      compatibleAvailable: supply.compatibleAvailable,
      shortage: supply.shortage,
      estimate,
      rotation: rotation.map((r) => ({ segmentId: r.id, pairKey: r.pairKey })),
      held,
    };
  }

  async function blockersFor(plan: PlanRow, today: string): Promise<CampaignBlocker[]> {
    const blockers: CampaignBlocker[] = [];
    const line = await prisma.businessLine.findUnique({
      where: { id: plan.businessLineId },
      select: { id: true },
    });
    if (!line) blockers.push({ code: "line_missing", message: "Business line not found." });
    if (plan.teamId) {
      const team = await prisma.team.findUnique({
        where: { id: plan.teamId },
        select: { id: true },
      });
      if (!team) blockers.push({ code: "team_missing", message: "Receiving team not found." });
    }
    if (!plan.segments.some((s) => s.enabled && !s.held)) {
      blockers.push({
        code: "no_pairs",
        message: "No permitted enabled pair. Add or reset a pair.",
      });
    }
    const schedule = scheduleOf(plan);
    if (plan.mode !== "one_time" && !(schedule.rateMicroUsd && schedule.rateMicroUsd > 0)) {
      blockers.push({ code: "no_approved_price", message: "No approved price for a paid batch." });
    }
    if (schedule.rateMicroUsd === 0) {
      blockers.push({ code: "zero_spend", message: "Spending ceiling is zero: research only." });
    }
    if (plan.mode !== "one_time" && !(await automationEnabled())) {
      blockers.push({
        code: "automation_off",
        message: "Automation switch is off. Activate it before scheduled buying.",
      });
    }
    const availableFunds = await funds();
    if (!availableFunds.known) {
      blockers.push({
        code: "funds_unknown",
        message: "Provider funds are unknown. Confirm available credit before automated spend.",
      });
    } else if (availableFunds.remainingMicroUsd !== null) {
      const batchCost =
        schedule.rateMicroUsd && schedule.rateMicroUsd > 0
          ? Math.min(100, Math.max(1, plan.maxListingsPerBatch)) * schedule.rateMicroUsd
          : 0;
      if (batchCost > availableFunds.remainingMicroUsd) {
        blockers.push({
          code: "funds_short",
          message: "Provider funds are below the approved batch charge.",
        });
      }
    }
    const legacy = await prisma.savedSearch.count({
      where: {
        businessLineId: plan.businessLineId,
        paused: false,
        OR: [{ schedule: { not: "off" } }, { autoRefill: true }],
      },
    });
    if (legacy > 0) {
      blockers.push({
        code: "legacy_overlap",
        message: "Legacy schedule or refill shares this line. Run cutover before buying.",
      });
    }
    const month = today.slice(0, 7);
    const others = await prisma.sourcingCampaignPlan.findMany({
      where: {
        id: { not: plan.id },
        businessLineId: plan.businessLineId,
        status: { in: ["active", "paused"] },
      },
      select: { id: true, monthlyBudgetMicroUsd: true, schedule: true },
    });
    const lineCap = schedule.lineMonthlyBudgetMicroUsd;
    if (lineCap !== undefined) {
      const committed = others.reduce((n, p) => n + (p.monthlyBudgetMicroUsd ?? 0), 0);
      if (committed + (plan.monthlyBudgetMicroUsd ?? 0) > lineCap) {
        blockers.push({
          code: "line_cap",
          message: "Shared line monthly cap would be exceeded by active campaigns.",
        });
      }
    }
    const wsCap = await workspaceBudget();
    if (wsCap !== null) {
      const allActive = await prisma.sourcingCampaignPlan.findMany({
        where: { status: { in: ["active", "paused"] }, id: { not: plan.id } },
        select: { monthlyBudgetMicroUsd: true },
      });
      const committed = allActive.reduce((n, p) => n + (p.monthlyBudgetMicroUsd ?? 0), 0);
      if (committed + (plan.monthlyBudgetMicroUsd ?? 0) > wsCap) {
        blockers.push({
          code: "workspace_cap",
          message: "Workspace campaign cap would be exceeded by active campaigns.",
        });
      }
    }
    const settled = await prisma.budgetLedger.aggregate({
      where: { provider: "apify", day: { startsWith: month } },
      _sum: { amount: true },
    });
    const spent = Number(settled._sum.amount ?? 0);
    if (plan.monthlyBudgetMicroUsd !== null && spent >= plan.monthlyBudgetMicroUsd) {
      blockers.push({ code: "monthly_budget_spent", message: "Monthly campaign budget is used." });
    }
    return blockers;
  }

  async function getPlanFor(auth: AuthContext, id: string): Promise<PlanRow> {
    assertManager(auth);
    const plan = await prisma.sourcingCampaignPlan.findFirst({
      where: { id, AND: [campaignScope(auth)] },
      include: { segments: { orderBy: { pairKey: "asc" } } },
    });
    if (!plan) throw new AppError("not_found", "Campaign plan not found.");
    return plan;
  }

  async function validateDestination(
    auth: AuthContext,
    input: z.infer<typeof campaignInputSchema>,
  ) {
    if (input.teamId === undefined)
      input.teamId = managesAll(auth) ? null : (auth.user.teamId ?? scopeTeamIds(auth)[0] ?? null);
    const allowed = campaignScope(auth);
    if (
      (!managesAll(auth) &&
        (!input.teamId ||
          auth.permissions["sourcing.manage"] !== "team" ||
          !scopeTeamIds(auth).includes(input.teamId))) ||
      (allowed.businessLineId && !(auth.user.businessLineIds ?? []).includes(input.businessLineId))
    )
      throw new AppError("forbidden", "Choose a business line and team within your scope.");
    if (!(await prisma.businessLine.count({ where: { id: input.businessLineId, active: true } })))
      throw new AppError("validation_failed", "Choose an active business line.");
    if (input.teamId && !(await prisma.team.count({ where: { id: input.teamId, active: true } })))
      throw new AppError("validation_failed", "Choose an active team.");
    if (input.savedSearchId || input.versionId) {
      const version = input.versionId
        ? await prisma.searchVersion.findUnique({
            where: { id: input.versionId },
            select: { searchId: true },
          })
        : null;
      const searchId = input.savedSearchId ?? version?.searchId;
      if (
        !searchId ||
        (input.versionId && version?.searchId !== searchId) ||
        !(await prisma.savedSearch.count({
          where: {
            id: searchId,
            businessLineId: input.businessLineId,
            ...(managesAll(auth) ? {} : { strictTeamId: input.teamId }),
          },
        }))
      )
        throw new AppError(
          "validation_failed",
          "Choose a search and version from the campaign's scope.",
        );
      input.savedSearchId = searchId;
    }
  }

  return {
    async list(auth: AuthContext) {
      assertManager(auth);
      return prisma.sourcingCampaignPlan.findMany({
        where: campaignScope(auth),
        include: { segments: { orderBy: { pairKey: "asc" } } },
        orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
      });
    },

    async get(auth: AuthContext, id: string) {
      assertManager(auth);
      return getPlanFor(auth, id);
    },

    /** Wizard preview: real scope, forecast, estimate, rotation and blockers; never submits. */
    async preview(auth: AuthContext, raw: unknown, now = new Date()) {
      assertManager(auth);
      const input = campaignInputSchema.parse(raw);
      if (input.id) await getPlanFor(auth, input.id);
      await validateDestination(auth, input);
      const today = istDayOf(now);
      const pairKeys = new Set<string>();
      for (const s of input.segments) {
        const key = pairKeyOf(s);
        if (pairKeys.has(key)) {
          throw new AppError(
            "validation_failed",
            "Each industry and location pair must be unique.",
          );
        }
        pairKeys.add(key);
      }
      const segments = input.segments.map((s) => ({
        id: `preview-${pairKeyOf(s)}`,
        pairKey: pairKeyOf(s),
        enabled: true,
        held: false,
        holdReason: null,
        lastSearchedAt: null,
        planId: input.id ?? "preview",
        industry: s.industry,
        location: s.location,
        pincode: s.pincode ?? null,
        createdAt: now,
        updatedAt: now,
      }));
      const fakePlan = {
        id: input.id ?? "preview",
        name: input.name,
        businessLineId: input.businessLineId,
        teamId: input.teamId ?? null,
        mode: input.mode,
        status: "draft",
        savedSearchId: input.savedSearchId ?? null,
        versionId: input.versionId ?? null,
        provider: input.provider,
        maxListingsPerBatch: input.maxListingsPerBatch,
        maxPaidBatchesPerDay: input.maxPaidBatchesPerDay,
        dailyBudgetMicroUsd: input.dailyBudgetMicroUsd ?? null,
        monthlyBudgetMicroUsd: input.monthlyBudgetMicroUsd ?? null,
        revision: 1,
        approvedById: null,
        approvedAt: null,
        pausedAt: null,
        stoppedAt: null,
        schedule: input.schedule as unknown as Prisma.JsonValue,
        createdById: null,
        createdAt: now,
        updatedAt: now,
        segments,
      } satisfies PlanRow;
      const forecast = await forecastFor(fakePlan, today);
      const blockers = await blockersFor(fakePlan, today);
      const switchOn = await automationEnabled();
      const rate = input.schedule.rateMicroUsd ?? 0;
      const maxCharge = rate * input.maxListingsPerBatch;
      return {
        asOf: now.toISOString(),
        destination: { businessLineId: input.businessLineId, teamId: input.teamId ?? null },
        scope: {
          pairs: segments.map((s) => s.pairKey),
          websiteRule: "Inherited from the line's approved source; never weakened.",
          phoneRule: "Business phone required; strict person requirement only when supported.",
          personRequirement: input.schedule.personRequirement ?? null,
        },
        researchOnly: input.mode === "one_time" || !switchOn,
        automationSwitchOn: switchOn,
        allowed: blockers.length === 0,
        blockers,
        maxListingsPerBatch: input.maxListingsPerBatch,
        maxPaidBatchesPerDay: input.maxPaidBatchesPerDay,
        estimate: forecast.estimate,
        maxAuthorizedChargeMicroUsd: maxCharge,
        budgetLeftMicroUsd: {
          daily: input.dailyBudgetMicroUsd ?? null,
          monthly: input.monthlyBudgetMicroUsd ?? null,
        },
        forecast,
      };
    },

    async save(auth: AuthContext, raw: unknown, meta: AuditMeta) {
      assertManager(auth);
      const input = campaignInputSchema.parse(raw);
      const existing = input.id ? await getPlanFor(auth, input.id) : null;
      await validateDestination(auth, input);
      if (existing && ["archived"].includes(existing.status)) {
        throw new AppError(
          "validation_failed",
          "Archived plans cannot be edited. Create a new plan.",
        );
      }
      const pairs = input.segments.map((s) => ({
        pairKey: pairKeyOf(s),
        industry: s.industry,
        location: s.location,
        pincode: s.pincode ?? null,
      }));
      if (new Set(pairs.map((p) => p.pairKey)).size !== pairs.length) {
        throw new AppError("validation_failed", "Each industry and location pair must be unique.");
      }
      const material = existing
        ? JSON.stringify({
            line: existing.businessLineId,
            team: existing.teamId,
            mode: existing.mode,
            provider: existing.provider,
            maxListings: existing.maxListingsPerBatch,
            maxBatches: existing.maxPaidBatchesPerDay,
            daily: existing.dailyBudgetMicroUsd,
            monthly: existing.monthlyBudgetMicroUsd,
            schedule: existing.schedule,
            pairs: existing.segments.map((s) => s.pairKey).sort(),
          }) !==
          JSON.stringify({
            line: input.businessLineId,
            team: input.teamId,
            mode: input.mode,
            provider: input.provider,
            maxListings: input.maxListingsPerBatch,
            maxBatches: input.maxPaidBatchesPerDay,
            daily: input.dailyBudgetMicroUsd ?? null,
            monthly: input.monthlyBudgetMicroUsd ?? null,
            schedule: input.schedule,
            pairs: pairs.map((p) => p.pairKey).sort(),
          })
        : false;
      const data = {
        name: input.name,
        businessLineId: input.businessLineId,
        teamId: input.teamId,
        mode: input.mode,
        savedSearchId: input.savedSearchId ?? null,
        versionId: input.versionId ?? null,
        provider: input.provider,
        maxListingsPerBatch: input.maxListingsPerBatch,
        maxPaidBatchesPerDay: input.maxPaidBatchesPerDay,
        dailyBudgetMicroUsd: input.dailyBudgetMicroUsd ?? null,
        monthlyBudgetMicroUsd: input.monthlyBudgetMicroUsd ?? null,
        schedule: input.schedule as unknown as Prisma.InputJsonValue,
      };
      const saved = await prisma.$transaction(async (tx) => {
        let plan: PlanRow;
        if (existing) {
          const oldKeys = new Map(existing.segments.map((s) => [s.pairKey, s]));
          await tx.sourcingCampaignSegment.deleteMany({
            where: { planId: existing.id, pairKey: { notIn: pairs.map((p) => p.pairKey) } },
          });
          for (const p of pairs) {
            const old = oldKeys.get(p.pairKey);
            if (old) {
              await tx.sourcingCampaignSegment.update({
                where: { id: old.id },
                data: { industry: p.industry, location: p.location, pincode: p.pincode },
              });
            } else {
              await tx.sourcingCampaignSegment.create({ data: { ...p, planId: existing.id } });
            }
          }
          plan = await tx.sourcingCampaignPlan.update({
            where: { id: existing.id },
            data: {
              ...data,
              // A changed scope or price needs renewed approval and returns to draft.
              ...(material
                ? {
                    revision: existing.revision + 1,
                    status: "draft",
                    approvedAt: null,
                    approvedById: null,
                  }
                : {}),
            },
            include: { segments: { orderBy: { pairKey: "asc" } } },
          });
        } else {
          plan = await tx.sourcingCampaignPlan.create({
            data: {
              ...data,
              createdById: auth.user.id,
              segments: { create: pairs },
            },
            include: { segments: { orderBy: { pairKey: "asc" } } },
          });
        }
        await writeAudit(tx, {
          actorId: auth.user.id,
          action: existing ? "campaign_plan.update" : "campaign_plan.create",
          entity: "sourcing_campaign_plan",
          entityId: plan.id,
          before: existing,
          after: plan,
          ip: meta.ip,
          userAgent: meta.userAgent,
        });
        return plan;
      });
      return saved;
    },

    async activate(auth: AuthContext, id: string, expectedRevision: number, meta: AuditMeta) {
      assertManager(auth);
      const plan = await getPlanFor(auth, id);
      if (plan.revision !== expectedRevision) {
        throw new AppError(
          "conflict",
          "The plan changed. Review the latest revision and approve it.",
        );
      }
      if (plan.status !== "draft" && plan.status !== "paused") {
        throw new AppError("validation_failed", "Only draft or paused plans can be activated.");
      }
      const today = istDayOf(new Date());
      const blockers = await blockersFor(plan, today);
      const hard = blockers.filter((b) => !["automation_off", "legacy_overlap"].includes(b.code));
      if (plan.mode === "automatic" || plan.mode === "assisted") {
        // Conflicting schedulers must be resolved explicitly before responsibility transfers.
        const overlap = blockers.find((b) => b.code === "legacy_overlap");
        if (overlap) throw new AppError("conflict", overlap.message);
      }
      if (hard.length)
        throw new AppError("validation_failed", hard.map((b) => b.message).join(" "));
      const saved = await prisma.sourcingCampaignPlan.update({
        where: { id },
        data: {
          status: "active",
          approvedById: auth.user.id,
          approvedAt: new Date(),
          pausedAt: null,
        },
        include: { segments: true },
      });
      await audit(auth, "campaign_plan.activate", id, plan, saved, meta);
      return saved;
    },

    async pause(auth: AuthContext, id: string, meta: AuditMeta) {
      assertManager(auth);
      const plan = await getPlanFor(auth, id);
      if (plan.status !== "active")
        throw new AppError("validation_failed", "Only active plans can be paused.");
      const saved = await prisma.sourcingCampaignPlan.update({
        where: { id },
        data: { status: "paused", pausedAt: new Date() },
        include: { segments: true },
      });
      await audit(auth, "campaign_plan.pause", id, plan, saved, meta);
      return saved;
    },

    async resume(auth: AuthContext, id: string, meta: AuditMeta) {
      assertManager(auth);
      const plan = await getPlanFor(auth, id);
      if (plan.status !== "paused")
        throw new AppError("validation_failed", "Only paused plans can be resumed.");
      const saved = await prisma.sourcingCampaignPlan.update({
        where: { id },
        data: { status: "active", pausedAt: null },
        include: { segments: true },
      });
      await audit(auth, "campaign_plan.resume", id, plan, saved, meta);
      return saved;
    },

    /** Stop future purchases without touching existing prospects, tasks or follow-ups. */
    async stop(auth: AuthContext, id: string, meta: AuditMeta) {
      assertManager(auth);
      const plan = await getPlanFor(auth, id);
      if (!["active", "paused"].includes(plan.status)) {
        throw new AppError("validation_failed", "Only active or paused plans can be stopped.");
      }
      const saved = await prisma.sourcingCampaignPlan.update({
        where: { id },
        data: { status: "completed", stoppedAt: new Date() },
        include: { segments: true },
      });
      await audit(auth, "campaign_plan.stop", id, plan, saved, meta);
      return saved;
    },

    async archive(auth: AuthContext, id: string, meta: AuditMeta) {
      assertManager(auth);
      const plan = await getPlanFor(auth, id);
      if (!["draft", "paused", "completed"].includes(plan.status)) {
        throw new AppError("validation_failed", "Pause or stop the plan before archiving.");
      }
      const saved = await prisma.sourcingCampaignPlan.update({
        where: { id },
        data: { status: "archived" },
        include: { segments: true },
      });
      await audit(auth, "campaign_plan.archive", id, plan, saved, meta);
      return saved;
    },

    /** One bounded order for one plan, working date, slot and pair (T14/T15). */
    async dispatchBatch(
      planId: string,
      opts: { now?: Date; provider?: CampaignProvider; auth?: AuthContext; force?: boolean } = {},
    ) {
      const now = opts.now ?? new Date();
      const today = istDayOf(now);
      const plan = opts.auth
        ? await getPlanFor(opts.auth, planId)
        : await prisma.sourcingCampaignPlan.findUnique({
            where: { id: planId },
            include: { segments: true },
          });
      if (!plan) throw new AppError("not_found", "Campaign plan not found.");
      if (plan.status !== "active") {
        return { status: "blocked" as const, reasons: ["Plan is not active."], lease: null };
      }
      const schedule = scheduleOf(plan);
      if (!isWorkingDay(today, schedule)) {
        return { status: "blocked" as const, reasons: ["Not a working day."], lease: null };
      }
      const hourIst = new Date(now.getTime() + 330 * 60_000).getUTCHours();
      if (!opts.force && hourIst < 7) {
        return {
          status: "blocked" as const,
          reasons: ["Planning runs from 07:00 IST. Forecast only before that."],
          lease: null,
        };
      }
      if (!(await automationEnabled())) {
        return { status: "blocked" as const, reasons: ["Automation switch is off."], lease: null };
      }
      const legacy = await prisma.savedSearch.count({
        where: {
          businessLineId: plan.businessLineId,
          paused: false,
          OR: [{ schedule: { not: "off" } }, { autoRefill: true }],
        },
      });
      if (legacy > 0) {
        return {
          status: "blocked" as const,
          reasons: ["Legacy schedule overlap: run cutover before buying."],
          lease: null,
        };
      }
      const leasesToday = await prisma.sourcingCampaignLease.findMany({
        where: { planId, workingDate: today },
        orderBy: [{ slot: "asc" }, { id: "asc" }],
      });
      const outstanding = leasesToday.find((l) =>
        ["reserved", "dispatched", "uncertain"].includes(l.state),
      );
      if (outstanding?.state === "uncertain") {
        return {
          status: "waiting" as const,
          reasons: ["An uncertain batch must settle before another purchase."],
          lease: outstanding,
        };
      }
      if (outstanding) return { status: "existing" as const, reasons: [], lease: outstanding };
      const paidToday = leasesToday.filter((l) => !["released", "failed"].includes(l.state)).length;
      if (paidToday >= plan.maxPaidBatchesPerDay) {
        return {
          status: "blocked" as const,
          reasons: ["Daily paid batch cap reached."],
          lease: null,
        };
      }
      const forecast = await forecastFor(plan, today);
      if (forecast.shortage <= 0) {
        return {
          status: "blocked" as const,
          reasons: ["No shortage: compatible available supply covers demand."],
          lease: null,
        };
      }
      if (forecast.estimate.hold) {
        return { status: "blocked" as const, reasons: [forecast.estimate.reason], lease: null };
      }
      if (forecast.estimate.rawEstimate === null || forecast.estimate.rawEstimate <= 0) {
        return {
          status: "blocked" as const,
          reasons: [forecast.estimate.reason],
          lease: null,
        };
      }
      if (!schedule.rateMicroUsd || schedule.rateMicroUsd <= 0) {
        return {
          status: "blocked" as const,
          reasons: ["No approved price for a paid batch."],
          lease: null,
        };
      }
      const requested = Math.min(100, Math.max(1, plan.maxListingsPerBatch));
      const amountMicroUsd = requested * schedule.rateMicroUsd;
      const availableFunds = await funds();
      if (!availableFunds.known) {
        return {
          status: "blocked" as const,
          reasons: ["Provider funds are unknown. Confirm available credit before a paid batch."],
          lease: null,
        };
      }
      if (
        availableFunds.remainingMicroUsd !== null &&
        availableFunds.remainingMicroUsd < amountMicroUsd
      ) {
        return {
          status: "blocked" as const,
          reasons: ["Provider funds are below the approved batch charge."],
          lease: null,
        };
      }
      const committedDay = leasesToday
        .filter((l) =>
          ["reserved", "dispatched", "uncertain", "settled", "partial"].includes(l.state),
        )
        .reduce((n, l) => n + (l.amountMicroUsd ?? 0), 0);
      if (
        plan.dailyBudgetMicroUsd !== null &&
        committedDay + amountMicroUsd > plan.dailyBudgetMicroUsd
      ) {
        return {
          status: "blocked" as const,
          reasons: ["Daily budget cap would be exceeded."],
          lease: null,
        };
      }
      const month = today.slice(0, 7);
      const committedMonth = await prisma.sourcingCampaignLease.findMany({
        where: {
          planId,
          workingDate: { startsWith: month },
          state: { in: ["reserved", "dispatched", "uncertain", "settled", "partial"] },
        },
        select: { amountMicroUsd: true },
      });
      const spentMonth = committedMonth.reduce((n, l) => n + (l.amountMicroUsd ?? 0), 0);
      if (
        plan.monthlyBudgetMicroUsd !== null &&
        spentMonth + amountMicroUsd > plan.monthlyBudgetMicroUsd
      ) {
        return {
          status: "blocked" as const,
          reasons: ["Monthly budget cap would be exceeded."],
          lease: null,
        };
      }
      const wsCap = await workspaceBudget();
      if (wsCap !== null) {
        const all = await prisma.sourcingCampaignLease.findMany({
          where: {
            workingDate: { startsWith: month },
            state: { in: ["reserved", "dispatched", "uncertain", "settled", "partial"] },
          },
          select: { amountMicroUsd: true },
        });
        const total = all.reduce((n, l) => n + (l.amountMicroUsd ?? 0), 0);
        if (total + amountMicroUsd > wsCap) {
          return {
            status: "blocked" as const,
            reasons: ["Workspace campaign cap would be exceeded."],
            lease: null,
          };
        }
      }
      const pair = forecast.rotation.find((r) => {
        const seg = plan.segments.find((s) => s.id === r.segmentId);
        return seg && seg.enabled && !seg.held && !leasesToday.some((l) => l.pairId === seg.id);
      });
      if (!pair) {
        return {
          status: "blocked" as const,
          reasons: ["All permitted pairs are exhausted or held for today. Reset or add a pair."],
          lease: null,
        };
      }
      const segment = plan.segments.find((s) => s.id === pair.segmentId);
      if (!segment) {
        return { status: "blocked" as const, reasons: ["Selected pair not found."], lease: null };
      }
      const slot = paidToday + 1;
      const orderKey = providerOrderKey({
        planId,
        revision: plan.revision,
        slot,
        pairId: segment.id,
        workingDate: today,
      });
      let lease;
      try {
        lease = await prisma.sourcingCampaignLease.create({
          data: {
            planId,
            workingDate: today,
            revision: plan.revision,
            slot,
            pairId: segment.id,
            orderKey,
            provider: plan.provider,
            state: "reserved",
            amountMicroUsd,
            expiresAt: new Date(now.getTime() + 30 * 60_000),
            quoteFingerprint: `${plan.revision}:${amountMicroUsd}:${today}`,
          },
        });
      } catch (err) {
        // Same order key already exists: return the receipt instead of a second order.
        const existing = await prisma.sourcingCampaignLease.findUnique({ where: { orderKey } });
        if (existing) return { status: "existing" as const, reasons: [], lease: existing };
        throw err;
      }
      const provider = opts.provider ?? deps.provider ?? fakeCampaignProvider;
      let outcome: Awaited<ReturnType<CampaignProvider["dispatch"]>>;
      try {
        outcome = await provider.dispatch({
          orderKey,
          planId,
          industry: segment.industry,
          location: segment.location,
          pincode: segment.pincode ?? undefined,
          maxListings: requested,
          amountMicroUsd,
        });
      } catch {
        // Uncertain start: keep the hold and reconcile before any retry.
        outcome = { status: "uncertain", reason: "Provider did not confirm the order." };
      }
      const updated = await prisma.sourcingCampaignLease.update({
        where: { id: lease.id },
        data:
          outcome.status === "dispatched"
            ? { state: "dispatched", providerOrderId: outcome.providerOrderId ?? null }
            : outcome.status === "rejected"
              ? { state: "released" }
              : { state: "uncertain" },
      });
      if (outcome.status === "dispatched") {
        await prisma.sourcingCampaignSegment.update({
          where: { id: segment.id },
          data: { lastSearchedAt: now },
        });
      }
      await audit(opts.auth ?? null, "campaign_plan.dispatch", planId, null, updated);
      return {
        status: outcome.status === "dispatched" ? ("dispatched" as const) : outcome.status,
        reasons: outcome.reason ? [outcome.reason] : [],
        lease: updated,
      };
    },

    /** Webhook/poll reconciliation. Replays do not double-count a settled order (T15). */
    async reconcile(leaseId: string, obs: LeaseObservation, auth?: AuthContext) {
      if (auth && !auth.permissions["sourcing.settings"])
        throw new AppError(
          "forbidden",
          "Sourcing settings permission is required to reconcile provider orders.",
        );
      const lease = await prisma.sourcingCampaignLease.findUnique({ where: { id: leaseId } });
      if (!lease) throw new AppError("not_found", "Campaign order not found.");
      if (lease.state === "settled" || lease.state === "released") {
        return { lease, changed: false };
      }
      // A replayed partial report is the same observation, not a second result.
      if (lease.state === "partial" && obs.state === "partial") {
        return { lease, changed: false };
      }
      let state: string;
      if (obs.state === "rejected") state = "released";
      else if (obs.state === "dispatched") state = "dispatched";
      else if (obs.state === "partial") state = "partial";
      else state = "settled";
      const updated = await prisma.sourcingCampaignLease.update({
        where: { id: leaseId },
        data: {
          state,
          ...(obs.providerRunId ? { providerRunId: obs.providerRunId } : {}),
        },
      });
      if (
        (state === "settled" || state === "partial") &&
        obs.deliveredBusinessRows !== undefined &&
        obs.newUsableFirms !== undefined &&
        obs.duplicateBusinessRows !== undefined
      ) {
        const verdict = shouldHoldPair({
          deliveredBusinessRows: obs.deliveredBusinessRows,
          newUsableFirms: obs.newUsableFirms,
          duplicateBusinessRows: obs.duplicateBusinessRows,
        });
        if (verdict.hold) {
          await prisma.sourcingCampaignSegment.update({
            where: { id: lease.pairId },
            data: { held: true, holdReason: verdict.reason ?? "Held after settled sample" },
          });
        }
      }
      await audit(auth ?? null, "campaign_lease.reconcile", lease.planId, lease, updated);
      return { lease: updated, changed: true };
    },

    /** Reviewed reset of a held pair with a reason; never automatic. */
    async resetHold(auth: AuthContext, segmentId: string, reason: string) {
      assertManager(auth);
      const segment = await prisma.sourcingCampaignSegment.findUnique({ where: { id: segmentId } });
      if (!segment) throw new AppError("not_found", "Campaign pair not found.");
      await getPlanFor(auth, segment.planId);
      if (reason.trim().length < 3) {
        throw new AppError("validation_failed", "Give a reason for the reset.");
      }
      const updated = await prisma.sourcingCampaignSegment.update({
        where: { id: segmentId },
        data: { held: false, holdReason: null },
      });
      await audit(auth, "campaign_segment.reset_hold", segment.planId, segment, {
        ...updated,
        reason,
      });
      return updated;
    },

    /**
     * Scheduler tick for active automatic plans (07:00 IST preparation on working days). Planning
     * is allowed before 09:00; actual buying is bounded by caps, switch and cutover checks.
     */
    async tick(now = new Date(), opts: { provider?: CampaignProvider } = {}) {
      const plans = await prisma.sourcingCampaignPlan.findMany({
        where: { status: "active", mode: { in: ["automatic", "assisted", "one_time"] } },
        select: { id: true },
      });
      const results = [];
      for (const p of plans) {
        results.push({ planId: p.id, ...(await this.dispatchBatch(p.id, { ...opts, now })) });
      }
      // Stale reserved leases become uncertain holds; never retry a paid submission blindly.
      const stale = await prisma.sourcingCampaignLease.findMany({
        where: { state: "reserved", expiresAt: { lt: now } },
        select: { id: true },
      });
      for (const l of stale) {
        await prisma.sourcingCampaignLease.update({
          where: { id: l.id },
          data: { state: "uncertain" },
        });
      }
      return { asOf: now.toISOString(), results, staleHeld: stale.length };
    },

    /** Cutover overlap report and explicit pause of legacy schedulers/refill on a line (§6, T19). */
    async cutover(auth: AuthContext, lineId: string, acknowledge: boolean, meta: AuditMeta) {
      if (!auth.permissions["sourcing.settings"])
        throw new AppError(
          "forbidden",
          "Sourcing settings permission is required to pause legacy schedules.",
        );
      const legacy = await prisma.savedSearch.findMany({
        where: {
          businessLineId: lineId,
          paused: false,
          OR: [{ schedule: { not: "off" } }, { autoRefill: true }],
        },
        select: { id: true, name: true, schedule: true, autoRefill: true, paused: true },
      });
      const plans = await prisma.sourcingCampaignPlan.findMany({
        where: { businessLineId: lineId },
        select: { id: true, name: true, status: true, mode: true },
      });
      if (legacy.length && !acknowledge) {
        throw new AppError(
          "conflict",
          "Legacy schedules or refill overlap this line. Acknowledge the overlap to pause legacy schedules before unified buying.",
        );
      }
      if (legacy.length) {
        await prisma.savedSearch.updateMany({
          where: { id: { in: legacy.map((l) => l.id) } },
          data: { paused: true },
        });
        await writeAudit(prisma, {
          actorId: auth.user.id,
          action: "campaign_plan.cutover_pause_legacy",
          entity: "business_line",
          entityId: lineId,
          before: legacy,
          after: { paused: legacy.map((l) => l.id) },
          ip: meta.ip,
          userAgent: meta.userAgent,
        });
      }
      return {
        lineId,
        legacyPaused: legacy.map((l) => l.id),
        plans,
        // Draft plans stay draft: nothing is auto-enabled by cutover.
        autoEnabled: false,
      };
    },
  };
}
