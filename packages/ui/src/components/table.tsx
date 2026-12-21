import type { ComponentProps } from "react";
import { cn } from "../lib/cn";

/**
 * Pinned columns stay in view while a wide table scrolls sideways, so each row keeps its name.
 * They pin from 640 px up only: on a phone a pinned column would take most of the screen.
 * - "select": the checkbox column, 3 rem wide, at the left edge.
 * - "afterSelect": the name column right after it.
 * - "lead": the name column when there is no checkbox column.
 * Pinned cells get solid backgrounds (the header and hover tints mixed onto the surface colour,
 * so they look the same as the rest of the row) and a line where scrolled cells slide under.
 */
export type TablePin = "select" | "afterSelect" | "lead";
// Written out in full: Tailwind only generates classes it finds as complete strings.
const headerBg = "bg-subtle";
const cellBg =
  "bg-surface group-hover:bg-subtle group-data-[state=selected]:bg-primary-tint group-aria-selected:bg-primary-tint";
function pinClass(pin: TablePin | undefined, header: boolean) {
  if (!pin) return undefined;
  return cn(
    "sm:sticky sm:z-10",
    header ? headerBg : cellBg,
    pin === "afterSelect" ? "sm:left-[calc(3rem-1px)]" : "sm:-left-px",
    pin === "select"
      ? "w-12 min-w-12 max-w-12 px-0 first:pl-0 [&_[data-slot=checkbox]]:mx-auto"
      : "sm:shadow-[inset_-1px_0_0_var(--lb-border)]",
  );
}

export function Table({
  className,
  framed = true,
  ...props
}: ComponentProps<"table"> & {
  /** Draw the table's own border and rounded frame. Turn it off inside a TableCard. */
  framed?: boolean;
}) {
  return (
    // relative: sr-only header text is absolutely positioned; without a positioned box here it is
    // placed against the page and widens it, instead of scrolling inside the table.
    // tabIndex: a wide table scrolls sideways, and keyboard users must reach it even when no cell
    // holds a link (WCAG 2.1.1, axe scrollable-region-focusable).
    <div
      tabIndex={0}
      className={cn(
        "relative w-full overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
        framed && "rounded-card border border-border bg-surface",
      )}
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm tabular-nums", className)}
        {...props}
      />
    </div>
  );
}

export function TableHeader({ className, ...props }: ComponentProps<"thead">) {
  return <thead className={cn("border-b border-border bg-subtle", className)} {...props} />;
}

export function TableBody({ className, ...props }: ComponentProps<"tbody">) {
  return <tbody className={cn("[&_tr:last-child]:border-0", className)} {...props} />;
}

export function TableRow({ className, ...props }: ComponentProps<"tr">) {
  return (
    <tr
      className={cn(
        "group border-b border-border transition-colors duration-100 hover:bg-subtle/70 data-[state=selected]:bg-primary-tint aria-selected:bg-primary-tint",
        className,
      )}
      {...props}
    />
  );
}

export function TableHead({ className, pin, ...props }: ComponentProps<"th"> & { pin?: TablePin }) {
  return (
    <th
      scope="col"
      className={cn(
        "h-12 whitespace-nowrap px-3 text-left align-middle text-13 font-medium text-text-muted first:pl-5 last:pr-5",
        pinClass(pin, true),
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
export function TableCell({ className, pin, ...props }: ComponentProps<"td"> & { pin?: TablePin }) {
  return (
    <td
      className={cn(
        "h-14 whitespace-nowrap px-3 py-3 align-middle text-text first:pl-5 last:pr-5",
        pinClass(pin, false),
        className,
      )}
      {...props}
    />
  );
}

export function TableCaption({ className, ...props }: ComponentProps<"caption">) {
  return <caption className={cn("sr-only", className)} {...props} />;
}
