"use client";

import { useSyncExternalStore } from "react";

/**
 * Whether a CSS media query matches, read on the client after mount. The server and first
 * client render use `serverValue`, so a layout choice never causes a hydration mismatch.
 */
export function useMediaQuery(query: string, serverValue = true): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => serverValue,
  );
}
