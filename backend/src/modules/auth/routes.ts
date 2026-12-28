import { Router, type RequestHandler } from "express";
import { AppError } from "../../lib/errors.js";

/** GET /api/me: the signed-in user, role, permissions and session times for the CRM. */
export function meRoutes(requireAuth: RequestHandler): Router {
  const router = Router();
  router.get("/me", requireAuth, (req, res) => {
    const auth = req.auth;
    if (!auth) throw new AppError("unauthenticated", "Sign in to continue.");
    res.set("cache-control", "no-store").json({
      user: {
        id: auth.user.id,
        name: auth.user.name,
        email: auth.user.email,
        image: auth.user.image,
        teamId: auth.user.teamId,
        isBreakGlass: auth.user.isBreakGlass,
        isGuest: auth.user.isGuest ?? false,
        onDuty: auth.user.onDuty,
        businessLineIds: auth.user.businessLineIds ?? [],
        role: { id: auth.user.roleId, name: auth.user.roleName },
      },
      permissions: auth.permissions,
      session: { createdAt: auth.session.createdAt, expiresAt: auth.session.expiresAt },
    });
  });
  return router;
}
