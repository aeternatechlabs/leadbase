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
import { useState, useSyncExternalStore } from "react";
import { OutcomeForm } from "@/components/outcome-form";
import { toastError } from "@/lib/admin-api";
import { useMe } from "@/lib/auth";
import { useCallTypes } from "@/lib/calls-api";
import { formatPhone } from "@/lib/format";
import { sourcingApi, useProspectCheck, type ProspectCheck } from "@/lib/sourcing-api";

// Calling a prospect (§11.5 steps 7 and 11). The check runs first and returns the agent's call
// mode. Automatic: the Phase 5 dialer, blocked with the reason until "Prospect calls" is on and the
// 140 caller ID is set. Manual: the agent calls from their own phone, then saves the outcome.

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
      [["dialer"], ["sourcing"], ["call-log"], ["team-performance"], ["tasks"]].map((k) =>
        qc.invalidateQueries({ queryKey: k }),
      ),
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

/**
 * Manual mode (§11.5 step 11): Call opens the phone's dialer, or on a laptop shows the number with
 * Copy. Then the agent picks the outcome and taps Save; the entry is "Manual, not recorded".
 */
function ManualCall({
  prospectId,
  e164,
  reason,
}: {
  prospectId: string;
  e164: string | null;
  reason: string | null;
}) {
  const isPhone = useIsPhone();
  const invalidate = useInvalidateProspect();
  const [called, setCalled] = useState(false);
  const blocked = Boolean(reason) || !e164;

  async function copy() {
    if (!e164) return;
    try {
      await navigator.clipboard.writeText(e164);
      toast.success("Number copied");
    } catch {
      toast.error("Couldn't copy. Select the number and copy it.");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {isPhone && e164 && !blocked ? (
          <Button asChild>
            <a href={`tel:${e164}`} onClick={() => setCalled(true)}>
              <Phone aria-hidden />
              Call
            </a>
          </Button>
        ) : (
          <Button onClick={() => setCalled(true)} disabled={blocked}>
            <Phone aria-hidden />
            Call
          </Button>
        )}
        {called && e164 && !isPhone ? (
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
      {called && !blocked ? (
        <section
          aria-label="Outcome of your call"
          className="rounded-card border border-border bg-subtle p-4"
        >
          <OutcomeForm
            idPrefix={`manual-${prospectId}`}
            submitLabel="Save"
            onSave={async (body) => {
              try {
                await sourcingApi.manualCall(prospectId, body);
                setCalled(false);
              } finally {
                await invalidate();
              }
            }}
          />
        </section>
      ) : null}
    </div>
  );
}

/** Automatic mode: the Phase 5 dialer rings the agent's mobile, then the prospect. */
function AutomaticCall({ prospectId, check }: { prospectId: string; check: ProspectCheck }) {
  const types = useCallTypes();
  const invalidate = useInvalidateProspect();
  const [typeId, setTypeId] = useState("");
  const [pending, setPending] = useState(false);
  const [manual, setManual] = useState(false);
  const outbound = types.data?.callTypes.filter((t) => t.key !== "inbound") ?? [];
  const chosen = typeId || outbound[0]?.id || "";

  async function call() {
    setPending(true);
    try {
      await sourcingApi.call(prospectId, chosen);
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
        <Button onClick={() => void call()} disabled={pending || Boolean(check.block) || !chosen}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Phone aria-hidden />}
          Call
        </Button>
        {check.e164 ? (
          <span className="font-mono text-13 text-text-muted">{formatPhone(check.e164)}</span>
        ) : null}
      </div>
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
        <ManualCall prospectId={prospectId} e164={check.e164} reason={check.manual.reason} />
      ) : null}
    </div>
  );
}

export function ProspectCallButton({ prospectId }: { prospectId: string }) {
  const me = useMe().data;
  const allowed = me ? can(me.permissions, "dialer.use") : false;
  const check = useProspectCheck(allowed ? prospectId : null);
  if (!allowed) return null;
  if (check.isPending)
    return (
      <Button disabled>
        <Loader2 aria-hidden className="animate-spin" />
        Call
      </Button>
    );
  if (check.isError) return <BlockNote reason="Couldn't check this call. Reload the page." />;
  const c = check.data;
  return c.mode === "manual" ? (
    <ManualCall prospectId={prospectId} e164={c.e164} reason={c.reason} />
  ) : (
    <AutomaticCall prospectId={prospectId} check={c} />
  );
}
