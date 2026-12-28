"use client";

import { useEffect, useSyncExternalStore } from "react";

const preference = "leadbase.character-shortcuts";
let sessionChoice: boolean | undefined;

function enabled() {
  if (sessionChoice !== undefined) return sessionChoice;
  try {
    return localStorage.getItem(preference) !== "off";
  } catch {
    return true;
  }
}

function subscribe(notify: () => void) {
  window.addEventListener(preference, notify);
  window.addEventListener("storage", notify);
  return () => {
    window.removeEventListener(preference, notify);
    window.removeEventListener("storage", notify);
  };
}

export function useCharacterShortcuts() {
  return useSyncExternalStore(subscribe, enabled, () => true);
}

export function setCharacterShortcuts(on: boolean) {
  try {
    localStorage.setItem(preference, on ? "on" : "off");
    sessionChoice = undefined;
  } catch {
    // Storage can be blocked. The preference still applies for this session.
    sessionChoice = on;
  }
  window.dispatchEvent(new Event(preference));
}

export function allowsCharacterShortcut(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)
    return false;
  const target = e.target as HTMLElement | null;
  return (
    !target?.isContentEditable &&
    !target?.closest(
      'input, textarea, select, [role="textbox"], [role="dialog"], [role="alertdialog"], [role="menu"], [role="combobox"], [role="listbox"]',
    ) &&
    enabled()
  );
}

/**
 * j / k move focus through a list's rows (MASTER-PLAN §9). Rows mark their main link with
 * data-row-link; the keys are ignored while typing in a field.
 */
export function useListKeys() {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.key !== "j" && e.key !== "k") || !allowsCharacterShortcut(e)) return;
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
