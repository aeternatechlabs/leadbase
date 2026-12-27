import { istDate, istDayStart, istNextDayStart } from "@leadbase/shared";
import type { Prisma } from "@leadbase/db";
import { promotionalNumberBlock } from "./rules.js";

type Db = Prisma.TransactionClient;

export function lockPromotionalNumber(tx: Db, callerId: string, now: Date) {
  const key = `calls.promotional:${istDate(now)}:${callerId}`;
  return tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
}

export function promotionalStopKey(
  callerId: string,
  now: Date,
  block: NonNullable<ReturnType<typeof promotionalNumberBlock>>,
) {
  return `calls.number_stop.${istDate(now)}.${callerId}.${block}`;
}

export async function ordinaryPromotionalUsage(db: Db, callerId: string, now: Date, cap: number) {
  const day = istDate(now);
  const range = { gte: istDayStart(day), lt: istNextDayStart(day) };
  const where = {
    callerId,
    purpose: "promotional",
    numberSeries: "ordinary",
    direction: "outbound",
    manual: false,
    status: { not: "agent_no_answer" },
    AND: [{ OR: [{ startedAt: range }, { startedAt: null, createdAt: range }] }],
  } satisfies Prisma.CallWhereInput;
  const [attempts, connected, queued, paused] = await Promise.all([
    db.call.count({ where }),
    db.call.count({
      where: {
        ...where,
        OR: [{ answeredAt: { not: null } }, { status: "connected" }],
      },
    }),
    db.campaignMember.count({
      where: {
        budgetHeldDay: day,
        campaign: { callerId, purpose: "promotional", numberSeries: "ordinary" },
      },
    }),
    db.setting.findUnique({
      where: { key: promotionalStopKey(callerId, now, "promotional_paused") },
    }),
  ]);
  const block = paused
    ? "promotional_paused"
    : (promotionalNumberBlock({ attempts, connected, cap }) ??
      (attempts + queued >= cap ? "promotional_cap_reached" : null));
  return { attempts, connected, queued, block } as const;
}
