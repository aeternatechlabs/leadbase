"use client";

import { cn } from "@leadbase/ui";
import { Check } from "lucide-react";

// 0 = Sunday, as the API stores it. Shown Monday first, as the team reads a week.
export const weekdays = [
  { n: 1, label: "Mon" },
  { n: 2, label: "Tue" },
  { n: 3, label: "Wed" },
  { n: 4, label: "Thu" },
  { n: 5, label: "Fri" },
  { n: 6, label: "Sat" },
  { n: 0, label: "Sun" },
];

export function weekdayList(days: number[]) {
  return weekdays
    .filter((d) => days.includes(d.n))
    .map((d) => d.label)
    .join(", ");
}

/** Working days as pressable chips, so a week fits on one line (teams and employee profiles). */
export function WeekdayPicker({
  value,
  onChange,
  label,
}: {
  value: number[];
  onChange: (days: number[]) => void;
  label: string;
}) {
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
      {weekdays.map((d) => {
        const on = value.includes(d.n);
        return (
          <button
            key={d.n}
            type="button"
            aria-pressed={on}
            aria-label={d.label}
            onClick={() =>
              onChange(on ? value.filter((x) => x !== d.n) : [...value, d.n].sort())
            }
            className={cn(
              "inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-input border px-2.5 text-13 font-medium transition-colors duration-150",
              on
                ? "border-primary-soft bg-primary-tint text-primary-ink"
                : "border-border-control bg-surface text-text-muted hover:bg-subtle hover:text-text",
            )}
          >
            {on ? <Check aria-hidden className="size-4 shrink-0" /> : null}
            {d.label}
          </button>
        );
      })}
    </div>
  );
}
