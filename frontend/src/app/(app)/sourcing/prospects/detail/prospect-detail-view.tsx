"use client";

import {
  MANUAL_CALL_LABEL,
  can,
  noReferReasons,
  type ProspectClosedReason,
  teamCallOutcomeLabels,
  teamCallStatusLabels,
  type TeamCallOutcome,
  type TeamCallStatus,
} from "@leadbase/shared";
import { Button, EmptyState, toast } from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Loader2, Store, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { LiveCallPanel, formatDuration } from "@/components/calls";
import { ListError, ListSkeleton } from "@/components/list-states";
import { ProspectCallButton } from "@/components/prospect-call";
import { ReferButton } from "@/components/refer-line";
import { toastError } from "@/lib/admin-api";
import { useMe } from "@/lib/auth";
import { dueLabel, formatDateTime, formatPhone } from "@/lib/format";
import { sourcingApi, useProspect } from "@/lib/sourcing-api";
import { useIdParam } from "@/lib/url-state";
import { StatusBadge } from "../prospects-view";

// One prospect (MASTER-PLAN §11.5): details, the Call button in the agent's call mode with its
// checks and outcome, and Convert to lead after "Interested" or "Booked".

const eventText: Record<string, string> = {
  assigned: "Assigned",
  outcome: "Outcome",
  recycled: "Returned to the pool (no activity)",
  unassigned: "Taken from its owner",
  converted: "Converted to a lead",
  info_sent: "Info sent",
  closed: "Closed for the same phone in another line",
  line_changed: "Moved to another business line",
  referred_to: "Referred to another line",
  referred_from: "Referred from another line",
  note: "Note from another line",
};

