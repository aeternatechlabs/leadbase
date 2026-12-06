import type { Prisma } from "@leadbase/db";
import { MANUAL_SAVE_WINDOW_MS, liveTeamCallStatuses } from "@leadbase/shared";

type Db = Prisma.TransactionClient;

/** A call that never reported its hangup counts as over after this (the dialer's sweep closes it). */
export const STALE_CALL_MS = 2 * 60 * 60 * 1000;

/**
 * A prospect's call that is going on now (owner decision, 5 Dec 2026): an open Manual attempt
 * within its save window, or a live dialer call. Assign, the split, Change line, Rebalance,
 * hand-over and recycling leave such prospects with their owner and report "In a call now".
 */
export function inCallWhere(now: Date): Prisma.CallWhereInput {
  return {
    channel: "human",
    OR: [
      {
        status: "manual_pending",
        startedAt: { gt: new Date(now.getTime() - MANUAL_SAVE_WINDOW_MS) },
      },
      {
        status: { in: [...liveTeamCallStatuses] },
        endedAt: null,
        createdAt: { gt: new Date(now.getTime() - STALE_CALL_MS) },
      },
    ],
  };
}

/** The prospects among `ids` that are in a call now. */
export async function inCallIds(db: Db, ids: string[], now: Date): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.call.findMany({
    where: { prospectId: { in: ids }, ...inCallWhere(now) },
    select: { prospectId: true },
  });
  return new Set(rows.flatMap((r) => (r.prospectId ? [r.prospectId] : [])));
}

/** A person's own call going on now: refuses deactivation until it ends (5 Dec 2026). */
export function liveCallOfWhere(agentId: string, now: Date): Prisma.CallWhereInput {
  return {
    agentId,
    channel: "human",
    status: { in: [...liveTeamCallStatuses] },
    endedAt: null,
    createdAt: { gt: new Date(now.getTime() - STALE_CALL_MS) },
  };
}
