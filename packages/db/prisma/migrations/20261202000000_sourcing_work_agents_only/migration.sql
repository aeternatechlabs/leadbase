-- Owner decision, 2 Dec 2026: only lead-generation agents receive and work prospects. Admins and
-- managers supervise (searches, assignment, the dashboard). The Admin role always holds every
-- permission, so the code leaves admins out of distribution; managers lose the permission here.
DELETE FROM "role_permissions"
WHERE "permission" = 'sourcing.work'
  AND "roleId" IN (SELECT "id" FROM "roles" WHERE "name" = 'Manager' AND "system" = true);
