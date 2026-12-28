import type { PrismaClient } from "@leadbase/db";
import {
  can,
  permissionKeySchema,
  type PermissionKey,
  type PermissionMap,
  type Scope,
} from "@leadbase/shared";
import type { RequestHandler } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { AppError } from "../../lib/errors.js";
import { handler } from "../../http/handler.js";
import type { Auth } from "./auth.js";
import { isFresh, isSessionPastMaxAge } from "./policy.js";
import type { AuthContext } from "./types.js";
import { activeGuestLines, guestPermissions, guestRouteAllowed } from "../access/guest.js";

export function toPermissionMap(rows: { permission: string; scope: Scope }[]): PermissionMap {
  const map: PermissionMap = {};
  for (const row of rows) {
    const key = permissionKeySchema.safeParse(row.permission);
    if (key.success) map[key.data] = row.scope;
  }
  return map;
}

/**
 * Verifies the session on every request, so deactivation and role changes apply at once.
 * Enforces the 7-day maximum session age; Better Auth handles the 12-hour idle expiry.
 */
export function createRequireAuth({
  auth,
  prisma,
}: {
  auth: Auth;
  prisma: PrismaClient;
}): RequestHandler {
  return handler(async (req, res, next) => {
    const result = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
      returnHeaders: true,
    });
    // Rolling idle expiry: forward the refreshed session cookie.
    const setCookies = result.headers.getSetCookie();
    if (setCookies.length) res.append("set-cookie", setCookies);

    const data = result.response;
    if (!data) throw new AppError("unauthenticated", "Sign in to continue.");

    if (isSessionPastMaxAge(data.session.createdAt)) {
      await prisma.session.deleteMany({ where: { id: data.session.id } });
      throw new AppError("unauthenticated", "Your session has ended. Sign in again.");
    }

    const user = await prisma.user.findUnique({
      where: { id: data.user.id },
      include: {
        roleRef: { include: { permissions: true } },
        team: { select: { active: true } },
        managedTeams: { select: { teamId: true } },
      },
    });
    if (!user || user.status !== "active") {
      await prisma.session.deleteMany({ where: { userId: data.user.id } });
      throw new AppError("unauthenticated", "This account has been deactivated.");
    }

    const isGuest = user.entraGuestOid !== null;
    let businessLineIds = user.businessLineIds;
    if (isGuest) {
      businessLineIds = await activeGuestLines(prisma, businessLineIds);
      if (user.roleRef.name === "Admin" || !user.team?.active || !businessLineIds.length) {
        await prisma.session.deleteMany({ where: { userId: user.id } });
        throw new AppError(
          "unauthenticated",
          "Guest access is unavailable. Ask your administrator.",
        );
      }
      if (!guestRouteAllowed(req.method, req.originalUrl))
        throw new AppError("forbidden", "This feature is unavailable for guest accounts.");
    }
    const permissions = toPermissionMap(user.roleRef.permissions);
    req.auth = {
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        image: user.image,
        roleId: user.roleId,
        roleName: user.roleRef.name,
        teamId: user.teamId,
        managedTeamIds: user.managedTeams.map((m) => m.teamId),
        isBreakGlass: user.isBreakGlass,
        isGuest,
        onDuty: user.onDuty,
        businessLineIds,
      },
      session: {
        id: data.session.id,
        createdAt: data.session.createdAt,
        updatedAt: data.session.updatedAt,
        expiresAt: data.session.expiresAt,
      },
      permissions: isGuest ? guestPermissions(permissions) : permissions,
    };
    next();
  });
}

export function requirePermission(key: PermissionKey, min: Scope = "own"): RequestHandler {
  return (req, _res, next) => {
    if (!req.auth) {
      next(new AppError("unauthenticated", "Sign in to continue."));
      return;
    }
    if (!can(req.auth.permissions, key, min)) {
      next(new AppError("forbidden", "You do not have permission to do this."));
      return;
    }
    next();
  };
}

/** Role changes and sensitive settings need a recent sign-in (MASTER-PLAN §8.1). */
export function assertFresh(auth: AuthContext): void {
  if (!isFresh(auth.session.createdAt)) {
    throw new AppError("reauth_required", "For security, sign in again to make this change.");
  }
}

export const requireFreshSession: RequestHandler = (req, _res, next) => {
  if (!req.auth) {
    next(new AppError("unauthenticated", "Sign in to continue."));
    return;
  }
  try {
    assertFresh(req.auth);
    next();
  } catch (err) {
    next(err);
  }
};
