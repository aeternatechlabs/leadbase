import type { Prisma, PrismaClient } from "@leadbase/db";
import { can } from "@leadbase/shared";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import type { AuthContext } from "../auth/types.js";
import type { SettingsService } from "../settings/service.js";
import { istDay } from "../whatsapp/rules.js";
import { agentRole, limitFor } from "./service.js";

// Team performance (MASTER-PLAN §11.5 step 8): per-agent sourcing and calling figures for a date
// range and business line. Admin sees everyone, a manager their team, an agent only their own.

const istDayStart = (d: string) => new Date(`${d}T00:00:00+05:30`);
const istDayEnd = (d: string) => new Date(`${d}T23:59:59.999+05:30`);

export const performanceQuerySchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  line: z.string().max(64).optional(),
  /** Admins and managers without a team pick one (owner decision, 4 Dec 2026) */
  team: z.string().max(64).optional(),
});
export type PerformanceQuery = z.infer<typeof performanceQuerySchema>;

export type Scope = "own" | "team" | "all";

/** Who this user may see on the dashboard. */
export function dashboardScope(auth: AuthContext): Scope {
  if (auth.user.roleName === "Admin" || can(auth.permissions, "sourcing.settings")) return "all";
  // Managers see their team (everyone when they have none); a team lead with no team sees
  // only their own row (owner decision, 2 Dec 2026).
  const manage = auth.permissions["sourcing.manage"];
  if (manage === "all") return auth.user.teamId ? "team" : "all";
  if (manage) return auth.user.teamId ? "team" : "own";
  if (can(auth.permissions, "sourcing.work")) return "own";
  throw new AppError("forbidden", "You do not have permission to do this.");
}

/**
 * The report's dates (11 Dec 2026): only "to" means that one day, only "from" runs to today.
 * A reversed range or a date after today is refused.
 */
export function reportDates(
  q: Pick<PerformanceQuery, "from" | "to">,
  today: string,
): { fromDay: string; toDay: string } {
  const toDay = q.to ?? today;
  const fromDay = q.from ?? (q.to ? q.to : today);
  if (fromDay > toDay)
    throw new AppError("validation_failed", "The start date is after the end date.");
  if (toDay > today) throw new AppError("validation_failed", "Choose dates up to today.");
  return { fromDay, toDay };
}

const count = (rows: { userId: string | null; _count: number }[], id: string) =>
  rows.find((r) => r.userId === id)?._count ?? 0;

