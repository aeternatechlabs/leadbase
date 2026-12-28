import { Label as LabelPrimitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../lib/cn";

export const controlOutline =
  "rounded-input border border-border-control bg-surface text-text shadow-xs transition-[background-color,border-color,box-shadow] duration-150 hover:border-text-muted focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary";

const control = `${controlOutline} h-10 min-w-0 w-full px-3 text-sm placeholder:text-text-subtle disabled:cursor-not-allowed disabled:bg-subtle disabled:opacity-70 aria-invalid:border-danger aria-invalid:focus-visible:ring-danger-border max-lg:min-h-11 max-sm:text-base`;

export function Input({ className, ...props }: ComponentProps<"input">) {
  return <input data-slot="input" className={cn(control, className)} {...props} />;
}

export function Label({ className, ...props }: ComponentProps<typeof LabelPrimitive.Root>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn("text-sm font-medium text-text", className)}
      {...props}
    />
  );
}

export type FieldProps = {
  id: string;
  label: string;
  optional?: boolean;
  hint?: string;
  error?: string | undefined;
  children: React.ReactNode;
};

/** Label + control + hint/error, wired up with aria-describedby. */
export function Field({ id, label, optional = false, hint, error, children }: FieldProps) {
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>
        {label}
        {optional ? <span className="ml-1 font-normal text-text-muted">(optional)</span> : null}
      </Label>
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
