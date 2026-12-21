import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/cn";

/**
 * A row of mutually exclusive views, drawn as one inset control with a raised active pill. Each
 * choice is a button with aria-pressed, not a tab: it changes what one list shows.
 */
export function SegmentedControl({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-input bg-muted p-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function SegmentedItem({
  active,
  className,
  ...props
}: ComponentProps<"button"> & { active: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "inline-flex h-9 max-lg:min-h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] px-3 text-13 font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1 [&_svg]:size-3.5",
        active
          ? "bg-surface font-semibold text-text shadow-xs ring-1 ring-border"
          : "text-text-muted hover:text-text",
        className,
      )}
      {...props}
    />
  );
}
