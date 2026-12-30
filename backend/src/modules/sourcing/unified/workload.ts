import type { Prisma } from "@leadbase/db";
import {
  POLICY_VERSION,
  istDate,
  istDayStart,
  istNextDayStart,
  lineSharesSchema,
  nextWorkingDay,
  teamDefaults,
  type LineShare,
} from "@leadbase/shared";
import {
  defaultSourcing,
  sourcingSchema,
  type HoursSettings,
  type SourcingSettings,
} from "../../settings/schema.js";
import { equalShares, roomFor } from "../allocation.js";
import { isUntouched } from "../definitions.js";

type Agent = { id: string };

/** The fields an employee's profile is read from (OUTREACH-BLUEPRINT §3.4). */
export const profileSelect = {
  businessLineIds: true,
  lineShares: true,
  sourcingPaused: true,
  dailyLimitOverride: true,
  holdingCapacityOverride: true,
  shiftStart: true,
  shiftEnd: true,
  workingDays: true,
  leaveDays: true,
  team: {
    select: {
      id: true,
      active: true,
      dailyAllowance: true,
      holdingCapacity: true,
      shiftStart: true,
      shiftEnd: true,
      workingDays: true,
    },
  },
} satisfies Prisma.UserSelect;
export type ProfileRow = Prisma.UserGetPayload<{ select: typeof profileSelect }>;

const noTargeting = { states: [], industryIds: [], keywords: [], website: null };

/**
 * An employee's effective values: their own, else their team's, else the defaults in §3.2. The
 * lines come from `businessLineIds` (the default line until a manager sets some); saved shares
 * and targeting are used when they cover exactly those lines, otherwise the shares are equal and
 * the targeting of each kept line is kept.
 */
export function effectiveProfile(u: ProfileRow, defaultLineId: string) {
  const t = u.team;
  const lines = u.businessLineIds.length ? u.businessLineIds : [defaultLineId];
  const saved = lineSharesSchema.safeParse(u.lineShares).data ?? [];
  const byLine = new Map(saved.map((s) => [s.lineId, s]));
  const same = saved.length === lines.length && lines.every((l) => byLine.has(l));
  const shares: LineShare[] = same
    ? saved
    : equalShares(lines).map((s) => ({ ...(byLine.get(s.lineId) ?? noTargeting), ...s }));
  return {
    allowance: u.dailyLimitOverride ?? t?.dailyAllowance ?? teamDefaults.dailyAllowance,
    holding: u.holdingCapacityOverride ?? t?.holdingCapacity ?? teamDefaults.holdingCapacity,
    shiftStart: u.shiftStart ?? t?.shiftStart ?? teamDefaults.shiftStart,
    shiftEnd: u.shiftEnd ?? t?.shiftEnd ?? teamDefaults.shiftEnd,
    workingDays: u.workingDays.length
      ? u.workingDays
      : (t?.workingDays ?? [...teamDefaults.workingDays]),
    leaveDays: u.leaveDays,
    teamActive: t?.active ?? true,
    automatic: !u.sourcingPaused,
    shares,
  };
}
export type EffectiveProfile = ReturnType<typeof effectiveProfile>;

