import type { ComponentProps, ReactNode } from "react";
import { cn } from "../lib/cn";

/**
 * A settings panel: one titled card of hairline rows. The row's label and hint sit on the left and
 * its control sits on the right, so every Settings page keeps the same rhythm.
 */
export function SettingsCard({
  title,
  description,
  actions,
  footer,
  children,
  className,
  bodyClassName,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section
      data-slot="settings-card"
      className={cn(
        "min-w-0 overflow-hidden rounded-card border border-border bg-surface shadow-xs",
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4">
        <div className="min-w-0">
          <h2 className="text-base font-semibold text-text">{title}</h2>
          {description ? (
            <p className="mt-1 max-w-2xl text-sm text-text-muted">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      <div className={cn("min-w-0 border-t border-border", bodyClassName)}>{children}</div>
      {footer ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-subtle/60 px-5 py-3">
          {footer}
        </div>
      ) : null}
    </section>
  );
}

/**
 * A small on/off chip for a set of choices, such as the stages that start a basis. It reads as a
 * button, not a lone tick box, and keeps its tick inside the chip when it is on.
 */
export function ChipToggle({
  on,
  className,
  children,
  ...props
}: ComponentProps<"button"> & { on: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cn(
        "inline-flex min-h-10 py-1.5 select-none items-center gap-1.5 rounded-full border px-3 text-sm font-medium transition-colors duration-150",
        on
          ? "border-primary-soft bg-primary-tint text-primary-ink"
          : "border-border bg-surface text-text-muted hover:border-border-strong hover:text-text",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}

/**
 * One line of a SettingsCard. `htmlFor` makes the label click the control; `stacked` puts the
 * control under the text when it needs the full width, such as a text area or a list.
 */
export function SettingsRow({
  label,
  description,
  htmlFor,
  children,
  stacked = false,
  className,
}: {
  label: ReactNode;
  description?: ReactNode;
  htmlFor?: string;
  children?: ReactNode;
  stacked?: boolean;
  className?: string;
}) {
  return (
    <div
      data-slot="settings-row"
      className={cn(
        "flex gap-4 px-5 py-5 [&+&]:border-t [&+&]:border-border",
        stacked ? "flex-col" : "flex-col sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="text-sm font-medium text-text">
            {label}
          </label>
        ) : (
          <p className="text-sm font-medium text-text">{label}</p>
        )}
        {description ? (
          <p className="mt-1 max-w-xl text-sm text-text-muted">{description}</p>
        ) : null}
      </div>
      {children ? (
        <div className={cn("min-w-0 max-w-full", !stacked && "sm:shrink-0 sm:max-w-[55%]")}>
          {children}
        </div>
      ) : null}
    </div>
  );
}
