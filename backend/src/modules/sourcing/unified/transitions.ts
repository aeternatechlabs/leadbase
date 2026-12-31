import type { Prisma, PrismaClient } from "@leadbase/db";
import { POLICY_VERSION, istDate } from "@leadbase/shared";
import { createHash, randomUUID } from "node:crypto";
import { assignmentSettings, recordDayPlan, workloadFor } from "./workload.js";
import { ownedStatuses, previouslyWorkedWhere } from "../definitions.js";

// Unified ownership transition service (docs/LEADBASE-UNIFIED-WORKFLOW.md §4.2, §9 phase 3).
// One transaction writes state, tasks, periods, movements and the receipt. Callers must pass an
// idempotency key: the same key with the same body returns the original receipt; a different
// body with the same key conflicts.

export type TransitionErrorCode =
  | "not_found"
  | "invalid_state"
  | "open_commitments"
  | "owner_not_found"
  | "owner_inactive"
  | "same_owner"
  | "capacity"
  | "outside_shift"
  | "idempotency_conflict"
  | "scope_forbidden";

export class TransitionError extends Error {
  constructor(
    readonly code: TransitionErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export type TransitionAction = "assign" | "transfer" | "remove" | "recycle" | "line_move";

export type OwnershipRequest = {
  prospectId: string;
  action: TransitionAction;
  actorId: string | null;
  /** Target owner for assign and transfer. */
  toOwnerId?: string | null;
  reason?: string;
  /** Duplicate request key. Strongly recommended; required for safe retries. */
  requestKey?: string;
  occurredAt?: Date;
  workDay?: string;
  /** How the assignment was made: distribution | get_more | manual | transfer. */
  method?: string;
  /** Automatic allocation may only issue fresh stock. */
  requireFresh?: boolean;
  /** Line at the time of the action (defaults to the prospect's current line). */
  lineId?: string;
  /** Target business line for a line_move action. */
  toLineId?: string;
  /** Authorized explicit cancellation reason when returning with open tasks. */
  cancelOpenTasksReason?: string;
  /**
   * Assignments outside the configured staff shift are rejected; transfers and removals stay
   * allowed.
   */
  enforceShift?: { open: boolean };
  /** Keep retry/follow_up status on assignment instead of resetting to assigned (legacy intent). */
  preserveStatus?: boolean;
  /** Set lastActivityAt when the ownership changes (legacy writers record activity). */
  lastActivityAt?: Date;
};

export type TransitionOutcome = {
  action: TransitionAction;
  status: "changed" | "unchanged";
  prospectId: string;
  transitionId: string;
  fromOwnerId: string | null;
  toOwnerId: string | null;
  previousOwnerIds: string[];
  reason?: string;
};

type Tx = Prisma.TransactionClient;
type AssignmentBatch = {
  target?: { id: string; status: string; teamId: string | null };
  capacity?: Awaited<ReturnType<typeof workloadFor>>;
  planId?: string;
  assignments: Prisma.ProspectAssignmentCreateManyInput[];
  movements: Prisma.ProspectMovementCreateManyInput[];
  events: Prisma.ProspectEventCreateManyInput[];
};

const hashOf = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

async function lockKeys(tx: Tx, keys: string[]) {
  // One consistent lock order: prospect first, then users in sorted order.
  for (const key of keys) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key})::bigint)`;
  }
}

/**
 * Applies one ownership transition inside the caller's transaction, so legacy writers can
 * share the same rules, receipts, periods and movements instead of mirroring them.
 */
export function applyTransition(tx: Tx, req: OwnershipRequest): Promise<TransitionOutcome> {
  return transition(tx, req);
}

/** Issue a fair-round selection for one employee under the caller's distribution lock. */
export async function assignPoolProspects(
  tx: Tx,
  prospectIds: string[],
  ownerId: string,
  now: Date,
  workDay: string,
) {
  const batch: AssignmentBatch = { assignments: [], movements: [], events: [] };
  const assigned: string[] = [];
  for (const prospectId of prospectIds) {
    const outcome = await transition(
      tx,
      {
        prospectId,
        action: "assign",
        actorId: null,
        toOwnerId: ownerId,
        method: "distribution",
        requireFresh: true,
        occurredAt: now,
        workDay,
        lastActivityAt: now,
      },
      batch,
    );
    if (outcome.status === "changed") assigned.push(prospectId);
  }
  if (!assigned.length) return assigned;
  await tx.prospectAssignment.createMany({ data: batch.assignments });
  await tx.prospectMovement.createMany({ data: batch.movements });
  await tx.prospectEvent.createMany({ data: batch.events });
  if (batch.capacity && assigned.length > 1)
    await recordDayPlan(tx, ownerId, workDay, batch.capacity);
  return assigned;
}

async function transition(
  tx: Tx,
  req: OwnershipRequest,
  batch?: AssignmentBatch,
): Promise<TransitionOutcome> {
  {
    const occurredAt = req.occurredAt ?? new Date();
    const body = {
      prospectId: req.prospectId,
      action: req.action,
      actorId: req.actorId,
      toOwnerId: req.toOwnerId ?? null,
      reason: req.reason ?? null,
      method: req.method ?? null,
      ...(req.requireFresh ? { requireFresh: true } : {}),
      cancelOpenTasksReason: req.cancelOpenTasksReason ?? null,
      occurredAt: occurredAt.toISOString(),
      ...(req.workDay ? { workDay: req.workDay } : {}),
    };
    const hash = hashOf(body);
    {
      if (req.requestKey) {
        const existing = await tx.assignmentReceipt.findUnique({
          where: { key: req.requestKey },
        });
        if (existing) {
          if (existing.hash !== hash) {
            throw new TransitionError(
              "idempotency_conflict",
              "This request key was already used for a different change.",
            );
          }
          return existing.outcomes as unknown as TransitionOutcome;
        }
      }
      const keys = [`prospect:${req.prospectId}`];
      const targetId = req.toOwnerId ?? null;
      if (targetId && !batch?.target) keys.push(`user:${targetId}`);
      await lockKeys(tx, keys);
      const locked = await tx.prospect.findUnique({
        where: { id: req.prospectId },
        include: {
          owner: { select: { id: true, teamId: true, status: true } },
          tasks: { where: { status: "open" }, select: { id: true, dueAt: true, assigneeId: true } },
        },
      });
      if (!locked) throw new TransitionError("not_found", "Prospect not found.");
      const lineId = req.lineId ?? locked.businessLineId;
      const routeConversations = async (toOwnerId: string | null, fromOwnerId: string | null) => {
        const assigneeId =
          toOwnerId ??
          (
            await tx.user.findFirst({
              where: { status: "active", isBreakGlass: false, roleRef: { name: "Admin" } },
              orderBy: { id: "asc" },
              select: { id: true },
            })
          )?.id ??
          null;
        const conversations = await tx.conversation.findMany({
          where: { prospectId: locked.id },
          select: { id: true, contactId: true },
        });
        for (const conversation of conversations) {
          await tx.conversation.update({
            where: { id: conversation.id },
            data: { status: "human", assigneeId },
          });
          if (toOwnerId)
            await tx.contact.updateMany({
              where: {
                id: conversation.contactId,
                OR: [{ ownerId: null }, ...(fromOwnerId ? [{ ownerId: fromOwnerId }] : [])],
              },
              data: { ownerId: toOwnerId },
            });
          if (assigneeId)
            await tx.notification.create({
              data: {
                userId: assigneeId,
                kind: "sourcing",
                title: "Prospect conversation assigned",
                link: `/sourcing/prospects/detail/?id=${locked.id}`,
              },
            });
        }
      };
      const transitionId = randomUUID();
      if (req.toOwnerId && locked.operation !== "human")
        throw new TransitionError(
          "invalid_state",
          "Only human-operation prospects can be assigned to employees.",
        );
      // An attempt remains part of the prospect's history even after a line reset clears its
      // current outcome. Use recorded customer activity, including older records with incomplete
      // outcome metadata. A dial attempt that never reached the customer is not evidence of work.
      const previouslyWorked = async () =>
        locked.status === "retry" ||
        locked.status === "follow_up" ||
        locked.lastOutcome !== null ||
        locked.unansweredAttempts > 0 ||
        locked.firstCallAt !== null ||
        (await tx.prospect.count({ where: { id: locked.id, ...previouslyWorkedWhere } })) > 0;
      const finish = async (outcome: TransitionOutcome) => {
        if (req.requestKey) {
          await tx.assignmentReceipt.create({
            data: { key: req.requestKey, hash, outcomes: outcome },
          });
        }
        return outcome;
      };
      const unchanged = () =>
        finish({
          action: req.action,
          status: "unchanged",
          prospectId: locked.id,
          transitionId,
          fromOwnerId: locked.ownerId,
          toOwnerId: locked.ownerId,
          previousOwnerIds: locked.previousOwnerIds,
        });

      // An outcome can close a pool row before the distribution transaction reaches it.
      if (req.requireFresh && (locked.status !== "pool" || locked.ownerId)) return unchanged();

      if (req.action === "line_move") {
        // Line move (§4.2): keep activity and ID, end old responsibility and record a line
        // transfer out and in, even when the same person keeps the prospect. Open tasks close
        // as part of the legacy line reset and their obligations are cancelled, not completed.
        const targetLineId = req.toLineId;
        if (!targetLineId)
          throw new TransitionError("invalid_state", "Choose a target business line.");
        if (targetLineId === locked.businessLineId) return unchanged();
        const targetId = req.toOwnerId ?? null;
        let targetTeamId: string | null = null;
        if (targetId) {
          const target = await tx.user.findUnique({
            where: { id: targetId },
            select: { id: true, status: true, teamId: true },
          });
          if (!target)
            throw new TransitionError("owner_not_found", "The chosen person was not found.");
          if (target.status !== "active") {
            throw new TransitionError("owner_inactive", "The chosen person is not active.");
          }
          targetTeamId = target.teamId;
        }
        const openTasks = locked.tasks.length;
        if (openTasks) {
          const taskIds = locked.tasks.map((t) => t.id);
          await tx.task.updateMany({
            where: { id: { in: taskIds } },
            data: { status: "done", completedAt: occurredAt },
          });
          await tx.workObligation.updateMany({
            where: { taskId: { in: taskIds }, state: "open" },
            data: { state: "cancelled", completedAt: occurredAt },
          });
        }
        const fromOwnerId = locked.ownerId;
        const worked = openTasks > 0 || (await previouslyWorked());
        const previousOwnerIds = fromOwnerId
          ? [...new Set([...locked.previousOwnerIds, fromOwnerId])]
          : locked.previousOwnerIds;
        await tx.prospect.update({
          where: { id: locked.id },
          data: {
            businessLineId: targetLineId,
            status: targetId ? (worked ? "retry" : "assigned") : "pool",
            ownerId: targetId,
            assignedAt: targetId ? occurredAt : null,
            workDay: targetId ? (req.workDay ?? istDate(occurredAt)) : null,
            assignedBy: targetId ? "manual" : null,
            lastOutcome: null,
            closedReason: null,
            lostReason: null,
            qualifiedAt: null,
            firstCallAt: null,
            lastActivityAt: occurredAt,
            previousOwnerIds,
          },
        });
        if (fromOwnerId) {
          await tx.prospectAssignment.updateMany({
            where: { prospectId: locked.id, endedAt: null },
            data: { endedAt: occurredAt, endReason: "line_changed", transitionOutId: transitionId },
          });
        }
        await tx.prospectMovement.create({
          data: {
            transitionId,
            prospectId: locked.id,
            actorId: req.actorId,
            responsibleId: fromOwnerId,
            fromOwnerId,
            toOwnerId: targetId,
            lineId: locked.businessLineId,
            teamId: locked.owner?.teamId ?? null,
            action: "line_transfer_out",
            reason: "line_changed",
            occurredAt,
            policyVersion: POLICY_VERSION,
            data: { toLineId: targetLineId },
          },
        });
        if (targetId) {
          const period = await tx.prospectAssignment.create({
            data: {
              prospectId: locked.id,
              ownerId: targetId,
              lineId: targetLineId,
              teamId: targetTeamId,
              method: "transfer",
              startedAt: occurredAt,
              transitionInId: transitionId,
            },
          });
          await tx.prospectMovement.create({
            data: {
              transitionId,
              prospectId: locked.id,
              actorId: req.actorId,
              responsibleId: targetId,
              fromOwnerId,
              toOwnerId: targetId,
              lineId: targetLineId,
              teamId: targetTeamId,
              action: "line_transfer_in",
              reason: "line_changed",
              assignmentId: period.id,
              occurredAt,
              policyVersion: POLICY_VERSION,
              data: { fromLineId: locked.businessLineId },
            },
          });
        } else {
          await tx.prospectMovement.create({
            data: {
              transitionId,
              prospectId: locked.id,
              actorId: req.actorId,
              responsibleId: null,
              fromOwnerId,
              toOwnerId: null,
              lineId: targetLineId,
              teamId: null,
              action: "line_transfer_in",
              reason: "line_changed",
              occurredAt,
              policyVersion: POLICY_VERSION,
              data: { fromLineId: locked.businessLineId, unassigned: true },
            },
          });
        }
        const events: Prisma.ProspectEventCreateManyInput[] = [
          {
            prospectId: locked.id,
            userId: fromOwnerId,
            actorId: req.actorId,
            kind: "line_changed",
            data: {
              fromLineId: locked.businessLineId,
              toLineId: targetLineId,
              tasksClosed: openTasks,
              previouslyWorked: worked,
            },
          },
        ];
        if (fromOwnerId) {
          events.push({
            prospectId: locked.id,
            userId: fromOwnerId,
            actorId: req.actorId,
            kind: "unassigned",
          });
        }
        if (targetId) {
          events.push({
            prospectId: locked.id,
            userId: targetId,
            actorId: req.actorId,
            kind: "assigned",
            detail: "line_transfer",
          });
        }
        await tx.prospectEvent.createMany({ data: events });
        if (targetId) {
          const day = req.workDay ?? istDate(occurredAt);
          const agent = await tx.user.findUniqueOrThrow({
            where: { id: targetId },
            include: { roleRef: true },
          });
          await recordDayPlan(
            tx,
            targetId,
            day,
            await workloadFor(tx, agent, await assignmentSettings(tx), day, istDate(occurredAt)),
          );
        }
        await routeConversations(targetId, fromOwnerId);
        return finish({
          action: req.action,
          status: "changed",
          prospectId: locked.id,
          transitionId,
          fromOwnerId,
          toOwnerId: targetId,
          previousOwnerIds,
          reason: "line_changed",
        });
      }

      if (req.action === "remove" || req.action === "recycle") {
        if (req.action === "recycle" && !locked.ownerId) return unchanged();
        if (locked.status === "closed" || locked.status === "converted") {
          throw new TransitionError(
            "invalid_state",
            "Closed or converted prospects cannot be returned.",
          );
        }
        if (!locked.ownerId) return unchanged();
        if (locked.tasks.length && !req.cancelOpenTasksReason) {
          throw new TransitionError(
            "open_commitments",
            "This prospect has open commitments. Keep them with a transfer, or cancel them with a reason.",
          );
        }
        const fromOwnerId = locked.ownerId;
        const previousOwnerIds = [...new Set([...locked.previousOwnerIds, fromOwnerId])];
        const endReason = req.action === "recycle" ? "recycled" : (req.reason ?? "returned");
        await tx.prospect.update({
          where: { id: locked.id },
          data: {
            ownerId: null,
            assignedAt: null,
            workDay: null,
            assignedBy: null,
            status: "pool",
            previousOwnerIds,
            ...(req.action === "recycle" ? { recycled: true } : {}),
            ...(req.lastActivityAt ? { lastActivityAt: req.lastActivityAt } : {}),
          },
        });
        await tx.prospectAssignment.updateMany({
          where: { prospectId: locked.id, endedAt: null },
          data: { endedAt: occurredAt, endReason, transitionOutId: transitionId },
        });
        if (req.cancelOpenTasksReason && locked.tasks.length) {
          await tx.task.updateMany({
            where: { id: { in: locked.tasks.map((t) => t.id) } },
            data: { status: "done", completedAt: occurredAt },
          });
          await tx.workObligation.updateMany({
            where: { taskId: { in: locked.tasks.map((t) => t.id) }, state: "open" },
            data: { state: "cancelled", completedAt: occurredAt },
          });
        }
        await tx.prospectMovement.create({
          data: {
            transitionId,
            prospectId: locked.id,
            actorId: req.actorId,
            responsibleId: fromOwnerId,
            fromOwnerId,
            toOwnerId: null,
            lineId,
            teamId: locked.owner?.teamId ?? null,
            action: req.action === "recycle" ? "automatic_recycle" : "returned",
            reason: req.cancelOpenTasksReason ?? req.reason ?? null,
            idempotencyKey: req.requestKey ? `${req.requestKey}:movement` : null,
            occurredAt,
            policyVersion: POLICY_VERSION,
            data: { cancelledTasks: locked.tasks.length, endReason },
          },
        });
        await tx.prospectEvent.create({
          data: {
            prospectId: locked.id,
            userId: fromOwnerId,
            actorId: req.actorId,
            kind: req.action === "recycle" ? "recycled" : "unassigned",
            detail: req.reason ?? null,
            result: "pool",
            data: { previouslyWorked: locked.tasks.length > 0 || (await previouslyWorked()) },
          },
        });
        if (req.cancelOpenTasksReason) {
          await tx.dayPlanItem.updateMany({
            where: { prospectId: locked.id, state: "planned", completedAt: null },
            data: { state: "removed", removedReason: endReason },
          });
        } else {
          await tx.dayPlanItem.updateMany({
            where: { prospectId: locked.id, state: "planned", completedAt: null },
            data: { state: "removed", removedReason: endReason },
          });
        }
        await routeConversations(null, fromOwnerId);
        return finish({
          action: req.action,
          status: "changed",
          prospectId: locked.id,
          transitionId,
          fromOwnerId,
          toOwnerId: null,
          previousOwnerIds,
          reason: endReason,
        });
      }

      // assign / transfer
      if (!targetId)
        throw new TransitionError("owner_not_found", "Choose a person to own this prospect.");
      const target =
        batch?.target ??
        (await tx.user.findUnique({
          where: { id: targetId },
          select: { id: true, status: true, teamId: true },
        }));
      if (!target) throw new TransitionError("owner_not_found", "The chosen person was not found.");
      if (target.status !== "active") {
        throw new TransitionError("owner_inactive", "The chosen person is not active.");
      }
      if (req.action === "transfer" && locked.ownerId === targetId) return unchanged();
      if (req.action === "assign" && locked.ownerId === targetId) return unchanged();
      if (req.action === "assign" && locked.ownerId && locked.ownerId !== targetId) {
        throw new TransitionError(
          "invalid_state",
          "This prospect is already owned. Transfer it instead.",
        );
      }
      if (req.action === "transfer" && !locked.ownerId) {
        throw new TransitionError(
          "invalid_state",
          "This prospect has no current owner to transfer from.",
        );
      }
      if (req.action === "assign" && req.enforceShift && !req.enforceShift.open) {
        throw new TransitionError(
          "outside_shift",
          "Outside the configured staff shift. New assignments wait for the next shift.",
        );
      }
      if (locked.status === "closed" || locked.status === "converted") {
        throw new TransitionError(
          "invalid_state",
          "Closed or converted prospects cannot be reassigned.",
        );
      }
      if (req.action === "assign" && req.requireFresh) {
        const phone = locked.e164;
        if (
          !phone ||
          locked.tasks.length ||
          locked.previousOwnerIds.includes(targetId) ||
          (locked.expiresAt && locked.expiresAt <= occurredAt) ||
          (await previouslyWorked())
        )
          return unchanged();
        // The same phone may be present on multiple prospects. Recheck after taking its lock.
        const numberLocks = await tx.$queryRaw<{ locked: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtext(${"sourcing.phone:" + phone})) AS locked
        `;
        if (
          !numberLocks[0]?.locked ||
          (await tx.prospect.count({
            where: { e164: phone, status: { in: [...ownedStatuses] } },
          })) ||
          (await tx.suppression.count({ where: { e164: phone, channels: { has: "call" } } }))
        )
          return unchanged();
      }
      const planDay = req.workDay ?? istDate(occurredAt);
      const capacity =
        batch?.capacity ??
        (await workloadFor(tx, target, await assignmentSettings(tx), planDay, istDate(occurredAt)));
      if (batch) {
        batch.target = target;
        batch.capacity = capacity;
      }
      // Returning a retry to the pool clears its owner and status, but keeps the outcome and
      // unanswered-attempt count. Restore Retry on the next assignment so a reissue never becomes
      // new, untouched work. Also repair records already left assigned by older transitions.
      const statusToAssign = locked.tasks.length
        ? "follow_up"
        : (locked.status === "pool" ||
              locked.status === "assigned" ||
              locked.status === "follow_up") &&
            !req.requireFresh &&
            (await previouslyWorked())
          ? "retry"
          : locked.status;
      const ongoing =
        statusToAssign === "retry" || statusToAssign === "follow_up" || locked.tasks.length > 0;
      // Leave, employee working days and inactive teams block every incoming assignment, including
      // returned retries and follow-ups. Existing work already owned by the person returned above.
      if (!capacity.available)
        throw new TransitionError("capacity", "This person is unavailable for that work date.");
      // New work also needs allowance and holding room. A slot already charged to this prospect
      // that day is never charged twice.
      if (
        !ongoing &&
        (capacity.untouched >= capacity.holdingLimit ||
          (capacity.room === 0 && !capacity.used.has(locked.id)))
      )
        throw new TransitionError("capacity", "This person has no capacity for that work date.");
      const fromOwnerId = locked.ownerId;
      const fromTeamId = locked.owner?.teamId ?? null;
      const previousOwnerIds = fromOwnerId
        ? [...new Set([...locked.previousOwnerIds, fromOwnerId])]
        : locked.previousOwnerIds;
      const method = req.action === "transfer" ? "transfer" : (req.method ?? "manual");
      const isReissue = locked.recycled || previousOwnerIds.length > 0;
      await tx.prospect.update({
        where: { id: locked.id },
        data: {
          ownerId: targetId,
          assignedAt: occurredAt,
          workDay: planDay,
          assignedBy: method,
          status:
            req.preserveStatus || ongoing
              ? statusToAssign === "pool"
                ? "assigned"
                : statusToAssign
              : locked.tasks.length
                ? statusToAssign
                : "assigned",
          businessLineId: lineId,
          previousOwnerIds,
          ...(req.lastActivityAt ? { lastActivityAt: req.lastActivityAt } : {}),
        },
      });
      if (req.action === "transfer") {
        await tx.prospectAssignment.updateMany({
          where: { prospectId: locked.id, endedAt: null },
          data: { endedAt: occurredAt, endReason: "transferred", transitionOutId: transitionId },
        });
      }
      const assignmentData = {
        prospectId: locked.id,
        ownerId: targetId,
        lineId,
        teamId: target.teamId,
        method,
        startedAt: occurredAt,
        transitionInId: transitionId,
      };
      const assignmentId = batch
        ? randomUUID()
        : (await tx.prospectAssignment.create({ data: assignmentData })).id;
      if (batch) batch.assignments.push({ id: assignmentId, ...assignmentData });
      // Move outstanding tasks and obligation accountability to the new owner. Due dates stay.
      if (locked.tasks.length) {
        await tx.task.updateMany({
          where: { id: { in: locked.tasks.map((t) => t.id) } },
          data: { assigneeId: targetId },
        });
        await tx.workObligation.updateMany({
          where: { taskId: { in: locked.tasks.map((t) => t.id) }, state: "open" },
          data: { accountableOwnerId: targetId },
        });
      }
      if (fromOwnerId) {
        await tx.prospectMovement.create({
          data: {
            transitionId,
            prospectId: locked.id,
            actorId: req.actorId,
            responsibleId: fromOwnerId,
            fromOwnerId,
            toOwnerId: targetId,
            lineId,
            teamId: fromTeamId,
            action: "transfer_out",
            reason: req.reason ?? null,
            assignmentId,
            idempotencyKey: req.requestKey ? `${req.requestKey}:out` : null,
            occurredAt,
            policyVersion: POLICY_VERSION,
          },
        });
        await tx.dayPlanItem.updateMany({
          where: {
            userId: fromOwnerId,
            prospectId: locked.id,
            state: "planned",
            completedAt: null,
          },
          data: { state: "removed", removedReason: "transfer_out" },
        });
      }
      const movement = {
        transitionId,
        prospectId: locked.id,
        actorId: req.actorId,
        responsibleId: targetId,
        fromOwnerId,
        toOwnerId: targetId,
        lineId,
        teamId: target.teamId,
        action: fromOwnerId ? "transfer_in" : isReissue ? "reissue" : "first_issuance",
        reason: req.reason ?? null,
        assignmentId,
        idempotencyKey: req.requestKey ? `${req.requestKey}:in` : null,
        occurredAt,
        policyVersion: POLICY_VERSION,
      };
      const event = {
        prospectId: locked.id,
        userId: targetId,
        actorId: req.actorId,
        kind: "assigned",
        detail: fromOwnerId ? "transfer" : method,
        result: statusToAssign === "pool" ? "assigned" : statusToAssign,
      };
      if (batch) {
        batch.movements.push(movement);
        batch.events.push(event);
      } else {
        await tx.prospectMovement.create({ data: movement });
        await tx.prospectEvent.create({ data: event });
      }
      const kind = ongoing ? "carryover" : fromOwnerId ? "transfer_in" : "fresh";
      if (!ongoing) {
        capacity.used.add(locked.id);
        capacity.untouched++;
        capacity.room = Math.max(
          0,
          Math.min(capacity.limit - capacity.used.size, capacity.holdingLimit - capacity.untouched),
        );
      }
      const planId = batch?.planId ?? (await recordDayPlan(tx, targetId, planDay, capacity)).id;
      if (batch) batch.planId = planId;
      await tx.dayPlanItem.upsert({
        where: { userId_day_prospectId: { userId: targetId, day: planDay, prospectId: locked.id } },
        create: {
          planId,
          userId: targetId,
          day: planDay,
          prospectId: locked.id,
          kind,
        },
        update: { ...(!ongoing ? { kind } : {}), state: "planned", removedReason: null },
      });
      await routeConversations(targetId, fromOwnerId);
      return finish({
        action: req.action,
        status: "changed",
        prospectId: locked.id,
        transitionId,
        fromOwnerId,
        toOwnerId: targetId,
        previousOwnerIds,
        reason: req.reason,
      });
    }
  }
}

