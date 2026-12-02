"use client";

import { Button, Checkbox, Field, Input, Label, toast } from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, X } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { crmApi, crmKeys, useHours, type Hours } from "@/lib/crm-api";
import { formatDate } from "@/lib/format";

// 0 = Sunday, as the API stores it. Shown Monday first, as the team reads a week.
const days = [
  { n: 1, label: "Mon" },
  { n: 2, label: "Tue" },
  { n: 3, label: "Wed" },
  { n: 4, label: "Thu" },
  { n: 5, label: "Fri" },
  { n: 6, label: "Sat" },
  { n: 0, label: "Sun" },
];

type Window = Hours["support"];

function WindowFields({
  id,
  legend,
  hint,
  value,
  onChange,
}: {
  id: string;
  legend: string;
  hint: string;
  value: Window;
  onChange: (w: Window) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-3 rounded-card border border-border bg-surface p-5">
      <legend className="float-left col-span-full w-full text-base font-semibold text-text">
        {legend}
      </legend>
      <p className="text-13 text-text-muted">{hint}</p>
      <div className="flex flex-wrap gap-4" role="group" aria-label={`${legend} days`}>
        {days.map((d) => (
          <div key={d.n} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-day-${d.n}`}
              checked={value.days.includes(d.n)}
              onCheckedChange={(on) =>
                onChange({
                  ...value,
                  days:
                    on === true ? [...value.days, d.n].sort() : value.days.filter((x) => x !== d.n),
                })
              }
            />
            <Label htmlFor={`${id}-day-${d.n}`}>{d.label}</Label>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-4">
        <Field id={`${id}-start`} label="From (IST)">
          <Input
            id={`${id}-start`}
            type="time"
            value={value.start}
            onChange={(e) => onChange({ ...value, start: e.target.value })}
            className="w-32"
          />
        </Field>
        <Field id={`${id}-end`} label="To (IST)">
          <Input
            id={`${id}-end`}
            type="time"
            value={value.end}
            onChange={(e) => onChange({ ...value, end: e.target.value })}
            className="w-32"
          />
        </Field>
      </div>
    </fieldset>
  );
}

function HoursForm({ initial }: { initial: Hours }) {
  const qc = useQueryClient();
  const [hours, setHours] = useState<Hours>(initial);
  const [holiday, setHoliday] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    for (const [name, w] of [
      ["Support hours", hours.support],
      ["Outbound calling hours", hours.outbound],
    ] as const) {
      if (!w.days.length) return setError(`${name}: choose at least one day.`);
      if (w.start >= w.end) return setError(`${name}: the end time must be after the start time.`);
    }
    setError(undefined);
    setPending(true);
    try {
      await crmApi.setHours(hours);
      await qc.invalidateQueries({ queryKey: crmKeys.hours });
      toast.success("Hours saved");
    } catch (err) {
      if (err instanceof ApiError && err.code === "validation_failed") setError(err.message);
      else toastError(err);
    } finally {
      setPending(false);
    }
  }

  function addHoliday() {
    if (!holiday || hours.holidays.includes(holiday)) return;
    setHours({ ...hours, holidays: [...hours.holidays, holiday].sort() });
    setHoliday("");
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} noValidate className="flex max-w-2xl flex-col gap-5">
      {error ? (
        <p role="alert" className="rounded-input bg-danger-tint px-3 py-2 text-13 text-danger">
          {error}
        </p>
      ) : null}
      <WindowFields
        id="support"
        legend="Support hours"
        hint="When the team answers messages. The AI tells customers outside these hours when to expect a reply."
        value={hours.support}
        onChange={(support) => setHours({ ...hours, support })}
      />
      <WindowFields
        id="outbound"
        legend="Outbound calling hours"
        hint="The only times team and AI calls may be placed. 140-series numbers are limited to 9 AM–9 PM by TRAI."
        value={hours.outbound}
        onChange={(outbound) => setHours({ ...hours, outbound })}
      />
      <fieldset className="flex flex-col gap-3 rounded-card border border-border bg-surface p-5">
        <legend className="float-left col-span-full w-full text-base font-semibold text-text">
          Holidays
        </legend>
        <p className="text-13 text-text-muted">No outbound calls are placed on these days.</p>
        <div className="flex items-end gap-2">
          <Field id="holiday-date" label="Add a date">
            <Input
              id="holiday-date"
              type="date"
              value={holiday}
              onChange={(e) => setHoliday(e.target.value)}
              className="w-44"
            />
          </Field>
          <Button variant="secondary" onClick={addHoliday} disabled={!holiday} className="mb-0.5">
            <Plus aria-hidden />
            Add
          </Button>
        </div>
        {hours.holidays.length ? (
          <ul className="flex flex-wrap gap-2">
            {hours.holidays.map((d) => (
              <li
                key={d}
                className="flex items-center gap-1 rounded-full bg-subtle py-1 pl-3 pr-1 text-13 text-text"
              >
                {formatDate(`${d}T12:00:00+05:30`)}
                <button
                  type="button"
                  aria-label={`Remove ${formatDate(`${d}T12:00:00+05:30`)}`}
                  onClick={() =>
                    setHours({ ...hours, holidays: hours.holidays.filter((h) => h !== d) })
                  }
                  className="rounded-full p-1 text-text-muted hover:bg-border hover:text-text"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-13 text-text-muted">No holidays set.</p>
        )}
      </fieldset>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          Save hours
        </Button>
      </div>
    </form>
  );
}

/** Support hours, outbound calling hours and holidays (MASTER-PLAN §2, §13). */
export function HoursView() {
  const hours = useHours();
  return (
    <>
      <PageHeader title="Hours" description="All times are India Standard Time." />
      {hours.isPending ? (
        <ListSkeleton label="Loading hours" />
      ) : hours.isError ? (
        <ListError error={hours.error} onRetry={() => void hours.refetch()} />
      ) : (
        <HoursForm initial={hours.data.hours} />
      )}
    </>
  );
}
