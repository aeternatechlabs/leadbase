import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/cn";

const surface = "min-w-0 rounded-card border border-border bg-surface shadow-xs";

/** A white panel on the warm page background. Pair with CardHeader and CardBody. */
export function Card({ className, ...props }: ComponentProps<"section">) {
  return <section data-slot="card" className={cn(surface, className)} {...props} />;
}

/** A card that groups form controls. Renders a fieldset so the title names the group. */
export function FieldsetCard({
  title,
  description,
  className,
  children,
  ...props
}: Omit<ComponentProps<"fieldset">, "title"> & { title: string; description?: ReactNode }) {
  return (
    <fieldset data-slot="card" className={cn(surface, "p-0", className)} {...props}>
      <legend className="float-left w-full border-b border-border px-5 py-4">
        <span className="block text-base font-semibold text-text">{title}</span>
        {description ? (
          <span className="mt-1 block text-sm font-normal text-text-muted">{description}</span>
        ) : null}
      </legend>
      <div className="clear-both flex flex-col gap-5 p-4 sm:p-6">{children}</div>
    </fieldset>
  );
}

export function CardHeader({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("flex min-h-14 flex-wrap items-center gap-3 px-4 py-4 sm:px-5", className)}
      {...props}
    />
  );
}

export function CardTitle({ className, ...props }: ComponentProps<"h2">) {
  return <h2 className={cn("text-base font-semibold text-text", className)} {...props} />;
}

export function CardBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("p-4 sm:p-5", className)} {...props} />;
}

/** A quiet row at the foot of a card, under a hairline. */
export function CardFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn("flex items-center gap-2 border-t border-border px-5 py-2.5", className)}
      {...props}
    />
  );
}

/**
 * A figure with a label, for the summary row at the top of a page: an icon chip, the label, the
 * number and an optional trend chip, with a link row at the foot.
 */
export function StatCard({
  label,
  value,
  note,
  tone,
  icon: Icon,
  trend,
  footer,
  className,
  ...props
}: Omit<ComponentProps<"div">, "children" | "title"> & {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  tone?: "danger";
  icon?: LucideIcon;
  /** A small chip on the right, for example "+12 today". */
  trend?: ReactNode;
  /** A link or quiet text at the foot of the card. */
  footer?: ReactNode;
}) {
  return (
    <div
      className={cn(surface, "flex flex-col overflow-hidden", className)}
      data-slot="stat-card"
      {...props}
    >
      <div className="flex flex-1 flex-col gap-3 px-5 pb-4 pt-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            {Icon ? (
              <span
                aria-hidden
                className="flex size-10 shrink-0 items-center justify-center rounded-input border border-border bg-subtle text-text-muted"
              >
                <Icon className="size-[18px]" />
              </span>
            ) : null}
            <span className="min-w-0 break-words text-13 font-medium text-text-muted">{label}</span>
          </div>
          {trend ? (
            <span className="shrink-0 rounded-full bg-success-tint px-2 py-0.5 text-xs font-medium text-success ring-1 ring-inset ring-success-border">
              {trend}
            </span>
          ) : null}
        </div>
        <span
          className={cn(
            "text-[28px] font-semibold leading-8 tracking-tight tabular-nums",
            tone === "danger" ? "text-danger" : "text-text",
          )}
        >
          {value}
        </span>
        {note ? <span className="text-xs text-text-subtle">{note}</span> : null}
      </div>
      {footer ? (
        <div className="border-t border-border px-5 py-2.5 text-13 font-medium text-primary">
          {footer}
        </div>
      ) : null}
    </div>
  );
}

/** One label and value pair inside a <dl>. */
export function Detail({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-1", className)}>
      <dt className="text-13 font-medium text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-text">{children}</dd>
    </div>
  );
}
