"use client";
import { EvidenceAction } from "../../b2b";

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
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Detail,
  EmptyState,
  toast,
} from "@leadbase/ui";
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

  if (!id) {
    return (
      <EmptyState
        icon={Store}
        title="No prospect selected"
        description="Open a prospect from the list to see its details."
        action={
          <Button asChild variant="secondary">
            <Link href="/sourcing/prospects/">View prospects</Link>
          </Button>
        }
      />
    );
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
    !me?.user.isGuest &&
    !p.contactName &&
    (mine || Boolean(me && can(me.permissions, "sourcing.manage"))) &&
    !["review", "discarded"].includes(p.status) &&
    !(p.closedReason && noReferReasons.includes(p.closedReason as ProspectClosedReason));

  return (
    <>
      <Link
        href="/sourcing/prospects/"
        className="mb-3 inline-flex items-center gap-1 text-13 text-text-muted hover:text-text"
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
      {p.qualifiedAt && open && !p.convertedLeadId ? (
        <p className="mb-4 text-sm text-text-muted">Qualified. CRM handoff is pending.</p>
      ) : null}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:items-start">
        <div className="flex min-w-0 flex-col gap-5">
          <LiveCallPanel />
          {p.contactName && (
            <section className="rounded-lg border border-border p-4 text-sm">
              <h2 className="font-semibold">
                {p.contactName} · {p.jobTitle}
              </h2>
              <p>
                {p.sizeLow}
                {p.sizeHigh === p.sizeLow ? "" : p.sizeHigh ? "–" + String(p.sizeHigh) : "+"}{" "}
                employees · {p.preferredLanguage ?? "Language unknown"} ·{" "}
                {p.verified ? "Independently confirmed" : "Provider reported"} · expires{" "}
                {p.expiresAt?.slice(0, 10)}
              </p>
              {p.recommendation && <p>Discovery · {p.recommendation}</p>}
              {open && <EvidenceAction id={p.id} />}
            </section>
          )}
          <Card aria-label="Details">
            <CardHeader>
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge p={p} />
                {p.suitabilityTags?.map((tag) => (
                  <Badge key={tag} tone="neutral">
                    {tag}
                  </Badge>
                ))}
              </div>
              {/* The badges already show status and suitability; this line only adds the owner. */}
              {p.owner ? (
                <span className="text-13 text-text-muted">Owner: {p.owner.name}</span>
              ) : null}
            </CardHeader>
            <CardBody>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2">
                <Detail label="Phone">
                  <span className="font-mono text-13"> {formatPhone(p.e164)}</span>
                  {p.additionalPhones?.length ? (
                    <details className="text-13">
                      <summary className="cursor-pointer">
                        +{p.additionalPhones.length} more
                      </summary>
                      {p.additionalPhones.map((n) => (
                        <div key={n} className="font-mono">
                          {formatPhone(n)}
                        </div>
                      ))}
                    </details>
                  ) : null}
                </Detail>
                <Detail label="Website">
                  {p.website ? (
                    <a
                      href={p.website}
                      target="_blank"
                      rel="noreferrer noopener"
                      title={p.website}
                      className="block truncate text-primary hover:underline"
                    >
                      {p.website}
                    </a>
                  ) : (
                    "—"
                  )}
                </Detail>
                <Detail label="Address" className="sm:col-span-2">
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
                </Detail>
                <Detail label="Rating">
                  <span className="tabular-nums">
                    {p.rating === null
                      ? "—"
                      : `${p.rating.toFixed(1)} from ${String(p.reviewCount ?? 0)} reviews`}
                  </span>
                </Detail>
                <Detail label="Unanswered attempts">
                  <span className="tabular-nums">{p.unansweredAttempts}</span>
                </Detail>
                <Detail label="Imported">
                  {formatDateTime(p.createdAt)}
                  {p.search ? ` from “${p.search.name}”` : ""}
                </Detail>
                <Detail label="Last activity">{formatDateTime(p.lastActivityAt)}</Detail>
              </dl>
            </CardBody>
          </Card>
          {p.otherLines.length ? (
            <section
              aria-label="Also a prospect in another line"
              className="rounded-card border border-info-border bg-info-tint p-4 text-13 text-text"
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
          {open && mine && me && can(me.permissions, "dialer.use") ? (
            <Card aria-label="Call" className="flex flex-col gap-5 p-5">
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
            </Card>
          ) : null}
        </div>
        <aside className="flex min-w-0 flex-col gap-5 lg:sticky lg:top-20 lg:max-h-[calc(100dvh-6rem)] lg:self-start lg:overflow-y-auto lg:overscroll-contain">
          <Card aria-labelledby="p-calls">
            <CardHeader>
              <CardTitle id="p-calls">Calls</CardTitle>
            </CardHeader>
            <CardBody>
              {p.calls.length ? (
                <ul className="flex flex-col gap-3 text-13">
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
            </CardBody>
          </Card>
          {p.tasks.length ? (
            <Card aria-labelledby="p-tasks">
              <CardHeader>
                <CardTitle id="p-tasks">Next step</CardTitle>
              </CardHeader>
              <CardBody>
                <ul className="flex flex-col gap-1.5 text-13">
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
              </CardBody>
            </Card>
          ) : null}
          <Card aria-labelledby="p-history">
            <CardHeader>
              <CardTitle id="p-history">History</CardTitle>
            </CardHeader>
            <CardBody>
              {p.events.length ? (
                <ol className="flex flex-col gap-3 text-13">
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
            </CardBody>
          </Card>
        </aside>
      </div>
    </>
  );
}
