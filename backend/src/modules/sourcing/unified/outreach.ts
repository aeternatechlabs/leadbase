import {
  activityPredicates,
  activityProspects,
  historicalLine,
  isConnected,
  reportAttempts,
  reportCallAccess,
  reportCallRange,
  prospectWorkerRole,
} from "../metrics.js";
import type { Prisma, PrismaClient } from "@leadbase/db";
import { addDays, can, istDate, istDayStart, istNextDayStart } from "@leadbase/shared";
import { z } from "zod";
import { AppError } from "../../../lib/errors.js";
import type { AuthContext } from "../../auth/types.js";
import {
  aiInterestedOutcomes,
  completedWhere,
  convertedWhere,
  followUpWhere,
  previouslyAttemptedWhere,
  retryWhere,
  untouchedWhere,
} from "../definitions.js";

export const outreachRangeSchema = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  usdToInr: z.coerce.number().positive().max(1000).optional(),
});

const operations = ["human", "ai", "email", "whatsapp"] as const;
type Operation = (typeof operations)[number];
const sourcingProviders = { human: "apify", ai: "apify_ai", email: "apify_email" } as const;
const metrics = {
  untouched: untouchedWhere,
  previouslyAttempted: previouslyAttemptedWhere,
  retries: retryWhere,
  followUps: followUpWhere,
  completed: completedWhere,
} satisfies Record<string, Prisma.ProspectWhereInput>;

