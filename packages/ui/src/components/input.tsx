import { Label as LabelPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../lib/cn";

const control =
  "h-9 w-full rounded-input border border-border-control bg-surface px-3 text-sm text-text placeholder:text-text-muted transition-colors duration-150 disabled:cursor-not-allowed disabled:bg-subtle disabled:opacity-70 aria-invalid:border-danger";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input data-slot="input" className={cn(control, className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<typeof LabelPrimitive.Root>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn("text-13 font-medium text-text", className)}
      {...props}
    />
  );
}

export type FieldProps = {
  id: string;
  label: string;
  hint?: string;
  error?: string | undefined;
  children: React.ReactNode;
};

/** Label + control + hint/error, wired up with aria-describedby. */
export function Field({ id, label, hint, error, children }: FieldProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-13 text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-hint`} className="text-13 text-text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export const controlClass = control;
