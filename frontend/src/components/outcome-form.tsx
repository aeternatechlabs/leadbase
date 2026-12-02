"use client";

import { teamCallOutcomeLabels, teamCallOutcomes, type TeamCallOutcome } from "@leadbase/shared";
import { Button, Field, Input, toast } from "@leadbase/ui";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toastError } from "@/lib/admin-api";
import { fromLocalInput } from "@/lib/format";

export type OutcomeBody = { outcome: TeamCallOutcome; notes?: string; callbackAt?: string };

/**
 * The outcome form (§11.4 step 7): required before the next dialer call, and the last step of a
 * Manual call (§11.5 step 11). `onSave` sends it; the form shows errors and the saved toast.
 */
export function OutcomeForm({
  initialNotes = "",
  onSave,
  submitLabel = "Save outcome",
  idPrefix = "outcome",
}: {
  initialNotes?: string;
  onSave: (body: OutcomeBody) => Promise<unknown>;
  submitLabel?: string;
  idPrefix?: string;
}) {
  const [outcome, setOutcome] = useState<TeamCallOutcome | "">("");
  const [callbackAt, setCallbackAt] = useState("");
  const [notes, setNotes] = useState(initialNotes);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!outcome) return setError("Choose an outcome.");
    if (outcome === "callback" && !callbackAt) return setError("Choose when to call back.");
    setPending(true);
    try {
      await onSave({
        outcome,
        notes: notes.trim() || undefined,
        callbackAt: outcome === "callback" ? fromLocalInput(callbackAt) : undefined,
      });
      toast.success(`Saved: ${teamCallOutcomeLabels[outcome]}`);
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3" noValidate>
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-text">Outcome (required)</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {teamCallOutcomes.map((o) => (
            <label
              key={o}
              className="flex cursor-pointer items-center gap-2 rounded-input border border-border-control px-3 py-2 text-13 has-[:checked]:border-primary has-[:checked]:bg-primary-tint"
            >
              <input
                type="radio"
                name={`${idPrefix}-outcome`}
                value={o}
                checked={outcome === o}
                onChange={() => {
                  setOutcome(o);
                  setError(undefined);
                }}
                className="accent-primary"
              />
              {teamCallOutcomeLabels[o]}
            </label>
          ))}
        </div>
      </fieldset>
      {outcome === "callback" ? (
        <Field id={`${idPrefix}-callback-at`} label="Call back at">
          <Input
            id={`${idPrefix}-callback-at`}
            type="datetime-local"
            value={callbackAt}
            onChange={(e) => setCallbackAt(e.target.value)}
            className="w-60"
          />
        </Field>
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
