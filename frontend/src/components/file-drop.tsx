"use client";

import { cn } from "@leadbase/ui";
import { FileUp } from "lucide-react";
import { useRef, useState, type ChangeEvent, type DragEvent } from "react";

/**
 * A file picker that also takes a dropped file. The real input stays in the page (visually
 * hidden) under the caller's label, so keyboard, screen readers and tests use it as before; a
 * dropped file is handed to that input, which fires the same change event as picking one.
 */
export function FileDrop({
  id,
  accept,
  onChange,
  fileName,
  hint,
  invalid,
  describedBy,
}: {
  id: string;
  accept: string;
  onChange: (e: ChangeEvent<HTMLInputElement>) => void;
  fileName?: string | null | undefined;
  hint: string;
  invalid?: boolean;
  describedBy?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);

  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setOver(false);
    const el = input.current;
    const file = e.dataTransfer.files[0];
    if (!el || !file) return;
    const dt = new DataTransfer();
    dt.items.add(file);
    el.files = dt.files;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={cn(
        "flex flex-col items-center gap-2 rounded-card border border-dashed px-4 py-6 text-center transition-colors duration-150 focus-within:ring-2 focus-within:ring-primary",
        over ? "border-primary bg-primary-tint" : "border-border-control bg-subtle/50",
        invalid && "border-danger",
      )}
    >
      <input
        ref={input}
        id={id}
        type="file"
        accept={accept}
        onChange={onChange}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={describedBy}
        className="sr-only"
      />
      <span className="flex size-9 items-center justify-center rounded-full bg-primary-tint text-primary">
        <FileUp aria-hidden className="size-4" />
      </span>
      <p className="text-sm text-text">
        {/* A mouse target only: keyboard users reach the input itself, which keeps the caller's
            label as its one accessible name. */}
        <span
          aria-hidden
          onClick={() => input.current?.click()}
          className="cursor-pointer font-medium text-primary underline-offset-4 hover:underline"
        >
          Choose a file
        </span>{" "}
        or drag it here
      </p>
      <p className="max-w-full truncate text-13 text-text-muted">
        {fileName ? (
          <>
            Selected: <span className="font-medium text-text">{fileName}</span>
          </>
        ) : (
          hint
        )}
      </p>
    </div>
  );
}
