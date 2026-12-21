import { Check, Minus } from "lucide-react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../lib/cn";

/**
 * 18 px box with a 26 px hit area (WCAG 2.5.8): the ::after pseudo-element extends the clickable
 * area without changing layout. Teal when ticked or partly ticked (select-all on a partial page).
 */
export function Checkbox({ className, ...props }: ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer relative flex size-[18px] cursor-pointer shrink-0 items-center justify-center rounded-[4px] border-[1.5px] border-border-control bg-surface shadow-xs transition-colors duration-150 after:absolute after:-inset-1 after:content-[''] hover:border-text-muted disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=checked]:text-on-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary data-[state=indeterminate]:text-on-primary",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="group flex items-center justify-center">
        <Check
          aria-hidden
          className="size-3 group-data-[state=indeterminate]:hidden"
          strokeWidth={3.5}
        />
        <Minus
          aria-hidden
          className="hidden size-3 group-data-[state=indeterminate]:block"
          strokeWidth={3.5}
        />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/** The entire row activates its native or Radix checkbox, including wrapped text. */
export function CheckLabel({ className, ...props }: ComponentProps<"label">) {
  return (
    <label
      className={cn(
        "flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-input py-2 text-sm leading-5 text-text [overflow-wrap:anywhere] has-disabled:cursor-not-allowed [&>input]:size-[18px] [&>input]:shrink-0 [&>input]:accent-primary",
        className,
      )}
      {...props}
    />
  );
}
