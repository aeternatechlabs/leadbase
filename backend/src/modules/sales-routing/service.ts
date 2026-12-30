import type { Prisma, PrismaClient } from "@leadbase/db";
import { writeAudit, type AuditMeta } from "../../lib/audit.js";
import { AppError, notFound } from "../../lib/errors.js";
import type { salesRoutingInputSchema } from "./schema.js";
import { selectAssignee, type SalesRoutingMode } from "./rules.js";
import type { z } from "zod";

type Tx = Prisma.TransactionClient;
type RouteResult = {
  ownerId: string | null;
  triageAssigneeId: string;
  notificationUserIds: string[];
  firstResponseHours: number;
};

const eligibleWhere = {
  status: "active" as const,
  isBreakGlass: false,
  roleRef: {
    permissions: { some: { permission: "leads.write" } },
  },
};

export function createSalesRoutingService(prisma: PrismaClient) {
  async function eligible(db: PrismaClient | Tx, businessLineId?: string) {
    return db.user.findMany({
      where: {
        ...eligibleWhere,
        OR: [
          { entraGuestOid: null },
          ...(businessLineId
            ? [{ businessLineIds: { has: businessLineId }, team: { active: true } }]
            : [{ team: { active: true } }]),
        ],
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, onDuty: true, entraGuestOid: true, businessLineIds: true },
    });
  }

  async function ensureRules(tx: Tx) {
    const lines = await tx.businessLine.findMany({ select: { id: true } });
    await tx.salesRoutingRule.createMany({
      data: lines.map((line) => ({ businessLineId: line.id, mode: "unassigned", userIds: [] })),
      skipDuplicates: true,
    });
  }

  return {
    async list() {
      return prisma.$transaction(async (tx) => {
        await ensureRules(tx);
        const [lines, users] = await Promise.all([
          tx.businessLine.findMany({
            orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
            include: { salesRoutingRule: true },
          }),
          eligible(tx),
        ]);
        return {
          users: users.map(({ id, name, onDuty }) => ({ id, name, onDuty })),
          lines: lines.map((line) => ({
            id: line.id,
            name: line.name,
            active: line.active,
            mode: line.salesRoutingRule?.mode ?? "unassigned",
            userIds: line.salesRoutingRule?.userIds ?? [],
            firstResponseHours: line.salesRoutingRule?.firstResponseHours ?? 2,
            warnings:
              line.active &&
              line.salesRoutingRule?.mode !== "unassigned" &&
              !line.salesRoutingRule?.userIds.length
                ? ["Choose at least one eligible recipient to assign new enquiries automatically."]
                : (line.salesRoutingRule?.userIds ?? [])
                    .filter(
                      (id) =>
                        !users.some(
                          (user) =>
                            user.id === id &&
                            (!user.entraGuestOid || user.businessLineIds.includes(line.id)),
                        ),
                    )
                    .map((id) => `Selected user ${id} is no longer eligible.`),
          })),
        };
      });
    },

    async update(
      businessLineId: string,
      input: z.infer<typeof salesRoutingInputSchema>,
      meta: AuditMeta,
    ) {
      return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"sales-routing:" + businessLineId}))`;
        if (!(await tx.businessLine.findUnique({ where: { id: businessLineId } })))
          throw notFound("Business line");
        const users = await eligible(tx, businessLineId);
        const eligibleIds = new Set(users.map((user) => user.id));
        const invalid = input.userIds.filter((id) => !eligibleIds.has(id));
        if (invalid.length)
          throw new AppError("validation_failed", "One or more selected users are not eligible.", {
            userIds: invalid,
          });
        const before = await tx.salesRoutingRule.findUnique({ where: { businessLineId } });
        const rule = await tx.salesRoutingRule.upsert({
          where: { businessLineId },
          create: { businessLineId, ...input },
          update: { ...input, lastAssigneeId: null },
        });
        await writeAudit(tx, {
          ...meta,
          action: "settings.sales_routing_updated",
          entity: "sales_routing_rule",
          entityId: businessLineId,
          before,
          after: rule,
        });
        return rule;
      });
    },

    async route(
      tx: Tx,
      businessLineId: string,
      options: { idempotencyKey: string; excludeUserId?: string; keepUnassigned?: boolean },
    ): Promise<RouteResult> {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"sales-routing:" + businessLineId}))`;
      const receipt = await tx.salesRoutingReceipt.findUnique({
        where: { key: options.idempotencyKey },
      });
      if (receipt) return receipt.result as RouteResult;
      const rule = await tx.salesRoutingRule.findUnique({ where: { businessLineId } });
      if (!rule)
        throw new AppError("conflict", "Sales routing is not configured for this business line.");
      const users = await eligible(tx, businessLineId);
      const userById = new Map(users.map((user) => [user.id, user]));
      const ownerId = selectAssignee(
        options.keepUnassigned ? "unassigned" : (rule.mode as SalesRoutingMode),
        rule.userIds,
        users.map((user) => ({ id: user.id, eligible: true, onDuty: user.onDuty })),
        rule.lastAssigneeId,
        options.excludeUserId,
      );
      const triageUsers = await tx.user.findMany({
        where: {
          status: "active",
          isBreakGlass: false,
          entraGuestOid: null,
          roleRef: { permissions: { some: { permission: "leads.assign" } } },
        },
        orderBy: { id: "asc" },
        select: { id: true },
      });
      const triageAssigneeId = ownerId ?? triageUsers[0]?.id;
      if (!triageAssigneeId)
        throw new AppError("conflict", "No eligible triage assignee is available.");
      if (ownerId && userById.has(ownerId))
        await tx.salesRoutingRule.update({
          where: { businessLineId },
          data: { lastAssigneeId: ownerId },
        });
      const result: RouteResult = {
        ownerId,
        triageAssigneeId,
        notificationUserIds: ownerId ? [ownerId] : triageUsers.map((user) => user.id),
        firstResponseHours: rule.firstResponseHours,
      };
      await tx.salesRoutingReceipt.create({
        data: {
          key: options.idempotencyKey,
          businessLineId,
          result,
        },
      });
      return result;
    },
  };
}

export type SalesRoutingService = ReturnType<typeof createSalesRoutingService>;
