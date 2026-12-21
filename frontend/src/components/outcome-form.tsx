"use client";

import {
  infoChannelLabels,
  infoChannels,
  leadCallOutcomes,
  prospectNextStepLabels,
  prospectNextSteps,
  teamCallOutcomeLabels,
  teamCallOutcomes,
  type InfoChannel,
  type ProspectNextStep,
  type TeamCallOutcome,
} from "@leadbase/shared";
import { Button, Field, Input, toast } from "@leadbase/ui";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toastError } from "@/lib/admin-api";
import { useHours, type Hours } from "@/lib/crm-api";
import { fromLocalInput, toLocalInput } from "@/lib/format";

export type OutcomeBody = {
  outcome: TeamCallOutcome;
  notes?: string;
  callbackAt?: string;
  nextStep?: ProspectNextStep;
  channel?: InfoChannel;
  reason?: string;
};

const HOUR = 60 * 60 * 1000;

/** IST wall-clock hour of a date, for the presets. */
const istHour = (d: Date) => new Date(d.getTime() + 5.5 * HOUR).getUTCHours();

/** The date at `hour`:00 IST, `days` from now. */
function atIst(days: number, hour: number, now: Date): Date {
  const ist = new Date(now.getTime() + 5.5 * HOUR + days * 24 * HOUR);
  ist.setUTCHours(hour, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * HOUR);
}

/**
 * When presets (owner decision, 4 Dec 2026). "Later today" is 2 hours from now, kept within the
 * day's calling hours; the others are 11:00 IST, a time most businesses pick up.
 */
function presets(now: Date): { key: string; label: string; at: Date }[] {
  const later = new Date(now.getTime() + 2 * HOUR);
  // A month ahead as a row of its own, so "after 1 month" is never typed with the wrong year
  // (owner decision, 11 Dec 2026).
  const list = [
    { key: "tomorrow", label: "Tomorrow 10:00", at: atIst(1, 10, now) },
    { key: "3days", label: "In 3 days", at: atIst(3, 11, now) },
    { key: "week", label: "Next week", at: atIst(7, 11, now) },
    { key: "month", label: "In 1 month", at: atIst(30, 11, now) },
  ];
  return istHour(later) < 20 && istHour(later) >= 9
    ? [{ key: "today", label: "Later today", at: later }, ...list]
    : list;
}

/**
 * A warning, not a block: the time is outside the prospect calling hours (09:00–21:00 IST within
 * the outbound hours) or on a non-working day. `when` is the IST wall-clock input value.
 */
function outsideCallingHours(when: string, hours: Hours | undefined): boolean {
  if (!hours || when.length < 16) return false;
  const day = when.slice(0, 10);
  const time = when.slice(11, 16);
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  const start = hours.outbound.start > "09:00" ? hours.outbound.start : "09:00";
  const end = hours.outbound.end < "21:00" ? hours.outbound.end : "21:00";
  return (
    !hours.outbound.days.includes(weekday) ||
    hours.holidays.includes(day) ||
    time < start ||
    time >= end
  );
}

/** Outcomes that set a date for the next step. */
const dated = (o: TeamCallOutcome | "") =>
  o === "callback" || o === "interested" || o === "send_info" || o === "booked";

/**
 * The outcome form (§11.4 step 7): required before the next dialer call, and the last step of a
 * Manual call (§11.5 step 11). For a prospect (owner decision, 4 Dec 2026), Interested takes a
 * next step and its date, Send info the channel asked for, Not interested a reason, so every
 * follow-up has a next step and every "no" says why. `onSave` sends it.
 */
