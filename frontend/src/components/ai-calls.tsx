"use client";

import { aiCallOutcomeLabels, can } from "@leadbase/shared";
import { Badge, Button, Collapse } from "@leadbase/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PhoneCall } from "lucide-react";
import { useId, useState } from "react";
import { API_URL } from "@/lib/api";
import { toastError } from "@/lib/admin-api";
import { callApi, useSubjectCalls, type CallRow } from "@/lib/ai-calls-api";
import { useMe } from "@/lib/auth";
import { formatDateTime } from "@/lib/format";

const statusText: Record<string, string> = {
  no_answer: "No answer",
  busy: "Busy",
  failed: "Did not connect",
  voicemail: "Voicemail",
  dnd_blocked: "Blocked by DND",
};

function duration(sec: number | null) {
  if (!sec) return "";
  const m = Math.floor(sec / 60);
  return ` · ${m ? `${String(m)} min ` : ""}${String(sec % 60)} s`;
}

function CallItem({ call, canListen }: { call: CallRow; canListen: boolean }) {
  const [open, setOpen] = useState(false);
  const transcriptId = useId();
  const query = useQueryClient();
  const fetchAgain = useMutation({
    mutationFn: () => callApi.retryMedia(call.id),
    onError: toastError,
    onSuccess: () => query.invalidateQueries({ queryKey: ["calls"] }),
  });
  return (
    <li className="flex flex-col gap-2 border-b border-border pb-3 last:border-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={call.status === "connected" ? "info" : "neutral"}>
          <PhoneCall aria-hidden />
          AI call
        </Badge>
        <span className="text-13 font-medium text-text">
          {call.outcome
            ? aiCallOutcomeLabels[call.outcome]
            : (statusText[call.status] ?? "Connected")}
        </span>
        <span className="text-xs text-text-muted">
          {formatDateTime(call.startedAt ?? call.createdAt)}
          {duration(call.durationSec)}
        </span>
      </div>
      {call.summary ? <p className="text-13 text-text">{call.summary}</p> : null}
      {call.preferredTime || call.timeline ? (
        <p className="text-xs text-text-muted">
          {call.preferredTime ? `Preferred time: ${call.preferredTime}. ` : ""}
          {call.timeline ? `Timeline: ${call.timeline}.` : ""}
        </p>
      ) : null}
      {call.hasRecording && canListen ? (
        // Playback goes through the API, which checks permission and audits it (§3.4).
        <audio
          controls
          preload="none"
          src={`${API_URL}/api/calls/${call.id}/recording`}
          className="h-9 w-full"
          aria-label={`Recording of the AI call on ${formatDateTime(call.createdAt)}`}
        />
      ) : call.status === "connected" && call.mediaStatus === "pending" ? (
        <p className="text-xs text-text-muted">Fetching the recording and transcript…</p>
      ) : null}
      {canListen && call.mediaStatus === "failed" ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs text-text-muted">
            The recording or transcript could not be fetched.
          </p>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={fetchAgain.isPending}
            onClick={() => fetchAgain.mutate()}
          >
            Fetch again
          </Button>
        </div>
      ) : null}
      {call.transcript?.length ? (
        <div>
          <button
            type="button"
            className="text-13 text-primary hover:underline"
            aria-expanded={open}
            aria-controls={transcriptId}
            onClick={() => setOpen(!open)}
          >
            {open ? "Hide transcript" : "Show transcript"}
          </button>
          <Collapse open={open} id={transcriptId}>
            <ol className="mt-2 flex flex-col gap-1.5 rounded-input bg-subtle p-3">
              {call.transcript.map((t, i) => (
                <li key={i} className="text-13">
                  <span className="font-medium text-text">
                    {t.role === "agent" ? "Assistant" : "Customer"}:
                  </span>{" "}
                  <span className="text-text">{t.text}</span>
                </li>
              ))}
            </ol>
          </Collapse>
        </div>
      ) : null}
    </li>
  );
}

/** AI calls on a lead, with outcome, summary, recording and transcript (§11.3 done check). */
export function LeadCalls({ leadId }: { leadId: string }) {
  return <SubjectCalls id={leadId} by="leadId" />;
}

export function ContactCalls({ contactId }: { contactId: string }) {
  return <SubjectCalls id={contactId} by="contactId" />;
}

function SubjectCalls({ id, by }: { id: string; by: "leadId" | "contactId" }) {
  const me = useMe().data;
  const canRead = me ? can(me.permissions, "calls.read") : false;
  const canListen = me ? can(me.permissions, "recordings.listen") : false;
  const { data, isPending, isError } = useSubjectCalls(id, canRead, by);
  if (!canRead) return null;
  if (isPending) return <p className="text-13 text-text-muted">Loading calls…</p>;
  if (isError) return <p className="text-13 text-danger">The calls didn&apos;t load.</p>;
  if (!data.calls.length) return <p className="text-13 text-text-muted">No AI calls yet.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {data.calls.map((c) => (
        <CallItem key={c.id} call={c} canListen={canListen} />
      ))}
    </ul>
  );
}
