"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo } from "react";

/** Keys that open something once rather than filter the list, so they are never remembered. */
const TRANSIENT = ["new", "filters"];

const storageKey = (pathname: string) => `leadbase:list:${pathname}`;

function isDrillDown(query: string): boolean {
  const params = new URLSearchParams(query);
  return ["act", "pending", "next", "attention", "handoff", "inventory", "metric"].some((key) =>
    params.has(key),
  );
}

/** The part of a query worth remembering: filters, sort, view and page, without one-off keys. */
function rememberable(query: string): string {
  const p = new URLSearchParams(query);
  for (const k of TRANSIENT) p.delete(k);
  return p.toString();
}

function readRemembered(pathname: string): string {
  if (typeof window === "undefined") return "";
  try {
    const query = window.sessionStorage.getItem(storageKey(pathname)) ?? "";
    return isDrillDown(query) ? "" : query;
  } catch {
    return "";
  }
}

function writeRemembered(pathname: string, query: string) {
  try {
    if (query) window.sessionStorage.setItem(storageKey(pathname), query);
    else window.sessionStorage.removeItem(storageKey(pathname));
  } catch {
    // Storage can be blocked (private mode, policy); the URL still holds the state.
  }
}

/** Forgets every remembered list query, on sign-out, so the next user in this tab starts clean. */
export function forgetListState() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      const k = window.sessionStorage.key(i);
      if (k?.startsWith("leadbase:list:")) keys.push(k);
    }
    for (const k of keys) window.sessionStorage.removeItem(k);
  } catch {
    // Nothing was stored if storage is blocked.
  }
}

/**
 * List state lives in the URL (MASTER-PLAN §12), so a filtered view survives a reload and can be
 * shared as a link. Saved views store the same query string.
 *
 * Each list's last query is also remembered for this browser tab (sessionStorage), so a list
 * opened with a bare URL (the sidebar, a detail page's back link) comes back as the user left it.
 * A URL with its own filters always wins, clearing the filters forgets them, and closing the tab
 * forgets everything, so a new day starts from the default list (owner decision, 11 Dec 2026).
 */
export function useUrlState() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const actual = params.toString();

  // A bare URL with a remembered query shows that query from the first render, so the list never
  // fetches or flashes the unfiltered rows, and the URL is then updated to match.
  const remembered = actual ? "" : readRemembered(pathname);
  const query = actual || remembered;

  useEffect(() => {
    if (remembered) router.replace(`${pathname}?${remembered}`, { scroll: false });
  }, [remembered, pathname, router]);

  // A link that arrives with filters (Home, Team performance, a shared URL) becomes the one to
  // remember. A URL with only one-off keys (?new=1) leaves the remembered filters alone.
  useEffect(() => {
    const keep = rememberable(actual);
    if (keep && !isDrillDown(keep)) writeRemembered(pathname, keep);
  }, [pathname, actual]);

  const go = useCallback(
    (qs: string) => {
      // Written before navigating, so clearing every filter is remembered as cleared.
      if (!isDrillDown(qs)) writeRemembered(pathname, rememberable(qs));
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router],
  );

  const current = useMemo(() => new URLSearchParams(query), [query]);

  const set = useCallback(
    (
      changes: Record<string, string | string[] | null | undefined>,
      opts: { keepPage?: boolean } = {},
    ) => {
      const next = new URLSearchParams(current.toString());
      for (const [key, value] of Object.entries(changes)) {
        const v = Array.isArray(value) ? value.join(",") : value;
        if (v === null || v === undefined || v === "") next.delete(key);
        else next.set(key, v);
      }
      // Changing a filter goes back to the first page.
      if (!opts.keepPage && !("page" in changes)) next.delete("page");
      go(next.toString());
    },
    [current, go],
  );

  return useMemo(
    () => ({
      query,
      isBare: !actual,
      get: (key: string) => current.get(key) ?? "",
      list: (key: string) => (current.get(key) ?? "").split(",").filter(Boolean),
      set,
      replaceAll: go,
    }),
    [current, query, actual, set, go],
  );
}

/** The record id from ?id=, used by detail pages (static export has no dynamic routes). */
export function useIdParam(): string {
  return useSearchParams().get("id") ?? "";
}
