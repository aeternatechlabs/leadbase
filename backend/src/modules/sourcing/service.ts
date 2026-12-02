import type { Prisma, PrismaClient } from "@leadbase/db";
import {
  APIFY_MIN_RUN_CAP_USD,
  GOOGLE_MAPS_ACTOR,
  can,
  googleCategories,
  lineStageSchema,
  prospectStatuses,
  teamCallOutcomeSchema,
  worksProspects,
  type TeamCallOutcome,
} from "@leadbase/shared";
import { z } from "zod";
import { ApifyError, type ApifyClient, type ApifyPlace } from "../../integrations/apify.js";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { toCsv } from "../../lib/csv.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { Logger } from "../../lib/logger.js";
import type { AuthContext } from "../auth/types.js";
import type { NotificationService } from "../notifications/service.js";
import type { SettingsService } from "../settings/service.js";
import type { SourcingSettings } from "../settings/schema.js";
import { istDay } from "../whatsapp/rules.js";
import { applyProspectOutcome } from "./outcomes.js";
import {
  actorInput,
  decidePlace,
  estimateMicroUsd,
  getMoreAllowance,
  istMonth,
  istTime,
  istWeekday,
  pincodeOf,
  placePhone,
  planDistribution,
  runBlock,
  websiteDomain,
  type KnownKeys,
} from "./rules.js";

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
  categories: trimmedList(20, 80)
    .min(1, "Add at least one Google category.")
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
  website: z.enum(["all", "with", "without"]).default("all"),
  maxPlaces: z.number().int().min(1).max(1000).optional(),
  skipClosed: z.boolean().default(true),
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

/** Prospect list filters (§11.5 step 4, §12). "has phone" is on unless the URL says otherwise. */
export const prospectQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  phone: z.enum(["yes", "no", "any"]).default("yes"),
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
  sort: z
    .enum(["-createdAt", "createdAt", "name", "-rating", "-reviewCount", "-lastActivityAt"])
    .default("-createdAt"),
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
});

export const agentInputSchema = z.object({
  businessLineIds: z.array(z.string().min(1).max(64)).max(10).optional(),
  onDuty: z.boolean().optional(),
  sourcingPaused: z.boolean().optional(),
  dailyLimitOverride: z.number().int().min(0).max(500).nullable().optional(),
});

export const outcomeInputSchema = z
  .object({
    outcome: teamCallOutcomeSchema,
    callbackAt: z.coerce.date().optional(),
  })
  .refine((v) => v.outcome !== "callback" || v.callbackAt, {
    error: "Choose when to call back.",
    path: ["callbackAt"],
  });

