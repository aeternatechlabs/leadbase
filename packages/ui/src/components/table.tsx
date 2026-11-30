import type { ComponentProps } from "react";
import { cn } from "../lib/cn";

export function Table({ className, ...props }: ComponentProps<"table">) {
  return (
    // relative: sr-only header text is absolutely positioned; without a positioned box here it is
    // placed against the page and widens it, instead of scrolling inside the table.
    <div className="relative w-full overflow-x-auto rounded-card border border-border bg-surface">
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm tabular-nums", className)}
        {...props}
      />
    </div>
  );
}

export function TableHeader({ className, ...props }: ComponentProps<"thead">) {
  return <thead className={cn("border-b border-border bg-subtle/60", className)} {...props} />;
}

export function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />;
}

export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return (
    <tr
      className={cn("border-b border-border transition-colors hover:bg-subtle/60", className)}
      {...props}
    />
  );
}

export function TableHead({ className, ...props }: ComponentProps<"th">) {
  return (
    <th
      scope="col"
      className={cn(
        "h-10 whitespace-nowrap px-4 text-left align-middle text-xs font-medium uppercase tracking-wide text-text-muted",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Cells stay on one line, so names, phone numbers and dates never break into pieces; a wide table
 * scrolls sideways inside its frame. Cells holding prose opt back in with whitespace-normal.
 */
export function TableCell({ className, ...props }: ComponentProps<"td">) {
  return (
    <td
      className={cn("h-12 whitespace-nowrap px-4 py-2 align-middle text-text", className)}
      {...props}
    />
  );
}

export function TableCaption({ className, ...props }: ComponentProps<"caption">) {
  return <caption className={cn("sr-only", className)} {...props} />;
}
