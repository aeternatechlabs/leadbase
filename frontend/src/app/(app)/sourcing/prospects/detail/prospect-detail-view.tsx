"use client";

import {
  teamCallOutcomeLabels,
  teamCallOutcomes,
  teamCallStatusLabels,
  type TeamCallOutcome,
  type TeamCallStatus,
} from "@leadbase/shared";
import { Button, EmptyState, Field, Input, toast } from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, Loader2, Store, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/app-shell";
import { LiveCallPanel, formatDuration } from "@/components/calls";
import { ListError, ListSkeleton } from "@/components/list-states";
import { ProspectCallButton } from "@/components/prospect-call";
import { toastError } from "@/lib/admin-api";
import { useMe } from "@/lib/auth";
import { formatDateTime, formatPhone, fromLocalInput } from "@/lib/format";
import { sourcingApi, useProspect, type ProspectDetail } from "@/lib/sourcing-api";
import { useIdParam } from "@/lib/url-state";
import { StatusBadge } from "../prospects-view";

// One prospect (MASTER-PLAN §11.5): details, the Call button with its checks, the outcome for
// outreach outside the dialer, and Convert to lead after "Interested" or "Booked".

const eventText: Record<string, string> = {
  assigned: "Assigned",
  outcome: "Outcome",
  recycled: "Returned to the pool (no activity)",
  unassigned: "Taken from its owner",
  converted: "Converted to a lead",
};

function OutcomeForm({ p }: { p: ProspectDetail }) {
  const qc = useQueryClient();
  const [outcome, setOutcome] = useState<TeamCallOutcome | "">("");
  const [callbackAt, setCallbackAt] = useState("");
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!outcome) return setError("Choose an outcome.");
    if (outcome === "callback" && !callbackAt) return setError("Choose when to call back.");
    setPending(true);
    try {
      await sourcingApi.setOutcome(p.id, {
        outcome,
        callbackAt: outcome === "callback" ? fromLocalInput(callbackAt) : undefined,
      });
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      toast.success(`Saved: ${teamCallOutcomeLabels[outcome]}`);
      setOutcome("");
      setError(undefined);
    } catch (err) {
      toastError(err);
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3">
      <fieldset>
        <legend className="mb-2 text-sm font-medium text-text">Log an outcome</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {teamCallOutcomes.map((o) => (
            <label
              key={o}
              className="flex cursor-pointer items-center gap-2 rounded-input border border-border-control px-3 py-2 text-13 has-[:checked]:border-primary has-[:checked]:bg-primary-tint"
            >
              <input
                type="radio"
                name="prospect-outcome"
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
        <Field id="p-callback" label="Call back at">
          <Input
            id="p-callback"
            type="datetime-local"
            value={callbackAt}
            onChange={(e) => setCallbackAt(e.target.value)}
            className="w-60"
          />
        </Field>
      ) : null}
      {outcome === "do_not_contact" ? (
        <p className="text-13 text-warning">
          This closes the prospect and adds the phone to the suppression list.
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-13 text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? <Loader2 aria-hidden className="animate-spin" /> : null}
          Save outcome
        </Button>
      </div>
    </form>
  );
}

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
      toast.success(
        "Converted. It has no consent basis yet, so it is called only as a prospect call.",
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
          p.convertedLeadId ? (
            <Button asChild variant="secondary">
              <Link href={`/leads/detail/?id=${p.convertedLeadId}`}>Open the lead</Link>
            </Button>
          ) : p.qualifiedAt && mine ? (
            <Button onClick={() => void convert()} disabled={converting}>
              {converting ? (
                <Loader2 aria-hidden className="animate-spin" />
              ) : (
                <UserPlus aria-hidden />
              )}
              Convert to lead
            </Button>
          ) : null
        }
      />
      <div className="grid gap-5 lg:grid-cols-[2fr_1fr]">
        <div className="flex flex-col gap-5">
          <LiveCallPanel />
          <section
            aria-label="Details"
            className="rounded-card border border-border bg-surface p-5"
          >
            <div className="mb-4 flex flex-wrap items-center gap-2">
              <StatusBadge p={p} />
              {p.owner ? (
                <span className="text-13 text-text-muted">Owner: {p.owner.name}</span>
              ) : (
                <span className="text-13 text-text-muted">In the pool</span>
              )}
            </div>
            <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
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
                <dd>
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
                <dd>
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
          {open && mine ? (
            <section
              aria-label="Call"
              className="flex flex-col gap-5 rounded-card border border-border bg-surface p-5"
            >
              <ProspectCallButton prospectId={p.id} />
              <OutcomeForm p={p} />
            </section>
          ) : null}
        </div>
        <aside className="flex flex-col gap-5">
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
                      {formatDateTime(c.createdAt)} · {c.agent?.name ?? "—"} ·{" "}
                      {formatDuration(c.durationSec)}
                      {c.hangupCause ? ` · ${c.hangupCause}` : ""}
                    </span>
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
                Callbacks
              </h2>
              <ul className="flex flex-col gap-1 text-13">
                {p.tasks.map((t) => (
                  <li key={t.id}>
                    {t.title} · {formatDateTime(t.dueAt)}
                  </li>
                ))}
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