/**
 * Ends active ownership when a prospect closes or converts (§7 reconciliation exits). The
 * historical owner stays on the prospect; the open assignment period ends and one exit movement
 * is recorded so opening + entries − exits = closing holds.
 */
export async function closeOwnership(
  tx: Tx,
  input: {
    prospectId: string;
    action: "closed" | "converted";
    reason?: string | null;
    actorId: string | null;
    occurredAt?: Date;
    lineId?: string | null;
    teamId?: string | null;
    data?: Prisma.InputJsonValue;
  },
): Promise<void> {
  const occurredAt = input.occurredAt ?? new Date();
  const locked = await tx.prospect.findUnique({
    where: { id: input.prospectId },
    select: {
      id: true,
      ownerId: true,
      businessLineId: true,
      owner: { select: { teamId: true } },
    },
  });
  if (!locked) return;
  const open = await tx.prospectAssignment.findFirst({
    where: { prospectId: locked.id, endedAt: null },
    select: { id: true },
  });
  if (!open && !locked.ownerId) return;
  const transitionId = randomUUID();
  if (open) {
    await tx.prospectAssignment.update({
      where: { id: open.id },
      data: {
        endedAt: occurredAt,
        endReason: input.action === "converted" ? "converted" : (input.reason ?? "closed"),
        transitionOutId: transitionId,
      },
    });
  }
  await tx.prospectMovement.create({
    data: {
      transitionId,
      prospectId: locked.id,
      actorId: input.actorId,
      responsibleId: locked.ownerId,
      fromOwnerId: locked.ownerId,
      toOwnerId: null,
      lineId: input.lineId ?? locked.businessLineId,
      teamId: input.teamId ?? locked.owner?.teamId ?? null,
      action: input.action,
      reason: input.reason ?? null,
      occurredAt,
      policyVersion: POLICY_VERSION,
      ...(input.data ? { data: input.data } : {}),
    },
  });
  await tx.dayPlanItem.updateMany({
    where: { prospectId: locked.id, state: "planned", completedAt: null },
    data: {
      state: "removed",
      removedReason: input.action === "converted" ? "converted" : "closed",
    },
  });
}

export function createUnifiedTransitions(prisma: PrismaClient) {
  return {
    async transition(req: OwnershipRequest): Promise<TransitionOutcome> {
      return prisma.$transaction((tx) => applyTransition(tx, req));
    },
  };
}

export type UnifiedTransitions = ReturnType<typeof createUnifiedTransitions>;
