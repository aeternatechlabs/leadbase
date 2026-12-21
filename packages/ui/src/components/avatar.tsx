import type { ComponentProps } from "react";
import { cn } from "../lib/cn";

const tints = [
  "bg-primary-tint text-primary-ink",
  "bg-info-tint text-info",
  "bg-warning-tint text-warning",
  "bg-success-tint text-success",
  "bg-subtle text-text-muted",
] as const;

export function avatarInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "?"
  );
}

/** A stable tint per name, so the same person keeps the same colour in every list. */
function tintFor(name: string): string {
  let sum = 0;
  for (let i = 0; i < name.length; i += 1) sum += name.charCodeAt(i);
  return tints[sum % tints.length] ?? tints[0];
}

/**
 * Initials in a circle. Decorative: the name is always written next to it, so screen readers skip
 * the initials and hear the name once.
 */
export function Avatar({
  name,
  size = "md",
  className,
  ...props
}: Omit<ComponentProps<"span">, "children"> & { name: string; size?: "sm" | "md" | "lg" }) {
  return (
    <span
      aria-hidden
      data-slot="avatar"
      className={cn(
        "inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold ring-1 ring-inset ring-black/5",
        size === "sm" && "size-7 text-[11px]",
        size === "md" && "size-8 text-xs",
        size === "lg" && "size-10 text-sm",
        tintFor(name),
        className,
      )}
      {...props}
    >
      {avatarInitials(name)}
    </span>
  );
}
