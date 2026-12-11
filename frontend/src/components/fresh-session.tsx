"use client";

import { Button } from "@leadbase/ui";
import type { ReactNode } from "react";
import { InlineAlert } from "@/components/inline-alert";
import { startMicrosoftSignIn, useFreshSession } from "@/lib/auth";

/** Shown above settings that need a recent sign-in (12 hours) once the session is older. */
export function FreshSessionNotice({ className = "mb-4 max-w-3xl" }: { className?: string }) {
  const fresh = useFreshSession();
  if (fresh) return null;
  return (
    <InlineAlert tone="info" className={className}>
      <div className="flex flex-wrap items-center gap-3">
        <span>Sign in again to change these settings.</span>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => void startMicrosoftSignIn({ returnTo: window.location.pathname })}
        >
          Sign in again
        </Button>
      </div>
    </InlineAlert>
  );
}

/** Makes the controls inside read-only while the session is too old for a sensitive save. */
export function FreshSessionFields({ children }: { children: ReactNode }) {
  const fresh = useFreshSession();
  return (
    <fieldset disabled={!fresh} className="contents">
      {children}
    </fieldset>
  );
}
