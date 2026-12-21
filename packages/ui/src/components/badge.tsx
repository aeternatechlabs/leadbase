import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../lib/cn";

// Colour is never the only signal (§9): badges always carry text, and callers add an icon for status.
export const badgeVariants = cva(
  "inline-flex min-h-[26px] max-w-full items-center gap-1 rounded-[6px] px-2 py-1 text-left text-13 font-medium leading-[18px] ring-1 ring-inset [&_svg]:size-3.5 [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        neutral: "bg-subtle text-text-muted ring-border",
        primary: "bg-primary-tint text-primary-ink ring-primary-soft",
        success: "bg-success-tint text-success ring-success-border",
        warning: "bg-warning-tint text-warning ring-warning-border",
        danger: "bg-danger-tint text-danger ring-danger-border",
        info: "bg-info-tint text-info ring-info-border",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

export type BadgeProps = ComponentProps<"span"> & VariantProps<typeof badgeVariants>;

export function Badge({ className, tone, ...props }: BadgeProps) {
  return <span data-slot="badge" className={cn(badgeVariants({ tone }), className)} {...props} />;
}
