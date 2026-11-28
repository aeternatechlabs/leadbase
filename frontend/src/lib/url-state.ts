"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useMemo } from "react";

/**
 * List state lives in the URL (MASTER-PLAN §12), so a filtered view survives a reload and can be
 * shared as a link. Saved views store the same query string.
 */
export function useUrlState() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const query = params.toString();

  const set = useCallback(
    (
      changes: Record<string, string | string[] | null | undefined>,
      opts: { keepPage?: boolean } = {},
    ) => {
      const next = new URLSearchParams(params.toString());
      for (const [key, value] of Object.entries(changes)) {
        const v = Array.isArray(value) ? value.join(",") : value;
        if (v === null || v === undefined || v === "") next.delete(key);
        else next.set(key, v);
      }
      // Changing a filter goes back to the first page.
      if (!opts.keepPage && !("page" in changes)) next.delete("page");
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [params, pathname, router],
  );

  const replaceAll = useCallback(
    (qs: string) => {
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  return useMemo(
    () => ({
      query,
      get: (key: string) => params.get(key) ?? "",
      list: (key: string) => (params.get(key) ?? "").split(",").filter(Boolean),
      set,
      replaceAll,
    }),
    [params, query, set, replaceAll],
  );
}

/** The record id from ?id=, used by detail pages (static export has no dynamic routes). */
export function useIdParam(): string {
  return useSearchParams().get("id") ?? "";
}
