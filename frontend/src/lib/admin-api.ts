"use client";

import type { PermissionKey, PermissionMap, Scope } from "@leadbase/shared";
import { toast } from "@leadbase/ui";
import { useMutation, useQuery, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { ApiError, api } from "./api";
import { startMicrosoftSignIn } from "./auth";

export type Role = {
  id: string;
  name: string;
  description: string | null;
  system: boolean;
  locked: boolean;
  userCount: number;
  permissions: PermissionMap;
};
/** A team with its managers and member defaults (OUTREACH-BLUEPRINT §3.2). */
export type Team = {
  id: string;
  name: string;
  memberCount: number;
  active: boolean;
  officeLocation: string | null;
  managers: { id: string; name: string }[];
  dailyAllowance: number;
  holdingCapacity: number;
  shiftStart: string;
  shiftEnd: string;
  workingDays: number[];
};
export type TeamFields = Omit<Team, "id" | "memberCount" | "managers"> & { managerIds: string[] };
export type User = {
  id: string;
  name: string;
  email: string;
  status: "active" | "deactivated";
  onDuty: boolean;
  mobileE164: string | null;
  isBreakGlass: boolean;
  isGuest: boolean;
  businessLineIds: string[];
  lastSignInAt: string | null;
  role: { id: string; name: string };
  team: { id: string; name: string } | null;
};
export type Invite = {
  id: string;
  email: string;
  role: { id: string; name: string };
  status: "pending" | "accepted" | "revoked" | "expired";
  invitedBy: { id: string; name: string };
  expiresAt: string;
  createdAt: string;
};
export type InviteInput = {
  email: string;
  roleId: string;
  teamId?: string | null;
  businessLineIds?: string[];
  external?: boolean;
};
export type AuditEntry = {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  actor: { id: string; name: string; email: string } | null;
  before: unknown;
  after: unknown;
  ip: string | null;
  createdAt: string;
};

export const keys = {
  users: ["users"] as const,
  invites: ["invites"] as const,
  roles: ["roles"] as const,
  teams: ["teams"] as const,
  audit: (filter: string) => ["audit", filter] as const,
};

export const useUsers = () =>
  useQuery({ queryKey: keys.users, queryFn: () => api<{ users: User[] }>("/api/users") });
export const useInvites = () =>
  useQuery({ queryKey: keys.invites, queryFn: () => api<{ invites: Invite[] }>("/api/invites") });
export const useRoles = () =>
  useQuery({ queryKey: keys.roles, queryFn: () => api<{ roles: Role[] }>("/api/roles") });
export const useTeams = (enabled = true) =>
  useQuery({
    queryKey: keys.teams,
    queryFn: () => api<{ teams: Team[] }>("/api/teams"),
    enabled,
  });

/** Shows an API error as a toast. A stale session for a sensitive change offers to sign in again. */
export function toastError(err: unknown) {
  if (err instanceof ApiError && err.code === "reauth_required") {
    toast.error(err.message, {
      action: {
        label: "Sign in again",
        onClick: () => void startMicrosoftSignIn({ returnTo: window.location.pathname }),
      },
    });
    return;
  }
  toast.error(err instanceof Error ? err.message : "Something went wrong. Please try again.");
}

/** A write that refreshes the given lists and reports errors. Field errors are left to the form. */
export function useApiMutation<TInput, TOutput>(
  fn: (input: TInput) => Promise<TOutput>,
  opts: { invalidate: QueryKey[]; success?: string; fieldErrors?: boolean },
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      await Promise.all(opts.invalidate.map((queryKey) => qc.invalidateQueries({ queryKey })));
      if (opts.success) toast.success(opts.success);
    },
    onError: (err) => {
      if (opts.fieldErrors && err instanceof ApiError && err.code === "validation_failed") return;
      toastError(err);
    },
  });
}

export const adminApi = {
  invite: (body: InviteInput) => api<{ invite: Invite }>("/api/invites", { method: "POST", body }),
  createInviteLink: (body: InviteInput) =>
    api<{ invite: Invite; activationUrl: string }>("/api/invites/link", { method: "POST", body }),
  revokeInvite: (id: string) => api(`/api/invites/${id}/revoke`, { method: "POST" }),
  updateUser: ({
    id,
    ...body
  }: {
    id: string;
    roleId?: string;
    teamId?: string | null;
    onDuty?: boolean;
    businessLineIds?: string[];
    /** Who takes the follow-ups when the new role does not work prospects */
    handOverTo?: string | null;
  }) => api<{ user: User }>(`/api/users/${id}`, { method: "PATCH", body }),
  /** Follow-ups go to `handOverTo`, else the person's team lead, else the pool (4 Dec 2026). */
  deactivate: ({ id, handOverTo }: { id: string; handOverTo: string | null }) =>
    api(`/api/users/${id}/deactivate`, { method: "POST", body: { handOverTo } }),
  reactivate: (id: string) => api(`/api/users/${id}/reactivate`, { method: "POST" }),
  createRole: (body: { name: string; description?: string | null; copyFromRoleId?: string }) =>
    api<{ role: Role }>("/api/roles", { method: "POST", body }),
  deleteRole: (id: string) => api(`/api/roles/${id}`, { method: "DELETE" }),
  setPermissions: ({ id, permissions }: { id: string; permissions: PermissionMap }) =>
    api<{ role: Role }>(`/api/roles/${id}/permissions`, {
      method: "PUT",
      body: {
        permissions: (Object.entries(permissions) as [PermissionKey, Scope][]).map(
          ([key, scope]) => ({ key, scope }),
        ),
      },
    }),
  createTeam: (team: TeamFields) =>
    api<{ team: Team }>("/api/teams", { method: "POST", body: team }),
  updateTeam: ({ id, ...team }: TeamFields & { id: string }) =>
    api<{ team: Team }>(`/api/teams/${id}`, { method: "PATCH", body: team }),
  deleteTeam: (id: string) => api(`/api/teams/${id}`, { method: "DELETE" }),
};

export function formatDateTime(value: string | null): string {
  if (!value) return "Never";
  return new Intl.DateTimeFormat("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kolkata",
  }).format(new Date(value));
}
