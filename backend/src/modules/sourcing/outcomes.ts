import type { Prisma } from "@leadbase/db";
import { consentChannels, teamCallOutcomeLabels, type TeamCallOutcome } from "@leadbase/shared";
import { applyOutcome } from "./rules.js";

type Tx = Prisma.TransactionClient;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Applies one outcome to a prospect (§11.5 step 5), inside the caller's transaction. Used by the
 * dialer's mandatory outcome and by the prospect page. Returns false when the prospect is already
 * closed or converted, so a late callback cannot reopen it.
 */
export async function applyProspectOutcome(
  tx: Tx,
  input: {
    prospectId: string;
    outcome: TeamCallOutcome;
    actorId: string | null;
    unansweredBeforeClose: number;
    callbackAt?: Date;
    /** Set when the outcome comes from a call, so the first call time is recorded */
    calledAt?: Date;
    now?: Date;
  },
): Promise<boolean> {
  const now = input.now ?? new Date();
  const p = await tx.prospect.findUnique({ where: { id: input.prospectId } });
  if (!p || p.status === "closed" || p.status === "converted") return false;
  const r = applyOutcome(input.outcome, p.unansweredAttempts, input.unansweredBeforeClose);
  await tx.prospect.update({
    where: { id: p.id },
    data: {
      status: r.status,
      closedReason: r.closedReason,
      unansweredAttempts: r.unansweredAttempts,
      lastOutcome: input.outcome,
      lastActivityAt: now,
      ...(r.qualifies && !p.qualifiedAt ? { qualifiedAt: now } : {}),
      ...(input.calledAt && !p.firstCallAt ? { firstCallAt: input.calledAt } : {}),
    },
  });
  await tx.prospectEvent.create({
    data: {
      prospectId: p.id,
      userId: p.ownerId ?? input.actorId,
      actorId: input.actorId,
      kind: "outcome",
      detail: input.outcome,
      result: r.closedReason ?? r.status,
    },
  });
  if (r.task && p.ownerId)
    await tx.task.create({
      data: {
        type: "callback",
        title: `Call back ${p.name}`.slice(0, 200),
        dueAt: input.callbackAt ?? new Date(now.getTime() + DAY_MS),
        assigneeId: p.ownerId,
        prospectId: p.id,
        createdById: input.actorId,
      },
    });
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
