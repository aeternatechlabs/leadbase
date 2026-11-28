import type { Prisma, PrismaClient } from "@leadbase/db";
import type { Request } from "express";

export type AuditEntry = {
  actorId?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
  userAgent?: string | null;
};

/** Who did it, from where: passed from routes to services. */
export type AuditMeta = Pick<AuditEntry, "actorId" | "ip" | "userAgent">;

type AuditWriter = Pick<PrismaClient, "auditLog"> | Prisma.TransactionClient;

const json = (v: unknown) => (v === undefined ? undefined : (v as Prisma.InputJsonValue));

/** Every write by a person and every sensitive read creates one row (MASTER-PLAN §4.1). */
export async function writeAudit(db: AuditWriter, entry: AuditEntry): Promise<void> {
  await db.auditLog.create({
    data: {
      actorId: entry.actorId ?? null,
      action: entry.action,
      entity: entry.entity,
      entityId: entry.entityId ?? null,
      before: json(entry.before),
      after: json(entry.after),
      ip: entry.ip ?? null,
      userAgent: entry.userAgent?.slice(0, 512) ?? null,
    },
  });
}

/** Actor, IP and user agent for an authenticated request. */
export function requestMeta(req: Request): Pick<AuditEntry, "actorId" | "ip" | "userAgent"> {
  return {
    actorId: req.auth?.user.id ?? null,
    ip: req.ip ?? null,
    userAgent: req.get("user-agent") ?? null,
  };
}
