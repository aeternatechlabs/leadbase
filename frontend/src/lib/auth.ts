"use client";

import type { PermissionMap } from "@leadbase/shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { ApiError, api, authApi } from "./api";

export type Me = {
  user: {
    id: string;
    name: string;
    email: string;
    image: string | null;
    teamId: string | null;
    isBreakGlass: boolean;
    onDuty: boolean;
    /** The business lines the person works; empty means the default line */
    businessLineIds?: string[];
    role: { id: string; name: string };
  };
  permissions: PermissionMap;
  session: { createdAt: string; expiresAt: string };
};

export const meQueryKey = ["me"] as const;

/** The signed-in user, or null when signed out. */
export function useMe() {
  return useQuery({
    queryKey: meQueryKey,
    queryFn: async (): Promise<Me | null> => {
      try {
        return await api<Me>("/api/me");
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return null;
        throw err;
      }
    },
    staleTime: 60_000,
    retry: false,
  });
}

function appUrl(path: string): string {
  return new URL(path, window.location.origin).toString();
}

/** Starts "Sign in with Microsoft": the API returns Microsoft's authorize URL and we go there. */
export async function startMicrosoftSignIn(opts: { returnTo?: string; loginHint?: string } = {}) {
  const { url } = await authApi<{ url: string }>("/sign-in/social", {
    provider: "microsoft",
    callbackURL: appUrl(opts.returnTo ?? "/home/"),
    errorCallbackURL: appUrl("/login/"),
    disableRedirect: true,
    ...(opts.loginHint ? { loginHint: opts.loginHint } : {}),
  });
  window.location.assign(url);
}

export async function breakGlassPassword(email: string, password: string) {
  return authApi<{ twoFactorRedirect?: boolean }>("/sign-in/email", { email, password });
}

export async function breakGlassCode(code: string, kind: "totp" | "backup") {
  return authApi(kind === "totp" ? "/two-factor/verify-totp" : "/two-factor/verify-backup-code", {
    code,
  });
}

export function useSignOut() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return async () => {
    await authApi("/sign-out").catch(() => undefined);
    queryClient.clear();
    router.replace("/login/");
  };
}

/** After a sign-in that completes inside the CRM (break-glass), reload the user and go Home. */
export function useSignedIn() {
  const queryClient = useQueryClient();
  const router = useRouter();
  return async () => {
    await queryClient.invalidateQueries({ queryKey: meQueryKey });
    router.replace("/home/");
  };
}
