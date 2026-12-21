import type { Prisma, PrismaClient } from "@leadbase/db";
import { POLICY_VERSION } from "@leadbase/shared";

// Phase 8 historical backfill (docs/LEADBASE-UNIFIED-WORKFLOW.md §9 phase 8, T19).
// Read-only dry-run first. Apply is resumable and idempotent: every recorded movement has a
// deterministic idempotency key derived from its source event, so a second run creates nothing.
// Unknown facts (missing owner or line ids) are reported as ambiguous, never invented.

export type BackfillAmbiguous = {
  prospectId: string;
  eventId?: string;
  kind: string;
  reason: string;
};

export type BackfillReport = {
  asOf: string;
  dryRun: boolean;
  scanned: { prospects: number; events: number };
  pending: { movements: number; periods: number; closedPeriods: number; obligations: number };
  created: { movements: number; periods: number; closedPeriods: number; obligations: number };
  ambiguous: { count: number; examples: BackfillAmbiguous[] };
  orphans: { openTasksWithoutObligation: { count: number; ids: string[] } };
  incompatibleSchedules: { count: number; ids: string[] };
  reconciliation: {
    activeOwned: number;
    openPeriods: number;
    mismatchedOpenPeriods: number;
    note: string;
  };
};

const BACKFILL_KINDS = [
  "assigned",
  "unassigned",
  "recycled",
  "line_changed",
  "converted",
  "closed",
];

type EventRow = {
  id: string;
  prospectId: string;
  userId: string | null;
  actorId: string | null;
  kind: string;
  detail: string | null;
  data: Prisma.JsonValue | null;
  createdAt: Date;
};

function lineChangeData(event: EventRow): { fromLineId: string; toLineId: string } | null {
  if (!event.data || typeof event.data !== "object" || Array.isArray(event.data)) return null;
  const data = event.data as { fromLineId?: unknown; toLineId?: unknown };
  if (typeof data.fromLineId === "string" && typeof data.toLineId === "string") {
    return { fromLineId: data.fromLineId, toLineId: data.toLineId };
  }
  return null;
}

/** Line at a point in time, reconstructed from ordered line_changed events. */
function lineAt(initialLineId: string, timeline: EventRow[], at: Date): string {
  let line = initialLineId;
  for (const e of timeline) {
    if (e.createdAt.getTime() > at.getTime()) break;
    if (e.kind !== "line_changed") continue;
    const change = lineChangeData(e);
    if (change) line = change.toLineId;
  }
  return line;
}

const keyFor = (eventId: string, action: string) => `backfill:${eventId}:${action}`;