export async function outreachReport(
  prisma: PrismaClient,
  auth: AuthContext,
  query: z.infer<typeof outreachRangeSchema>,
  now = new Date(),
) {
  if (!can(auth.permissions, "sourcing.manage", "all"))
    throw new AppError("forbidden", "Outreach reporting requires all-business sourcing access.");
  const to = query.to ?? istDate(now);
  const from = query.from ?? addDays(to, -29);
  if (to > istDate(now) || from > to || to > addDays(from, 365))
    throw new AppError("validation_failed", "Choose an ordered date range of up to 366 days.");
  const range = { gte: istDayStart(from), lt: istNextDayStart(to) };
  const touched = {
    OR: [
      { createdAt: range },
      { lastActivityAt: range },
      { events: { some: { createdAt: range } } },
    ],
  } satisfies Prisma.ProspectWhereInput;

  const [lines, ledger, runs, calls, messages, mailboxes, mail, inbound, cellHistory] =
    await Promise.all([
      prisma.businessLine.findMany({
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
        select: { id: true, name: true, industries: true },
      }),
      prisma.budgetLedger.groupBy({
        by: ["provider"],
        where: {
          day: { gte: from, lte: to },
          provider: { in: [...Object.values(sourcingProviders), "sarvam", "meta"] },
        },
        _sum: { amount: true },
      }),
      prisma.sourcingRun.findMany({
        where: {
          createdAt: range,
          ledgerMicroUsd: { not: 0 },
          OR: [{ stage: null }, { stage: { not: "verification" } }],
        },
        select: {
          ledgerMicroUsd: true,
          operation: true,
          search: { select: { businessLineId: true } },
        },
      }),
      prisma.call.findMany({
        where: {
          direction: "outbound",
          AND: [reportAttempts, reportCallRange(range)],
          OR: [{ channel: "ai" }, { channel: "human", AND: [reportCallAccess(auth)] }],
        },
        select: {
          id: true,
          startedAt: true,
          createdAt: true,
          channel: true,
          outcome: true,
          status: true,
          answeredAt: true,
          purpose: true,
          numberSeries: true,
          costMicroInr: true,
          prospectId: true,
          leadId: true,
          contactId: true,
          e164: true,
          prospect: { select: { businessLineId: true } },
          lead: { select: { businessLineId: true, source: true } },
          campaign: { select: { programme: { select: { businessLineId: true } } } },
        },
      }),
      prisma.message.findMany({
        where: { budgetSettledAt: range, budgetAmountMicro: { not: null } },
        select: {
          id: true,
          budgetAmountMicro: true,
          prospect: { select: { businessLineId: true } },
          conversation: {
            select: {
              prospect: { select: { businessLineId: true } },
              contact: {
                select: {
                  leads: {
                    distinct: ["businessLineId"],
                    select: { businessLineId: true },
                    take: 2,
                  },
                },
              },
            },
          },
        },
      }),
      prisma.coldMailbox.findMany({
        where: { startedAt: { lt: range.lt } },
        select: { id: true, startedAt: true, monthlyCostUsd: true },
      }),
      prisma.coldMessage.findMany({
        where: { sentAt: range, status: { in: ["sent", "bounce", "unknown"] } },
        select: {
          mailboxId: true,
          sentAt: true,
          status: true,
          sequence: { select: { campaign: { select: { businessLineId: true } } } },
        },
      }),
      prisma.lead.findMany({
        where: { source: "whatsapp", createdAt: range },
        select: {
          businessLineId: true,
          tasks: { where: { status: "open" }, take: 1, select: { id: true } },
        },
      }),
      prisma.sourcingCellHistory.findMany({
        where: { calls: { gte: 200 }, interested: 0 },
        select: {
          operation: true,
          businessLineId: true,
          industryId: true,
          district: true,
          stateCode: true,
          calls: true,
        },
      }),
    ]);
  const entries = new Map<string, ReturnType<typeof row>>();
  function row(operation: Operation, lineId: string | null, lineName?: string) {
    return {
      operation,
      lineId,
      lineName: lineName ?? "Unattributed",
      untouched: 0,
      previouslyAttempted: 0,
      retries: 0,
      followUps: 0,
      completed: 0,
      converted: 0,
      newInboundLeads: 0,
      newlyQualified: 0,
      attempts: 0,
      emailSent: 0,
      emailBounced: 0,
      emailUnconfirmed: 0,
      connected: 0,
      promotionalOrdinary: 0,
      sourcesMicroUsd: 0,
      channelMicroInr: 0,
      channelUsd: 0,
      interested: new Set<string>(),
    };
  }
  function entry(operation: Operation, lineId: string | null, lineName?: string) {
    const key = `${operation}:${lineId ?? ""}`;
    const current = entries.get(key) ?? row(operation, lineId, lineName);
    entries.set(key, current);
    return current;
  }
  for (const line of lines)
    for (const operation of operations) entry(operation, line.id, line.name);
  const group = (where: Prisma.ProspectWhereInput) =>
    prisma.prospect.groupBy({ by: ["operation", "businessLineId"], where, _count: { _all: true } });
  const inventory = await Promise.all(
    Object.entries(metrics).map(async ([key, where]) => ({
      key: key as keyof typeof metrics,
      groups: await group({ AND: [touched, where] }),
    })),
  );
  for (const metric of inventory)
    for (const g of metric.groups)
      if (g.operation === "human" || g.operation === "ai" || g.operation === "email")
        entry(g.operation, g.businessLineId)[metric.key] = g._count._all;
  const conversions = await group({
    ...convertedWhere,
    events: { some: { kind: "converted", createdAt: range } },
  });
  for (const g of conversions)
    if (g.operation === "ai" || g.operation === "email")
      entry(g.operation, g.businessLineId).converted = g._count._all;
  const qualified = await prisma.prospect.findMany({
    where: { qualifiedAt: range, operation: { in: ["human", "ai", "email"] } },
    select: { id: true, operation: true, businessLineId: true },
  });
  for (const p of qualified) {
    const r = entry(p.operation as Operation, p.businessLineId);
    r.newlyQualified++;
    if (p.operation !== "human") r.interested.add(p.id);
  }

  const workers = await prisma.user.findMany({
    where: { roleRef: prospectWorkerRole, isBreakGlass: false },
    select: { id: true },
  });
  const humanOutcomes = await prisma.prospectEvent.findMany({
    where: {
      kind: { in: ["outcome", "converted"] },
      createdAt: range,
      userId: { in: workers.map((worker) => worker.id) },
      prospect: activityProspects(auth, now),
    },
    select: { prospectId: true, createdAt: true, kind: true, detail: true, result: true },
  });
  const lineAt = await historicalLine(prisma, [
    ...new Set([
      ...humanOutcomes.map((e) => e.prospectId),
      ...calls.flatMap((c) => (c.prospectId ? [c.prospectId] : [])),
    ]),
  ]);
  const conversionsByEntry = new Map<ReturnType<typeof row>, Set<string>>();
  for (const event of humanOutcomes) {
    if (!activityPredicates.interested(event) && !activityPredicates.converted(event)) continue;
    const r = entry("human", lineAt(event.prospectId, event.createdAt) ?? null);
    if (activityPredicates.interested(event)) r.interested.add(event.prospectId);
    if (activityPredicates.converted(event)) {
      const ids = conversionsByEntry.get(r) ?? new Set<string>();
      ids.add(event.prospectId);
      conversionsByEntry.set(r, ids);
    }
  }
  for (const [r, ids] of conversionsByEntry) r.converted = ids.size;

  for (const run of runs) {
    if (run.operation === "human" || run.operation === "ai" || run.operation === "email")
      entry(run.operation, run.search.businessLineId).sourcesMicroUsd += run.ledgerMicroUsd;
  }
  for (const call of calls) {
    const operation =
      call.channel === "ai"
        ? "ai"
        : call.lead?.source === "whatsapp" && !call.prospectId
          ? "whatsapp"
          : "human";
    const r = entry(
      operation,
      (call.prospectId ? lineAt(call.prospectId, call.startedAt ?? call.createdAt) : null) ??
        call.lead?.businessLineId ??
        call.campaign?.programme?.businessLineId ??
        null,
    );
    if (operation === "human" && !call.prospectId) continue;
    r.attempts++;
    if (isConnected(call)) r.connected++;
    if (call.purpose === "promotional" && call.numberSeries === "ordinary") r.promotionalOrdinary++;
    if (operation === "ai") r.channelMicroInr += call.costMicroInr;
    if (operation === "ai" && aiInterestedOutcomes.some((value) => value === call.outcome))
      r.interested.add(call.prospectId ?? call.leadId ?? call.contactId ?? call.e164);
  }
  for (const message of messages) {
    const leads = message.conversation.contact.leads;
    const line =
      message.prospect?.businessLineId ??
      message.conversation.prospect?.businessLineId ??
      (leads.length === 1 ? leads[0]?.businessLineId : null);
    entry("whatsapp", line ?? null).channelMicroInr += message.budgetAmountMicro ?? 0;
  }
  for (const lead of inbound) {
    const r = entry("whatsapp", lead.businessLineId);
    r.newInboundLeads++;
    r.followUps += lead.tasks.length;
  }

  // Prorate each mailbox over the days it existed, then allocate each month's cost by sent volume.
  for (const mailbox of mailboxes) {
    const firstDay = istDate(mailbox.startedAt);
    const monthly = new Map<string, number>();
    for (let day = firstDay > from ? firstDay : from; day <= to; day = addDays(day, 1)) {
      const month = day.slice(0, 7);
      const days = new Date(
        Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0),
      ).getUTCDate();
      monthly.set(month, (monthly.get(month) ?? 0) + mailbox.monthlyCostUsd / days);
    }
    for (const [month, cost] of monthly) {
      const sent = mail.filter(
        (m) => m.mailboxId === mailbox.id && istDate(m.sentAt).startsWith(month),
      );
      if (!sent.length) entry("email", null).channelUsd += cost;
      for (const message of sent) {
        const r = entry("email", message.sequence.campaign.businessLineId);
        r.attempts++;
        if (message.status === "sent") r.emailSent++;
        if (message.status === "bounce") r.emailBounced++;
        if (message.status === "unknown") r.emailUnconfirmed++;
        r.channelUsd += cost / sent.length;
      }
    }
  }

  // Preserve provider ledger totals even when an older or deleted record cannot allocate a line.
  for (const item of ledger) {
    const operation = operations.find(
      (op) => op !== "whatsapp" && sourcingProviders[op] === item.provider,
    );
    const channel =
      item.provider === "sarvam" ? "ai" : item.provider === "meta" ? "whatsapp" : null;
    const key = channel ? "channelMicroInr" : "sourcesMicroUsd";
    const op = channel ?? operation;
    if (!op) continue;
    const attributed = [...entries.values()]
      .filter((r) => r.operation === op)
      .reduce((sum, r) => sum + r[key], 0);
    const remainder = Number(item._sum.amount) - attributed;
    if (remainder > 0) entry(op, null)[key] += remainder;
  }

  const breakdownGroups = await prisma.prospect.groupBy({
    by: ["operation", "businessLineId", "industryId", "district"],
    where: touched,
    _count: { _all: true },
    orderBy: [{ businessLineId: "asc" }, { district: "asc" }],
  });
  const breakdownKey = (item: (typeof breakdownGroups)[number]) =>
    JSON.stringify([item.operation, item.businessLineId, item.industryId, item.district]);
  const breakdownByDate = async (where: Prisma.ProspectWhereInput) =>
    new Map(
      (
        await prisma.prospect.groupBy({
          by: ["operation", "businessLineId", "industryId", "district"],
          where,
          _count: { _all: true },
        })
      ).map((item) => [breakdownKey(item), item._count._all]),
    );
  const [interestedByCell, convertedByCell] = await Promise.all([
    breakdownByDate({ qualifiedAt: range }),
    breakdownByDate({
      ...convertedWhere,
      events: { some: { kind: "converted", createdAt: range } },
    }),
  ]);
  const breakdown = breakdownGroups.map((item) => ({
    ...item,
    _count: {
      ...item._count,
      qualifiedAt: interestedByCell.get(breakdownKey(item)) ?? 0,
      convertedLeadId: convertedByCell.get(breakdownKey(item)) ?? 0,
    },
  }));
  return {
    from,
    to,
    usdToInr: query.usdToInr ?? null,
    cellHistory,
    breakdown,
    lines,
    rows: [...entries.values()].map(
      ({ interested, sourcesMicroUsd, channelMicroInr, channelUsd, ...r }) => {
        const sourcingUsd = sourcesMicroUsd / 1_000_000;
        const channelInr = channelMicroInr / 1_000_000;
        const usd = sourcingUsd + channelUsd;
        const count = interested.size;
        return {
          ...r,
          interested: count,
          sourcingUsd,
          channelUsd,
          channelInr,
          costPerInterestedUsd: count ? usd / count : null,
          costPerInterestedInr:
            count && (query.usdToInr !== undefined || !usd)
              ? (channelInr + usd * (query.usdToInr ?? 0)) / count
              : null,
        };
      },
    ),
  };
}
