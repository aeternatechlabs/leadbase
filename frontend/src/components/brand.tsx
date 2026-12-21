import Image from "next/image";
import { cn } from "@leadbase/ui";

type BrandMarkProps = { size: number; className?: string };

/** The supplied transparent Aeterna symbol. */
export function BrandMark({ size, className }: BrandMarkProps) {
  return (
    <Image
      src="/brand/aeterna-mark.png"
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      priority
      className={cn("shrink-0", className)}
    />
  );
}

type BrandLockupProps = { size?: "sm" | "lg"; className?: string };

/** The complete supplied wordmark, scaled for the sidebar or sign-in screen. */
export function BrandLockup({ size = "sm", className }: BrandLockupProps) {
  return (
    <Image
      src="/brand/aeterna-leadbase-logo-fit.png"
      width={1326}
      height={331}
      alt="Aeterna Leadbase"
      priority
      className={cn("block h-auto max-w-full", size === "lg" ? "w-80" : "w-44", className)}
    />
  );
}
