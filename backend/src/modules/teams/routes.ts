import { teamInputSchema } from "@leadbase/shared";
import { Router, type RequestHandler } from "express";
import { requestMeta } from "../../lib/audit.js";
import { handler } from "../../http/handler.js";
import { requirePermission } from "../auth/middleware.js";
import { idParamSchema } from "../users/schema.js";
import type { TeamService } from "./service.js";

export function teamRoutes({
  service,
  requireAuth,
}: {
  service: TeamService;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const guard = [requireAuth, requirePermission("users.manage")];

  router.get(
    "/teams",
    ...guard,
    handler(async (_req, res) => {
      res.json({ teams: await service.list() });
    }),
  );

  router.post(
    "/teams",
    ...guard,
    handler(async (req, res) => {
      const input = teamInputSchema.parse(req.body);
      res.status(201).json({ team: await service.create(input, requestMeta(req)) });
    }),
  );

  router.patch(
    "/teams/:id",
    ...guard,
    handler(async (req, res) => {
      const { id } = idParamSchema.parse(req.params);
      const input = teamInputSchema.parse(req.body);
      res.json({ team: await service.update(id, input, requestMeta(req)) });
    }),
  );

  router.delete(
    "/teams/:id",
    ...guard,
    handler(async (req, res) => {
      const { id } = idParamSchema.parse(req.params);
      await service.remove(id, requestMeta(req));
      res.status(204).end();
    }),
  );

  return router;
}
