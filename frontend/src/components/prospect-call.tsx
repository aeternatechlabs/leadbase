"use client";

import { MANUAL_CALL_LABEL, can } from "@leadbase/shared";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { Ban, Copy, Loader2, Phone } from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { OutcomeForm } from "@/components/outcome-form";
import { ReferButton } from "@/components/refer-line";
import { toastError } from "@/lib/admin-api";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/auth";
import { useCallTypes, useRecordingSettings } from "@/lib/calls-api";
import { formatDateTime, formatPhone } from "@/lib/format";
import {
  sourcingApi,
  useManualAttempt,
  useProspectCheck,
  type ProspectCheck,
} from "@/lib/sourcing-api";

// Calling a prospect (§11.5 steps 7 and 11). The check runs first and returns the agent's call
// mode. Automatic: the Phase 5 dialer, blocked with the reason until "Prospect calls" is on and the
// 140 caller ID is set. Manual: tapping Call records the attempt, the agent calls from their own
// phone, then saves the outcome on that attempt (owner decision, 4 Dec 2026).

const COARSE = "(pointer: coarse)";

/** True on a phone or tablet, where a tel: link opens the dialer. False while rendering the build. */
function useIsPhone() {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(COARSE);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia(COARSE).matches,
    () => false,
  );
}

function useInvalidateProspect() {
  const qc = useQueryClient();
  return () =>
    Promise.all(
      [
        ["dialer"],
        ["sourcing"],
        ["call-log"],
        ["tasks"],
        ["home"],
        ["team-performance"],
        ["unified-day-plan"],
        ["unified-daily"],
        ["unified-overview"],
        ["outreach-report"],
      ].map((k) => qc.invalidateQueries({ queryKey: k })),
    );
}

function BlockNote({ reason }: { reason: string }) {
  return (
    <p
      role="status"
      className="flex items-start gap-2 rounded-input border border-danger/25 bg-danger-tint px-3 py-2 text-13 text-danger"
    >
      <Ban aria-hidden className="mt-0.5 size-4 shrink-0" />
      {reason}
    </p>
  );
}

type CallProps = {
  prospectId: string;
  /**
   * The line's reasons for "Not interested". Set for an open prospect; left out for a lead
   * converted from one, which is called in the agent's mode but saves a lead's outcomes.
   */
  lostReasons?: string[];
  /** After the outcome is saved, for example to move the queue on */
  onSaved?: () => void;
  saveLabel?: string;
  /** The prospect's line: Refer to another line sits under the outcome form (5 Dec 2026) */
  lineId?: string;
};

/**
 * Manual mode (§11.5 step 11): Call records the attempt and opens the phone's dialer, or on a
 * laptop shows the number with Copy. The outcome is saved on that attempt, so a reload, a slow
 * network or a double tap never loses or doubles it, and it can never land on another prospect.
 */