export function createPerformanceService(
  prisma: PrismaClient,
  deps: { settings: SettingsService },
) {
  return {
    async report(auth: AuthContext, q: PerformanceQuery, now = new Date()) {
      const scope = dashboardScope(auth);
      const today = istDay(now);
      const { fromDay, toDay } = reportDates(q, today);
      const from = istDayStart(fromDay);
      const to = istDayEnd(toDay);
      const s = await deps.settings.sourcing();
      const agentWhere: Prisma.UserWhereInput = {
        status: "active",
        isBreakGlass: false,
        roleRef: agentRole,
        ...(scope === "own"
          ? { id: auth.user.id }
          : scope === "team"
            ? { teamId: auth.user.teamId }
            : q.team
              ? { teamId: q.team }
              : {}),
      };
      const agents = await prisma.user.findMany({
        where: agentWhere,
        orderBy: { name: "asc" },
        select: {
          id: true,
          name: true,
          onDuty: true,
          sourcingPaused: true,
          dailyLimitOverride: true,
          roleRef: { select: { name: true } },
        },
      });
      const ids = agents.map((a) => a.id);
      const line = q.line ? { prospect: { businessLineId: q.line } } : {};
      const range = { gte: from, lte: to };
      const ev = (kind: string, extra: Prisma.ProspectEventWhereInput = {}) =>
        prisma.prospectEvent.groupBy({
          by: ["userId"],
          where: { userId: { in: ids }, kind, createdAt: range, ...line, ...extra },
          _count: true,
        });
      // Counts each prospect once, however many outcomes it had (retries, follow-ups), so
      // Worked, Interested and Callbacks match the prospect lists they link to (4 Dec 2026).
      const distinct = async (
        since: Date,
        until: Date,
        extra: Prisma.ProspectEventWhereInput = {},
      ) => {
        const rows = await prisma.prospectEvent.findMany({
          where: {
            userId: { in: ids },
            kind: "outcome",
            createdAt: { gte: since, lte: until },
            ...line,
            ...extra,
          },
          distinct: ["userId", "prospectId"],
          select: { userId: true },
        });
        const by = new Map<string, number>();
        for (const r of rows) if (r.userId) by.set(r.userId, (by.get(r.userId) ?? 0) + 1);
        return [...by].map(([userId, _count]) => ({ userId, _count }));
      };
      const [assigned, worked, recycled, converted, interested, callbacks, unreachable, closed] =
        await Promise.all([
          distinct(from, to, { kind: "assigned" }),
          distinct(from, to),
          // Each prospect once, like the other prospect columns (11 Dec 2026).
          distinct(from, to, { kind: "recycled" }),
          ev("converted"),
          distinct(from, to, { detail: { in: ["interested", "booked"] } }),
          distinct(from, to, { detail: "callback" }),
          ev("outcome", { result: "unreachable" }),
          prisma.prospectEvent.groupBy({
            by: ["userId", "result"],
            where: {
              userId: { in: ids },
              kind: "outcome",
              createdAt: range,
              result: { in: ["not_interested", "wrong_number", "do_not_contact", "unreachable"] },
              ...line,
            },
            _count: true,
          }),
        ]);
      // Carried over: prospects the agent holds now that were assigned before the range.
      const carried = await prisma.prospect.groupBy({
        by: ["ownerId"],
        where: {
          ownerId: { in: ids },
          status: { in: ["assigned", "follow_up", "retry"] },
          assignedAt: { lt: from },
          ...(q.line ? { businessLineId: q.line } : {}),
        },
        _count: true,
      });
      const calls = await prisma.call.findMany({
        where: {
          channel: "human",
          direction: "outbound",
          agentId: { in: ids },
          prospectId: { not: null },
          // A Manual call not saved yet is not a call until its outcome is saved.
          status: { not: "manual_pending" },
          createdAt: range,
          ...(q.line ? { prospect: { businessLineId: q.line } } : {}),
        },
        select: {
          agentId: true,
          status: true,
          outcome: true,
          answeredAt: true,
          durationSec: true,
          createdAt: true,
          manual: true,
          prospect: { select: { assignedAt: true, firstCallAt: true } },
          _count: { select: { recordings: true } },
        },
      });
      // Today's progress: worked today out of the daily limit ("12 of 20 worked").
      const todayWorked = await distinct(istDayStart(today), istDayEnd(today));
      // "Pending now" (owner decision, 5 Dec 2026): live, not tied to the dates, following the
      // line and team filters. The same groups as pendingWhere(), so each number opens exactly
      // the prospects it counts.
      const endOfToday = istDayEnd(today);
      const open = await prisma.prospect.findMany({
        where: {
          ownerId: { in: ids },
          status: { in: ["assigned", "retry", "follow_up"] },
          ...(q.line ? { businessLineId: q.line } : {}),
        },
        select: {
          ownerId: true,
          status: true,
          tasks: {
            where: { status: "open" },
            orderBy: { dueAt: "asc" },
            take: 1,
            select: { dueAt: true },
          },
        },
      });
      const pendingOf = (id: string) => {
        const p = { untouched: 0, retry: 0, due: 0, later: 0, total: 0 };
        for (const x of open) {
          if (x.ownerId !== id) continue;
          const next = x.tasks[0]?.dueAt;
          if (next && next.getTime() <= endOfToday.getTime()) p.due++;
          else if (next) p.later++;
          else if (x.status === "assigned") p.untouched++;
          else if (x.status === "retry") p.retry++;
          else continue;
          p.total++;
        }
        return p;
      };
      const rows = agents.map((a) => {
        const mine = calls.filter((c) => c.agentId === a.id);
        const connected = mine.filter((c) => c.answeredAt);
        // Manual calls count as calls and outcomes, with no talk time (§11.5 step 11), so the
        // average talk time is over dialer calls only.
        const timed = connected.filter((c) => !c.manual);
        const talk = timed.reduce((n, c) => n + (c.durationSec ?? 0), 0);
        const outcomes: Record<string, number> = {};
        for (const c of mine) if (c.outcome) outcomes[c.outcome] = (outcomes[c.outcome] ?? 0) + 1;
        const firsts = mine.flatMap((c) =>
          c.prospect?.assignedAt &&
          c.prospect.firstCallAt &&
          c.prospect.firstCallAt.getTime() === c.createdAt.getTime() &&
          // A reassign moves the assigned time but keeps the first call, which would go negative.
          c.prospect.firstCallAt >= c.prospect.assignedAt
            ? [c.prospect.firstCallAt.getTime() - c.prospect.assignedAt.getTime()]
            : [],
        );
        const closedBy: Record<string, number> = {};
        for (const r of closed) if (r.userId === a.id && r.result) closedBy[r.result] = r._count;
        return {
          agent: { id: a.id, name: a.name, onDuty: a.onDuty, paused: a.sourcingPaused },
          assigned: count(assigned, a.id),
          worked: count(worked, a.id),
          carriedOver: carried.find((c) => c.ownerId === a.id)?._count ?? 0,
          lostToRecycling: count(recycled, a.id),
          closed: Object.values(closedBy).reduce((n, v) => n + v, 0),
          closedBy,
          interested: count(interested, a.id),
          callbacks: count(callbacks, a.id),
          unreachable: count(unreachable, a.id),
          converted: count(converted, a.id),
          callsMade: mine.length,
          connected: connected.length,
          noAnswer: mine.filter((c) => c.status === "no_answer").length,
          busy: mine.filter((c) => c.status === "busy").length,
          declined: mine.filter((c) => c.status === "declined").length,
          dndBlocked: mine.filter((c) => c.status === "dnd_blocked").length,
          talkTimeSec: talk,
          avgTalkSec: timed.length ? Math.round(talk / timed.length) : 0,
          manualCalls: mine.filter((c) => c.manual).length,
          recordedCalls: mine.filter((c) => c._count.recordings > 0).length,
          callOutcomes: outcomes,
          avgFirstCallMin: firsts.length
            ? Math.round(firsts.reduce((n, v) => n + v, 0) / firsts.length / 60_000)
            : null,
          today: { worked: count(todayWorked, a.id), limit: limitFor(a, s) },
          pending: pendingOf(a.id),
        };
      });
      return { scope, from: fromDay, to: toDay, rows };
    },
  };
}

export type PerformanceService = ReturnType<typeof createPerformanceService>;
