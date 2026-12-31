import { tabWhere } from "../service.js";
import {
  activityPredicates,
  activityProspects,
  historicalLine,
  isConnected,
  prospectWorkerRole,
  reportAttempts,
  reportCallAccess,
  reportCallRange,
  reportScope,
} from "../metrics.js";
import { recordDayPlan, workloadFor } from "./workload.js";
import type { Prisma, PrismaClient } from "@leadbase/db";
import {
  POLICY_VERSION,
  RECOGNITION_MIN_PARTICIPANTS,
  activeOwned,
  allocateLineSlots,
  can,
  classifyProspect,
  countInventory,
  istDayStart,
  istNextDayStart,
  peerVisibility,
  rankCategory,
  weekStart,
  type LeaderboardQuery,
  type RecognitionCategory,
  type RecognitionEntry,
  type Scope,
} from "@leadbase/shared";
import { z } from "zod";
import { AppError } from "../../../lib/errors.js";
import { scopeTeamIds } from "../../access/scope.js";
import type { AuthContext } from "../../auth/types.js";
import type { SettingsService } from "../../settings/service.js";
import { createUnifiedTransitions } from "./transitions.js";
import { outreachReport, type outreachRangeSchema } from "./outreach.js";

// Unified reporting service (docs/LEADBASE-UNIFIED-WORKFLOW.md §7, §8, §9 phases 4 and 7).
// Every figure is computed from one canonical predicate for totals, lists and exports.

export const unifiedRangeSchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  line: z.string().max(64).optional(),
  team: z.string().max(64).optional(),
  member: z.string().max(64).optional(),
});
export type UnifiedRange = z.infer<typeof unifiedRangeSchema>;

export const dailyQuerySchema = z.object({
  to: z.iso.date().optional(),
  from: z.iso.date().optional(),
  days: z.coerce.number().int().min(1).max(92).optional(),
  /** When set, the trend covers the authorized team/member scope instead of only the caller. */
  metric: z.enum(["worked", "assigned", "qualified", "converted", "calls"]).optional(),
  member: z.string().max(64).optional(),
  team: z.string().max(64).optional(),
  line: z.string().max(64).optional(),
});

export const RECOGNITION_SETTING_KEY = "recognition_visibility";
const recognitionSettingSchema = z.object({
  teamRecognitionEnabled: z.boolean().default(false),
});

export function reportingScope(auth: AuthContext): Scope {
  const scope = reportScope(auth);
  if (
    scope === "own" &&
    !can(auth.permissions, "sourcing.work") &&
    !can(auth.permissions, "reports.read") &&
    !can(auth.permissions, "sourcing.manage")
  )
    throw new AppError("forbidden", "You do not have permission to do this.");
  return scope;
}

/** Team IDs the caller may report on; an explicit team is checked before it is used. */
function reportingTeams(auth: AuthContext, scope: Scope, requested?: string) {
  if (scope === "all") return requested ? [requested] : null;
  if (scope !== "team") return null;
  const allowed = scopeTeamIds(auth);
  if (requested && !allowed.includes(requested))
    throw new AppError("forbidden", "You can only see your own and managed teams.");
  return requested ? [requested] : allowed;
}

/** Authorized member ids for the requested scope. Throws on a cross-team request. */
async function scopedMembers(
  prisma: PrismaClient,
  auth: AuthContext,
  q: { team?: string; member?: string },
): Promise<{
  scope: Scope;
  teamId: string | null;
  users: {
    id: string;
    name: string;
    teamId: string | null;
    roleName: string;
    status: string;
    onDuty: boolean;
    dailyLimitOverride: number | null;
  }[];
}> {
  const scope = reportingScope(auth);
  if (scope === "own" && q.member && q.member !== auth.user.id)
    throw new AppError("forbidden", "You can only see your own figures.");
  const teamIds = reportingTeams(auth, scope, q.team);
  const teamId =
    q.team ??
    (scope === "own" ? auth.user.teamId : teamIds?.length === 1 ? (teamIds[0] ?? null) : null);
  const users = await prisma.user.findMany({
    where: {
      isBreakGlass: false,
      ...(scope === "own" ? { id: auth.user.id } : {}),
      ...(teamIds ? { teamId: { in: teamIds } } : {}),
      ...(q.member ? { id: q.member } : {}),
      roleRef: prospectWorkerRole,
    },
    select: {
      id: true,
      name: true,
      teamId: true,
      status: true,
      onDuty: true,
      dailyLimitOverride: true,
      roleRef: { select: { name: true } },
    },
    orderBy: { name: "asc" },
  });
  return {
    scope,
    teamId,
    users: users.map((u) => ({
      id: u.id,
      name: u.name,
      teamId: u.teamId,
      roleName: u.roleRef.name,
      status: u.status,
      onDuty: u.onDuty,
      dailyLimitOverride: u.dailyLimitOverride,
    })),
  };
}