function ManualCall({
  prospectId,
  e164,
  reason,
  lostReasons,
  onSaved,
  saveLabel = "Save",
  lineId,
}: CallProps & { e164: string | null; reason: string | null }) {
  const isPhone = useIsPhone();
  const invalidate = useInvalidateProspect();
  const attemptQ = useManualAttempt();
  const open = attemptQ.data?.attempt ?? null;
  const [starting, setStarting] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const mine = open && open.prospectId === prospectId ? open : null;
  const other = open && open.prospectId !== prospectId ? open : null;
  const blocked = Boolean(reason) || !e164 || Boolean(other);

  async function start() {
    setStarting(true);
    try {
      await sourcingApi.manualStart(prospectId);
    } catch (err) {
      toastError(err);
    } finally {
      setStarting(false);
      await attemptQ.refetch();
    }
  }

  async function copy() {
    if (!e164) return;
    try {
      await navigator.clipboard.writeText(e164);
      toast.success("Number copied");
    } catch {
      toast.error("Couldn't copy. Select the number and copy it.");
    }
  }

  async function cancel() {
    if (!mine) return;
    setCancelling(true);
    try {
      await sourcingApi.cancelAttempt(mine.id);
      await attemptQ.refetch();
    } catch (err) {
      toastError(err);
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {other ? (
        <p
          role="status"
          className="rounded-input border border-warning-border bg-warning-tint px-3 py-2 text-13"
        >
          Save the outcome of your call to{" "}
          <Link
            href={`/sourcing/prospects/detail/?id=${other.prospectId ?? ""}`}
            className="font-medium text-primary hover:underline"
          >
            {other.prospectName ?? "your last prospect"}
          </Link>{" "}
          first.
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {isPhone && e164 && !blocked ? (
          // The dialer opens at once; the attempt is recorded in the background.
          <Button asChild>
            <a href={`tel:${e164}`} onClick={() => void start()}>
              <Phone aria-hidden />
              Call
            </a>
          </Button>
        ) : (
          <Button onClick={() => void start()} disabled={blocked || starting || Boolean(mine)}>
            {starting ? <Loader2 aria-hidden className="animate-spin" /> : <Phone aria-hidden />}
            Call
          </Button>
        )}
        {mine && e164 && !isPhone ? (
          <>
            <span className="font-mono text-base text-text">{formatPhone(e164)}</span>
            <Button variant="secondary" size="sm" onClick={() => void copy()}>
              <Copy aria-hidden />
              Copy
            </Button>
          </>
        ) : null}
      </div>
      {reason ? <BlockNote reason={reason} /> : null}
      <p className="text-13 text-text-muted">
        Manual: call from your own phone, then save the outcome. Saved as “{MANUAL_CALL_LABEL}”.
      </p>
      {mine ? (
        <section
          aria-label="Outcome of your call"
          className="rounded-card border border-border bg-subtle p-4"
        >
          <p className="mb-3 text-13 text-text-muted">
            Call started {formatDateTime(mine.startedAt)}. Save the outcome by{" "}
            {formatDateTime(mine.saveBy)}.
          </p>
          <OutcomeForm
            key={mine.id}
            idPrefix={`manual-${prospectId}`}
            submitLabel={saveLabel}
            prospect={lostReasons ? { lostReasons } : undefined}
            prospectCalling
            onSave={async (body) => {
              try {
                await sourcingApi.manualCall(prospectId, { ...body, attemptId: mine.id });
              } finally {
                await invalidate();
              }
              onSaved?.();
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            className="mt-2"
            disabled={cancelling}
            onClick={() => void cancel()}
          >
            Didn&apos;t call
          </Button>
          {lineId ? (
            <div className="mt-2">
              <ReferButton prospectId={prospectId} lineId={lineId} size="sm" />
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

/** Automatic mode: the Phase 5 dialer rings the agent's mobile, then the prospect. */
function AutomaticCall({ check, ...props }: CallProps & { check: ProspectCheck }) {
  const types = useCallTypes();
  const recordingSettings = useRecordingSettings();
  const invalidate = useInvalidateProspect();
  const [typeId, setTypeId] = useState("");
  const [recordingPreference, setRecordingPreference] = useState<"default" | "record" | "skip">(
    "default",
  );
  const [pending, setPending] = useState(false);
  const [manual, setManual] = useState(false);
  const outbound = types.data?.callTypes.filter((t) => t.key !== "inbound") ?? [];
  const chosen = typeId || outbound[0]?.id || "";

  async function call() {
    setPending(true);
    try {
      await sourcingApi.call(props.prospectId, chosen, recordingPreference);
      setRecordingPreference("default");
      toast.success("Your phone is ringing. Answer it to call the prospect.");
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
      await invalidate();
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
                {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={
            check.doNotRecord || recordingSettings.data?.recording.recordAll
              ? "default"
              : recordingPreference
          }
          onValueChange={(value) => setRecordingPreference(value as "default" | "record" | "skip")}
          disabled={
            check.doNotRecord ||
            recordingSettings.isPending ||
            recordingSettings.isError ||
            Boolean(recordingSettings.data?.recording.recordAll)
          }
        >
          <SelectTrigger className="h-9 w-48" aria-label="Recording for this call">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="default">
              Recording:{" "}
              {check.doNotRecord
                ? "off"
                : recordingSettings.data?.recording.recordAll
                  ? "all calls"
                  : "call type"}
            </SelectItem>
            <SelectItem value="record">Record this call</SelectItem>
            <SelectItem value="skip">Do not record</SelectItem>
          </SelectContent>
        </Select>
        <Button onClick={() => void call()} disabled={pending || Boolean(check.block) || !chosen}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Phone aria-hidden />}
          Call
        </Button>
        {check.e164 ? (
          <span className="font-mono text-13 text-text-muted">{formatPhone(check.e164)}</span>
        ) : null}
      </div>
      {check.callerId ? (
        <p className="text-13 text-text-muted">
          Caller ID · {check.series === "140" ? "140-series" : "ordinary"} ·{" "}
          <span className="font-mono">{formatPhone(check.callerId)}</span>
        </p>
      ) : null}
      {check.reason ? <BlockNote reason={check.reason} /> : null}
      {/* The fallback (§11.5 step 11): when the call can't be placed, call manually instead. */}
      {check.manual && !manual ? (
        <div>
          <Button variant="secondary" size="sm" onClick={() => setManual(true)}>
            Call from my phone instead
          </Button>
        </div>
      ) : null}
      {check.manual && manual ? (
        <ManualCall {...props} e164={check.e164} reason={check.manual.reason} />
      ) : null}
    </div>
  );
}

export function ProspectCallButton(props: CallProps) {
  const me = useMe().data;
  const allowed = me ? can(me.permissions, "dialer.use") : false;
  const check = useProspectCheck(allowed ? props.prospectId : null);
  if (!allowed || !me) return null;
  if (check.isPending)
    return (
      <Button disabled>
        <Loader2 aria-hidden className="animate-spin" />
        Call
      </Button>
    );
  if (check.isError) {
    const error = check.error;
    const managesSourcing = can(me.permissions, "sourcing.manage");
    const reason =
      error instanceof ApiError
        ? error.status === 401
          ? "Your session has expired. Sign in again, then retry the call check."
          : error.status === 403
            ? "Your account doesn't have permission to call prospects. Ask an administrator to check your role."
            : error.status === 404
              ? managesSourcing
                ? "This prospect isn't assigned to you or is no longer available. If it appears under Team prospects, assign it to yourself before calling."
                : "This prospect isn't assigned to you or is no longer available. Ask your team lead to assign it to you."
              : error.status === 0
                ? "Leadbase couldn't reach the call service. Check your connection and retry."
                : error.message
        : "Leadbase couldn't check whether this call is allowed. Retry the check.";
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-3 rounded-input border border-danger/25 bg-danger-tint px-3 py-2 text-13 text-danger"
      >
        <Ban aria-hidden className="size-4 shrink-0" />
        <span className="min-w-0 flex-1">{reason}</span>
        <Button
          variant="secondary"
          size="sm"
          disabled={check.isFetching}
          onClick={() => void check.refetch()}
        >
          {check.isFetching ? <Loader2 aria-hidden className="animate-spin" /> : null}
          Retry check
        </Button>
      </div>
    );
  }
  const c = check.data;
  return c.mode === "manual" ? (
    <ManualCall {...props} e164={c.e164} reason={c.reason} />
  ) : (
    <AutomaticCall {...props} check={c} />
  );
}
