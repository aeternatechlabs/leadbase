"use client";

import { Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

/**
 * Global search (MASTER-PLAN §9): "/" focuses it from anywhere outside a text field. Submitting
 * opens Leads filtered by the text; the leads list searches names, emails, companies, phone
 * digits and enquiry messages.
 */
export function GlobalSearch() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState("");

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true]")) return;
      e.preventDefault();
      input.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const q = value.trim();
    router.push(q ? `/leads/?q=${encodeURIComponent(q)}` : "/leads/");
  }

  return (
    <>
      {/* Phones have no room for the box; the icon opens Leads, whose search covers the same fields. */}
      <Link
        href="/leads/"
        aria-label="Search leads and contacts"
        className="flex size-9 shrink-0 items-center justify-center rounded-input text-text hover:bg-subtle sm:hidden"
      >
        <Search aria-hidden className="size-4" />
      </Link>
      <form role="search" onSubmit={onSubmit} className="hidden w-full max-w-md sm:block">
        <label htmlFor="global-search" className="sr-only">
          Search leads and contacts
        </label>
        <div className="flex h-9 items-center gap-2 rounded-input border border-border-control bg-surface px-3 focus-within:ring-2 focus-within:ring-primary">
          <Search aria-hidden className="size-4 text-text-muted" />
          <input
            ref={input}
            id="global-search"
            type="search"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="Search name, phone, email or company"
            className="h-full w-full bg-transparent text-sm text-text placeholder:text-text-muted focus:outline-none"
            autoComplete="off"
          />
          <kbd className="hidden rounded border border-border px-1.5 font-mono text-xs text-text-muted md:inline">
            /
          </kbd>
        </div>
      </form>
    </>
  );
}
