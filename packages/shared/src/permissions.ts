import { z } from "zod";

/** Permission keys (MASTER-PLAN §8.2). Scoped keys carry own/team/all; the rest are on/off. */
export const scopedPermissions = [
  "leads.read",
  "leads.write",
  "leads.assign",
  "contacts.read",
  "contacts.write",
  "contacts.assign",
  "inbox.read",
  "inbox.reply",
  "calls.read",
  "recordings.listen",
  "reports.read",
  /** Searches, assignment, pausing and agents' settings; a team lead holds it for their team. */
  "sourcing.manage",
] as const;

export const flagPermissions = [
  "dialer.use",
  "recordings.download",
  "recordings.control",
  "recordings.delete",
  "campaigns.manage",
  "ai_calls.manage",
  "sourcing.work",
  "sourcing.settings",
  "knowledge.edit",
  "knowledge.approve",
  "templates.manage",
  "data.export",
  "users.manage",
  "roles.manage",
  "integrations.manage",
  "budgets.manage",
  "recording_policy.manage",
  "audit.read",
  "compliance.manage",
  /** Peer recognition view on Team Performance → Leaderboard. Off for every role except Admin by default. */
  "recognition.view",
] as const;

export const permissionKeys = [...scopedPermissions, ...flagPermissions] as const;
export type PermissionKey = (typeof permissionKeys)[number];
export type ScopedPermission = (typeof scopedPermissions)[number];

export const scopes = ["own", "team", "all"] as const;
export type Scope = (typeof scopes)[number];

export const permissionKeySchema = z.enum(permissionKeys);
export const scopeSchema = z.enum(scopes);

/** A user's effective permissions: key → widest scope granted. Flags use "all". */
export type PermissionMap = Partial<Record<PermissionKey, Scope>>;

const scopeRank: Record<Scope, number> = { own: 1, team: 2, all: 3 };

export function isScoped(key: PermissionKey): key is ScopedPermission {
  return (scopedPermissions as readonly string[]).includes(key);
}

/** True when the map grants `key` with at least `min` scope. */
export function can(perms: PermissionMap, key: PermissionKey, min: Scope = "own"): boolean {
  const granted = perms[key];
  return granted !== undefined && scopeRank[granted] >= scopeRank[min];
}

/**
 * Who works prospects (owner decision, 2 Dec 2026): people whose role holds sourcing.work, except
 * Admin. The Admin role always holds every permission, so its name is the only way to leave it
 * out. Admins and managers supervise lead sourcing; they don't receive prospects to call.
 */
export function worksProspects(perms: PermissionMap, roleName: string): boolean {
  return roleName !== "Admin" && can(perms, "sourcing.work");
}

/** Admin-only permissions; these can never be granted to another role (§8.2). */
export const adminOnlyPermissions: readonly PermissionKey[] = [
  "users.manage",
  "roles.manage",
  "integrations.manage",
  "budgets.manage",
  "recording_policy.manage",
  "audit.read",
  "compliance.manage",
];

export const systemRoleNames = [
  "Admin",
  "Manager",
  "Lead gen agent",
  "Lead gen team lead",
  "Support agent",
  "Viewer",
] as const;
export type SystemRoleName = (typeof systemRoleNames)[number];

const all = (keys: readonly PermissionKey[]): PermissionMap =>
  Object.fromEntries(keys.map((k) => [k, "all"]));

/** Default role matrix from MASTER-PLAN §8.2. */
export const defaultRolePermissions: Record<SystemRoleName, PermissionMap> = {
  Admin: all(permissionKeys),
  Manager: {
    ...all([
      "leads.read",
      "leads.write",
      "leads.assign",
      "contacts.read",
      "contacts.write",
      "contacts.assign",
      "inbox.read",
      "inbox.reply",
      "calls.read",
      "recordings.listen",
      "dialer.use",
      "recordings.download",
      "recordings.control",
      "campaigns.manage",
      "ai_calls.manage",
      // Managers supervise lead sourcing; only agents receive prospects (owner decision, 2 Dec 2026).
      "sourcing.manage",
      "knowledge.edit",
      "knowledge.approve",
      "templates.manage",
      "data.export",
    ]),
    "reports.read": "team",
  },
  "Lead gen agent": {
    "leads.read": "own",
    "leads.write": "own",
    "contacts.read": "own",
    "contacts.write": "own",
    "inbox.read": "own",
    "inbox.reply": "own",
    "calls.read": "own",
    "recordings.listen": "own",
    "reports.read": "own",
    "dialer.use": "all",
    "recordings.control": "all",
    "sourcing.work": "all",
  },
  /**
   * A player-coach (owner decision, 2 Dec 2026): works prospects at a lower daily limit and runs
   * lead sourcing for their own team. Inviting people, budgets and compliance stay with admins.
   */
  "Lead gen team lead": {
    "leads.read": "team",
    "leads.write": "own",
    "contacts.read": "team",
    "contacts.write": "own",
    "inbox.read": "own",
    "inbox.reply": "own",
    "calls.read": "team",
    "recordings.listen": "team",
    "reports.read": "team",
    "dialer.use": "all",
    "recordings.control": "all",
    "sourcing.work": "all",
    "sourcing.manage": "team",
  },
  "Support agent": {
    "leads.read": "own",
    "leads.write": "own",
    "contacts.read": "own",
    "contacts.write": "own",
    "inbox.read": "all",
    "inbox.reply": "all",
    "reports.read": "own",
  },
  Viewer: {
    "leads.read": "all",
    "contacts.read": "all",
    "reports.read": "all",
  },
};
