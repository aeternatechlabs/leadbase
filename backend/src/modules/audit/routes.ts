import type { PrismaClient } from "@leadbase/db";
import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { handler } from "../../http/handler.js";
import { requirePermission } from "../auth/middleware.js";

export const auditQuerySchema = z.object({
  action: z.string().max(100).optional(),
  entity: z.string().max(50).optional(),
  actorId: z.string().max(64).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

/** Admin-only audit log viewer (MASTER-PLAN §10), newest first with cursor paging. */
export function auditRoutes({
  prisma,
  requireAuth,
}: {
  prisma: PrismaClient;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();

  router.get(
    "/audit",
    requireAuth,
    requirePermission("audit.read"),
    handler(async (req, res) => {
      const q = auditQuerySchema.parse(req.query);
      const rows = await prisma.auditLog.findMany({
        where: {
          ...(q.action ? { action: { startsWith: q.action } } : {}),
          ...(q.entity ? { entity: q.entity } : {}),
          ...(q.actorId ? { actorId: q.actorId } : {}),
          ...(q.from || q.to
            ? {
                createdAt: {
                  ...(q.from ? { gte: new Date(q.from) } : {}),
                  ...(q.to ? { lte: new Date(q.to) } : {}),
                },
              }
            : {}),
        },
        include: { actor: { select: { id: true, name: true, email: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: q.limit + 1,
        ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
      });
      const page = rows.slice(0, q.limit);
      res.json({
        entries: page.map((r) => ({
          id: r.id,
          action: r.action,
          entity: r.entity,
          entityId: r.entityId,
          actor: r.actor,
          before: r.before,
          after: r.after,
          ip: r.ip,
          userAgent: r.userAgent,
          createdAt: r.createdAt,
        })),
        nextCursor: rows.length > q.limit ? (page.at(-1)?.id ?? null) : null,
      });
    }),
  );

  return router;
}
