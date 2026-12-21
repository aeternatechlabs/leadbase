import type { ComponentProps } from "react";
import { cn } from "../lib/cn";

/** Keeps the panel mounted so its height can animate in both directions and form state survives. */
export function Collapse({
  open,
  className,
  children,
  ...props
}: ComponentProps<"div"> & { open: boolean }) {
  return (
    <div
      {...props}
      data-slot="collapse"
      data-state={open ? "open" : "closed"}
      inert={!open}
      className={cn("grid min-w-0", className)}
    >
      <div className="min-h-0 min-w-0">{children}</div>
    </div>
  );
}
