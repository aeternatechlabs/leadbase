import { istDate } from "@leadbase/shared";
import type { Prisma } from "@leadbase/db";
import {
  consentChannels,
  infoChannelLabels,
  infoChannelSchema,
  isUnansweredOutcome,
  prospectNextStepSchema,
  teamCallOutcomeLabels,
  teamCallOutcomeSchema,
  type InfoChannel,
  type ProspectNextStep,
  type ProspectStatus,
  type TaskType,
  type TeamCallOutcome,
} from "@leadbase/shared";
import { z } from "zod";
import { applyOutcome } from "./rules.js";
import { closeOwnership } from "./unified/transitions.js";

type Tx = Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The outcome an agent saves for a call (§11.4 step 7), for dialer and Manual calls alike. For a
 * prospect (owner decision, 4 Dec 2026): Interested takes a next step and its date, Send info the
 * channel the prospect asked for, Not interested a reason from the line's list. An older CRM tab
 * that sends none of these still saves: the next step defaults to a call back the next day.
 */
export const callOutcomeSchema = z
  .object({
    outcome: teamCallOutcomeSchema,
    notes: z.string().trim().max(4000).optional(),
    /** Callback: when to call back. Interested, Send info, Booked: when the next step is due. */
    callbackAt: z.coerce.date().optional(),
    nextStep: prospectNextStepSchema.optional(),
    channel: infoChannelSchema.optional(),
    reason: z.string().trim().min(1).max(80).optional(),
    /** Manual mode: the call the agent started by tapping Call */
    attemptId: z.string().min(1).max(64).optional(),
  })
  .refine((v) => v.outcome !== "callback" || v.callbackAt, {
    error: "Choose when to call back.",
    path: ["callbackAt"],
  })
  // A time in the past (e.g. the wrong year picked) would make the next step overdue at once.
  // Five minutes of slack covers a form left open and clock drift.
  .refine((v) => !v.callbackAt || v.callbackAt.getTime() >= Date.now() - 5 * 60 * 1000, {
    error: "Choose a time in the future.",
    path: ["callbackAt"],
  });
export type CallOutcomeInput = z.infer<typeof callOutcomeSchema>;

/** The follow-up task an outcome creates for a prospect: what it is and when it is due. */
export function followUpTask(
  name: string,
  input: Pick<CallOutcomeInput, "outcome" | "callbackAt" | "nextStep" | "channel">,
  now: Date,
): { type: TaskType; title: string; dueAt: Date } | null {
  const tomorrow = new Date(now.getTime() + DAY_MS);
  const info = (channel: InfoChannel | undefined) =>
    `Send info${channel ? ` by ${infoChannelLabels[channel]}` : ""} to ${name}`;
  const step: ProspectNextStep | "booked" | null =
    input.outcome === "interested"
      ? (input.nextStep ?? "callback")
      : input.outcome === "callback"
        ? "callback"
        : input.outcome === "send_info"
          ? "send_info"
          : input.outcome === "booked"
            ? "booked"
            : null;
  if (!step) return null;
  const due = (fallback: Date) => input.callbackAt ?? fallback;
  switch (step) {
    case "callback":
      return { type: "callback", title: `Call back ${name}`, dueAt: due(tomorrow) };
    case "send_info":
      return { type: "send_info", title: info(input.channel), dueAt: due(now) };
    case "meeting":
    case "booked":
      return { type: "meeting", title: `Meeting with ${name}`, dueAt: due(tomorrow) };
  }
}

/** Outcomes that leave the prospect's current next step in place (an unanswered retry). */
const keepsTask = (o: TeamCallOutcome) => isUnansweredOutcome(o);

/** Statuses of a prospect still being worked or waiting to be. */
const OPEN_STATUSES = ["pool", "assigned", "retry", "follow_up"];

/**
 * Wrong number and DND blocked are facts about the phone, not the line (owner decision, 5 Dec
 * 2026): every other open prospect with that number, in every line, closes with the same reason,
 * an event and its tasks closed. Returns how many closed.
 */
export async function closeSamePhone(
  tx: Tx,
  input: {
    e164: string | null;
    exceptId: string | null;
    reason: "wrong_number" | "dnd_blocked" | "do_not_contact";
    actorId: string | null;
    now?: Date;
  },
): Promise<number> {
  if (!input.e164) return 0;
  const now = input.now ?? new Date();
  const others = await tx.prospect.findMany({
    where: {
      e164: input.e164,
      ...(input.exceptId ? { id: { not: input.exceptId } } : {}),
      status: { in: OPEN_STATUSES },
    },
    select: { id: true, ownerId: true },
  });
  if (!others.length) return 0;
  const ids = others.map((o) => o.id);
  await tx.prospect.updateMany({
    where: { id: { in: ids } },
    data: { status: "closed", closedReason: input.reason, lastActivityAt: now },
  });
  await tx.prospectEvent.createMany({
    data: others.map((o) => ({
      prospectId: o.id,
      userId: o.ownerId,
      actorId: input.actorId,
      kind: "closed",
      detail: input.reason,
      result: input.reason,
      data: { fromProspectId: input.exceptId },
    })),
  });
  await tx.task.updateMany({
    where: { prospectId: { in: ids }, status: "open" },
    data: { status: "done", completedAt: now },
  });
  for (const o of others) {
    await closeOwnership(tx, {
      prospectId: o.id,
      action: "closed",
      reason: input.reason,
      actorId: input.actorId,
      occurredAt: now,
      data: { fromProspectId: input.exceptId, automatic: true },
    });
  }
  return others.length;
}

