import { Router, type RequestHandler } from "express";
import { requestMeta } from "../../lib/audit.js";
import { AppError } from "../../lib/errors.js";
import { handler } from "../../http/handler.js";
import { assertFresh, requirePermission } from "../auth/middleware.js";
import { deactivateSchema, idParamSchema, updateUserSchema } from "./schema.js";
import type { UserService } from "./service.js";

export function userRoutes({
  service,
  requireAuth,
}: {
  service: UserService;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  const guard = [requireAuth, requirePermission("users.manage")];

  router.get(
    "/users",
    ...guard,
    handler(async (_req, res) => {
      res.json({ users: await service.list() });
    }),
  );

  router.patch(
    "/users/:id",
    ...guard,
    handler(async (req, res) => {
      if (!req.auth) throw new AppError("unauthenticated", "Sign in to continue.");
      const { id } = idParamSchema.parse(req.params);
      const input = updateUserSchema.parse(req.body);
      // Changing roles needs a recent sign-in (MASTER-PLAN §8.1).
      if (input.roleId !== undefined || input.businessLineIds !== undefined) assertFresh(req.auth);
      res.json({ user: await service.update(id, input, requestMeta(req)) });
    }),
  );

  router.post(
    "/users/:id/deactivate",
    ...guard,
    handler(async (req, res) => {
      const { id } = idParamSchema.parse(req.params);
      const { handOverTo } = deactivateSchema.parse(req.body ?? {});
      res.json({ user: await service.deactivate(id, requestMeta(req), handOverTo ?? null) });
    }),
  );

  router.post(
    "/users/:id/reactivate",
    ...guard,
    handler(async (req, res) => {
      const { id } = idParamSchema.parse(req.params);
      res.json({ user: await service.reactivate(id, requestMeta(req)) });
    }),
  );

  return router;
}
