"use client";

import {
  can,
  liveTeamCallStatuses,
  prospectStatusLabels,
  teamCallStatusLabels,
  type ProspectStatus,
} from "@leadbase/shared";
import {
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Ban, CircleDot, Loader2, Phone, PhoneOff, Square } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toastError } from "@/lib/admin-api";
import { useMe } from "@/lib/auth";
import {
  callsApi,
  useCallCheck,
  useCallTypes,
  useCurrentCall,
  useRecordingSettings,
} from "@/lib/calls-api";
import { formatPhone } from "@/lib/format";
import { OutcomeForm } from "./outcome-form";
import { ReferButton } from "./refer-line";
import { ProspectCallButton } from "./prospect-call";

// The team dialer's shared parts (MASTER-PLAN §11.4): the Call button with the pre-call check,
// the live call panel (timer, recording state, Record/Stop, notes) and the mandatory outcome.

function useInvalidateCalls() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [["dialer"], ["call-log"], ["leads"], ["tasks"], ["calls"], ["contact"]].map((k) =>
        qc.invalidateQueries({ queryKey: k }),
      ),
    );
}

/** Seconds since `from`, ticking every second while `running`. */
function useElapsed(from: string | null, running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [running]);
  return from ? Math.max(0, Math.floor((now - new Date(from).getTime()) / 1000)) : 0;
}

export function formatDuration(sec: number | null): string {
  if (sec === null) return "—";
  const m = Math.floor(sec / 60);
  return `${String(m)}:${String(sec % 60).padStart(2, "0")}`;
}

const recordingText: Record<string, string> = {
  do_not_record: "Not recorded: the contact asked not to be recorded",
  record_all: "Recorded: Record all calls is on",
  always: "Recorded: this call type is always recorded",
  never: "Not recorded: this call type is never recorded",
  agent_on: "You decide: recording starts on",
  agent_off: "You decide: recording starts off",
  call_on: "Recording selected for this call",
  call_off: "Recording skipped for this call",
};

/**
 * Call: picks a call type and places the call. The check runs first so a blocked call shows why
 * (cold lead, no consent, outside hours…) and the button stays off (§11.4 step 2).
 */
export function CallButton({
  contactId,
  leadId,
  label = "Call",
  onPlaced,
}: {
  contactId: string;
  leadId?: string;
  label?: string;
  onPlaced?: () => void;
}) {
  const me = useMe().data;
  const allowed = me ? can(me.permissions, "dialer.use") : false;
  const types = useCallTypes();
  const outbound = types.data?.callTypes.filter((t) => t.key !== "inbound") ?? [];
  const [typeId, setTypeId] = useState("");
  const chosen = typeId || outbound[0]?.id || "";
  const check = useCallCheck(allowed ? contactId : null, chosen, leadId);
  const recordingSettings = useRecordingSettings();
  const invalidate = useInvalidateCalls();
  const [recordingPreference, setRecordingPreference] = useState<"default" | "record" | "skip">(
    "default",
  );
  const [pending, setPending] = useState(false);
  if (!allowed) return null;
  // A lead converted from a prospect is called as a prospect call, in the agent's call mode
  // (§11.5 steps 6 and 11).
  if (check.data?.prospectId) return <ProspectCallButton prospectId={check.data.prospectId} />;
  const block = check.data?.reason;
  const recordingLocked = Boolean(
    recordingSettings.data?.recording.recordAll || check.data?.doNotRecord,
  );

  async function call() {
    setPending(true);
    try {
      await callsApi.place({ contactId, leadId, callTypeId: chosen, recordingPreference });
      setRecordingPreference("default");
      await invalidate();
      toast.success("Your phone is ringing. Answer it to call the customer.");
      onPlaced?.();
    } catch (err) {
      toastError(err);
      await invalidate();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={chosen} onValueChange={setTypeId}>
          <SelectTrigger className="h-9 w-44" aria-label="Call type">
            <SelectValue placeholder="Call type" />
          </SelectTrigger>
          <SelectContent>
            {outbound.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name} · {t.purpose === "promotional" ? "promotional" : "service"}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={recordingLocked ? "default" : recordingPreference}
          onValueChange={(value) => setRecordingPreference(value as "default" | "record" | "skip")}
          disabled={recordingLocked || recordingSettings.isPending || recordingSettings.isError}
        >
          <SelectTrigger className="h-9 w-48" aria-label="Recording for this call">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="default">
              Recording:{" "}
              {check.data?.doNotRecord
                ? "off"
                : recordingSettings.data?.recording.recordAll
                  ? "all calls"
                  : "call type"}
            </SelectItem>
            <SelectItem value="record">Record this call</SelectItem>
            <SelectItem value="skip">Do not record</SelectItem>
          </SelectContent>
        </Select>
        <Button
          onClick={() => void call()}
          disabled={pending || !check.data || Boolean(block) || !chosen}
        >
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Phone aria-hidden />}
          {label}
        </Button>
        {check.data?.e164 ? (
          <span className="font-mono text-13 text-text-muted">{formatPhone(check.data.e164)}</span>
        ) : null}
      </div>
      {check.data?.callerId ? (
        <p className="text-13 text-text-muted">
          Caller ID · {check.data.series === "140" ? "140-series" : "ordinary"} ·{" "}
          <span className="font-mono">{formatPhone(check.data.callerId)}</span>
        </p>
      ) : null}
      {block ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-input border border-danger/25 bg-danger-tint px-3 py-2 text-13 text-danger"
        >
          <Ban aria-hidden className="mt-0.5 size-4 shrink-0" />
          {block}
        </p>
      ) : check.data?.doNotRecord ? (
        <p className="text-13 text-text-muted">This contact asked not to be recorded.</p>
      ) : null}
    </div>
  );
}

