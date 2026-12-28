import type { Prisma } from "@leadbase/db";
import type { PermissionMap } from "@leadbase/shared";
import { AppError } from "../../lib/errors.js";

export type GuestAssignment = {
  roleId: string;
  teamId: string | null;
  businessLineIds: string[];
};

export async function activeGuestLines(db: Prisma.TransactionClient, ids: string[]) {
  const lines = await db.businessLine.findMany({
    where: { id: { in: ids }, active: true },
    select: { id: true },
  });
  return lines.map((line) => line.id);
}

export async function validateGuestAccess(db: Prisma.TransactionClient, guest: GuestAssignment) {
  const { roleId, teamId, businessLineIds } = guest;
  const role = await db.role.findUnique({ where: { id: roleId }, select: { name: true } });
  const team = teamId
    ? await db.team.findUnique({ where: { id: teamId }, select: { active: true } })
    : null;
  const count = await db.businessLine.count({
    where: { id: { in: businessLineIds }, active: true },
  });
  const details: Record<string, string[]> = {};
  if (!role || role.name === "Admin") details.roleId = ["Choose a non-admin role for the guest."];
  if (!team?.active) details.teamId = ["Choose an active team for the guest."];
  if (!count || count !== businessLineIds.length)
    details.businessLineIds = ["Choose one or more active business lines."];
  if (Object.keys(details).length)
    throw new AppError("validation_failed", "Choose valid access settings for the guest.", details);
}

const guestScopedPermissions = ["leads.read", "leads.write", "contacts.read"] as const;

export function guestPermissions(permissions: PermissionMap): PermissionMap {
  const result: PermissionMap = {};
  for (const key of guestScopedPermissions) {
    const scope = permissions[key];
    if (scope) result[key] = scope === "all" ? "team" : scope;
  }
  return result;
}

// Guest requests are admitted only to routes that implement the guest data scope.
export function guestRouteAllowed(method: string, url: string): boolean {
  const path = url.split("?", 1)[0]?.replace(/\/$/, "");
  if (!path) return false;
  if (method === "GET") {
    if (
      [
        "/api/me",
        "/api/home",
        "/api/leads",
        "/api/leads/counts",
        "/api/contacts",
        "/api/business-lines",
        "/api/tasks",
        "/api/tags",
        "/api/directory/agents",
      ].includes(path)
    )
      return true;
    return /^\/api\/(leads|contacts)\/[a-z0-9_-]+$/.test(path) && !path.endsWith("/export");
  }
  return (
    (method === "PATCH" && /^\/api\/(leads|tasks)\/[a-z0-9_-]+$/.test(path)) ||
    (method === "POST" && ["/api/leads", "/api/tasks"].includes(path)) ||
    (method === "PUT" && path === "/api/me/duty")
  );
}
