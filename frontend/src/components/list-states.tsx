"use client";

import { Button, EmptyState, Skeleton } from "@leadbase/ui";
import { CircleAlert } from "lucide-react";
import { ApiError } from "@/lib/api";

/**
 * Loading rows for a table or list. The region is marked busy, its skeleton bars are hidden
 * from assistive tech, and one status message outside the busy region says what is loading.
 */
export function ListSkeleton({ rows = 4, label }: { rows?: number; label: string }) {
  return (
    <>
      <span role="status" className="sr-only">
        {label}
      </span>
      <div aria-busy="true" className="space-y-2 rounded-card border border-border bg-surface p-4">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} aria-hidden="true">
            <Skeleton className="h-10 w-full" />
          </div>
        ))}
      </div>
    </>
  );
}

export function ListError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <EmptyState
      icon={CircleAlert}
      tone="danger"
      title="This list didn't load"
      description={
        error instanceof ApiError ? error.message : "Something went wrong. Please try again."
      }
      action={
        <Button variant="secondary" onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}