/** The live call panel (§11.4 step 5), or the outcome form once the call has ended. */
export function LiveCallPanel() {
  const me = useMe().data;
  const allowed = me ? can(me.permissions, "dialer.use") : false;
  const canControl = me ? can(me.permissions, "recordings.control") : false;
  const current = useCurrentCall(allowed);
  const invalidate = useInvalidateCalls();
  const call = current.data?.call ?? null;
  const live = call ? liveTeamCallStatuses.includes(call.status) && !call.endedAt : false;
  const elapsed = useElapsed(call?.answeredAt ?? null, live);
  const [notes, setNotes] = useState("");
  const [seen, setSeen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (call && seen !== call.id) {
    setSeen(call.id);
    setNotes(call.notes ?? "");
  }
  if (!allowed || !call) return null;

  async function act(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
      await invalidate();
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label="Current call"
      className="flex flex-col gap-4 rounded-card border border-primary bg-surface p-5"
    >
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold text-text">
          {call.contact?.name ?? formatPhone(call.e164)}
        </h2>
        <span className="font-mono text-13 text-text-muted">{formatPhone(call.e164)}</span>
        <Badge tone={call.status === "connected" ? "success" : live ? "info" : "neutral"}>
          {teamCallStatusLabels[call.status]}
        </Badge>
        {call.callType ? <Badge>{call.callType}</Badge> : null}
        {call.answeredAt ? (
          <span className="ml-auto font-mono text-lg tabular-nums text-text" aria-label="Call time">
            {formatDuration(call.endedAt ? call.durationSec : elapsed)}
          </span>
        ) : null}
      </div>

      {/* An inbound call lists every line the caller is a prospect in (owner decision, 5 Dec 2026). */}
      {call.direction === "inbound" && call.prospectLines?.length ? (
        <ul aria-label="Prospect in these lines" className="flex flex-wrap gap-x-4 gap-y-1 text-13">
          {call.prospectLines.map((x) => (
            <li key={x.prospectId}>
              <Link
                href={`/sourcing/prospects/detail/?id=${x.prospectId}`}
                className="text-primary hover:underline"
              >
                {x.line}
              </Link>
              <span className="text-text-muted">
                {" "}
                · {prospectStatusLabels[x.status as ProspectStatus] ?? x.status}
                {x.owner ? ` · ${x.owner}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <div className="flex flex-wrap items-center gap-3">
        <span
          className={`flex items-center gap-1.5 text-13 ${call.recordingOn ? "text-danger" : "text-text-muted"}`}
        >
          <CircleDot aria-hidden className="size-4" />
          {call.recordingOn ? "Recording" : "Not recording"}
        </span>
        <span className="text-13 text-text-muted">
          {recordingText[call.recordingDecision ?? ""] ?? ""}
        </span>
        {live && call.recordingControl && canControl && call.status === "connected" ? (
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void act(() => callsApi.setRecording(call.id, !call.recordingOn))}
          >
            {call.recordingOn ? <Square aria-hidden /> : <CircleDot aria-hidden />}
            {call.recordingOn ? "Stop recording" : "Record"}
          </Button>
        ) : null}
        {live ? (
          <Button
            variant="danger"
            size="sm"
            disabled={busy}
            onClick={() => void act(() => callsApi.hangup(call.id))}
          >
            <PhoneOff aria-hidden />
            End call
          </Button>
        ) : null}
      </div>

      {call.failureReason && !call.answeredAt && call.endedAt ? (
        <p className="text-13 text-text-muted">Vobiz: {call.failureReason}</p>
      ) : null}

      {live ? (
        <Field id="live-notes" label="Notes">
          <textarea
            id="live-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onBlur={() => void act(() => callsApi.saveNotes(call.id, notes))}
            rows={3}
            maxLength={4000}
            className="w-full rounded-input border border-border-control bg-surface px-3 py-2 text-sm text-text"
          />
        </Field>
      ) : null}

      {call.needsOutcome ? (
        <OutcomeForm
          key={call.id}
          initialNotes={call.notes ?? ""}
          prospect={call.prospect ? { lostReasons: call.prospect.lostReasons } : undefined}
          prospectCalling={call.prospectCall ?? Boolean(call.prospect)}
          vobiz140={call.vobiz140}
          leadReasons={call.prospect ? undefined : call.lead?.lostReasons}
          onSave={async (body) => {
            await callsApi.setOutcome(call.id, body);
            await invalidate();
          }}
        />
      ) : null}
      {/* Refer to another line from the outcome form (owner decision, 5 Dec 2026). */}
      {call.needsOutcome && call.prospect ? (
        <div>
          <ReferButton
            prospectId={call.prospect.id}
            lineId={call.prospect.businessLineId}
            size="sm"
          />
        </div>
      ) : null}
    </section>
  );
}

/** Asks for confirmation, then deletes a recording (admin, recordings.delete). */
export function DeleteRecordingDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onConfirm: () => Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete this recording?</DialogTitle>
          <DialogDescription>
            The audio is deleted now and cannot be recovered. The call stays in the list, and the
            deletion is written to the audit log.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="danger"
            disabled={pending}
            onClick={() => {
              setPending(true);
              void onConfirm().finally(() => setPending(false));
            }}
          >
            {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
            Delete recording
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
