import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../lib/cn";
import { controlOutline } from "./input";

export const buttonVariants = cva(
  "inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-input font-semibold transition-[border-color,box-shadow] duration-150 ease-out disabled:pointer-events-none disabled:border-border disabled:bg-muted disabled:text-text-muted disabled:shadow-none [&_svg]:size-[18px] [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-primary text-on-primary hover:bg-primary-hover active:bg-primary-ink",
        secondary:
          "border border-border-strong bg-surface text-text hover:border-border-control hover:bg-subtle active:bg-muted",
        filter: `${controlOutline} min-w-0 font-medium hover:bg-subtle data-[active=true]:border-primary data-[state=open]:border-primary aria-expanded:border-primary [&_svg]:size-4`,
        ghost: "text-text-muted hover:bg-subtle hover:text-text active:bg-muted",
        danger: "bg-danger text-on-primary hover:bg-danger-hover active:bg-danger-active",
        link: "h-auto px-0 font-medium text-primary underline-offset-4 hover:underline",
      },
      size: {
        // Buttons are 40 px high on desktop and at least 44 px on touch-sized workspaces.
        sm: "h-9 px-3 text-sm max-lg:min-h-11",
        md: "h-10 px-4 text-sm max-lg:min-h-11",
        lg: "h-10 px-4 text-sm max-lg:min-h-11",
        icon: "size-10 max-lg:size-11",
      },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export type ButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size }), className)}
      {...(asChild ? {} : { type: props.type ?? "button" })}
      {...props}
    />
  );
}
