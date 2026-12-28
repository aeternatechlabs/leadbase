import type { PermissionMap } from "@leadbase/shared";

export type AuthUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  roleId: string;
  roleName: string;
  teamId: string | null;
  /** Teams this user manages; the "team" scope covers these and their own (OUTREACH-BLUEPRINT §3.2) */
  managedTeamIds?: string[];
  isBreakGlass: boolean;
  isGuest?: boolean;
  /** Round-robin assignment reads it (MASTER-PLAN §10). */
  onDuty: boolean;
  /** The business lines the person works (§11.5), for the CRM's line tabs */
  businessLineIds?: string[];
};

export type AuthSession = {
  id: string;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
};

export type AuthContext = {
  user: AuthUser;
  session: AuthSession;
  permissions: PermissionMap;
};