/** 0 = Sunday … 6 = Saturday for an IST calendar day. */
export function weekdayOf(day: string) {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

/** Whether the employee may receive prospects on this day: team active, working, not on leave. */
export function availableOn(profile: EffectiveProfile, day: string) {
  return (
    profile.teamActive &&
    profile.workingDays.includes(weekdayOf(day)) &&
    !profile.leaveDays.includes(day)
  );
}

export async function assignmentSettings(tx: Prisma.TransactionClient) {
  const row = await tx.setting.findUnique({ where: { key: "sourcing" } });
  return sourcingSchema.safeParse(row?.value).data ?? defaultSourcing;
}

export function assignmentDay(now: Date, hours: HoursSettings, requested?: string) {
  const today = istDate(now);
  const day =
    requested === "next"
      ? nextWorkingDay(istDate(istNextDayStart(today)), hours.outbound.days, hours.holidays)
      : (requested ?? nextWorkingDay(today, hours.outbound.days, hours.holidays));
  if (!day || day < today || nextWorkingDay(day, hours.outbound.days, hours.holidays) !== day)
    return null;
  return day;
}

/**
 * The single capacity calculation (§3.1). Room = min(allowance − slots used that day, holding
 * capacity − untouched held), never below 0, and 0 on a day the employee is not available.
 */
export async function workloadFor(
  tx: Prisma.TransactionClient,
  agent: Agent,
  settings: SourcingSettings,
  day: string,
  today = istDate(new Date()),
  asOf = new Date(),
) {
  const start = istDayStart(day);
  const end = istNextDayStart(day);
  const activeStatuses = ["assigned", "retry", "follow_up"];
  const [row, records, items, outcomes, planned] = await Promise.all([
    tx.user.findUnique({ where: { id: agent.id }, select: profileSelect }),
    tx.prospect.findMany({
      where: {
        operation: "human",
        ownerId: agent.id,
        OR: [
          { status: { in: activeStatuses } },
          { status: { in: ["closed", "converted"] }, workDay: day },
          {
            status: { in: ["closed", "converted"] },
            workDay: null,
            assignedAt: { gte: start, lt: end },
          },
        ],
      },
      select: {
        id: true,
        status: true,
        workDay: true,
        assignedAt: true,
        lastOutcome: true,
        unansweredAttempts: true,
        firstCallAt: true,
        businessLineId: true,
        businessLine: { select: { active: true } },
        candidateId: true,
        search: { select: { kind: true } },
        expiresAt: true,
        tasks: { where: { status: "open" }, select: { dueAt: true } },
      },
    }),
    tx.dayPlanItem.findMany({ where: { userId: agent.id, day } }),
    day <= today
      ? tx.prospectEvent.findMany({
          where: {
            userId: agent.id,
            kind: "outcome",
            OR: [
              { createdAt: { gte: start, lt: end } },
              { data: { path: ["workDay"], equals: day } },
            ],
          },
          select: { prospectId: true, data: true },
        })
      : [],
    tx.sourcingPlanEmployee.findFirst({
      where: { userId: agent.id, plan: { day, operation: "human" } },
      select: { plannedShares: true },
    }),
  ]);
  const profile = row ? effectiveProfile(row, settings.defaultLineId) : null;
  const plannedShares = lineSharesSchema.safeParse(planned?.plannedShares).data;
  if (profile && plannedShares?.length) profile.shares = plannedShares;
  const limit = profile?.allowance ?? 0;
  const holdingLimit = profile?.holding ?? 0;
  const available = Boolean(profile && availableOn(profile, day));
  const owned = records.filter(
    (p) =>
      activeStatuses.includes(p.status) &&
      p.businessLine.active &&
      (!row?.businessLineIds.length || row.businessLineIds.includes(p.businessLineId)) &&
      (!p.candidateId ||
        p.search?.kind !== "company_v2" ||
        (p.expiresAt && p.expiresAt > (day > today ? start : asOf))),
  );
  const due = new Set(
    owned
      .filter(
        (p) =>
          p.tasks.some((task) => task.dueAt < end && (day <= today || task.dueAt >= start)) ||
          (!p.tasks.length &&
            p.status !== "follow_up" &&
            (day > today
              ? p.workDay === day
              : (p.workDay ?? (p.assignedAt ? istDate(p.assignedAt) : day)) <= day)),
      )
      .map((p) => p.id),
  );
  // An issuance stays charged once even if it is worked, closed or retried today.
  // Carryover and tasks appear in the work list but never consume new assignments.
  const used = new Set(
    items
      .filter(
        (item) =>
          (item.kind === "fresh" || item.kind === "transfer_in") &&
          (day <= today || item.state !== "removed"),
      )
      .map((item) => item.prospectId),
  );
  const itemByProspect = new Map(items.map((item) => [item.prospectId, item]));
  for (const p of records) {
    const item = itemByProspect.get(p.id);
    // Old prospects may have an assignment date but no day-plan item.
    if (
      (p.workDay ?? (p.assignedAt && istDate(p.assignedAt))) === day &&
      (!item || (item.kind === "carryover" && p.status === "assigned")) &&
      (day <= today || activeStatuses.includes(p.status))
    )
      used.add(p.id);
  }
  const completed = new Set(
    outcomes
      .filter(({ data }) => {
        const scheduled =
          data && typeof data === "object" && !Array.isArray(data) ? data.workDay : null;
        return !scheduled || scheduled === day;
      })
      .map((outcome) => outcome.prospectId),
  );
  // Untouched: assigned with no call attempt by anyone, ever (§9.4).
  const untouched = owned.filter((p) => isUntouched({ ...p, openTasks: p.tasks.length })).length;
  const open = owned.length;
  return {
    limit,
    holdingLimit,
    available,
    profile,
    open,
    items,
    due,
    used,
    completed,
    untouched,
    future: owned.filter((p) => !due.has(p.id) && (p.tasks.length > 0 || (p.workDay ?? "") > day))
      .length,
    room: available ? roomFor(limit, used.size, holdingLimit, untouched) : 0,
  };
}

/** Slots already used that day, per line, so they count against their own line first (§3.5). */
export async function usedByLine(tx: Prisma.TransactionClient, used: Set<string>) {
  const rows = used.size
    ? await tx.prospect.findMany({
        where: { id: { in: [...used] } },
        select: { businessLineId: true },
      })
    : [];
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.businessLineId, (out.get(r.businessLineId) ?? 0) + 1);
  return out;
}

export async function recordDayPlan(
  tx: Prisma.TransactionClient,
  userId: string,
  day: string,
  work: Awaited<ReturnType<typeof workloadFor>>,
) {
  const planned = work.used.size;
  const values = {
    limit: work.limit,
    reserved: planned,
    fresh: work.room,
    planned: planned + work.room,
    overflow: Math.max(0, planned - work.limit),
  };
  const plan = await tx.dayPlan.upsert({
    where: { userId_day: { userId, day } },
    create: { userId, day, ...values, policyVersion: POLICY_VERSION },
    update: values,
  });
  const existingItems = new Set(work.items.map((item) => item.prospectId));
  const missing = [...new Set([...work.due, ...work.used])].filter((id) => !existingItems.has(id));
  if (missing.length)
    await tx.dayPlanItem.createMany({
      data: missing.map((prospectId) => ({
        userId,
        day,
        planId: plan.id,
        prospectId,
        kind: work.used.has(prospectId) ? "fresh" : "carryover",
      })),
      skipDuplicates: true,
    });
  return plan;
}
