"use client";

import { can, type PermissionKey, type Scope } from "@leadbase/shared";
import { Button, EmptyState } from "@leadbase/ui";
import { Lock } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { useMe } from "@/lib/auth";

/** Renders children only for users with the permission; the API enforces it too. */
export function RequirePermission({
  permission,
  anyOf,
  scope,
  children,
}: {
  permission?: PermissionKey;
  scope?: Scope;
  /** Allowed with any one of these, instead of `permission`. */
  anyOf?: PermissionKey[];
  children: ReactNode;
}) {
  const me = useMe();
  if (!me.data) return null;
  const perms = me.data.permissions;
  const allowed = anyOf
    ? anyOf.some((p) => can(perms, p))
    : permission
      ? can(perms, permission, scope)
      : true;
  if (!allowed) {
    return (
      <EmptyState
        icon={Lock}
        title="You don't have access to this page"
        description="Your role doesn't include this. Ask an admin if you need it."
        action={
          <Button asChild variant="secondary">
            <Link href="/home/">Go to Home</Link>
          </Button>
        }
      />
    );
  }
  return <>{children}</>;
}
