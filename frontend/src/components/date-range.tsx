"use client";

import { Button, Input, Popover, PopoverContent, PopoverTrigger, cn } from "@leadbase/ui";
import { CalendarDays } from "lucide-react";
import { useId, useState } from "react";

/** Today's date in IST as YYYY-MM-DD. */
export function istToday(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

const shift = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** The presets of the date-range control, in IST days. */
export function rangePresets(today: string): { label: string; from: string; to: string }[] {
  const monthStart = `${today.slice(0, 7)}-01`;
  const lastMonthEnd = shift(monthStart, -1);
  const lastMonthStart = `${lastMonthEnd.slice(0, 7)}-01`;
  return [
    { label: "Today", from: today, to: today },
    { label: "Yesterday", from: shift(today, -1), to: shift(today, -1) },
    { label: "Last 7 days", from: shift(today, -6), to: today },
    { label: "This month", from: monthStart, to: today },
    { label: "Last month", from: lastMonthStart, to: lastMonthEnd },
  ];
}

const short = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const full = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const asDate = (day: string) => new Date(`${day}T00:00:00Z`);

/** "6 Dec – 7 Dec 2026", or "7 Dec 2026" for one day. */
export function rangeLabel(from: string, to: string): string {
  if (from === to) return full.format(asDate(to));
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${(sameYear ? short : full).format(asDate(from))} – ${full.format(asDate(to))}`;
}

/**
 * One date-range control (11 Dec 2026): a button showing the range, opening presets and a
 * custom range. Dates are IST days (YYYY-MM-DD), never after today.
 */
export function DateRange({
  from,
  to,
  onChange,
  label,
  placeholder = "Any date",
  className,
}: {
  from: string;
  to: string;
  onChange: (range: { from: string | null; to: string | null }) => void;
  /** Accessible name of the trigger, e.g. "Dates" */
  label: string;
  placeholder?: string;
  className?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const today = istToday();
  const text = from || to ? rangeLabel(from || to, to || today) : placeholder;
  const pick = (range: { from: string | null; to: string | null }) => {
    onChange(range);
    setOpen(false);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="filter"
          size="sm"
          data-active={Boolean(from || to)}
          aria-label={`${label}: ${text}`}
          className={cn("font-normal", className)}
        >
          <CalendarDays aria-hidden />
          {text}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-72">
        <ul className="mb-3 flex flex-col">
          {rangePresets(today).map((p) => (
            <li key={p.label}>
              <button
                type="button"
                onClick={() => pick({ from: p.from, to: p.to })}
                aria-pressed={from === p.from && to === p.to}
                className={cn(
                  "flex h-8 w-full items-center rounded-input px-2 text-left text-sm hover:bg-subtle",
                  from === p.from && to === p.to && "bg-primary-tint font-medium text-primary",
                )}
              >
                {p.label}
              </button>
            </li>
          ))}
        </ul>
        <fieldset className="border-t border-border pt-3">
          <legend className="mb-2 text-13 font-medium text-text">Custom range</legend>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2">
            <label htmlFor={`${id}-from`} className="sr-only">
              From
            </label>
            <Input
              id={`${id}-from`}
              type="date"
              value={from}
              max={to || today}
              onChange={(e) => onChange({ from: e.target.value || null, to: to || null })}
              className="h-8 min-w-0 px-2"
            />
            <span aria-hidden className="text-text-muted">
              –
            </span>
            <label htmlFor={`${id}-to`} className="sr-only">
              To
            </label>
            <Input
              id={`${id}-to`}
              type="date"
              value={to}
              min={from || undefined}
              max={today}
              onChange={(e) => onChange({ from: from || null, to: e.target.value || null })}
              className="h-8 min-w-0 px-2"
            />
          </div>
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}