export function ProspectDetailView() {
  const id = useIdParam();
  const me = useMe().data;
  const q = useProspect(id);
  const router = useRouter();
  const qc = useQueryClient();
  const [converting, setConverting] = useState(false);

  async function convert() {
    setConverting(true);
    try {
      const res = await sourcingApi.convert(id);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      // Linked to an open lead someone else owns (5 Dec 2026): the agent can't open it, so the
      // page stays here and names the owner instead of opening a page that refuses them.
      if (!res.canOpenLead) {
        toast.success(
          `Converted. Linked to ${res.leadOwner?.name ?? "another person"}'s open lead for this business.`,
        );
        return;
      }
      toast.success(
        res.linkedToOpenLead
          ? "Converted. Linked to the open lead for this business."
          : "Converted. It has no consent basis yet, so it is called only as a prospect call.",
      );
      router.push(`/leads/detail/?id=${res.leadId}`);
    } catch (err) {
      toastError(err);
    } finally {
      setConverting(false);
    }
  }

  if (q.isPending) return <ListSkeleton label="Loading the prospect" rows={5} />;
  if (q.isError) return <ListError error={q.error} onRetry={() => void q.refetch()} />;
  const p = q.data.prospect;
  const open = p.status !== "closed" && p.status !== "converted";
  // Only the agent who owns a prospect calls it, logs outcomes and converts it (2 Dec 2026).
  const mine = Boolean(me && p.owner?.id === me.user.id);
  // Refer (owner decision, 5 Dec 2026): the owner, or a manager or team lead in scope; never for
  // a business closed as Wrong number, DND blocked or Do not contact.
  const canRefer =
    (mine || Boolean(me && can(me.permissions, "sourcing.manage"))) &&
    !["review", "discarded"].includes(p.status) &&
    !(p.closedReason && noReferReasons.includes(p.closedReason as ProspectClosedReason));

  return (
    <>
      <Link
        href="/sourcing/prospects/"
        className="mb-3 inline-flex items-center gap-1 text-13 text-primary hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Prospects
      </Link>
      <PageHeader
        title={p.name}
        description={[p.category, p.businessLine.name].filter(Boolean).join(" · ")}
        actions={
          <>
            {canRefer ? <ReferButton prospectId={p.id} lineId={p.businessLine.id} /> : null}
            {p.convertedLeadId && p.convertedLead?.canOpen === false ? (
              <span className="self-center text-13 text-text-muted">
                Linked to {p.convertedLead.owner?.name ?? "another person"}&apos;s lead
              </span>
            ) : p.convertedLeadId ? (
              <Button asChild variant="secondary">
                <Link href={`/leads/detail/?id=${p.convertedLeadId}`}>Open the lead</Link>
              </Button>
            ) : p.qualifiedAt && mine && open ? (
              <Button onClick={() => void convert()} disabled={converting}>
                {converting ? (
                  <Loader2 aria-hidden className="animate-spin" />
                ) : (
                  <UserPlus aria-hidden />
                )}
                Convert to lead
              </Button>
            ) : null}
          </>
        }
      />
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          <LiveCallPanel />
          <section
            aria-label="Details"
            className="rounded-card border border-border bg-surface p-5"
          >
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <StatusBadge p={p} />
              {/* The badge already shows the status; this line only adds the owner. */}
              {p.owner ? (
                <span className="text-13 text-text-muted">Owner: {p.owner.name}</span>
              ) : null}
            </div>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="text-13 text-text-muted">Phone</dt>
                <dd className="font-mono">{formatPhone(p.e164)}</dd>
              </div>
              <div>
                <dt className="text-13 text-text-muted">Website</dt>
                <dd className="truncate">
                  {p.website ? (
                    <a
                      href={p.website}
                      target="_blank"
                      rel="noreferrer noopener"
                      title={p.website}
                      className="text-primary hover:underline"
                    >
                      {p.website}
                    </a>
                  ) : (
                    "—"
                  )}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-13 text-text-muted">Address</dt>
                <dd className="break-words">
                  {p.address ?? "—"}
                  {p.mapsUrl ? (
                    <a
                      href={p.mapsUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="ml-2 inline-flex items-center gap-1 text-13 text-primary hover:underline"
                    >
                      Google Maps
                      <ExternalLink aria-hidden className="size-3.5" />
                    </a>
                  ) : null}
                </dd>
              </div>
              <div>
                <dt className="text-13 text-text-muted">Rating</dt>
                <dd className="tabular-nums">
                  {p.rating === null
                    ? "—"
                    : `${p.rating.toFixed(1)} from ${String(p.reviewCount ?? 0)} reviews`}
                </dd>
              </div>
              <div>
                <dt className="text-13 text-text-muted">Unanswered attempts</dt>
                <dd className="tabular-nums">{p.unansweredAttempts}</dd>
              </div>
              <div>
                <dt className="text-13 text-text-muted">Imported</dt>
                <dd className="break-words">
                  {formatDateTime(p.createdAt)}
                  {p.search ? ` from “${p.search.name}”` : ""}
                </dd>
              </div>
              <div>
                <dt className="text-13 text-text-muted">Last activity</dt>
                <dd>{formatDateTime(p.lastActivityAt)}</dd>
              </div>
            </dl>
          </section>
          {p.otherLines.length ? (
            <section
              aria-label="Also a prospect in another line"
              className="rounded-card border border-info/30 bg-info-tint p-4 text-13"
            >
              {p.otherLines.map((o) => (
                <p key={o.id}>
                  Also a prospect in {o.businessLine.name}
                  {o.owner ? ` (owner ${o.owner.name})` : " (unassigned)"}:{" "}
                  {o.lastOutcome
                    ? (teamCallOutcomeLabels[o.lastOutcome as TeamCallOutcome] ?? o.lastOutcome)
                    : "not called yet"}
                  .
                </p>
              ))}
            </section>
          ) : null}
          {open && mine ? (
            <section
              aria-label="Call"
              className="flex flex-col gap-5 rounded-card border border-border bg-surface p-5"
            >
              <ProspectCallButton
                prospectId={p.id}
                lostReasons={p.businessLine.lostReasons}
                lineId={canRefer ? p.businessLine.id : undefined}
                saveLabel="Save & next"
                // The next prospect in the agent's queue, instead of going back to find it.
                onSaved={() => router.push("/dialer/?queue=prospects")}
              />
              <p className="text-13 text-text-muted">
                The outcome moves the prospect on: a follow-up with its next step, a retry or
                closed. Save &amp; next opens your next prospect.
              </p>
            </section>
          ) : null}
        </div>
        <aside className="flex min-w-0 flex-col gap-5">
          <section
            aria-labelledby="p-calls"
            className="rounded-card border border-border bg-surface p-5"
          >
            <h2 id="p-calls" className="mb-3 text-base font-semibold text-text">
              Calls
            </h2>
            {p.calls.length ? (
              <ul className="flex flex-col gap-2 text-13">
                {p.calls.map((c) => (
                  <li key={c.id} className="flex flex-col">
                    <Link
                      href={`/calls/?call=${c.id}`}
                      className="font-medium text-text hover:text-primary hover:underline"
                    >
                      {teamCallStatusLabels[c.status as TeamCallStatus] ?? c.status}
                      {c.outcome
                        ? ` · ${teamCallOutcomeLabels[c.outcome as TeamCallOutcome] ?? c.outcome}`
                        : ""}
                    </Link>
                    <span className="text-text-muted">
                      {formatDateTime(c.startedAt ?? c.createdAt)} · {c.agent?.name ?? "—"} ·{" "}
                      {c.manual ? MANUAL_CALL_LABEL : formatDuration(c.durationSec)}
                      {c.hangupCause ? ` · ${c.hangupCause}` : ""}
                    </span>
                    {c.outcomeReason ? (
                      <span className="text-text-muted">Reason: {c.outcomeReason}</span>
                    ) : null}
                    {c.notes ? (
                      <span className="whitespace-pre-wrap break-words text-text">{c.notes}</span>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-13 text-text-muted">No calls yet.</p>
            )}
          </section>
          {p.tasks.length ? (
            <section
              aria-labelledby="p-tasks"
              className="rounded-card border border-border bg-surface p-5"
            >
              <h2 id="p-tasks" className="mb-3 text-base font-semibold text-text">
                Next step
              </h2>
              <ul className="flex flex-col gap-1 text-13">
                {p.tasks.map((t) => {
                  const due = dueLabel(t.dueAt);
                  return (
                    <li key={t.id}>
                      {t.title} ·{" "}
                      <span className={due.overdue ? "font-medium text-danger" : undefined}>
                        {due.text}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
          <section
            aria-labelledby="p-history"
            className="rounded-card border border-border bg-surface p-5"
          >
            <h2 id="p-history" className="mb-3 text-base font-semibold text-text">
              History
            </h2>
            {p.events.length ? (
              <ol className="flex flex-col gap-2 text-13">
                {p.events.map((e) => (
                  <li key={e.id}>
                    <span className="font-medium text-text">
                      {eventText[e.kind] ?? e.kind}
                      {e.kind === "outcome" && e.detail
                        ? `: ${teamCallOutcomeLabels[e.detail as TeamCallOutcome] ?? e.detail}`
                        : ""}
                    </span>
                    <span className="block text-text-muted">{formatDateTime(e.createdAt)}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <EmptyState
                icon={Store}
                title="No history yet"
                description="Assignments and outcomes appear here."
              />
            )}
          </section>
        </aside>
      </div>
    </>
  );
}