export const assignInputSchema = z.object({
  ids: z.array(z.string().min(1).max(64)).min(1).max(500),
  ownerId: z.string().min(1).max(64).nullable(),
});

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
  },
) {
  const { settings, notifications, logger } = deps;

  // ---------- Helpers ----------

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
    const spent = await monthSpentMicro(prisma, now);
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

  async function lineIds(): Promise<string[]> {
    return (await prisma.businessLine.findMany({ select: { id: true } })).map((l) => l.id);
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
      select: { id: true, businessLineIds: true, dailyLimitOverride: true },
    });
    const held = await prisma.prospect.groupBy({
      by: ["ownerId"],
      where: { status: "assigned", ownerId: { in: users.map((u) => u.id) } },
      _count: true,
    });
    const untouched = new Map(held.map((h) => [h.ownerId, h._count]));
    return users
      .filter((u) => u.businessLineIds.length > 0)
      .map((u) => ({
        id: u.id,
        lines: u.businessLineIds,
        untouched: untouched.get(u.id) ?? 0,
        limit: u.dailyLimitOverride ?? s.dailyLimit,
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

  /** Prospect read scope: managers see all; agents see the prospects they own. */
  function scopeWhere(auth: AuthContext): Prisma.ProspectWhereInput {
    if (can(auth.permissions, "sourcing.manage")) return {};
    if (can(auth.permissions, "sourcing.work")) return { ownerId: auth.user.id };
    throw new AppError("forbidden", "You do not have permission to do this.");
  }

  function prospectWhere(auth: AuthContext, q: Partial<ProspectQuery>): Prisma.ProspectWhereInput {
    const and: Prisma.ProspectWhereInput[] = [scopeWhere(auth)];
    if (q.phone === "yes") and.push({ e164: { not: null } });
    if (q.phone === "no") and.push({ e164: null });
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
    if (q.view === "follow_ups") and.push({ ownerId: auth.user.id, status: "follow_up" });
    if (q.q) {
      const digits = q.q.replace(/\D/g, "");
      and.push({
        OR: [
          { name: { contains: q.q, mode: "insensitive" } },
          { website: { contains: q.q, mode: "insensitive" } },
          { address: { contains: q.q, mode: "insensitive" } },
          ...(digits.length >= 4 ? [{ e164: { contains: digits } }] : []),
        ],
      });
    }
    return { AND: and };
  }

  function prospectOrder(sort: ProspectQuery["sort"]): Prisma.ProspectOrderByWithRelationInput[] {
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
    status: true,
    lastOutcome: true,
    closedReason: true,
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

  const service = {
    blockLabels,

    // ---------- Business lines and agents ----------

    async lines() {
      return prisma.businessLine.findMany({ orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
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
      const line = await prisma.businessLine.update({ where: { id }, data: input });
      await writeAudit(prisma, {
        ...meta,
        action: "business_line.updated",
        entity: "business_line",
        entityId: id,
        before: { name: before.name, stages: before.stages, active: before.active },
        after: input,
      });
      return line;
    },

    /** Everyone who can work prospects, with their sourcing fields (Settings → Lead sourcing). */
    async agents(auth: AuthContext) {
      const scopeTeam = !can(auth.permissions, "sourcing.settings") && auth.user.teamId;
      const users = await prisma.user.findMany({
        where: {
          status: "active",
          isBreakGlass: false,
          roleRef: agentRole,
          ...(scopeTeam ? { teamId: auth.user.teamId } : {}),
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
          roleRef: { select: { name: true } },
          team: { select: { id: true, name: true } },
        },
      });
      return users.map(({ roleRef, ...u }) => ({ ...u, role: roleRef.name }));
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
      const onlyPause = Object.keys(input).every((k) => k === "sourcingPaused");
      if (!can(auth.permissions, onlyPause ? "sourcing.manage" : "sourcing.settings"))
        throw new AppError("forbidden", "You do not have permission to do this.");
      const before = await prisma.user.findUnique({
        where: { id },
        select: {
          businessLineIds: true,
          onDuty: true,
          sourcingPaused: true,
          dailyLimitOverride: true,
        },
      });
      if (!before) throw notFound("User");
      if (input.businessLineIds) {
        const known = new Set(await lineIds());
        if (input.businessLineIds.some((l) => !known.has(l)))
          throw new AppError("validation_failed", "Some fields are invalid.", {
            businessLineIds: ["Business line not found."],
          });
      }
      await prisma.user.update({ where: { id }, data: input });
      await writeAudit(prisma, {
        ...meta,
        action: "sourcing.agent_updated",
        entity: "user",
        entityId: id,
        before,
        after: input,
      });
    },

    // ---------- Saved searches and runs ----------

    async searches() {
      const rows = await prisma.savedSearch.findMany({
        orderBy: { createdAt: "desc" },
        include: {
          businessLine: { select: { id: true, name: true } },
          runs: { orderBy: { createdAt: "desc" }, take: 1 },
          _count: { select: { prospects: true } },
        },
      });
      const s = await settings.sourcing();
      return rows.map(({ runs, _count, ...r }) => ({
        ...r,
        estimateUsd: usd(estimateMicroUsd(r, s)),
        nextArea: r.areas.length ? r.areas[r.nextAreaIndex % r.areas.length] : null,
        lastRun: runs[0] ? runView(runs[0]) : null,
        prospects: _count.prospects,
      }));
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
        estimateUsd: usd(estimateMicroUsd(row, s)),
        nextArea: row.areas.length ? row.areas[row.nextAreaIndex % row.areas.length] : null,
      };
    },

    async saveSearch(auth: AuthContext, id: string | null, input: SearchInput, meta: AuditMeta) {
      const s = await settings.sourcing();
      if (!(await prisma.businessLine.findUnique({ where: { id: input.businessLineId } })))
        throw new AppError("validation_failed", "Some fields are invalid.", {
          businessLineId: ["Business line not found."],
        });
      const data = {
        ...input,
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
      const spent = await monthSpentMicro(prisma, now);
      const block = !deps.apify
        ? "apify_not_configured"
        : !deps.webhookUrl
          ? "webhook_not_configured"
          : runBlock(spent, s);
      const estimate = estimateMicroUsd(search, s);
      return {
        estimateUsd: usd(estimate),
        capUsd: s.runCapUsd,
        capLimitsRun: estimate > s.runCapUsd * MICRO,
        spentUsd: usd(spent),
        budgetUsd: s.monthlyBudgetUsd,
        area: search.areas.length ? search.areas[search.nextAreaIndex % search.areas.length] : null,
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
    ) {
      const apify = deps.apify;
      if (!apify) throw new AppError("service_unavailable", blockLabels.apify_not_configured);
      if (!deps.webhookUrl)
        throw new AppError("service_unavailable", blockLabels.webhook_not_configured);
      const s = await settings.sourcing();
      const capMicro = Math.round(Math.max(s.runCapUsd, APIFY_MIN_RUN_CAP_USD) * MICRO);
      const run = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.budget'))`;
        const search = await tx.savedSearch.findUnique({ where: { id: searchId } });
        if (!search) throw notFound("Search");
        if (!search.areas.length) throw new AppError("conflict", "Add an area to this search.");
        const block = runBlock(await monthSpentMicro(tx, now), s);
        if (block) throw new AppError("conflict", blockLabels[block], { block });
        const area = search.areas[search.nextAreaIndex % search.areas.length] ?? "";
        await tx.savedSearch.update({
          where: { id: searchId },
          data: { nextAreaIndex: (search.nextAreaIndex + 1) % search.areas.length },
        });
        await ledger(tx, capMicro, now);
        return tx.sourcingRun.create({
          data: {
            searchId,
            area,
            trigger,
            estimateMicroUsd: estimateMicroUsd(search, s),
            capMicroUsd: capMicro,
            ledgerMicroUsd: capMicro,
            startedById: actorId,
          },
          include: { search: true },
        });
      });
      try {
        const started = await apify.startRun({
          actor: run.search.actor,
          input: actorInput(run.search, run.area, s.companySizeEnrichment),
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
      await prisma.$transaction(async (tx) => {
        await tx.sourcingRun.update({
          where: { id: run.id },
          data: {
            ...counts,
            status: final,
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
      });
      await budgetAlerts(now);
      if (counts.created) await this.distribute(now);
    },

    /**
     * Imports scraped places as prospects (§11.5 step 3): E.164 phones, closed places dropped,
     * de-duplicated on place ID, phone and website domain against prospects and contacts, and a
     * suppressed phone stored closed as "Do not contact". Places with no phone are stored too.
     */
    async importPlaces(runId: string, items: ApifyPlace[]) {
      const run = await prisma.sourcingRun.findUniqueOrThrow({
        where: { id: runId },
        include: { search: { select: { id: true, businessLineId: true } } },
      });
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
      const [byPlace, byPhone, byDomain, contactPhones, companies, suppressions] =
        await Promise.all([
          prisma.prospect.findMany({ where: { placeId: { in: ids } }, select: { placeId: true } }),
          prisma.prospect.findMany({ where: { e164: { in: phones } }, select: { e164: true } }),
          prisma.prospect.findMany({
            where: { domain: { in: domains } },
            select: { domain: true },
          }),
          prisma.contactPhone.findMany({ where: { e164: { in: phones } }, select: { e164: true } }),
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
      const suppressed = new Set(suppressions.flatMap((x) => (x.e164 ? [x.e164] : [])));
      const counts = {
        placesFound: items.length,
        created: 0,
        duplicates: 0,
        existingContact: 0,
        closedDropped: 0,
        suppressed: 0,
        noPhone: 0,
      };
      const data: Prisma.ProspectCreateManyInput[] = [];
      for (const { place, keys } of rows) {
        const d = decidePlace(place, keys, known, suppressed);
        if (d.action === "drop_closed") counts.closedDropped++;
        else if (d.action === "existing_contact") counts.existingContact++;
        else if (d.action === "duplicate") counts.duplicates++;
        else {
          counts.created++;
          if (d.suppressed) counts.suppressed++;
          if (!keys.e164) counts.noPhone++;
          data.push({
            businessLineId: run.search.businessLineId,
            searchId: run.search.id,
            runId: run.id,
            placeId: keys.placeId,
            name: (place.title ?? "Unnamed place").slice(0, 200),
            category: place.categoryName?.slice(0, 120) ?? null,
            categories: (place.categories ?? []).slice(0, 10),
            phoneRaw: (place.phone ?? place.phoneUnformatted)?.slice(0, 40) ?? null,
            e164: keys.e164,
            website: place.website?.slice(0, 500) ?? null,
            domain: keys.domain,
            address: place.address?.slice(0, 300) ?? null,
            area: (place.neighborhood ?? run.area).slice(0, 120),
            pincode: pincodeOf(place),
            rating: typeof place.totalScore === "number" ? place.totalScore : null,
            reviewCount: typeof place.reviewsCount === "number" ? place.reviewsCount : null,
            mapsUrl: place.url?.slice(0, 500) ?? null,
            ...(d.suppressed
              ? { status: "closed", closedReason: "do_not_contact", lastOutcome: "do_not_contact" }
              : {}),
          });
        }
      }
      // skipDuplicates covers a place ID another import stored at the same moment.
      if (data.length) await prisma.prospect.createMany({ data, skipDuplicates: true });
      return counts;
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

    /** Tops every eligible agent up to their daily limit. Runs after each import and daily. */
    async distribute(now = new Date()) {
      const s = await settings.sourcing();
      const agents = await eligibleAgents(s);
      if (!agents.length) return { assigned: 0 };
      const room = agents.reduce((n, a) => n + Math.max(0, a.limit - a.untouched), 0);
      if (!room) return { assigned: 0 };
      const result = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('sourcing.distribute'))`;
        const pool = await tx.prospect.findMany({
          where: {
            status: "pool",
            e164: { not: null },
            businessLineId: { in: [...new Set(agents.flatMap((a) => a.lines))] },
          },
          orderBy: [{ recycled: "desc" }, { createdAt: "asc" }],
          take: Math.min(room * 4, 5_000),
          select: { id: true, businessLineId: true, recycled: true, previousOwnerIds: true },
        });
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
     * A prospect with no activity for the set number of days returns to the pool, marked
     * recycled so it goes out first next time, never to its previous owner (§11.5 step 5).
     */
    async recycle(now = new Date()) {
      const s = await settings.sourcing();
      const stale = await prisma.prospect.findMany({
        where: {
          status: { in: ["assigned", "follow_up", "retry"] },
          lastActivityAt: { lt: new Date(now.getTime() - s.recycleDays * DAY_MS) },
        },
        select: { id: true, ownerId: true, previousOwnerIds: true },
        take: 5_000,
      });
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
        select: { businessLineIds: true, sourcingPaused: true, dailyLimitOverride: true },
      });
      if (user.sourcingPaused)
        throw new AppError("conflict", "Your manager has paused lead sourcing for you.");
      if (!user.businessLineIds.length)
        throw new AppError("conflict", "You have no business lines yet. Ask an admin to add one.");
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
        const take = Math.min(allowance, user.dailyLimitOverride ?? s.dailyLimit);
        const pool = await tx.prospect.findMany({
          where: {
            status: "pool",
            e164: { not: null },
            businessLineId: { in: user.businessLineIds },
            NOT: { previousOwnerIds: { has: auth.user.id } },
          },
          orderBy: [{ recycled: "desc" }, { createdAt: "asc" }],
          take,
          select: { id: true },
        });
        await assignTo(
          tx,
          pool.map((p) => p.id),
          auth.user.id,
          "get_more",
          auth.user.id,
          now,
        );
        return pool.length;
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
      if (!can(auth.permissions, "sourcing.manage"))
        throw new AppError("forbidden", "You do not have permission to do this.");
      const now = new Date();
      if (input.ownerId) {
        const ok = await prisma.user.count({
          where: {
            id: input.ownerId,
            status: "active",
            roleRef: agentRole,
          },
        });
        if (!ok)
          throw new AppError("validation_failed", "Some fields are invalid.", {
            ownerId: ["Choose an active colleague who works prospects."],
          });
      }
      const rows = await prisma.prospect.findMany({
        where: { id: { in: input.ids }, status: { notIn: ["closed", "converted"] } },
        select: { id: true, ownerId: true, status: true, previousOwnerIds: true },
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
      return { updated: rows.length, skipped: input.ids.length - rows.length };
    },

    // ---------- Prospects ----------

    async list(auth: AuthContext, q: ProspectQuery) {
      const where = prospectWhere(auth, q);
      const [rows, total] = await Promise.all([
        prisma.prospect.findMany({
          where,
          select: prospectSelect,
          orderBy: prospectOrder(q.sort),
          skip: (q.page - 1) * q.pageSize,
          take: q.pageSize,
        }),
        prisma.prospect.count({ where }),
      ]);
      return { prospects: rows, total };
    },

    async get(auth: AuthContext, id: string) {
      const p = await prisma.prospect.findFirst({
        where: { AND: [{ id }, scopeWhere(auth)] },
        select: {
          ...prospectSelect,
          categories: true,
          phoneRaw: true,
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
            orderBy: { createdAt: "desc" },
            take: 20,
            select: {
              id: true,
              status: true,
              outcome: true,
              durationSec: true,
              hangupCause: true,
              createdAt: true,
              agent: { select: { id: true, name: true } },
            },
          },
          tasks: {
            where: { status: "open" },
            select: { id: true, title: true, dueAt: true },
          },
        },
      });
      if (!p) throw notFound("Prospect");
      return p;
    },

    /** An outcome logged by hand, for outreach outside the dialer (§11.5 step 5). */
    async setOutcome(
      auth: AuthContext,
      id: string,
      input: { outcome: TeamCallOutcome; callbackAt?: Date },
      meta: AuditMeta,
    ) {
      const p = await prisma.prospect.findFirst({ where: { AND: [{ id }, scopeWhere(auth)] } });
      if (!p) throw notFound("Prospect");
      if (p.ownerId !== auth.user.id)
        throw new AppError("forbidden", "Only the prospect's owner can log an outcome.");
      const s = await settings.sourcing();
      await prisma.$transaction(async (tx) => {
        const ok = await applyProspectOutcome(tx, {
          prospectId: id,
          outcome: input.outcome,
          actorId: auth.user.id,
          unansweredBeforeClose: s.unansweredBeforeClose,
          callbackAt: input.callbackAt,
        });
        if (!ok) throw new AppError("conflict", "This prospect is already closed.");
        await writeAudit(tx, {
          ...meta,
          action: "sourcing.prospect_outcome",
          entity: "prospect",
          entityId: id,
          after: input,
        });
      });
      return this.get(auth, id);
    },

    /**
     * Convert to lead (§11.5 step 6): only after "Interested" or "Booked". A contact and a lead in
     * the same business line, owned by the same agent, source "Apify prospect", with no consent
     * basis, so they are called only as prospect calls until a basis is recorded.
     */
    async convert(auth: AuthContext, id: string, meta: AuditMeta) {
      const p = await prisma.prospect.findFirst({ where: { AND: [{ id }, scopeWhere(auth)] } });
      if (!p) throw notFound("Prospect");
      if (p.ownerId !== auth.user.id)
        throw new AppError("forbidden", "Only the prospect's owner can convert it.");
      if (p.status === "converted") throw new AppError("conflict", "Already converted to a lead.");
      if (!p.qualifiedAt)
        throw new AppError(
          "conflict",
          "Convert a prospect only after it is marked Interested or Booked.",
        );
      const ownerId = auth.user.id;
      return prisma.$transaction(async (tx) => {
        if (p.e164) {
          const existing = await tx.contactPhone.findFirst({ where: { e164: p.e164 } });
          if (existing)
            throw new AppError("conflict", "A contact with this phone already exists.", {
              contactId: existing.contactId,
            });
        }
        const company = p.website
          ? await tx.company.create({ data: { name: p.name, website: p.website } })
          : null;
        const contact = await tx.contact.create({
          data: {
            name: p.name,
            source: "apify",
            ownerId,
            companyId: company?.id ?? null,
            phones: p.e164 ? { create: { e164: p.e164, primary: true, label: "work" } } : undefined,
          },
        });
        const lead = await tx.lead.create({
          data: {
            contactId: contact.id,
            source: "apify",
            ownerId,
            businessLineId: p.businessLineId,
            serviceInterest: [],
            message: [p.category, p.address].filter(Boolean).join(" · ").slice(0, 5000) || null,
            stageHistory: { create: { toStage: "new", changedById: auth.user.id } },
          },
        });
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
          after: { contactId: contact.id, leadId: lead.id, ownerId },
        });
        return { contactId: contact.id, leadId: lead.id };
      });
    },

    async exportCsv(auth: AuthContext, q: ProspectQuery, meta: AuditMeta) {
      if (!can(auth.permissions, "data.export"))
        throw new AppError("forbidden", "You do not have permission to export data.");
      const rows = await prisma.prospect.findMany({
        where: prospectWhere(auth, q),
        select: prospectSelect,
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
          r.status,
          r.owner?.name ?? "",
          r.createdAt.toISOString(),
        ]),
      ]);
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
      if (time >= s.searchTime && !(await doneToday("sourcing.done.searches", day))) {
        await markDone("sourcing.done.searches", day);
        const due = await prisma.savedSearch.findMany({
          where: {
            schedule: { in: ["daily", "weekly"] },
            OR: [{ lastScheduledDay: null }, { lastScheduledDay: { not: day } }],
          },
        });
        for (const search of due) {
          if (search.schedule === "weekly" && search.scheduleDay !== istWeekday(now)) continue;
          await prisma.savedSearch.update({
            where: { id: search.id },
            data: { lastScheduledDay: day },
          });
          try {
            await this.startRun(search.id, "schedule", null, { actorId: null }, now);
          } catch (err) {
            logger.warn({ err, searchId: search.id }, "scheduled search did not start");
          }
        }
      }
      if (time >= s.distributionTime && !(await doneToday("sourcing.done.distribution", day))) {
        await markDone("sourcing.done.distribution", day);
        await this.recycle(now);
        await this.distribute(now);
      }
      if (time >= s.attentionTime && !(await doneToday("sourcing.done.attention", day))) {
        await markDone("sourcing.done.attention", day);
        await this.attentionAlerts(now);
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
        select: { id: true, teamId: true, roleRef: { select: { name: true } } },
      });
      for (const m of managers) {
        const list = await this.needsAttention(
          m.roleRef.name === "Admin" || !m.teamId ? null : m.teamId,
          now,
        );
        const n = list.noActivity.length + list.oldUntouched + list.recycledThisWeek;
        if (!n) continue;
        await notifications.notify(prisma, {
          userId: m.id,
          kind: "sourcing",
          title: "Lead sourcing needs attention",
          body: [
            list.noActivity.length
              ? `No activity today: ${list.noActivity.map((a) => a.name).join(", ")}.`
              : "",
            list.oldUntouched
              ? `${String(list.oldUntouched)} prospects with no outcome for too long.`
              : "",
            list.recycledThisWeek
              ? `${String(list.recycledThisWeek)} lost to recycling this week.`
              : "",
          ]
            .filter(Boolean)
            .join(" "),
          link: "/team-performance/",
        });
      }
    },

    /** The "Needs attention" list for a team (null: everyone). */
    async needsAttention(teamId: string | null, now = new Date()) {
      const s = await settings.sourcing();
      const agents = await prisma.user.findMany({
        where: {
          status: "active",
          onDuty: true,
          sourcingPaused: false,
          isBreakGlass: false,
          roleRef: agentRole,
          ...(teamId ? { teamId } : {}),
        },
        select: { id: true, name: true },
      });
      const ids = agents.map((a) => a.id);
      const today = istDayStart(istDay(now));
      const active = await prisma.prospectEvent.groupBy({
        by: ["userId"],
        where: { userId: { in: ids }, kind: "outcome", createdAt: { gte: today } },
        _count: true,
      });
      const activeIds = new Set(active.map((a) => a.userId));
      const late = istTime(now) >= s.attentionTime;
      const [oldUntouched, recycledThisWeek] = await Promise.all([
        prisma.prospect.count({
          where: {
            ownerId: { in: ids },
            status: "assigned",
            assignedAt: { lt: new Date(now.getTime() - s.attentionAgeDays * DAY_MS) },
          },
        }),
        prisma.prospectEvent.count({
          where: {
            userId: { in: ids },
            kind: "recycled",
            createdAt: { gte: new Date(now.getTime() - 7 * DAY_MS) },
          },
        }),
      ]);
      return {
        noActivity: late ? agents.filter((a) => !activeIds.has(a.id)) : [],
        oldUntouched,
        oldUntouchedDays: s.attentionAgeDays,
        recycledThisWeek,
        attentionTime: s.attentionTime,
      };
    },
  };
  return service;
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
    placesFound: r.placesFound,
    created: r.created,
    duplicates: r.duplicates,
    existingContact: r.existingContact,
    closedDropped: r.closedDropped,
    suppressed: r.suppressed,
    noPhone: r.noPhone,
    error: r.error,
    createdAt: r.createdAt,
    finishedAt: r.finishedAt,
  };
}

export type SourcingService = ReturnType<typeof createSourcingService>;