/**
 * Applies one outcome to a prospect (§11.5 step 5), inside the caller's transaction. Used by the
 * dialer's mandatory outcome and by Manual calls. Every outcome except No answer and Busy closes
 * the prospect's open tasks and, when it keeps the prospect, opens one new task with the next
 * step, so a prospect has at most one open next step (owner decision, 4 Dec 2026). Returns false
 * when the prospect is already closed, converted or discarded, so a late save cannot reopen it.
 */
export async function applyProspectOutcome(
  tx: Tx,
  input: {
    prospectId: string;
    outcome: TeamCallOutcome;
    actorId: string | null;
    unansweredBeforeClose: number;
    callbackAt?: Date;
    nextStep?: ProspectNextStep;
    channel?: InfoChannel;
    reason?: string;
    /** Set when the outcome comes from a call, so the first call time is recorded */
    calledAt?: Date;
    now?: Date;
  },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const p = await tx.prospect.findUnique({ where: { id: input.prospectId } });
  if (!p || ["closed", "converted", "discarded"].includes(p.status)) return false;
  if (p.candidateId && ["wrong_number", "do_not_contact"].includes(input.outcome))
    await tx.sourcingCandidate.update({
      where: { id: p.candidateId },
      data: {
        decision: "FAIL",
        state: input.outcome === "do_not_contact" ? "suppressed" : "rejected",
        reasons: [input.outcome],
      },
    });
  const hasOpenTask = keepsTask(input.outcome)
    ? Boolean(
        await tx.task.findFirst({
          where: { prospectId: p.id, status: "open" },
          select: { id: true },
        }),
      )
    : false;
  const r = applyOutcome(
    input.outcome,
    p.unansweredAttempts,
    input.unansweredBeforeClose,
    (hasOpenTask ? "follow_up" : p.status === "follow_up" ? "retry" : p.status) as ProspectStatus,
  );
  await tx.prospect.update({
    where: { id: p.id },
    data: {
      status: r.status,
      closedReason: r.closedReason,
      unansweredAttempts: r.unansweredAttempts,
      lastOutcome: input.outcome,
      lastActivityAt: now,
      lostReason: input.outcome === "not_interested" ? (input.reason ?? null) : p.lostReason,
      ...(r.qualifies && !p.qualifiedAt ? { qualifiedAt: now } : {}),
      ...(input.calledAt && !p.firstCallAt ? { firstCallAt: input.calledAt } : {}),
    },
  });
  // Compute the agreed next action before logging the outcome so the event carries what was
  // scheduled (for example Interested -> Callback). Callback counts use this and the real task.
  const task = r.task && p.ownerId ? followUpTask(p.name, input, now) : null;
  const nextStep =
    task?.type ??
    (input.outcome === "callback"
      ? "callback"
      : input.outcome === "interested"
        ? (input.nextStep ?? "callback")
        : null);
  await tx.prospectEvent.create({
    data: {
      prospectId: p.id,
      userId: p.ownerId ?? input.actorId,
      actorId: input.actorId,
      kind: "outcome",
      createdAt: now,
      detail: input.outcome,
      result: r.closedReason ?? r.status,
      data: { nextStep, channel: input.channel ?? null, workDay: istDate(input.calledAt ?? now) },
    },
  });
  if (p.runId) {
    const source = await tx.sourcingRun.findUnique({
      where: { id: p.runId },
      select: { operation: true, planCell: { select: { cellKey: true } } },
    });
    if (source?.planCell)
      await tx.sourcingCellHistory.updateMany({
        where: { operation: source.operation, cellKey: source.planCell.cellKey },
        data: {
          calls: { increment: 1 },
          ...(["interested", "booked"].includes(input.outcome)
            ? { interested: { increment: 1 } }
            : {}),
        },
      });
  }
  // Closing the current commitment through this outcome resolves the existing obligation.
  if (!keepsTask(input.outcome) || r.status === "closed") {
    const openTasks = await tx.task.findMany({
      where: { prospectId: p.id, status: "open" },
      select: { id: true },
    });
    if (openTasks.length) {
      await tx.task.updateMany({
        where: { id: { in: openTasks.map((t) => t.id) } },
        data: { status: "done", completedAt: now },
      });
      await tx.workObligation.updateMany({
        where: { taskId: { in: openTasks.map((t) => t.id) }, state: "open" },
        data: { state: "completed", completedAt: now },
      });
    }
  }
  if (task && p.ownerId) {
    const created = await tx.task.create({
      data: {
        type: task.type,
        title: task.title.slice(0, 200),
        dueAt: task.dueAt,
        assigneeId: p.ownerId,
        prospectId: p.id,
        createdById: input.actorId,
      },
    });
    await tx.workObligation.upsert({
      where: { taskId: created.id },
      create: {
        prospectId: p.id,
        taskId: created.id,
        originalDueAt: task.dueAt,
        accountableOwnerId: p.ownerId,
        state: "open",
      },
      update: {},
    });
  }
  if (input.outcome === "wrong_number")
    await closeSamePhone(tx, {
      e164: p.e164,
      exceptId: p.id,
      reason: "wrong_number",
      actorId: input.actorId,
      now,
    });
  // A closing outcome ends active ownership and records one exit movement.
  if (r.status === "closed") {
    await closeOwnership(tx, {
      prospectId: p.id,
      action: "closed",
      reason: r.closedReason ?? input.outcome,
      actorId: input.actorId,
      occurredAt: now,
      data: {
        outcome: input.outcome,
        automatic: r.closedReason === "unreachable",
      },
    });
  }
  if (r.suppress && p.e164 && !(await tx.suppression.findFirst({ where: { e164: p.e164 } })))
    await tx.suppression.create({
      data: {
        e164: p.e164,
        channels: [...consentChannels],
        reason: `${teamCallOutcomeLabels.do_not_contact} (prospect ${p.name})`.slice(0, 200),
        createdById: input.actorId,
      },
    });
  return true;
}