export function createUnifiedService(
  prisma: PrismaClient,
  deps: {
    settings: SettingsService;
    overviewWhere: (
      auth: AuthContext,
      q: { team?: string; line?: string },
    ) => Promise<Prisma.ProspectWhereInput>;
  },
) {
  const transitions = createUnifiedTransitions(prisma);

  async function recognitionSettings() {
    const row = await prisma.setting.findUnique({ where: { key: RECOGNITION_SETTING_KEY } });
    return recognitionSettingSchema.parse(row?.value ?? {});
  }

  return {
    outreach: (auth: AuthContext, query: z.infer<typeof outreachRangeSchema>) =>
      outreachReport(prisma, auth, query),
    transitions,

    /** Canonical six-bucket inventory (§4.1). All = sum of the six buckets exactly once. */
    async inventory(auth: AuthContext, q: { line?: string; team?: string; member?: string } = {}) {
      const scope = reportingScope(auth);
      const ownerFilter: Prisma.ProspectWhereInput = {};
      if (scope === "own") {
        ownerFilter.ownerId = auth.user.id;
      } else if (q.member) {
        ownerFilter.ownerId = q.member;
      }
      const teamIds = reportingTeams(auth, scope, q.team);
      const teamFilter = q.team ?? (teamIds?.length === 1 ? teamIds[0] : null);
      if (teamIds) ownerFilter.owner = { teamId: { in: teamIds } };
      const line = q.line ? { businessLineId: q.line } : {};
      const now = new Date();
      const asOf = now.toISOString();
      const rows = await prisma.prospect.findMany({
        where: { ...line, ...ownerFilter },
        select: {
          id: true,
          status: true,
          ownerId: true,
          assignedAt: true,
          convertedLeadId: true,
          _count: { select: { tasks: { where: { status: "open" } } } },
        },
      });
      const counts = countInventory(
        rows.map((r) => ({
          status: r.status,
          ownerId: r.ownerId,
          assignedAt: r.assignedAt,
          openTasks: r._count.tasks,
          convertedLeadId: r.convertedLeadId,
        })),
      );
      const repairIds: string[] = [];
      for (const r of rows) {
        try {
          classifyProspect({
            status: r.status,
            ownerId: r.ownerId,
            assignedAt: r.assignedAt,
            openTasks: r._count.tasks,
          });
        } catch {
          repairIds.push(r.id);
        }
      }
      // Unassigned pool: eligible vs blocked cannot be shown as callable supply. Compute the
      // sub-counts the same way for every caller; detailed eligibility comes from the line rule.
      const unassignedRows = rows.filter((r) => r.status === "pool" && !r.ownerId && !r.assignedAt);
      const lines = q.line
        ? await prisma.businessLine.findMany({
            where: { id: q.line },
            select: { id: true, websiteRule: true },
          })
        : await prisma.businessLine.findMany({ select: { id: true, websiteRule: true } });
      const ruleOf = new Map(lines.map((l) => [l.id, l.websiteRule]));
      const poolWidths = await prisma.prospect.findMany({
        where: { id: { in: unassignedRows.map((r) => r.id) } },
        select: { id: true, businessLineId: true, domain: true },
      });
      const blockedWebsite = poolWidths.filter((p) => {
        const rule = ruleOf.get(p.businessLineId) ?? "any";
        if (rule === "without") return Boolean(p.domain);
        if (rule === "with") return !p.domain;
        return false;
      }).length;
      return {
        asOf,
        definitionVersion: POLICY_VERSION,
        filters: { scope, line: q.line ?? null, team: teamFilter, member: q.member ?? null },
        unit: "prospects",
        counts: {
          ...counts,
          activeOwned: activeOwned(counts),
        },
        unassignedPool: {
          total: counts.unassigned,
          blockedByWebsiteRule: blockedWebsite,
          eligibleByWebsiteRule: counts.unassigned - blockedWebsite,
        },
        repairIds,
      };
    },

    /**
     * Operational manager overview (§7): six-bucket inventory by line and the cumulative
     * conversion funnel for the cohort first added in the selected period (as of now).
     */
    async overview(auth: AuthContext, q: UnifiedRange = {}) {
      const scope = reportingScope(auth);
      if (scope === "own") {
        throw new AppError("forbidden", "Overview is for managers and administrators.");
      }
      const teamIds = reportingTeams(auth, scope, q.team);
      const teamFilter = q.team ?? (teamIds?.length === 1 ? teamIds[0] : null);
      const now = new Date();
      const today = istDayString(now);
      const toDay = q.to ?? today;
      const fromDay = q.from ?? addDaysStr(today, -29);
      if (fromDay > toDay)
        throw new AppError("validation_failed", "The start date is after the end date.");
      if (toDay > today) throw new AppError("validation_failed", "Choose dates up to today.");
      const from = istDayStart(fromDay);
      const toEnd = istNextDayStart(toDay);
      const lines = await prisma.businessLine.findMany({
        where: { active: true, ...(q.line ? { id: q.line } : {}) },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: { id: true, name: true },
      });
      const where = await deps.overviewWhere(auth, q);
      const queues = {
        unassigned: "unassigned",
        awaiting_first_action: "awaiting",
        retry: "retry",
        follow_up: "follow_ups",
        converted: "converted",
        closed: "closed",
      } as const;
      const [all, grouped] = await Promise.all([
        prisma.prospect.findMany({
          where,
          select: {
            id: true,
            businessLineId: true,
            status: true,
            ownerId: true,
            assignedAt: true,
            convertedLeadId: true,
            qualifiedAt: true,
            createdAt: true,
          },
        }),
        Promise.all(
          Object.entries(queues).map(async ([key, tab]) => ({
            key,
            counts: await prisma.prospect.groupBy({
              by: ["businessLineId"],
              where: { AND: [where, tabWhere(tab)] },
              _count: true,
            }),
          })),
        ),
      ]);
      const lineRows = lines.map((line) => {
        const bins = Object.fromEntries(
          grouped.map(({ key, counts }) => [
            key,
            counts.find((count) => count.businessLineId === line.id)?._count ?? 0,
          ]),
        ) as Record<keyof typeof queues, number>;
        const total = Object.values(bins).reduce((sum, count) => sum + count, 0);
        return {
          lineId: line.id,
          name: line.name,
          counts: {
            ...bins,
            total,
            restricted: 0,
            repair: Math.max(0, all.filter((p) => p.businessLineId === line.id).length - total),
          },
        };
      });
      const cohort = all.filter((p) => p.createdAt >= from && p.createdAt < toEnd);
      const cohortIds = cohort.map((p) => p.id);
      const events = cohortIds.length
        ? await prisma.prospectEvent.findMany({
            where: { prospectId: { in: cohortIds }, createdAt: { lte: now } },
            select: { prospectId: true, kind: true, detail: true },
          })
        : [];
      const byKind = new Map<string, Set<string>>();
      for (const e of events) {
        const set = byKind.get(e.kind) ?? new Set<string>();
        set.add(e.prospectId);
        byKind.set(e.kind, set);
      }
      const everAssigned = new Set<string>();
      for (const kind of ["assigned", "line_changed"]) {
        for (const id of byKind.get(kind) ?? []) everAssigned.add(id);
      }
      for (const p of cohort) if (p.assignedAt || p.ownerId) everAssigned.add(p.id);
      const worked = byKind.get("outcome") ?? new Set<string>();
      const qualified = new Set<string>();
      for (const e of events) {
        if (e.kind === "outcome" && ["interested", "booked"].includes(e.detail ?? ""))
          qualified.add(e.prospectId);
      }
      for (const p of cohort) if (p.qualifiedAt) qualified.add(p.id);
      const convertedEvents = byKind.get("converted") ?? new Set<string>();
      const converted = new Set<string>(convertedEvents);
      for (const p of cohort)
        if (p.status === "converted" || p.convertedLeadId) converted.add(p.id);
      // Flag records that claim a later stage without the matching history link.
      let missingLinks = 0;
      for (const p of cohort) {
        if (
          (converted.has(p.id) && !convertedEvents.has(p.id)) ||
          ((p.qualifiedAt || qualified.has(p.id)) && !worked.has(p.id))
        ) {
          missingLinks++;
        }
      }
      return {
        asOf: now.toISOString(),
        definitionVersion: POLICY_VERSION,
        unit: "prospects",
        period: { from: fromDay, to: toDay, timezone: "Asia/Kolkata" },
        filters: { scope, line: q.line ?? null, team: teamFilter },
        lines: lineRows,
        funnel: {
          cohort: cohort.length,
          added: cohort.length,
          everAssigned: everAssigned.size,
          worked: worked.size,
          qualified: qualified.size,
          converted: converted.size,
          missingLinks,
        },
      };
    },

    /** Frozen daily plan for one employee. Creates it on first read for the day. */
    async dayPlan(userId: string, day: string, auth?: AuthContext) {
      if (auth && userId !== auth.user.id) {
        if (auth.user.isGuest)
          throw new AppError("forbidden", "You can only view your own day plan.");
        const { scope, users } = await scopedMembers(prisma, auth, { member: userId });
        if (scope !== "all" && !users.length)
          throw new AppError("forbidden", "You can only see your team?s day plans.");
      }
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          name: true,
          teamId: true,
          dailyLimitOverride: true,
          sourcingPaused: true,
          status: true,
          onDuty: true,
          roleRef: { select: { name: true } },
        },
      });
      if (!user) throw new AppError("not_found", "User not found.");
      const settings = await deps.settings.sourcing();
      const work = await workloadFor(prisma, user, settings, day);
      const existing = await prisma.dayPlan.findUnique({ where: { userId_day: { userId, day } } });
      const today = istDayString(new Date());
      const plan =
        day === today
          ? await recordDayPlan(prisma, userId, day, work)
          : (existing ??
            (await prisma.dayPlan.upsert({
              where: { userId_day: { userId, day } },
              create: { userId, day, limit: work.limit, policyVersion: POLICY_VERSION },
              update: {},
            })));
      const completedIds = new Set([
        ...work.completed,
        ...work.items.filter((item) => item.state === "completed").map((item) => item.prospectId),
      ]);
      const completed = completedIds.size;
      const removed = work.items.filter(
        (item) => item.state === "removed" && !completedIds.has(item.prospectId),
      ).length;
      const current = day >= today;
      const workTotal = new Set([
        ...work.used,
        ...(current ? work.due : []),
        ...work.completed,
        ...work.items.map((item) => item.prospectId),
      ]).size;
      const reserved = current ? work.used.size : plan.reserved;
      const fresh = current ? work.room : plan.fresh;
      const visibleIds = auth?.user.isGuest
        ? new Set(
            (
              await prisma.prospect.findMany({
                where: {
                  id: { in: work.items.map((item) => item.prospectId) },
                  ownerId: auth.user.id,
                  operation: "human",
                  businessLineId: { in: auth.user.businessLineIds ?? [] },
                  businessLine: { active: true },
                },
                select: { id: true },
              })
            ).map((prospect) => prospect.id),
          )
        : null;
      return {
        asOf: nowIso(),
        definitionVersion: POLICY_VERSION,
        unit: "prospects",
        plan: {
          ...plan,
          limit: current ? work.limit : plan.limit,
          reserved,
          fresh,
          planned: current ? reserved + fresh : plan.planned,
          overflow: current ? Math.max(0, reserved - work.limit) : plan.overflow,
        },
        workTotal,
        untouched: work.untouched,
        openOwnership: work.open,
        holdingLimit: work.holdingLimit,
        futureDayDue: work.future,
        completed,
        removed,
        remaining: Math.max(0, workTotal - completed - removed),
        items: visibleIds
          ? work.items.filter((item) => visibleIds.has(item.prospectId))
          : work.items,
      };
    },

    /** Last N IST days for the signed-in employee: distinct worked per day plus frozen plan counts. */
    async daily(
      auth: AuthContext,
      q: {
        to?: string;
        from?: string;
        days?: number;
        metric?: "worked" | "assigned" | "qualified" | "converted" | "calls";
        member?: string;
        team?: string;
        line?: string;
      } = {},
    ) {
      const today = istDayString(new Date());
      const toDay = q.to ?? today;
      if (toDay > today) throw new AppError("validation_failed", "Choose dates up to today.");
      const visible = activityProspects(auth, new Date());
      const scoped = Boolean(q.metric || q.member || q.team || q.line || q.from);
      if (scoped) {
        if (q.from && q.from > toDay) {
          throw new AppError("validation_failed", "The start date is after the end date.");
        }
        const days = q.from
          ? Math.round(
              (istDayStart(toDay).getTime() - istDayStart(q.from).getTime()) / 86_400_000,
            ) + 1
          : Math.min(Math.max(1, Math.floor(q.days ?? 7)), 92);
        if (days > 366)
          throw new AppError("validation_failed", "Choose a date range of up to 366 days.");
        const fromDay = q.from ?? addDaysStr(toDay, -(days - 1));
        const from = istDayStart(fromDay);
        const to = istNextDayStart(toDay);
        const metric = q.metric ?? "worked";
        const { scope, teamId, users } = await scopedMembers(prisma, auth, {
          team: q.team,
          member: q.member,
        });
        const ids = users.map((u) => u.id);

        const range = { gte: from, lt: to };
        const allEvents = await prisma.prospectEvent.findMany({
          where: { userId: { in: ids }, createdAt: range, prospect: visible },
          select: {
            userId: true,
            prospectId: true,
            kind: true,
            detail: true,
            result: true,
            createdAt: true,
          },
        });
        const allCalls =
          metric === "calls"
            ? await prisma.call.findMany({
                where: {
                  channel: "human",
                  direction: "outbound",
                  agentId: { in: ids },
                  prospectId: { not: null },
                  AND: [reportAttempts, reportCallAccess(auth), reportCallRange(range)],
                },
                select: { createdAt: true, startedAt: true, prospectId: true },
              })
            : [];
        const idsInRange = [
          ...allEvents.map((e) => e.prospectId),
          ...allCalls.flatMap((c) => (c.prospectId ? [c.prospectId] : [])),
        ];
        const lineAt = q.line ? await historicalLine(prisma, [...new Set(idsInRange)]) : null;
        const events = allEvents.filter(
          (e) => !lineAt || lineAt(e.prospectId, e.createdAt) === q.line,
        );
        const calls = allCalls.filter(
          (c) =>
            !lineAt ||
            (c.prospectId && lineAt(c.prospectId, c.startedAt ?? c.createdAt) === q.line),
        );
        const dayOf = (d: Date) => istDayString(d);
        const distinctByDay = (test: (e: (typeof events)[number]) => boolean) => {
          const m = new Map<string, Set<string>>();
          for (const e of events) {
            if (!test(e)) continue;
            const day = dayOf(e.createdAt);
            const set = m.get(day) ?? new Set<string>();
            set.add(e.prospectId);
            m.set(day, set);
          }
          return (day: string) => m.get(day)?.size ?? 0;
        };
        const workedAt = distinctByDay(activityPredicates.worked);
        const valueAt = (() => {
          if (metric === "worked") return workedAt;
          if (metric === "assigned") return distinctByDay(activityPredicates.assigned);
          if (metric === "qualified") return distinctByDay(activityPredicates.interested);
          if (metric === "converted") return distinctByDay(activityPredicates.converted);
          const counts = new Map<string, number>();
          for (const c of calls)
            counts.set(
              dayOf(c.startedAt ?? c.createdAt),
              (counts.get(dayOf(c.startedAt ?? c.createdAt)) ?? 0) + 1,
            );
          return (day: string) => counts.get(day) ?? 0;
        })();
        const rows = Array.from({ length: days }, (_, i) => {
          const day = addDaysStr(fromDay, i);
          const value = valueAt(day);
          return {
            day,
            worked: workedAt(day),
            planned: 0,
            completed: 0,
            removed: 0,
            open: 0,
            value,
          };
        });
        return {
          asOf: nowIso(),
          definitionVersion: POLICY_VERSION,
          unit: metric === "calls" ? "calls" : "prospects",
          total:
            metric === "calls"
              ? calls.length
              : new Set(
                  events
                    .filter(activityPredicates[metric === "qualified" ? "interested" : metric])
                    .map((e) => e.prospectId),
                ).size,
          from: fromDay,
          to: toDay,
          timezone: "Asia/Kolkata",
          metric,
          filters: { scope, line: q.line ?? null, team: teamId, member: q.member ?? null },
          rows,
          note:
            metric === "calls"
              ? "Each day counts outbound human prospect call attempts in IST. Daily values do not sum to a weekly unique total."
              : "Each day counts distinct prospects in IST for the selected metric. Daily values do not sum to a weekly unique total.",
        };
      }
      const days = Math.min(Math.max(1, Math.floor(q.days ?? 7)), 31);
      const fromDay = addDaysStr(toDay, -(days - 1));
      const from = istDayStart(fromDay);
      const to = istNextDayStart(toDay);
      const events = await prisma.prospectEvent.findMany({
        where: {
          userId: auth.user.id,
          createdAt: { gte: from, lt: to },
          kind: "outcome",
          prospect: visible,
        },
        select: { prospectId: true, createdAt: true },
      });
      const workedByDay = new Map<string, Set<string>>();
      for (const e of events) {
        const day = istDayString(e.createdAt);
        const set = workedByDay.get(day) ?? new Set<string>();
        set.add(e.prospectId);
        workedByDay.set(day, set);
      }
      const plans = await prisma.dayPlan.findMany({
        where: { userId: auth.user.id, day: { gte: fromDay, lte: toDay } },
        include: { items: { select: { state: true } } },
      });
      const planOf = new Map(plans.map((p) => [p.day, p]));
      const rows = Array.from({ length: days }, (_, i) => {
        const day = addDaysStr(fromDay, i);
        const plan = planOf.get(day);
        const items = plan?.items ?? [];
        const completed = items.filter((x) => x.state === "completed").length;
        const removed = items.filter((x) => x.state === "removed").length;
        const worked = workedByDay.get(day)?.size ?? 0;
        return {
          day,
          worked,
          planned: plan?.planned ?? 0,
          completed,
          removed,
          open: Math.max(0, (plan?.planned ?? 0) - completed - removed),
          value: worked,
        };
      });
      return {
        asOf: nowIso(),
        definitionVersion: POLICY_VERSION,
        unit: "prospects",
        from: fromDay,
        to: toDay,
        timezone: "Asia/Kolkata",
        metric: "worked" as const,
        total: new Set(events.map((e) => e.prospectId)).size,
        rows,
        note: "Each day counts distinct prospects with a saved human outcome in IST. Daily values do not sum to a weekly unique total.",
      };
    },

    /** One-day line allocation preview for the signed-in employee (effective capacity). */
    async workload(auth: AuthContext, q: { day?: string } = {}) {
      const day = q.day ?? istDayString(new Date());
      const settings = await deps.settings.sourcing();
      const lines = await prisma.businessLine.findMany({
        where: { active: true },
        orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
        select: { id: true, name: true },
      });
      const targets = await prisma.lineWorkloadTarget.findMany({
        where: { effectiveFrom: { lte: day } },
        orderBy: { effectiveFrom: "asc" },
      });
      const latest = new Map<string, (typeof targets)[number]>();
      for (const t of targets) latest.set(t.lineId, t);
      const members = await prisma.user.findMany({
        where: {
          status: "active",
          isBreakGlass: false,
          sourcingPaused: false,
          roleRef: { name: { in: ["Lead gen agent", "Lead gen team lead"] } },
        },
        select: {
          id: true,
          name: true,
          teamId: true,
          onDuty: true,
          dailyLimitOverride: true,
          roleRef: { select: { name: true } },
          businessLineIds: true,
        },
      });
      const from = istDayStart(day);
      const to = istNextDayStart(day);
      const dueRows = await prisma.task.findMany({
        where: {
          status: "open",
          dueAt: { gte: from, lt: to },
          prospect: { ownerId: { in: members.map((m) => m.id) } },
        },
        select: { assigneeId: true, prospect: { select: { businessLineId: true } } },
      });
      const dueByMemberLine = new Map<string, Map<string, number>>();
      for (const r of dueRows) {
        const owner = r.assigneeId;
        const lineId = r.prospect?.businessLineId;
        if (!lineId) continue;
        const m = dueByMemberLine.get(owner) ?? new Map<string, number>();
        m.set(lineId, (m.get(lineId) ?? 0) + 1);
        dueByMemberLine.set(owner, m);
      }
      const rows = await Promise.all(
        members.map(async (m) => {
          const role = m.roleRef.name === "Lead gen team lead" ? "team_lead" : "agent";
          const work = await workloadFor(prisma, m, settings, day);
          const limit = work.limit;
          const eligibleLines = lines.filter(
            (l) => m.businessLineIds.length === 0 || m.businessLineIds.includes(l.id),
          );
          const dueByLine = Object.fromEntries(
            eligibleLines.map((l) => [l.id, dueByMemberLine.get(m.id)?.get(l.id) ?? 0]),
          );
          const allocation = allocateLineSlots({
            limit,
            freshCap: work.room,
            independentDue: true,
            lines: eligibleLines.map((l) => ({
              lineId: l.id,
              target: latest.get(l.id)?.target ?? null,
              priority: latest.get(l.id)?.priority ?? 0,
            })),
            dueByLine,
          });
          return {
            userId: m.id,
            name: m.name,
            role,
            onDuty: m.onDuty,
            limit,
            activeCap: work.holdingLimit,
            ...allocation,
          };
        }),
      );
      const lineSummary = lines.map((l) => {
        const target = latest.get(l.id)?.target ?? null;
        const allocated = rows.reduce(
          (n, r) => n + (r.allocations.find((a) => a.lineId === l.id)?.planned ?? 0),
          0,
        );
        return {
          lineId: l.id,
          name: l.name,
          target,
          allocated,
          gap: target === null ? null : target - allocated,
        };
      });
      return {
        asOf: nowIso(),
        definitionVersion: POLICY_VERSION,
        unit: "slots",
        day,
        rows,
        lineSummary,
      };
    },

    /**
     * Canonical period activity per employee. Credit survives loss of work access: access is
     * scoped by team/role, not by current prospect ownership. Distinct per employee per prospect.
     */
    async activity(auth: AuthContext, q: UnifiedRange) {
      const { scope, teamId, users } = await scopedMembers(prisma, auth, q);
      const today = istDayString(new Date());
      const toDay = q.to ?? today;
      const fromDay = q.from ?? (q.to ? q.to : today);
      if (fromDay > toDay)
        throw new AppError("validation_failed", "The start date is after the end date.");
      if (toDay > today) throw new AppError("validation_failed", "Choose dates up to today.");
      const from = istDayStart(fromDay);
      const to = istNextDayStart(toDay);
      const ids = users.map((u) => u.id);
      const range = { gte: from, lt: to };
      const allEvents = await prisma.prospectEvent.findMany({
        where: {
          userId: { in: ids },
          createdAt: range,
          prospect: activityProspects(auth, new Date()),
        },
        select: {
          userId: true,
          prospectId: true,
          kind: true,
          detail: true,
          result: true,
          createdAt: true,
        },
      });
      const allCalls = await prisma.call.findMany({
        where: {
          channel: "human",
          direction: "outbound",
          agentId: { in: ids },
          prospectId: { not: null },
          AND: [reportAttempts, reportCallAccess(auth), reportCallRange(range)],
        },
        select: {
          agentId: true,
          status: true,
          answeredAt: true,
          durationSec: true,
          startedAt: true,
          outcome: true,
          manual: true,
          createdAt: true,
          prospect: { select: { id: true, e164: true, firstCallAt: true } },
        },
      });
      const idsInRange = [
        ...allEvents.map((e) => e.prospectId),
        ...allCalls.flatMap((c) => (c.prospect ? [c.prospect.id] : [])),
      ];
      const lineAt = q.line ? await historicalLine(prisma, [...new Set(idsInRange)]) : null;
      const events = allEvents.filter(
        (e) => !lineAt || lineAt(e.prospectId, e.createdAt) === q.line,
      );
      const calls = allCalls.filter(
        (c) =>
          !lineAt || (c.prospect && lineAt(c.prospect.id, c.startedAt ?? c.createdAt) === q.line),
      );
      // First legitimate attempt delay uses the matching ownership period start, not mutable assignedAt.
      const firstCallByProspect = new Map<string, Date>();
      for (const c of calls) {
        if (!c.prospect) continue;
        const prev = firstCallByProspect.get(c.prospect.id);
        if (!prev || c.createdAt < prev) firstCallByProspect.set(c.prospect.id, c.createdAt);
      }
      const periods = await prisma.prospectAssignment.findMany({
        where: {
          prospectId: { in: [...firstCallByProspect.keys()] },
          startedAt: { lte: to },
        },
        orderBy: { startedAt: "asc" },
        select: { prospectId: true, startedAt: true, endedAt: true, ownerId: true },
      });
      const memberRows = users.map((u) => {
        const mine = events.filter((e) => e.userId === u.id);
        const distinct = (test: (e: (typeof mine)[number]) => boolean) =>
          new Set(mine.filter(test).map((e) => e.prospectId)).size;
        const myCalls = calls.filter((c) => c.agentId === u.id);
        const connected = myCalls.filter(isConnected);
        const timed = connected.filter((c) => !c.manual);
        const talk = timed.reduce((n, c) => n + (c.durationSec ?? 0), 0);
        const delays: number[] = [];
        for (const [prospectId, firstAt] of firstCallByProspect) {
          if (!myCalls.some((c) => c.prospect?.id === prospectId)) continue;
          const period = periods.find(
            (p) =>
              p.prospectId === prospectId &&
              p.ownerId === u.id &&
              p.startedAt.getTime() <= firstAt.getTime() &&
              (!p.endedAt || p.endedAt.getTime() >= firstAt.getTime()),
          );
          if (period) delays.push(firstAt.getTime() - period.startedAt.getTime());
        }
        const assigned = distinct(activityPredicates.assigned);
        const worked = distinct(activityPredicates.worked);
        const recycled = distinct(activityPredicates.recycled);
        const converted = distinct(activityPredicates.converted);
        const interested = distinct(activityPredicates.interested);
        return {
          agent: {
            id: u.id,
            name: u.name,
            teamId: u.teamId,
            role: u.roleName,
            status: u.status,
            onDuty: u.onDuty,
          },
          assigned,
          worked,
          recycled,
          converted,
          qualified: interested,
          calls: {
            attempts: myCalls.length,
            connected: connected.length,
            distinctProspectsAttempted: new Set(myCalls.map((c) => c.prospect?.id).filter(Boolean))
              .size,
            distinctNumbers: new Set(myCalls.map((c) => c.prospect?.e164).filter(Boolean)).size,
            manualCalls: myCalls.filter((c) => c.manual).length,
            talkTimeSec: talk,
            talkSample: timed.length,
            avgTalkSec: timed.length ? Math.round(talk / timed.length) : null,
            firstCallDelaySamples: delays.length,
            avgFirstCallDelaySec: delays.length
              ? Math.round(delays.reduce((n, v) => n + v, 0) / delays.length / 1000)
              : null,
          },
        };
      });
      const teamDistinct = (kind: string, detailTest?: (d: string | null) => boolean) =>
        new Set(
          events
            .filter((e) => e.kind === kind && (!detailTest || detailTest(e.detail)))
            .map((e) => e.prospectId),
        ).size;
      return {
        asOf: nowIso(),
        definitionVersion: POLICY_VERSION,
        unit: "prospects",
        from: fromDay,
        to: toDay,
        filters: { scope, line: q.line ?? null, team: teamId, member: q.member ?? null },
        rows: memberRows,
        totals: {
          assigned: teamDistinct("assigned", (d) => d !== "transfer"),
          worked: teamDistinct("outcome"),
          recycled: teamDistinct("recycled"),
          converted: teamDistinct("converted"),
        },
      };
    },

    /** Frozen shift reconciliation for one employee and IST day (movements, not recomputation). */
    async reconciliation(auth: AuthContext, q: { day: string; member?: string }) {
      const { scope, users } = await scopedMembers(prisma, auth, { member: q.member });
      const ids = users.map((u) => u.id);
      const from = istDayStart(q.day);
      const to = istNextDayStart(q.day);
      const movements = await prisma.prospectMovement.findMany({
        where: { occurredAt: { gte: from, lt: to }, responsibleId: { in: ids } },
        select: { action: true, responsibleId: true, prospectId: true, transitionId: true },
      });
      const rows = users.map((u) => {
        // Opening active is the ownership before this day: movements before `from` plus legacy
        // assignment state for records that predate the unified log.
        const mine = movements.filter((m) => m.responsibleId === u.id);
        const entries = mine.filter((m) =>
          ["first_issuance", "reissue", "transfer_in", "reopen", "adjusted"].includes(m.action),
        ).length;
        const exits = mine.filter((m) =>
          [
            "transfer_out",
            "returned",
            "automatic_recycle",
            "converted",
            "closed",
            "expired",
          ].includes(m.action),
        ).length;
        return { userId: u.id, name: u.name, entries, exits };
      });
      const [prior, ending, withoutPeriod] = await Promise.all([
        prisma.prospectAssignment.groupBy({
          by: ["ownerId"],
          where: {
            ownerId: { in: ids },
            startedAt: { lt: from },
            OR: [{ endedAt: null }, { endedAt: { gte: from } }],
          },
          _count: { _all: true },
        }),
        prisma.prospectAssignment.groupBy({
          by: ["ownerId"],
          where: {
            ownerId: { in: ids },
            startedAt: { lt: to },
            OR: [{ endedAt: null }, { endedAt: { gte: to } }],
          },
          _count: { _all: true },
        }),
        prisma.prospect.groupBy({
          by: ["ownerId"],
          where: {
            operation: "human",
            ownerId: { in: ids },
            status: { in: ["assigned", "retry", "follow_up"] },
            assignedAt: { lt: to },
            assignments: { none: { endedAt: null } },
          },
          _count: { _all: true },
        }),
      ]);
      return {
        asOf: nowIso(),
        definitionVersion: POLICY_VERSION,
        unit: "prospects",
        day: q.day,
        filters: { scope, member: q.member ?? null },
        rows: rows.map((r) => {
          const opening = prior.find((p) => p.ownerId === r.userId)?._count._all ?? 0;
          const closing = ending.find((p) => p.ownerId === r.userId)?._count._all ?? 0;
          const unverified = withoutPeriod.find((p) => p.ownerId === r.userId)?._count._all ?? 0;
          return {
            ...r,
            openingActive: opening,
            closingActive: closing,
            balanced: unverified === 0 && opening + r.entries - r.exits === closing,
            unverified,
            note: "Opening and closing use recorded ownership periods. Legacy gaps require review.",
          };
        }),
      };
    },

    /**
     * Weekly recognition board (§8). One endpoint for Home summary and Team Performance →
     * Leaderboard. All ranks computed server-side; peer ranking needs explicit opt-in, the
     * recognition.view permission and at least 3 eligible participants.
     */
    async leaderboard(auth: AuthContext, q: LeaderboardQuery) {
      const today = istDayString(new Date());
      const week = weekStart(q.week ? q.week : today);
      const from = istDayStart(week);
      const to = istNextDayStart(addDaysStr(week, 6));
      const setting = await recognitionSettings();
      const { scope, teamId, users } = await scopedMembers(prisma, auth, {
        team: q.team,
        member: scopeOffer(auth),
      });
      // Cohort = active members with a positive plan or worked shift in the period, plus the
      // caller for personal stats. Inactive staff stay in permitted historical views.
      const ids = users.map((u) => u.id);
      const plans = await prisma.dayPlan.findMany({
        where: {
          userId: { in: ids },
          day: { gte: week, lte: addDaysStr(week, 6) },
          planned: { gt: 0 },
        },
        select: { userId: true },
      });
      const eligibleIds = new Set(plans.map((p) => p.userId));
      const adjustments = await prisma.recognitionAdjustment.findMany({
        where: { weekStart: week, category: q.category, userId: { in: ids } },
        select: { userId: true, delta: true, createdAt: true },
      });
      const adjOf = new Map<string, number>();
      for (const a of adjustments) adjOf.set(a.userId, (adjOf.get(a.userId) ?? 0) + a.delta);

      const lineWhere = q.line ? { prospect: { businessLineId: q.line } } : {};
      const events = await prisma.prospectEvent.findMany({
        where: { userId: { in: ids }, createdAt: { gte: from, lt: to }, ...lineWhere },
        select: {
          userId: true,
          prospectId: true,
          kind: true,
          detail: true,
          result: true,
          createdAt: true,
          data: true,
        },
        orderBy: { createdAt: "asc" },
      });
      // Calls by actual agent, call start in the week; drafts/pending excluded.
      const calls = await prisma.call.findMany({
        where: {
          channel: "human",
          direction: "outbound",
          agentId: { in: ids },
          prospectId: { not: null },
          status: { notIn: ["manual_pending", "cancelled"] },
          createdAt: { gte: from, lt: to },
          ...(q.line ? { prospect: { businessLineId: q.line } } : {}),
        },
        select: {
          agentId: true,
          prospectId: true,
          createdAt: true,
          manual: true,
          answeredAt: true,
        },
      });
      const tasks = await prisma.task.findMany({
        where: { prospectId: { not: null }, dueAt: { gte: from, lt: to }, assigneeId: { in: ids } },
        select: {
          id: true,
          assigneeId: true,
          dueAt: true,
          status: true,
          completedAt: true,
          prospectId: true,
          prospect: { select: { businessLineId: true } },
        },
      });

      // Credit per user per category.
      const credits = new Map<string, { credit: number; due?: number; sample?: number }>();
      for (const id of ids) credits.set(id, { credit: 0, sample: 0, due: 0 });

      if (q.category === "prospects_called") {
        // Distinct allocated prospect records with a legitimate outbound attempt and saved
        // terminal disposition by this employee during the week. One per employee per prospect.
        const outcomeProspects = new Map<string, Set<string>>();
        for (const e of events) {
          if (!e.userId || !["outcome", "closed", "converted"].includes(e.kind)) continue;
          const set = outcomeProspects.get(e.userId) ?? new Set<string>();
          set.add(e.prospectId);
          outcomeProspects.set(e.userId, set);
        }
        const attempted = new Map<string, Set<string>>();
        for (const c of calls) {
          if (!c.agentId || !c.prospectId) continue;
          const set = attempted.get(c.agentId) ?? new Set<string>();
          set.add(c.prospectId);
          attempted.set(c.agentId, set);
        }
        for (const id of ids) {
          const outcomes = outcomeProspects.get(id) ?? new Set<string>();
          const attempts = attempted.get(id) ?? new Set<string>();
          let credit = 0;
          for (const p of outcomes) if (attempts.has(p)) credit++;
          const entry = credits.get(id);
          if (entry) entry.credit = credit + (adjOf.get(id) ?? 0);
        }
      } else if (q.category === "opportunities_qualified") {
        // First time a prospect reaches Interested with an agreed next step or Booked, once per
        // prospect lifetime, credited to the qualifying actor. Repeat flips earn nothing.
        const firstByProspect = new Map<string, (typeof events)[number]>();
        for (const e of events) {
          if (e.kind !== "outcome" || !["interested", "booked"].includes(e.detail ?? "")) continue;
          if (!firstByProspect.has(e.prospectId)) firstByProspect.set(e.prospectId, e);
        }
        // Exclude prospects that were already qualified before this week.
        const priorQualified = await prisma.prospectEvent.findMany({
          where: {
            kind: "outcome",
            detail: { in: ["interested", "booked"] },
            createdAt: { lt: from },
            prospectId: { in: [...firstByProspect.keys()] },
          },
          distinct: ["prospectId"],
          select: { prospectId: true },
        });
        for (const p of priorQualified) firstByProspect.delete(p.prospectId);
        for (const e of firstByProspect.values()) {
          if (!e.userId) continue;
          const c = credits.get(e.userId);
          if (c) c.credit++;
        }
        for (const id of ids) {
          const entry = credits.get(id);
          if (entry) entry.credit += adjOf.get(id) ?? 0;
        }
      } else if (q.category === "leads_converted") {
        // Distinct new CRM leads created by a valid conversion, credited once per lead.
        const seen = new Set<string>();
        for (const e of events) {
          if (e.kind !== "converted" || !e.userId) continue;
          const data = (e.data ?? {}) as { linkedExisting?: boolean };
          if (data.linkedExisting) continue;
          const key = `${e.userId}:${e.prospectId}`;
          if (seen.has(key)) continue;
          seen.add(key);
          const c = credits.get(e.userId);
          if (c) c.credit++;
        }
        for (const id of ids) {
          const entry = credits.get(id);
          if (entry) entry.credit += adjOf.get(id) ?? 0;
        }
      } else {
        // Follow-ups kept: percentage of eligible due tasks completed on time, min 5 due to rank.
        // Original due time + 15 working minutes grace. Attribute to accountable owner at due
        // time, or completing owner if earlier. Cancellations before due are excluded.
        const obligations = await prisma.workObligation.findMany({
          where: { taskId: { in: tasks.map((t) => t.id) } },
          select: { taskId: true, originalDueAt: true, accountableOwnerId: true, state: true },
        });
        const obOf = new Map(obligations.map((o) => [o.taskId, o]));
        for (const t of tasks) {
          if (t.prospect && q.line && t.prospect.businessLineId !== q.line) continue;
          const ob = obOf.get(t.id);
          if (ob && ob.state !== "open" && ob.state !== "completed") continue;
          const owner = ob?.accountableOwnerId ?? t.assigneeId;
          const c = owner ? credits.get(owner) : undefined;
          if (!c) continue;
          const due = ob?.originalDueAt ?? t.dueAt;
          c.due = (c.due ?? 0) + 1;
          c.sample = (c.sample ?? 0) + 1;
          if (
            t.status === "done" &&
            t.completedAt &&
            t.completedAt.getTime() <= due.getTime() + 15 * 60_000
          ) {
            c.credit++;
          }
        }
        for (const id of ids) {
          const c = credits.get(id);
          if (c) c.credit += adjOf.get(id) ?? 0;
        }
      }

      const isRate = q.category === "follow_ups_kept";
      const entries: RecognitionEntry[] = users.map((u) => {
        const c = credits.get(u.id) ?? { credit: 0 };
        return {
          userId: u.id,
          name: u.name,
          credit: Math.max(0, c.credit),
          sample: isRate ? (c.sample ?? 0) : undefined,
          due: isRate ? (c.due ?? 0) : undefined,
          eligible: eligibleIds.has(u.id) || u.id === auth.user.id,
        };
      });
      // Week freezes at the next Monday 09:00 IST. From then on the frozen snapshot is the
      // baseline; later corrections apply on top and each change raises the version.
      const now = new Date();
      const freezeAt = new Date(`${addDaysStr(week, 7)}T09:00:00+05:30`);
      const frozen = now.getTime() >= freezeAt.getTime();
      const freezeKey = `recognition_freeze:${week}:${q.category}:${scope}:${q.line ?? "-"}:${teamId ?? "-"}`;
      type FreezeSnapshot = { frozenAt: string; entries: RecognitionEntry[] };
      let entriesUsed = entries;
      let version = 0;
      let frozenAt: string | null = null;
      if (frozen) {
        const stored = await prisma.setting.findUnique({ where: { key: freezeKey } });
        const parsedSnapshot = stored?.value as unknown as FreezeSnapshot | undefined;
        if (parsedSnapshot && Array.isArray(parsedSnapshot.entries) && parsedSnapshot.frozenAt) {
          frozenAt = parsedSnapshot.frozenAt;
          const frozenIds = parsedSnapshot.entries.map((e) => e.userId);
          const liveAdjustments = await prisma.recognitionAdjustment.findMany({
            where: { weekStart: week, category: q.category, userId: { in: frozenIds } },
            select: { userId: true, delta: true, createdAt: true },
          });
          const adj = new Map<string, number>();
          for (const a of liveAdjustments) adj.set(a.userId, (adj.get(a.userId) ?? 0) + a.delta);
          const frozenAtValue = frozenAt;
          version =
            1 + liveAdjustments.filter((a) => a.createdAt.toISOString() > frozenAtValue).length;
          entriesUsed = parsedSnapshot.entries.map((e) => ({
            ...e,
            credit: Math.max(0, e.credit + (adj.get(e.userId) ?? 0)),
          }));
        } else {
          // Store raw credit before corrections so later adjustments replay cleanly on top.
          const snapshotEntries: RecognitionEntry[] = entries.map((e) => ({
            ...e,
            credit: Math.max(0, e.credit - (adjOf.get(e.userId) ?? 0)),
          }));
          frozenAt = now.toISOString();
          version = 1;
          await prisma.setting.upsert({
            where: { key: freezeKey },
            create: {
              key: freezeKey,
              value: { frozenAt, entries: snapshotEntries },
            },
            update: {
              value: { frozenAt, entries: snapshotEntries },
            },
          });
          entriesUsed = entries;
        }
      }
      const viewingSelfOnly = auth.permissions["recognition.view"] === undefined;
      const canSeePeers = can(auth.permissions, "recognition.view") || scope !== "own";
      const ranked = rankCategory(entriesUsed, {
        isRate,
        minSample: 5,
        minParticipants: RECOGNITION_MIN_PARTICIPANTS,
        peerVisible: canSeePeers && !viewingSelfOnly,
      });
      const visible = peerVisibility({
        teamRecognitionEnabled: setting.teamRecognitionEnabled,
        hasPermission: can(auth.permissions, "recognition.view"),
        cohort: ranked.cohort,
      });
      const own = ranked.entries.find((e) => e.userId === auth.user.id) ?? null;
      const rows = visible ? ranked.entries : own ? [{ ...own, rank: null, ranked: false }] : [];
      const completed = await prisma.dayPlan.count({
        where: { userId: { in: ids }, day: { gte: week, lte: addDaysStr(week, 6) } },
      });
      return {
        asOf: nowIso(),
        definitionVersion: POLICY_VERSION,
        unit: isRate ? "tasks" : "prospects",
        period: {
          weekStart: week,
          from,
          to,
          timezone: "Asia/Kolkata",
          provisional: !frozen,
          frozen,
          frozenAt,
          version,
        },
        category: q.category,
        filters: { scope, line: q.line ?? null, team: teamId ?? null },
        peerVisible: visible,
        cohort: ranked.cohort,
        minParticipants: RECOGNITION_MIN_PARTICIPANTS,
        teamRecognitionEnabled: setting.teamRecognitionEnabled,
        rows,
        own,
        teamProgress: {
          daysWithPlan: completed,
          note: "Team goal uses completed planned items over active planned items; unfilled demand is shown separately.",
        },
        sample: { followUpMinDue: 5, graceMinutes: 15 },
      };
    },

    /**
     * Anti-gaming review flags for a week (§8). Managers inspect possible abuse patterns; nothing
     * is auto-suppressed. A documented negative adjustment suppresses disputed credit, and the
     * flags never include phone numbers, customer names or recordings.
     */
    async recognitionReview(
      auth: AuthContext,
      q: { week?: string; category?: RecognitionCategory } = {},
    ) {
      if (reportingScope(auth) === "own") {
        throw new AppError("forbidden", "Only managers and admins can review recognition.");
      }
      const week = weekStart(q.week ?? istDayString(new Date()));
      const from = istDayStart(week);
      const to = istNextDayStart(addDaysStr(week, 6));
      const { users } = await scopedMembers(prisma, auth, { team: undefined });
      const ids = users.map((u) => u.id);
      const [events, calls, tasks, adjustments] = await Promise.all([
        prisma.prospectEvent.findMany({
          where: { userId: { in: ids }, createdAt: { gte: from, lt: to } },
          select: {
            id: true,
            userId: true,
            prospectId: true,
            kind: true,
            detail: true,
            createdAt: true,
            prospect: { select: { e164: true } },
          },
        }),
        prisma.call.findMany({
          where: {
            channel: "human",
            direction: "outbound",
            agentId: { in: ids },
            prospectId: { not: null },
            createdAt: { gte: from, lt: to },
          },
          select: {
            id: true,
            agentId: true,
            prospectId: true,
            createdAt: true,
            durationSec: true,
          },
        }),
        prisma.task.findMany({
          where: {
            OR: [{ assigneeId: { in: ids } }, { createdAt: { gte: from, lt: to } }],
            createdAt: { gte: from, lt: to },
          },
          select: { id: true, assigneeId: true, createdAt: true, completedAt: true },
        }),
        prisma.recognitionAdjustment.findMany({
          where: { weekStart: week, ...(q.category ? { category: q.category } : {}) },
          select: {
            id: true,
            userId: true,
            category: true,
            delta: true,
            reason: true,
            createdAt: true,
          },
        }),
      ]);

      type Flag = {
        userId: string;
        name: string;
        code:
          | "repeated_number"
          | "mass_manual_outcomes"
          | "unusually_fast_conversion"
          | "impossible_overlap"
          | "manufactured_tasks";
        count: number;
        evidence: { prospectIds: string[]; detail: string };
      };
      const flags: Flag[] = [];
      const nameOf = new Map(users.map((u) => [u.id, u.name]));
      const outcomes = events.filter((e) => e.kind === "outcome");

      // Mass manual outcomes: ten or more outcomes inside any five-minute window.
      for (const id of ids) {
        const mine = outcomes
          .filter((e) => e.userId === id)
          .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
        let best = 0;
        let bestIds: string[] = [];
        for (let i = 0; i < mine.length; i++) {
          const row = mine[i];
          if (!row) continue;
          const windowEnd = row.createdAt.getTime() + 5 * 60_000;
          const inWindow = mine.filter(
            (e) =>
              e.createdAt.getTime() >= row.createdAt.getTime() &&
              e.createdAt.getTime() <= windowEnd,
          );
          if (inWindow.length > best) {
            best = inWindow.length;
            bestIds = inWindow.map((e) => e.prospectId);
          }
        }
        if (best >= 10) {
          flags.push({
            userId: id,
            name: nameOf.get(id) ?? id,
            code: "mass_manual_outcomes",
            count: best,
            evidence: {
              prospectIds: [...new Set(bestIds)].slice(0, 10),
              detail: `${best} outcomes saved within five minutes.`,
            },
          });
        }
      }

      // Unusually fast conversion: converted within 60 seconds of an assignment event.
      for (const id of ids) {
        const mineEvents = events.filter((e) => e.userId === id);
        const converted = mineEvents.filter((e) => e.kind === "converted");
        const fast = converted.filter((c) =>
          mineEvents.some(
            (e) =>
              e.prospectId === c.prospectId &&
              e.kind === "assigned" &&
              c.createdAt.getTime() >= e.createdAt.getTime() &&
              c.createdAt.getTime() - e.createdAt.getTime() <= 60_000,
          ),
        );
        if (fast.length) {
          flags.push({
            userId: id,
            name: nameOf.get(id) ?? id,
            code: "unusually_fast_conversion",
            count: fast.length,
            evidence: {
              prospectIds: [...new Set(fast.map((e) => e.prospectId))],
              detail: "Converted within 60 seconds of assignment.",
            },
          });
        }
      }

      // Repeated number: three or more distinct worked prospects share one phone number.
      for (const id of ids) {
        const mineWorked = new Map<string, string>();
        for (const e of events) {
          if (e.userId !== id || e.kind !== "outcome" || !e.prospect.e164) continue;
          mineWorked.set(e.prospectId, e.prospect.e164);
        }
        const byNumber = new Map<string, string[]>();
        for (const [prospectId, e164] of mineWorked) {
          byNumber.set(e164, [...(byNumber.get(e164) ?? []), prospectId]);
        }
        for (const list of byNumber.values()) {
          if (list.length >= 3) {
            flags.push({
              userId: id,
              name: nameOf.get(id) ?? id,
              code: "repeated_number",
              count: list.length,
              evidence: {
                prospectIds: list.slice(0, 10),
                detail: `${list.length} worked prospects share one phone number (number hidden).`,
              },
            });
            break;
          }
        }
      }

      // Impossible overlap: two calls for one agent overlap for more than 60 seconds.
      for (const id of ids) {
        const mine = calls
          .filter((c) => c.agentId === id && c.durationSec)
          .map((c) => ({
            id: c.id,
            prospectId: c.prospectId,
            start: c.createdAt.getTime(),
            end: c.createdAt.getTime() + (c.durationSec ?? 0) * 1000,
          }))
          .sort((a, b) => a.start - b.start);
        let overlaps = 0;
        const overlapIds: string[] = [];
        for (let i = 1; i < mine.length; i++) {
          const prev = mine[i - 1];
          const cur = mine[i];
          if (!prev || !cur) continue;
          if (Math.min(prev.end, cur.end) - cur.start > 60_000) {
            overlaps++;
            overlapIds.push(cur.prospectId ?? cur.id);
          }
        }
        if (overlaps) {
          flags.push({
            userId: id,
            name: nameOf.get(id) ?? id,
            code: "impossible_overlap",
            count: overlaps,
            evidence: {
              prospectIds: overlapIds.slice(0, 10),
              detail: `${overlaps} overlapping call pairs longer than 60 seconds.`,
            },
          });
        }
      }

      // Manufactured tasks: three or more tasks created and completed within 30 seconds.
      for (const id of ids) {
        const quick = tasks.filter(
          (t) =>
            t.assigneeId === id &&
            t.completedAt &&
            t.completedAt.getTime() - t.createdAt.getTime() >= 0 &&
            t.completedAt.getTime() - t.createdAt.getTime() <= 30_000,
        );
        if (quick.length >= 3) {
          flags.push({
            userId: id,
            name: nameOf.get(id) ?? id,
            code: "manufactured_tasks",
            count: quick.length,
            evidence: {
              prospectIds: [],
              detail: `${quick.length} tasks completed within 30 seconds of creation.`,
            },
          });
        }
      }

      return {
        asOf: nowIso(),
        definitionVersion: POLICY_VERSION,
        weekStart: week,
        category: q.category ?? null,
        flags,
        flaggedUsers: [...new Set(flags.map((f) => f.userId))].length,
        adjustments: adjustments.map((a) => ({
          id: a.id,
          userId: a.userId,
          name: nameOf.get(a.userId) ?? a.userId,
          category: a.category,
          delta: a.delta,
          reason: a.reason,
          createdAt: a.createdAt,
        })),
        note: "Flags support a documented review. Nothing is suppressed automatically; use a negative adjustment with a reason to suppress disputed credit. Phone numbers and customer details are not returned.",
      };
    },

    async getRecognitionSettings() {
      return recognitionSettings();
    },

    async setRecognitionSettings(auth: AuthContext, input: { teamRecognitionEnabled: boolean }) {
      if (auth.user.roleName !== "Admin" && !can(auth.permissions, "sourcing.settings")) {
        throw new AppError("forbidden", "Administrator approval required.");
      }
      const value = recognitionSettingSchema.parse(input);
      const before = await prisma.setting.findUnique({ where: { key: RECOGNITION_SETTING_KEY } });
      const saved = await prisma.setting.upsert({
        where: { key: RECOGNITION_SETTING_KEY },
        create: { key: RECOGNITION_SETTING_KEY, value },
        update: { value },
      });
      await prisma.auditLog.create({
        data: {
          actorId: auth.user.id,
          action: "settings.recognition_visibility",
          entity: "setting",
          entityId: saved.id,
          before: before?.value ?? undefined,
          after: value,
        },
      });
      return value;
    },

    async adjustRecognition(
      auth: AuthContext,
      input: {
        weekStart: string;
        category: RecognitionCategory;
        userId: string;
        delta: number;
        reason: string;
        evidence?: string;
      },
    ) {
      if (reportingScope(auth) === "own") {
        throw new AppError("forbidden", "Only managers and admins can correct recognition.");
      }
      const row = await prisma.recognitionAdjustment.create({
        data: {
          weekStart: weekStart(input.weekStart),
          category: input.category,
          userId: input.userId,
          delta: input.delta,
          reason: input.reason,
          evidence: input.evidence ?? null,
          actorId: auth.user.id,
        },
      });
      await prisma.auditLog.create({
        data: {
          actorId: auth.user.id,
          action: "recognition.adjustment",
          entity: "recognition_adjustment",
          entityId: row.id,
          after: row,
        },
      });
      return row;
    },
  };
}

export type UnifiedService = ReturnType<typeof createUnifiedService>;

function istDayString(now: Date) {
  return new Date(now.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}
function nowIso() {
  return new Date().toISOString();
}
function addDaysStr(day: string, days: number) {
  return new Date(new Date(`${day}T00:00:00Z`).getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}
function scopeOffer(auth: AuthContext): string | undefined {
  return auth.permissions["sourcing.manage"] || auth.user.roleName === "Admin"
    ? undefined
    : auth.user.id;
}
