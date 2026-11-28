import { cn } from "@leadbase/ui";

type BrandMarkProps = { size: number; className?: string };

/** The Aeterna quill. Decorative wherever the "Leadbase" name is shown next to it. */
export function BrandMark({ size, className }: BrandMarkProps) {
  const src =
    size <= 32 ? "/brand/mark-64.png" : size <= 64 ? "/brand/mark-128.png" : "/brand/mark-256.png";
  return (
    // Static export: next/image optimisation is unavailable, so a plain img with fixed size avoids layout shift.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden
      className={cn("shrink-0", className)}
    />
  );
}

type BrandLockupProps = { size?: "sm" | "lg"; showMaker?: boolean; className?: string };

/** Quill + "Leadbase" in Fraunces. Gold stays in the mark; the name is quiet ink. */
export function BrandLockup({ size = "sm", showMaker = false, className }: BrandLockupProps) {
  const large = size === "lg";
  return (
    <span
      className={cn("inline-flex items-center", large ? "flex-col gap-3" : "gap-2.5", className)}
    >
      <BrandMark size={large ? 72 : 28} />
      <span className={cn("flex flex-col", large && "items-center")}>
        <span
          className={cn(
            "font-display font-semibold leading-none tracking-tight text-text",
            large ? "text-3xl" : "text-lg",
          )}
        >
          Leadbase
        </span>
        {showMaker ? (
          <span className="mt-1.5 text-xs text-text-muted">by Aeterna Tech Labs</span>
        ) : null}
      </span>
    </span>
  );
}
