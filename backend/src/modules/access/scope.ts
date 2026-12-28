import type { Prisma } from "@leadbase/db";
import type { PermissionKey, Scope } from "@leadbase/shared";
import { AppError } from "../../lib/errors.js";
import type { AuthContext } from "../auth/types.js";

// Own / team / all scope on records (MASTER-PLAN §8.2). A record belongs to its owner; "team"
// means the owner is in the viewer's team. Scope is applied in the query, so a list never
// returns a row the user may not see, and a single-record read of such a row is a 404.

export type Owned = { ownerId: string | null; owner?: { teamId: string | null } | null };

/** The scope granted for a key, or null if the user lacks it. */
export function scopeFor(auth: AuthContext, key: PermissionKey): Scope | null {
  return auth.permissions[key] ?? null;
}

/** The teams the "team" scope covers: the user's own team and the teams they manage (§3.2). */
export function scopeTeamIds(auth: Pick<AuthContext, "user">): string[] {
  if (auth.user.isGuest) return auth.user.teamId ? [auth.user.teamId] : [];
  return [
    ...new Set([
      ...(auth.user.teamId ? [auth.user.teamId] : []),
      ...(auth.user.managedTeamIds ?? []),
    ]),
  ];
}

/** Prisma filter on `ownerId` for the given scope. Unowned records are visible only with "all". */
export function ownerWhere(auth: AuthContext, scope: Scope): Prisma.LeadWhereInput {
  if (auth.user.isGuest) {
    return {
      businessLineId: { in: auth.user.businessLineIds ?? [] },
      ...(scope === "own"
        ? { ownerId: auth.user.id }
        : { owner: { teamId: auth.user.teamId ?? "" } }),
    };
  }
  if (scope === "all") return {};
  const teams = scopeTeamIds(auth);
  if (scope === "team" && teams.length) {
    return { OR: [{ ownerId: auth.user.id }, { owner: { teamId: { in: teams } } }] };
  }
  return { ownerId: auth.user.id };
}

/** Same filter for contacts. */
export function contactOwnerWhere(auth: AuthContext, scope: Scope): Prisma.ContactWhereInput {
  if (auth.user.isGuest) {
    const leadScope = scopeFor(auth, "leads.read");
    return {
      ...(scope === "own"
        ? { ownerId: auth.user.id }
        : { owner: { teamId: auth.user.teamId ?? "" } }),
      leads: leadScope ? { some: ownerWhere(auth, leadScope) } : { some: { id: { in: [] } } },
    };
  }
  if (scope === "all") return {};
  const teams = scopeTeamIds(auth);
  if (scope === "team" && teams.length) {
    return { OR: [{ ownerId: auth.user.id }, { owner: { teamId: { in: teams } } }] };
  }
  return { ownerId: auth.user.id };
}

/** True when the scope covers this record. Used for writes, where the row is already loaded. */
export function inScope(auth: AuthContext, scope: Scope, record: Owned): boolean {
  if (scope === "all") return true;
  if (record.ownerId === auth.user.id) return true;
  if (scope === "team") {
    const team = record.owner?.teamId;
    return Boolean(team && scopeTeamIds(auth).includes(team));
  }
  return false;
}

/** Throws forbidden unless the user holds `key` with a scope that covers the record. */
export function assertInScope(auth: AuthContext, key: PermissionKey, record: Owned): void {
  const scope = scopeFor(auth, key);
  if (!scope || !inScope(auth, scope, record)) {
    throw new AppError("forbidden", "You do not have permission to do this.");
  }
}

/** Throws forbidden unless the user holds `key` at all; returns the scope. */
export function requireScope(auth: AuthContext, key: PermissionKey): Scope {
  const scope = scopeFor(auth, key);
  if (!scope) throw new AppError("forbidden", "You do not have permission to do this.");
  return scope;
}
