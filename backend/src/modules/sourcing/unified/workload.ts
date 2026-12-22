import type { Prisma } from "@leadbase/db";
import {
  POLICY_VERSION,
  istDate,
  istDayStart,
  istNextDayStart,
  nextWorkingDay,
} from "@leadbase/shared";
import {
  defaultSourcing,
  sourcingSchema,
  type HoursSettings,
  type SourcingSettings,
} from "../../settings/schema.js";

type Agent = { id: string; dailyLimitOverride: number | null; roleRef: { name: string } };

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

export async function workloadFor(
  tx: Prisma.TransactionClient,
  agent: Agent,
  settings: SourcingSettings,
  day: string,
  today = istDate(new Date()),
) {
  const limit =
    agent.dailyLimitOverride ??
    (agent.roleRef.name === "Lead gen team lead"
      ? settings.teamLeadDailyLimit
      : settings.dailyLimit);
  const holdingLimit = settings.holdingLimit ?? limit * 2;
  const start = istDayStart(day);
  const end = istNextDayStart(day);
  const [owned, items, outcomes] = await Promise.all([
    tx.prospect.findMany({
      where: { ownerId: agent.id, status: { in: ["assigned", "retry", "follow_up"] } },
      select: {
        id: true,
        status: true,
        workDay: true,
        assignedAt: true,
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
  ]);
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
  const used = new Set(
    items.filter((item) => day <= today || item.state !== "removed").map((item) => item.prospectId),
  );
  for (const id of due) used.add(id);
  const completed = new Set(
    outcomes
      .filter(({ data }) => {
        const scheduled =
          data && typeof data === "object" && !Array.isArray(data) ? data.workDay : null;
        return !scheduled || scheduled === day;
      })
      .map((outcome) => outcome.prospectId),
  );
  for (const id of completed) used.add(id);
  const open = owned.length;
  return {
    limit,
    holdingLimit,
    open,
    items,
    due,
    used,
    completed,
    untouched: owned.filter((p) => p.status === "assigned").length,
    future: owned.filter((p) => !due.has(p.id) && (p.tasks.length > 0 || (p.workDay ?? "") > day))
      .length,
    room: Math.max(0, Math.min(limit - used.size, holdingLimit - open)),
  };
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
  if (work.due.size)
    await tx.dayPlanItem.createMany({
      data: [...work.due].map((prospectId) => ({
        userId,
        day,
        planId: plan.id,
        prospectId,
        kind: "carryover",
      })),
      skipDuplicates: true,
    });
  return plan;
}
