"use client";

import { VOBIZ_140_HOURS } from "@leadbase/shared";
import { Button, Field, Input, SettingsCard, SettingsRow, cn, toast } from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { CalendarOff, Check, Loader2, Plus, X } from "lucide-react";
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

/** A day on or off, drawn as a small pressable chip so a week fits on one line. */
function DayToggle({ label, on, onClick }: { label: string; on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-input border px-2.5 text-13 font-medium transition-colors duration-150",
        on
          ? "border-primary-soft bg-primary-tint text-primary-ink"
          : "border-border-control bg-surface text-text-muted hover:bg-subtle hover:text-text",
      )}
    >
      {on ? <Check aria-hidden className="size-4 shrink-0" /> : null}
      {label}
    </button>
  );
}

function WindowCard({
  id,
  title,
  hint,
  value,
  onChange,
}: {
  id: string;
  title: string;
  hint: string;
  value: Window;
  onChange: (w: Window) => void;
}) {
  return (
    <SettingsCard title={title} description={hint}>
      <SettingsRow label="Days" description="At least one day is needed." stacked>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={`${title} days`}>
          {days.map((d) => (
            <DayToggle
              key={d.n}
              label={d.label}
              on={value.days.includes(d.n)}
              onClick={() =>
                onChange({
                  ...value,
                  days: value.days.includes(d.n)
                    ? value.days.filter((x) => x !== d.n)
                    : [...value.days, d.n].sort(),
                })
              }
            />
          ))}
        </div>
      </SettingsRow>
      <SettingsRow label="Open and close" description="All times are India Standard Time.">
        <div className="flex items-end gap-2">
          <Field id={`${id}-start`} label="From">
            <Input
              id={`${id}-start`}
              type="time"
              value={value.start}
              onChange={(e) => onChange({ ...value, start: e.target.value })}
              className="w-32"
            />
          </Field>
          <span aria-hidden className="pb-2.5 text-text-subtle">
            –
          </span>
          <Field id={`${id}-end`} label="To">
            <Input
              id={`${id}-end`}
              type="time"
              value={value.end}
              onChange={(e) => onChange({ ...value, end: e.target.value })}
              className="w-32"
            />
          </Field>
        </div>
      </SettingsRow>
    </SettingsCard>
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
      ["Staff shift", hours.staffShift],
    ] as const) {
      if (!w.days.length) return setError(`${name}: choose at least one day.`);
      if (w.start >= w.end) return setError(`${name}: the end time must be after the start time.`);
    }
    setError(undefined);
    setPending(true);
    try {
      await crmApi.setHours(hours);
      await Promise.all([
        qc.invalidateQueries({ queryKey: crmKeys.hours }),
        qc.invalidateQueries({ queryKey: ["dialer"] }),
        qc.invalidateQueries({ queryKey: ["sourcing", "check"] }),
        qc.invalidateQueries({ queryKey: ["unified-clock"] }),
      ]);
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
      <WindowCard
        id="support"
        title="Support hours"
        hint="When the team answers messages. The AI tells customers outside these hours when to expect a reply."
        value={hours.support}
        onChange={(support) => setHours({ ...hours, support })}
      />
      <WindowCard
        id="outbound"
        title="Outbound calling hours"
        hint={`Controls team, AI and prospect calls. Prospect calls also require the staff shift to be open. Vobiz 140-series calls are additionally limited to ${VOBIZ_140_HOURS.start}–${VOBIZ_140_HOURS.end} IST.`}
        value={hours.outbound}
        onChange={(outbound) => setHours({ ...hours, outbound })}
      />
      <WindowCard
        id="staff-shift"
        title="Staff shift"
        hint="When lead generation and prospect calls are available, including Get more. Managers can prepare assignments anytime."
        value={hours.staffShift}
        onChange={(staffShift) => setHours({ ...hours, staffShift })}
      />
      <SettingsCard
        title="Holidays"
        description="No outbound calls or lead sourcing are scheduled on these days."
      >
        <div className="flex flex-col gap-3 px-5 py-4">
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
                  className="flex items-center gap-1 rounded-full border border-border bg-subtle py-1 pl-3 pr-1 text-13 text-text"
                >
                  {formatDate(`${d}T12:00:00+05:30`)}
                  <button
                    type="button"
                    aria-label={`Remove ${formatDate(`${d}T12:00:00+05:30`)}`}
                    onClick={() =>
                      setHours({ ...hours, holidays: hours.holidays.filter((h) => h !== d) })
                    }
                    className="rounded-full p-1 text-text-muted transition-colors hover:bg-border hover:text-text"
                  >
                    <X aria-hidden className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 text-13 text-text-muted">
              <CalendarOff aria-hidden className="size-4" />
              No holidays set yet. Add a date above to block outbound calls for that day.
            </p>
          )}
        </div>
      </SettingsCard>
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
