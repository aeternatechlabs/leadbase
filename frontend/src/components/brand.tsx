import { cn } from "@leadbase/ui";

/** The two sizes the mark is exported at, from the 1024 px master, each at 1x, 2x and 3x. */
type BrandMarkProps = { size: 28 | 72; className?: string };

/** The Aeterna quill. Decorative wherever the "Leadbase" name is shown next to it. */
export function BrandMark({ size, className }: BrandMarkProps) {
  const base = `/brand/mark-${size}`;
  return (
    // Static export: next/image optimisation is unavailable, so a plain img with fixed size avoids layout shift.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`${base}@1x.png`}
      srcSet={`${base}@1x.png 1x, ${base}@2x.png 2x, ${base}@3x.png 3x`}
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
