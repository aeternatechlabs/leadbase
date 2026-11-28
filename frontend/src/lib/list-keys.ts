"use client";

import { useEffect } from "react";

/**
 * j / k move focus through a list's rows (MASTER-PLAN §9). Rows mark their main link with
 * data-row-link; the keys are ignored while typing in a field.
 */
export function useListKeys() {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.key !== "j" && e.key !== "k") || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
      const links = Array.from(document.querySelectorAll<HTMLElement>("[data-row-link]"));
      if (!links.length) return;
      e.preventDefault();
      const at = links.findIndex((l) => l === document.activeElement);
      const next = e.key === "j" ? Math.min(at + 1, links.length - 1) : Math.max(at - 1, 0);
      links[at === -1 ? 0 : next]?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
