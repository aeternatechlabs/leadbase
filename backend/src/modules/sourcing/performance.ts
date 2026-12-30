import { workloadFor } from "./unified/workload.js";
import { employeeWorkLines, isUntouched, visibleHumanProspect } from "./definitions.js";
import type { Prisma, PrismaClient } from "@leadbase/db";
import { can } from "@leadbase/shared";
import { z } from "zod";
import { AppError } from "../../lib/errors.js";
import { scopeTeamIds } from "../access/scope.js";
import type { AuthContext } from "../auth/types.js";
import type { SettingsService } from "../settings/service.js";
import { istDay } from "../whatsapp/rules.js";
import { agentRole } from "./service.js";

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
  // Admins and Managers hold all scope and see everyone. Team-scoped leads see their own team and
  // the teams they manage (OUTREACH-BLUEPRINT §3.2, §3.4).
  const manage = auth.permissions["sourcing.manage"];
  if (manage === "all") return "all";
  if (manage) return scopeTeamIds(auth).length ? "team" : "own";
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
      const range = { gte: from, lte: to };
      const teamIds = scopeTeamIds(auth);
      if (scope === "team" && q.team && !teamIds.includes(q.team))
        throw new AppError("forbidden", "You can only see your own and managed teams.");
      const scopeWhere: Prisma.UserWhereInput =
        scope === "own"
          ? { id: auth.user.id }
          : scope === "team"
            ? { teamId: { in: q.team ? [q.team] : teamIds } }
            : q.team
              ? { teamId: q.team }
              : {};
      const agentWhere: Prisma.UserWhereInput = {
        status: "active",
        isBreakGlass: false,
        roleRef: agentRole,
        ...scopeWhere,
      };
      const agentSelect = {
        id: true,
        name: true,
        onDuty: true,
        sourcingPaused: true,
        status: true,
        dailyLimitOverride: true,
        businessLineIds: true,
        roleRef: { select: { name: true } },
      } as const;
      const activeAgents = await prisma.user.findMany({
        where: agentWhere,
        orderBy: { name: "asc" },
        select: agentSelect,
      });
      // Inactive and transferred employees still appear in permitted historical views (§7):
      // add anyone in scope with a recorded event or outbound call in the selected dates.
      const activeIds = new Set(activeAgents.map((a) => a.id));
      const [eventUsers, callUsers] = await Promise.all([
        prisma.prospectEvent.findMany({
          where: { createdAt: range, userId: { not: null } },
          distinct: ["userId"],
          select: { userId: true },
        }),
        prisma.call.findMany({
          where: {
            createdAt: range,
            channel: "human",
            direction: "outbound",
            agentId: { not: null },
          },
          distinct: ["agentId"],
          select: { agentId: true },
        }),
      ]);
      const historicalIds = [
        ...new Set(
          [...eventUsers.map((e) => e.userId), ...callUsers.map((c) => c.agentId)].filter(
            (id): id is string => Boolean(id) && !activeIds.has(id ?? ""),
          ),
        ),
      ];
      const historicalAgents = historicalIds.length
        ? await prisma.user.findMany({
            where: {
              id: { in: historicalIds },
              isBreakGlass: false,
              roleRef: agentRole,
              ...scopeWhere,
            },
            orderBy: { name: "asc" },
            select: agentSelect,
          })
        : [];
      const agentById = new Map<string, (typeof activeAgents)[number]>();
      for (const u of [...activeAgents, ...historicalAgents]) {
        if (!agentById.has(u.id)) agentById.set(u.id, u);
      }
      const agents = [...agentById.values()].sort((a, b) => a.name.localeCompare(b.name));
      const ids = agents.map((a) => a.id);
      const rawEvents = await prisma.prospectEvent.findMany({
        where: { userId: { in: ids }, createdAt: range },
        select: {
          userId: true,
          prospectId: true,
          kind: true,
          detail: true,
          result: true,
          data: true,
          createdAt: true,
        },
      });
      const rawCalls = await prisma.call.findMany({
        where: {
          channel: "human",
          direction: "outbound",
          agentId: { in: ids },
          prospectId: { not: null },
          // A Manual call not saved yet is not a call until its outcome is saved.
          status: { not: "manual_pending" },
          createdAt: range,
        },
        select: {
          agentId: true,
          status: true,
          outcome: true,
          answeredAt: true,
          durationSec: true,
          createdAt: true,
          manual: true,
          prospectId: true,
          prospect: { select: { assignedAt: true, firstCallAt: true } },
          _count: { select: { recordings: true } },
        },
      });
      const prospectIds = [
        ...new Set([
          ...rawEvents.map((e) => e.prospectId),
          ...rawCalls.flatMap((c) => (c.prospectId ? [c.prospectId] : [])),
        ]),
      ];
      const [prospectLines, lineChanges, periods, callbackTasks, todayEvents] = await Promise.all([
        prisma.prospect.findMany({
          where: { id: { in: prospectIds } },
          select: { id: true, businessLineId: true },
        }),
        prisma.prospectEvent.findMany({
          where: { prospectId: { in: prospectIds }, kind: "line_changed" },
          select: { prospectId: true, createdAt: true, data: true },
          orderBy: { createdAt: "desc" },
        }),
        prisma.prospectAssignment.findMany({
          where: { prospectId: { in: prospectIds } },
          select: { prospectId: true, ownerId: true, startedAt: true, endedAt: true },
          orderBy: { startedAt: "asc" },
        }),
        prisma.task.findMany({
          where: {
            type: "callback",
            createdAt: range,
            assigneeId: { in: ids },
            prospectId: { not: null },
          },
          select: { assigneeId: true, prospectId: true, createdAt: true },
        }),
        // Today's progress: worked today out of the daily limit ("12 of 20 worked").
        prisma.prospectEvent.findMany({
          where: {
            userId: { in: ids },
            kind: "outcome",
            createdAt: { gte: istDayStart(today), lte: istDayEnd(today) },
          },
          select: { userId: true, prospectId: true },
        }),
      ]);
      // Attribute every event and call to the line it happened in. A later line change must not
      // move historical credit, so walk the recorded line changes backwards from the current line.
      const currentLine = new Map(prospectLines.map((p) => [p.id, p.businessLineId]));
      const changesByProspect = new Map<string, { at: number; fromLineId: string }[]>();
      for (const c of lineChanges) {
        const data = (c.data ?? {}) as { fromLineId?: string };
        if (!data.fromLineId) continue;
        const arr = changesByProspect.get(c.prospectId) ?? [];
        arr.push({ at: c.createdAt.getTime(), fromLineId: data.fromLineId });
        changesByProspect.set(c.prospectId, arr);
      }
      const lineAt = (prospectId: string, at: Date): string | null => {
        let line = currentLine.get(prospectId) ?? null;
        for (const c of changesByProspect.get(prospectId) ?? []) {
          if (at.getTime() < c.at) line = c.fromLineId;
          else break;
        }
        return line;
      };
      const inLine = (prospectId: string, at: Date) => !q.line || lineAt(prospectId, at) === q.line;
      const events = rawEvents.filter((e) => inLine(e.prospectId, e.createdAt));
      const calls = rawCalls.filter((c) => c.prospectId && inLine(c.prospectId, c.createdAt));
      // Counts each prospect once, however many outcomes it had (retries, follow-ups).
      const setBy = (pred: (e: (typeof events)[number]) => boolean) => {
        const m = new Map<string, Set<string>>();
        for (const e of events) {
          if (!e.userId || !pred(e)) continue;
          const s = m.get(e.userId) ?? new Set<string>();
          s.add(e.prospectId);
          m.set(e.userId, s);
        }
        return m;
      };
      const num = (m: Map<string, Set<string>>, id: string) => m.get(id)?.size ?? 0;
      const assigned = setBy((e) => e.kind === "assigned" && e.detail !== "transfer");
      const worked = setBy((e) => e.kind === "outcome");
      const recycled = setBy((e) => e.kind === "recycled");
      const converted = setBy((e) => e.kind === "converted");
      const interested = setBy(
        (e) => e.kind === "outcome" && ["interested", "booked"].includes(e.detail ?? ""),
      );
      // Callback scheduled includes Interested -> Callback, recorded as a callback task or event.
      const callbacksMap = new Map<string, Set<string>>();
      const addCallback = (userId: string, prospectId: string, at: Date) => {
        if (!inLine(prospectId, at)) return;
        const s = callbacksMap.get(userId) ?? new Set<string>();
        s.add(prospectId);
        callbacksMap.set(userId, s);
      };
      for (const t of callbackTasks) {
        if (t.prospectId) addCallback(t.assigneeId, t.prospectId, t.createdAt);
      }
      for (const e of events) {
        if (!e.userId || e.kind !== "outcome") continue;
        const data = (e.data ?? {}) as { nextStep?: string };
        if (e.detail === "callback" || (e.result !== "closed" && data.nextStep === "callback"))
          addCallback(e.userId, e.prospectId, e.createdAt);
      }
      const todayWorked = new Map<string, Set<string>>();
      for (const e of todayEvents) {
        if (!e.userId) continue;
        const s = todayWorked.get(e.userId) ?? new Set<string>();
        s.add(e.prospectId);
        todayWorked.set(e.userId, s);
      }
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
      const periodsByProspect = new Map<string, (typeof periods)[number][]>();
      for (const p of periods) {
        const arr = periodsByProspect.get(p.prospectId) ?? [];
        arr.push(p);
        periodsByProspect.set(p.prospectId, arr);
      }
      const firstCallByProspect = new Map<string, { at: Date; agentId: string }>();
      for (const c of rawCalls) {
        if (!c.prospectId || !c.agentId) continue;
        const prev = firstCallByProspect.get(c.prospectId);
        if (!prev || c.createdAt < prev.at) {
          firstCallByProspect.set(c.prospectId, { at: c.createdAt, agentId: c.agentId });
        }
      }
      // "Pending now" (owner decision, 5 Dec 2026): live, not tied to the dates, following the
      // line and team filters. The same groups as pendingWhere(), so each number opens exactly
      // the prospects it counts.
      const endOfToday = istDayEnd(today);
      const open = await prisma.prospect.findMany({
        where: {
          status: { in: ["assigned", "retry", "follow_up"] },
          AND: [
            visibleHumanProspect(now),
            { OR: agents.map((a) => ({ ownerId: a.id, ...employeeWorkLines(a.businessLineIds) })) },
            ...(q.line ? [{ businessLineId: q.line }] : []),
          ],
        },
        select: {
          ownerId: true,
          status: true,
          lastOutcome: true,
          unansweredAttempts: true,
          firstCallAt: true,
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
          // One set of definitions (OUTREACH-BLUEPRINT §9.4): untouched means no attempt ever.
          else if (isUntouched({ ...x, openTasks: 0 })) p.untouched++;
          else if (x.status === "assigned" || x.status === "retry") p.retry++;
          else continue;
          p.total++;
        }
        return p;
      };
      const rows = await Promise.all(
        agents.map(async (a) => {
          const pending = pendingOf(a.id);
          const mine = calls.filter((c) => c.agentId === a.id);
          const connected = mine.filter((c) => c.answeredAt);
          // Manual calls count as calls and outcomes, with no talk time (§11.5 step 11), so the
          // average talk time is over dialer calls only.
          const timed = connected.filter((c) => !c.manual);
          const talk = timed.reduce((n, c) => n + (c.durationSec ?? 0), 0);
          const outcomes: Record<string, number> = {};
          for (const c of mine) if (c.outcome) outcomes[c.outcome] = (outcomes[c.outcome] ?? 0) + 1;
          // First-call delay uses the matching ownership period start, never the mutable assignedAt.
          // Records that predate ownership periods fall back to assignedAt when it is not later.
          const firsts: number[] = [];
          for (const [prospectId, first] of firstCallByProspect) {
            if (first.agentId !== a.id) continue;
            const period = (periodsByProspect.get(prospectId) ?? []).find(
              (p) =>
                p.ownerId === a.id &&
                p.startedAt.getTime() <= first.at.getTime() &&
                (!p.endedAt || p.endedAt.getTime() >= first.at.getTime()),
            );
            const call = rawCalls.find(
              (c) =>
                c.agentId === a.id &&
                c.prospectId === prospectId &&
                c.createdAt.getTime() === first.at.getTime(),
            );
            const fallback = call?.prospect?.assignedAt;
            const start = period?.startedAt ?? (fallback && fallback <= first.at ? fallback : null);
            if (start) firsts.push(first.at.getTime() - start.getTime());
          }
          const mineEvents = events.filter((e) => e.userId === a.id);
          const closedBy: Record<string, number> = {};
          for (const e of mineEvents) {
            if (
              e.kind === "outcome" &&
              e.result &&
              ["not_interested", "wrong_number", "do_not_contact", "unreachable"].includes(e.result)
            ) {
              closedBy[e.result] = (closedBy[e.result] ?? 0) + 1;
            }
          }
          const work = await workloadFor(prisma, a, s, today);
          return {
            agent: {
              id: a.id,
              name: a.name,
              onDuty: a.onDuty,
              paused: a.sourcingPaused,
              inactive: a.status !== "active",
            },
            assigned: num(assigned, a.id),
            worked: num(worked, a.id),
            carriedOver: carried.find((c) => c.ownerId === a.id)?._count ?? 0,
            lostToRecycling: num(recycled, a.id),
            closed: Object.values(closedBy).reduce((n, v) => n + v, 0),
            closedBy,
            interested: num(interested, a.id),
            callbacks: callbacksMap.get(a.id)?.size ?? 0,
            unreachable: mineEvents.filter(
              (e) => e.kind === "outcome" && e.result === "unreachable",
            ).length,
            converted: num(converted, a.id),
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
            today: {
              worked: todayWorked.get(a.id)?.size ?? 0,
              limit: work.limit,
              slotsUsed: work.used.size,
              untouched: pending.untouched,
              open: pending.total,
              holdingLimit: work.holdingLimit,
            },
            pending,
          };
        }),
      );
      return { scope, from: fromDay, to: toDay, rows };
    },
  };
}

export type PerformanceService = ReturnType<typeof createPerformanceService>;
