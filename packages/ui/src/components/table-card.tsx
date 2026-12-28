import type { ReactNode } from "react";
import { cn } from "../lib/cn";

/**
 * One card around a whole list: a titled header, an optional toolbar row for search and filters,
 * the table or list itself, and a quiet footer for paging or counts. The inner table must be
 * frameless (`<Table framed={false}>`) so the card keeps a single border.
 */
export function TableCard({
  title,
  description,
  actions,
  toolbar,
  footer,
  children,
  className,
  bodyClassName,
  labelledBy,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  toolbar?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  /** The id of the heading inside `title`, when a caller needs aria-labelledby on the section. */
  labelledBy?: string;
}) {
  return (
    <section
      aria-labelledby={labelledBy}
      data-slot="table-card"
      className={cn(
        "flex min-w-0 flex-col overflow-hidden rounded-card border border-border bg-surface shadow-xs",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <h2 id={labelledBy} className="break-words text-base font-semibold text-text">
            {title}
          </h2>
          {description ? <p className="mt-0.5 text-13 text-text-muted">{description}</p> : null}
        </div>
        {actions ? (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{actions}</div>
        ) : null}
      </div>
      {toolbar ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-border bg-surface px-4 py-2.5">
          {toolbar}
        </div>
      ) : null}
      <div className={cn("min-w-0 border-t border-border", bodyClassName)}>{children}</div>
      {footer ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-5 py-3 text-13 text-text-muted">
          {footer}
        </div>
      ) : null}
    </section>
  );
}
