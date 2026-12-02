"use client";

import { can } from "@leadbase/shared";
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
import { Ban, Loader2, Phone } from "lucide-react";
import { useState } from "react";
import { toastError } from "@/lib/admin-api";
import { useMe } from "@/lib/auth";
import { useCallTypes } from "@/lib/calls-api";
import { formatPhone } from "@/lib/format";
import { sourcingApi, useProspectCheck } from "@/lib/sourcing-api";

/**
 * Call a prospect through the Phase 5 dialer (§11.5 step 7). The check runs first: until
 * "Prospect calls" is on and the 140 caller ID is set, the button is blocked and shows why.
 */
export function ProspectCallButton({ prospectId }: { prospectId: string }) {
  const me = useMe().data;
  const allowed = me ? can(me.permissions, "dialer.use") : false;
  const check = useProspectCheck(allowed ? prospectId : null);
  const types = useCallTypes();
  const qc = useQueryClient();
  const [typeId, setTypeId] = useState("");
  const [pending, setPending] = useState(false);
  if (!allowed) return null;
  const outbound = types.data?.callTypes.filter((t) => t.key !== "inbound") ?? [];
  const chosen = typeId || outbound[0]?.id || "";
  const block = check.data?.reason;

  async function call() {
    setPending(true);
    try {
      await sourcingApi.call(prospectId, chosen);
      toast.success("Your phone is ringing. Answer it to call the prospect.");
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
      await Promise.all(
        [["dialer"], ["sourcing"], ["call-log"]].map((k) => qc.invalidateQueries({ queryKey: k })),
      );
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
        <Button
          onClick={() => void call()}
          disabled={pending || check.isPending || Boolean(block) || !chosen}
        >
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : <Phone aria-hidden />}
          Call
        </Button>
        {check.data?.e164 ? (
          <span className="font-mono text-13 text-text-muted">{formatPhone(check.data.e164)}</span>
        ) : null}
      </div>
      {block ? (
        <p
          role="status"
          className="flex items-start gap-2 rounded-input border border-danger/25 bg-danger-tint px-3 py-2 text-13 text-danger"
        >
          <Ban aria-hidden className="mt-0.5 size-4 shrink-0" />
          {block}
        </p>
      ) : null}
    </div>
  );
}
