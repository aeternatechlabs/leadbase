import { Router, type RequestHandler } from "express";
import { handler } from "../../http/handler.js";
import { requestMeta } from "../../lib/audit.js";
import { requirePermission } from "../auth/middleware.js";
import { businessLineParamSchema, salesRoutingInputSchema } from "./schema.js";
import type { SalesRoutingService } from "./service.js";

export function salesRoutingRoutes({
  service,
  requireAuth,
}: {
  service: SalesRoutingService;
  requireAuth: RequestHandler;
}) {
  const router = Router();
  const access = [requireAuth, requirePermission("users.manage")];
  router.get(
    "/settings/sales-routing",
    ...access,
    handler(async (_req, res) => {
      res.json(await service.list());
    }),
  );
  router.put(
    "/settings/sales-routing/:businessLineId",
    ...access,
    handler(async (req, res) => {
      const { businessLineId } = businessLineParamSchema.parse(req.params);
      res.json({
        rule: await service.update(
          businessLineId,
          salesRoutingInputSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );
  return router;
}
