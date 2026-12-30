import { Router, type CookieOptions, type RequestHandler } from "express";
import { requestMeta } from "../../lib/audit.js";
import { AppError } from "../../lib/errors.js";
import { handler } from "../../http/handler.js";
import { assertFresh, requirePermission } from "../auth/middleware.js";
import { acceptInviteSchema, createInviteSchema, inviteIdSchema } from "./schema.js";
import type { InviteService } from "./service.js";

type Deps = {
  service: InviteService;
  requireAuth: RequestHandler;
  inviteCookie: { name: string; options: CookieOptions };
};

export function inviteRoutes({ service, requireAuth, inviteCookie }: Deps): Router {
  const router = Router();
  const canManage = [requireAuth, requirePermission("users.manage")];

  /**
   * Public: called by the CRM invite page before "Sign in with Microsoft". Stores the token
   * in an HttpOnly cookie that the Microsoft callback reads to create the user.
   */
  router.post(
    "/invites/accept",
    handler(async (req, res) => {
      const { token } = acceptInviteSchema.parse(req.body);
      const invite = await service.check(token);
      res.cookie(inviteCookie.name, token, inviteCookie.options);
      res.set("cache-control", "no-store").json(invite);
    }),
  );

  router.get(
    "/invites",
    ...canManage,
    handler(async (_req, res) => {
      res.json({ invites: await service.list() });
    }),
  );

  router.post(
    "/invites",
    ...canManage,
    handler(async (req, res) => {
      if (!req.auth) throw new AppError("unauthenticated", "Sign in to continue.");
      const input = createInviteSchema.parse(req.body);
      if (input.external) assertFresh(req.auth);
      res.status(201).json(await service.create(input, req.auth, requestMeta(req)));
    }),
  );

  router.post(
    "/invites/link",
    ...canManage,
    handler(async (req, res) => {
      if (!req.auth) throw new AppError("unauthenticated", "Sign in to continue.");
      const input = createInviteSchema.parse(req.body);
      const result = await service.create(input, req.auth, requestMeta(req), "link");
      res.set("cache-control", "no-store").status(201).json(result);
    }),
  );

  router.post(
    "/invites/:id/revoke",
    ...canManage,
    handler(async (req, res) => {
      const { id } = inviteIdSchema.parse(req.params);
      res.json({ invite: await service.revoke(id, requestMeta(req)) });
    }),
  );

  return router;
}
