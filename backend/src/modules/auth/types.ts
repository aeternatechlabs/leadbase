import type { PermissionMap } from "@leadbase/shared";

export type AuthUser = {
  id: string;
  name: string;
  email: string;
  image: string | null;
  roleId: string;
  roleName: string;
  teamId: string | null;
  isBreakGlass: boolean;
  /** Round-robin assignment reads it (MASTER-PLAN §10). */
  onDuty: boolean;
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
