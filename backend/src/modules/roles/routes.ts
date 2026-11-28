import { Router, type RequestHandler } from "express";
import { requestMeta } from "../../lib/audit.js";
import { handler } from "../../http/handler.js";
import { requireFreshSession, requirePermission } from "../auth/middleware.js";
import { idParamSchema } from "../users/schema.js";
import { createRoleSchema, setPermissionsSchema, updateRoleSchema } from "./schema.js";
import type { RoleService } from "./service.js";

export function roleRoutes({
  service,
  requireAuth,
}: {
  service: RoleService;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  // Reading roles is needed to invite and assign users; editing them needs roles.manage and a recent sign-in.
  const read = [requireAuth, requirePermission("users.manage")];
  const write = [requireAuth, requirePermission("roles.manage"), requireFreshSession];

  router.get(
    "/roles",
    ...read,
    handler(async (_req, res) => {
      res.json({ roles: await service.list() });
    }),
  );

  router.post(
    "/roles",
    ...write,
    handler(async (req, res) => {
      res
        .status(201)
        .json({ role: await service.create(createRoleSchema.parse(req.body), requestMeta(req)) });
    }),
  );

  router.patch(
    "/roles/:id",
    ...write,
    handler(async (req, res) => {
      const { id } = idParamSchema.parse(req.params);
      res.json({
        role: await service.update(id, updateRoleSchema.parse(req.body), requestMeta(req)),
      });
    }),
  );

  router.put(
    "/roles/:id/permissions",
    ...write,
    handler(async (req, res) => {
      const { id } = idParamSchema.parse(req.params);
      res.json({
        role: await service.setPermissions(
          id,
          setPermissionsSchema.parse(req.body),
          requestMeta(req),
        ),
      });
    }),
  );

  router.delete(
    "/roles/:id",
    ...write,
    handler(async (req, res) => {
      const { id } = idParamSchema.parse(req.params);
      await service.remove(id, requestMeta(req));
      res.status(204).end();
    }),
  );

  return router;
}