export function OutcomeForm({
  initialNotes = "",
  onSave,
  submitLabel = "Save outcome",
  idPrefix = "outcome",
  prospect,
  leadReasons,
}: {
  initialNotes?: string;
  onSave: (body: OutcomeBody) => Promise<unknown>;
  submitLabel?: string;
  idPrefix?: string;
  /** Set for a prospect: the outcomes, next steps and reasons of lead sourcing */
  prospect?: { lostReasons: string[] };
  /** A lead's line reasons: Not interested on a lead needs one too (owner decision, 5 Dec 2026) */
  leadReasons?: string[];
}) {
  const [outcome, setOutcome] = useState<TeamCallOutcome | "">("");
  const [nextStep, setNextStep] = useState<ProspectNextStep>("callback");
  const [channel, setChannel] = useState<InfoChannel>("whatsapp");
  const [reason, setReason] = useState("");
  const [preset, setPreset] = useState("");
  const [when, setWhen] = useState("");
  const [notes, setNotes] = useState(initialNotes);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const hours = useHours();
  const outcomes = prospect ? teamCallOutcomes : leadCallOutcomes;
  const reasons = prospect?.lostReasons ?? (leadReasons?.length ? leadReasons : null);
  const step: ProspectNextStep | null =
    outcome === "interested"
      ? nextStep
      : outcome === "send_info"
        ? "send_info"
        : outcome === "callback"
          ? "callback"
          : outcome === "booked"
            ? "meeting"
            : null;

  function pick(o: TeamCallOutcome) {
    setOutcome(o);
    setError(undefined);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    if (!outcome) return setError("Choose an outcome.");
    const needsWhen = outcome === "callback" || (prospect && dated(outcome));
    // Send info is due now unless a date is chosen; the others need one.
    if (needsWhen && !when && step !== "send_info") return setError("Choose when.");
    if (reasons && outcome === "not_interested" && !reason) return setError("Choose a reason.");
    setPending(true);
    try {
      await onSave({
        outcome,
        notes: notes.trim() || undefined,
        callbackAt: dated(outcome) && when ? fromLocalInput(when) : undefined,
        ...(prospect && outcome === "interested" ? { nextStep } : {}),
        ...(prospect && step === "send_info" ? { channel } : {}),
        ...(reasons && outcome === "not_interested" ? { reason } : {}),
      });
      toast.success(`Saved: ${teamCallOutcomeLabels[outcome]}`);
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  const whenLabel =
    step === "send_info"
      ? "Send by (leave empty for today)"
      : step === "meeting"
        ? "Meeting at"
        : "Call back at";

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-text">Outcome (required)</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {outcomes.map((o) => (
            <label
              key={o}
              className="flex min-h-11 cursor-pointer items-center gap-2 rounded-input border border-border-control px-3 py-2 text-13 has-[:checked]:border-primary has-[:checked]:bg-primary-tint"
            >
              <input
                type="radio"
                name={`${idPrefix}-outcome`}
                value={o}
                checked={outcome === o}
                onChange={() => pick(o)}
                className="size-6 shrink-0 accent-primary"
              />
              {teamCallOutcomeLabels[o]}
            </label>
          ))}
        </div>
      </fieldset>

      {prospect && outcome === "interested" ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-text">Next step</legend>
          <div className="flex flex-wrap gap-2">
            {prospectNextSteps.map((s) => (
              <label
                key={s}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-input border border-border-control px-3 py-2 text-13 has-[:checked]:border-primary has-[:checked]:bg-primary-tint"
              >
                <input
                  type="radio"
                  name={`${idPrefix}-next`}
                  value={s}
                  checked={nextStep === s}
                  onChange={() => setNextStep(s)}
                  className="size-6 shrink-0 accent-primary"
                />
                {prospectNextStepLabels[s]}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {prospect && step === "send_info" ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-text">They asked for it on</legend>
          <div className="flex flex-wrap gap-2">
            {infoChannels.map((c) => (
              <label
                key={c}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-input border border-border-control px-3 py-2 text-13 has-[:checked]:border-primary has-[:checked]:bg-primary-tint"
              >
                <input
                  type="radio"
                  name={`${idPrefix}-channel`}
                  value={c}
                  checked={channel === c}
                  onChange={() => setChannel(c)}
                  className="size-6 shrink-0 accent-primary"
                />
                {infoChannelLabels[c]}
              </label>
            ))}
          </div>
          <p className="mt-2 text-13 text-text-muted">
            Send it from your own {infoChannelLabels[channel]}, then mark the task done in Tasks.
            Leadbase does not send it.
          </p>
        </fieldset>
      ) : null}

      {outcome === "callback" || (prospect && dated(outcome)) ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-text">{whenLabel}</legend>
          <div className="mb-2 flex flex-wrap gap-2">
            {presets(new Date()).map((p) => (
              <Button
                key={p.key}
                type="button"
                size="sm"
                variant={preset === p.key ? "primary" : "secondary"}
                aria-pressed={preset === p.key}
                onClick={() => {
                  setPreset(p.key);
                  setWhen(toLocalInput(p.at.toISOString()));
                  setError(undefined);
                }}
              >
                {p.label}
              </Button>
            ))}
          </div>
          <Field id={`${idPrefix}-callback-at`} label="Or pick a date and time">
            <Input
              id={`${idPrefix}-callback-at`}
              type="datetime-local"
              value={when}
              min={toLocalInput(new Date().toISOString())}
              onChange={(e) => {
                setWhen(e.target.value);
                setPreset("");
              }}
              className="w-60"
            />
          </Field>
          {outsideCallingHours(when, hours.data?.hours) ? (
            <p role="status" className="mt-2 text-13 text-warning">
              Outside calling hours. You can save it, but you can&apos;t call then.
            </p>
          ) : null}
        </fieldset>
      ) : null}

      {reasons && outcome === "not_interested" ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-text">Reason (required)</legend>
          <div className="flex flex-wrap gap-2">
            {reasons.map((r) => (
              <label
                key={r}
                className="flex min-h-11 cursor-pointer items-center gap-2 rounded-input border border-border-control px-3 py-2 text-13 has-[:checked]:border-primary has-[:checked]:bg-primary-tint"
              >
                <input
                  type="radio"
                  name={`${idPrefix}-reason`}
                  value={r}
                  checked={reason === r}
                  onChange={() => {
                    setReason(r);
                    setError(undefined);
                  }}
                  className="size-6 shrink-0 accent-primary"
                />
                {r}
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}

      {outcome === "do_not_contact" ? (
        <p className="text-13 text-warning">
          This stops every channel for this contact: calls, AI calls, WhatsApp and email.
        </p>
      ) : null}
      <Field id={`${idPrefix}-notes`} label="Notes">
        <textarea
          id={`${idPrefix}-notes`}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          maxLength={4000}
          placeholder={prospect ? "What they said, who you spoke to, what they use now" : undefined}
          className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
        />
      </Field>
      {error ? (
        <p role="alert" className="text-13 text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}
