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

const guestScopedPermissions = [
  "leads.read",
  "leads.write",
  "contacts.read",
  "sourcing.work",
  "sourcing.manage",
  "dialer.use",
  "calls.read",
  "recordings.control",
] as const;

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
  const prospect =
    /^\/api\/sourcing\/prospects\/[a-z0-9_-]+(?:\/(call-check|call|manual-start|manual-call|convert))?$/.exec(
      path,
    );
  const call = /^\/api\/dialer\/calls\/[a-z0-9_-]+(?:\/(hangup|notes|outcome|recording))?$/.exec(
    path,
  );
  const search = /^\/api\/sourcing\/searches\/[a-z0-9_-]+(?:\/(archive|control))?$/.exec(path);
  const run =
    /^\/api\/sourcing\/runs\/[a-z0-9_-]+(?:\/(companies|release-companies|review-time|network|enrichment(?:\/preview)?|companies\/[a-z0-9_-]+\/evidence))?$/.exec(
      path,
    );
  const campaign =
    /^\/api\/unified\/campaigns\/[a-z0-9_-]+\/(pause|resume|stop|archive|activate|dispatch)$/.test(
      path,
    );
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
        "/api/sourcing/agents",
        "/api/sourcing/my-profile",
        "/api/sourcing/prospects",
        "/api/sourcing/manual-attempt",
        "/api/sourcing/searches",
        "/api/sourcing/runs",
        "/api/sourcing/teams",
        "/api/settings/sourcing",
        "/api/unified/campaigns",
        "/api/dialer/queue",
        "/api/dialer/check",
        "/api/dialer/prospect-queue",
        "/api/dialer/current",
        "/api/call-types",
        "/api/settings/recording",
        "/api/unified/clock",
        "/api/unified/day-plan",
      ].includes(path)
    )
      return true;
    return (
      (call !== null && !call[1]) ||
      (search !== null && search[1] !== "control") ||
      (run !== null && (!run[1] || run[1] === "companies")) ||
      (prospect !== null &&
        !path.endsWith("/export") &&
        (!prospect[1] || prospect[1] === "call-check")) ||
      /^\/api\/sourcing\/agents\/[a-z0-9_-]+\/assignment-capacity$/.test(path) ||
      (/^\/api\/(leads|contacts)\/[a-z0-9_-]+$/.test(path) && !path.endsWith("/export"))
    );
  }
  return (
    (method === "PATCH" &&
      (call?.[1] === "notes" || /^\/api\/(leads|tasks)\/[a-z0-9_-]+$/.test(path))) ||
    (method === "POST" &&
      ([
        "/api/leads",
        "/api/tasks",
        "/api/sourcing/prospects/assign",
        "/api/sourcing/get-more",
        "/api/sourcing/my-profile/change-request",
        "/api/sourcing/company-directory",
        "/api/sourcing/company-searches",
        "/api/sourcing/company-searches/preview",
        "/api/unified/campaigns",
        "/api/unified/campaigns/preview",
        "/api/dialer/calls",
      ].includes(path) ||
        campaign ||
        /^\/api\/unified\/campaigns\/segments\/[a-z0-9_-]+\/reset-hold$/.test(path) ||
        search?.[1] === "archive" ||
        search?.[1] === "control" ||
        (run !== null && !!run[1] && run[1] !== "companies") ||
        ["call", "manual-start", "manual-call", "convert"].includes(prospect?.[1] ?? "") ||
        ["hangup", "outcome", "recording"].includes(call?.[1] ?? ""))) ||
    (method === "PUT" &&
      (path === "/api/me/duty" ||
        /^\/api\/sourcing\/employees\/[a-z0-9_-]+\/profile$/.test(path))) ||
    (method === "DELETE" && /^\/api\/sourcing\/manual-attempt\/[a-z0-9_-]+$/.test(path))
  );
}