export function createUnifiedBackfill(prisma: PrismaClient) {
  async function run(opts: { dryRun?: boolean; limit?: number } = {}): Promise<BackfillReport> {
    const dryRun = opts.dryRun ?? true;
    const limit = Math.min(Math.max(1, opts.limit ?? 2_000), 10_000);

    const prospects = await prisma.prospect.findMany({
      orderBy: { id: "asc" },
      take: limit,
      select: {
        id: true,
        status: true,
        ownerId: true,
        assignedAt: true,
        assignedBy: true,
        businessLineId: true,
        recycled: true,
        previousOwnerIds: true,
        updatedAt: true,
        events: {
          where: { kind: { in: BACKFILL_KINDS } },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            prospectId: true,
            userId: true,
            actorId: true,
            kind: true,
            detail: true,
            data: true,
            createdAt: true,
          },
        },
        assignments: {
          orderBy: { startedAt: "asc" },
          select: {
            id: true,
            ownerId: true,
            lineId: true,
            startedAt: true,
            endedAt: true,
            transitionInId: true,
          },
        },
      },
    });

    const existingKeys = await prisma.prospectMovement.findMany({
      where: { idempotencyKey: { startsWith: "backfill:" } },
      select: { idempotencyKey: true },
    });
    const known = new Set(existingKeys.map((m) => m.idempotencyKey).filter(Boolean) as string[]);
    const eventCount = await prisma.prospectEvent.count({
      where: { kind: { in: BACKFILL_KINDS } },
    });

    const pending = { movements: 0, periods: 0, closedPeriods: 0, obligations: 0 };
    const created = { movements: 0, periods: 0, closedPeriods: 0, obligations: 0 };
    const ambiguousExamples: BackfillAmbiguous[] = [];
    let ambiguousCount = 0;
    const ambiguous = (row: BackfillAmbiguous) => {
      ambiguousCount++;
      if (ambiguousExamples.length < 50) ambiguousExamples.push(row);
    };
    let activeOwned = 0;
    let openPeriods = 0;
    let mismatchedOpenPeriods = 0;

    /** Records one movement. Returns true when the record was new (or would be, in dry-run). */
    async function addMovement(
      prospectId: string,
      row: {
        key: string;
        transitionId: string;
        action: string;
        fromOwnerId: string | null;
        toOwnerId: string | null;
        lineId: string | null;
        actorId: string | null;
        occurredAt: Date;
        reason?: string | null;
        assignmentId?: string | null;
        data?: Prisma.InputJsonValue;
      },
    ): Promise<boolean> {
      if (known.has(row.key)) return false;
      known.add(row.key);
      if (dryRun) {
        pending.movements++;
        return true;
      }
      await prisma.prospectMovement.create({
        data: {
          transitionId: row.transitionId,
          prospectId,
          actorId: row.actorId,
          responsibleId: row.fromOwnerId ?? row.toOwnerId,
          fromOwnerId: row.fromOwnerId,
          toOwnerId: row.toOwnerId,
          lineId: row.lineId,
          action: row.action,
          reason: row.reason ?? null,
          assignmentId: row.assignmentId ?? null,
          idempotencyKey: row.key,
          occurredAt: row.occurredAt,
          policyVersion: POLICY_VERSION,
          ...(row.data ? { data: row.data } : {}),
        },
      });
      created.movements++;
      return true;
    }

    async function closeOpenPeriods(
      ids: string[],
      occurredAt: Date,
      endReason: string,
      transitionId: string | null,
    ): Promise<number> {
      if (!ids.length) return 0;
      if (dryRun) {
        pending.closedPeriods += ids.length;
        return ids.length;
      }
      const result = await prisma.prospectAssignment.updateMany({
        where: { id: { in: ids }, endedAt: null },
        data: { endedAt: occurredAt, endReason, transitionOutId: transitionId },
      });
      created.closedPeriods += result.count;
      return result.count;
    }

    for (const p of prospects) {
      const timeline = p.events as EventRow[];
      const open = new Map<string, { id: string; ownerId: string; lineId: string }>();
      const byTransitionIn = new Map(
        p.assignments
          .filter((a) => a.transitionInId?.startsWith("backfill-"))
          .map((a) => [a.transitionInId as string, a]),
      );
      for (const a of p.assignments) {
        // Periods created by a previous backfill are replayed from their event, not preloaded.
        if (a.endedAt || a.transitionInId?.startsWith("backfill-")) continue;
        open.set(a.id, { id: a.id, ownerId: a.ownerId, lineId: a.lineId });
      }
      let hadOwnership = p.previousOwnerIds.length > 0 || p.assignments.length > 0;

      for (const e of timeline) {
        if (e.kind === "line_changed") {
          const change = lineChangeData(e);
          if (!change) {
            ambiguous({
              prospectId: p.id,
              eventId: e.id,
              kind: e.kind,
              reason: "Line change event has no from/to line ids.",
            });
            continue;
          }
          await addMovement(p.id, {
            key: keyFor(e.id, "line_transfer_out"),
            transitionId: `backfill-${e.id}`,
            action: "line_transfer_out",
            fromOwnerId: e.userId,
            toOwnerId: e.userId,
            lineId: change.fromLineId,
            actorId: e.actorId,
            occurredAt: e.createdAt,
            reason: "line_changed",
            data: { toLineId: change.toLineId },
          });
          await addMovement(p.id, {
            key: keyFor(e.id, "line_transfer_in"),
            transitionId: `backfill-${e.id}`,
            action: "line_transfer_in",
            fromOwnerId: e.userId,
            toOwnerId: e.userId,
            lineId: change.toLineId,
            actorId: e.actorId,
            occurredAt: e.createdAt,
            reason: "line_changed",
            data: { fromLineId: change.fromLineId, historicalOnly: true },
          });
          if (open.size) {
            await closeOpenPeriods(
              [...open.keys()],
              e.createdAt,
              "line_changed",
              `backfill-${e.id}`,
            );
            open.clear();
          }
          hadOwnership = true;
          continue;
        }

        if (e.kind !== "assigned") {
          // Exit from active ownership: returned, recycled, converted or closed.
          const map: Record<string, { action: string; endReason: string }> = {
            unassigned: { action: "returned", endReason: "returned" },
            recycled: { action: "automatic_recycle", endReason: "recycled" },
            converted: { action: "converted", endReason: "converted" },
            closed: { action: "closed", endReason: "closed" },
          };
          const m = map[e.kind];
          if (!m) continue;
          const line = lineAt(p.businessLineId, timeline, e.createdAt);
          await addMovement(p.id, {
            key: keyFor(e.id, m.action),
            transitionId: `backfill-${e.id}`,
            action: m.action,
            fromOwnerId: e.userId,
            toOwnerId: null,
            lineId: line,
            actorId: e.actorId,
            occurredAt: e.createdAt,
            reason: m.endReason,
          });
          if (open.size) {
            await closeOpenPeriods([...open.keys()], e.createdAt, m.endReason, `backfill-${e.id}`);
            open.clear();
          }
          hadOwnership = true;
          continue;
        }

        // Assigned event.
        const ownerId = e.userId;
        if (!ownerId) {
          ambiguous({
            prospectId: p.id,
            eventId: e.id,
            kind: e.kind,
            reason: "Assignment event has no employee id.",
          });
          continue;
        }
        const line = lineAt(p.businessLineId, timeline, e.createdAt);
        const key = keyFor(e.id, "assigned");

        // Close an open period for a different owner as a transfer out.
        for (const [id, o] of [...open]) {
          if (o.ownerId === ownerId) continue;
          await addMovement(p.id, {
            key: keyFor(e.id, "transfer_out"),
            transitionId: `backfill-${e.id}`,
            action: "transfer_out",
            fromOwnerId: o.ownerId,
            toOwnerId: ownerId,
            lineId: o.lineId,
            actorId: e.actorId,
            occurredAt: e.createdAt,
          });
          await closeOpenPeriods([id], e.createdAt, "transferred", `backfill-${e.id}`);
          open.delete(id);
        }

        const existingPeriod = byTransitionIn.get(`backfill-${e.id}`);
        let periodId: string | null =
          existingPeriod?.id ?? [...open.values()].find((o) => o.ownerId === ownerId)?.id ?? null;
        if (!periodId) {
          if (dryRun) {
            pending.periods++;
          } else {
            const period = await prisma.prospectAssignment.create({
              data: {
                prospectId: p.id,
                ownerId,
                lineId: line,
                method: e.detail ?? "manual",
                startedAt: e.createdAt,
                transitionInId: `backfill-${e.id}`,
              },
            });
            periodId = period.id;
            created.periods++;
          }
        }
        if (!known.has(key)) {
          const action = hadOwnership
            ? open.size || periodId
              ? "transfer_in"
              : "reissue"
            : "first_issuance";
          await addMovement(p.id, {
            key,
            transitionId: `backfill-${e.id}`,
            action: hadOwnership && !open.size ? "reissue" : action,
            fromOwnerId: null,
            toOwnerId: ownerId,
            lineId: line,
            actorId: e.actorId,
            occurredAt: e.createdAt,
            assignmentId: periodId,
            data: { backfilled: true },
          });
        }
        open.set(periodId ?? `backfill-${e.id}`, {
          id: periodId ?? `backfill-${e.id}`,
          ownerId,
          lineId: line,
        });
        hadOwnership = true;
      }

      // Reconcile current ownership against the log.
      const ownedNow =
        Boolean(p.ownerId && p.assignedAt) && ["assigned", "retry", "follow_up"].includes(p.status);
      if (ownedNow) activeOwned++;
      for (const [, o] of open) {
        if (p.ownerId && p.ownerId === o.ownerId) continue;
        mismatchedOpenPeriods++;
        if (o.id.startsWith("backfill-")) continue;
        await closeOpenPeriods(
          [o.id],
          p.updatedAt,
          p.ownerId ? "backfill_reconciled" : "backfill_closed",
          null,
        );
        open.delete(o.id);
      }
      if (
        ownedNow &&
        p.ownerId &&
        p.assignedAt &&
        ![...open.values()].some((o) => o.ownerId === p.ownerId)
      ) {
        const key = `backfill:current:${p.id}`;
        if (!known.has(key)) {
          let periodId: string | null = null;
          if (dryRun) {
            pending.periods++;
            known.add(key);
            pending.movements++;
          } else {
            const period = await prisma.prospectAssignment.create({
              data: {
                prospectId: p.id,
                ownerId: p.ownerId,
                lineId: p.businessLineId,
                method: p.assignedBy ?? "legacy",
                startedAt: p.assignedAt,
                transitionInId: `backfill-current-${p.id}`,
              },
            });
            periodId = period.id;
            created.periods++;
            await prisma.prospectMovement.create({
              data: {
                transitionId: `backfill-current-${p.id}`,
                prospectId: p.id,
                responsibleId: p.ownerId,
                fromOwnerId: null,
                toOwnerId: p.ownerId,
                lineId: p.businessLineId,
                action: hadOwnership || p.recycled ? "reissue" : "first_issuance",
                assignmentId: periodId,
                idempotencyKey: key,
                occurredAt: p.assignedAt,
                policyVersion: POLICY_VERSION,
                data: { backfilled: true, derivedFromCurrentOwnership: true },
              },
            });
            known.add(key);
            created.movements++;
          }
          open.set(periodId ?? `current-${p.id}`, {
            id: periodId ?? `current-${p.id}`,
            ownerId: p.ownerId,
            lineId: p.businessLineId,
          });
        }
      }
      openPeriods += open.size;
    }

    // Orphan open tasks: create obligations from the existing task facts only.
    const openTasks = await prisma.task.findMany({
      where: { prospectId: { not: null }, status: "open" },
      orderBy: { id: "asc" },
      select: { id: true, prospectId: true, dueAt: true, assigneeId: true },
    });
    const obligations = await prisma.workObligation.findMany({
      where: { taskId: { in: openTasks.map((t) => t.id) } },
      select: { taskId: true },
    });
    const hasObligation = new Set(obligations.map((o) => o.taskId));
    const orphanTasks = openTasks.filter((t) => !hasObligation.has(t.id));
    for (const t of orphanTasks) {
      if (!t.prospectId) continue;
      const key = `backfill:task:${t.id}`;
      if (known.has(key)) continue;
      known.add(key);
      if (dryRun) {
        pending.obligations++;
        continue;
      }
      await prisma.workObligation.create({
        data: {
          taskId: t.id,
          prospectId: t.prospectId,
          originalDueAt: t.dueAt,
          accountableOwnerId: t.assigneeId,
          state: "open",
        },
      });
      created.obligations++;
    }

    const schedules = await prisma.savedSearch.findMany({
      where: { autoRefill: true, paused: false, kind: "company_v2" },
      orderBy: { id: "asc" },
      take: 50,
      select: { id: true },
    });
    const scheduleCount = await prisma.savedSearch.count({
      where: { autoRefill: true, paused: false, kind: "company_v2" },
    });

    return {
      asOf: new Date().toISOString(),
      dryRun,
      scanned: { prospects: prospects.length, events: eventCount },
      pending,
      created,
      ambiguous: { count: ambiguousCount, examples: ambiguousExamples },
      orphans: {
        openTasksWithoutObligation: {
          count: orphanTasks.length,
          ids: orphanTasks.slice(0, 50).map((t) => t.id),
        },
      },
      incompatibleSchedules: { count: scheduleCount, ids: schedules.map((s) => s.id) },
      reconciliation: {
        activeOwned,
        openPeriods,
        mismatchedOpenPeriods,
        note: "Historical start times without an event stay unknown; this report does not invent credit.",
      },
    };
  }

  return {
    dryRun: (opts: { limit?: number } = {}) => run({ ...opts, dryRun: true }),
    apply: (opts: { limit?: number } = {}) => run({ ...opts, dryRun: false }),
  };
}

export type UnifiedBackfill = ReturnType<typeof createUnifiedBackfill>;
