"use client";

import { Button, EmptyState, Skeleton } from "@leadbase/ui";
import { CircleAlert } from "lucide-react";
import { ApiError } from "@/lib/api";

/** Loading rows for a table or list. */
export function ListSkeleton({ rows = 4, label }: { rows?: number; label: string }) {
  return (
    <div
      className="space-y-2 rounded-card border border-border bg-surface p-4"
      aria-busy="true"
      aria-label={label}
    >
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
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
