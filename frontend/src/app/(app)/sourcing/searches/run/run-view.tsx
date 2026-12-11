"use client";

import {
  matchedOnLabels,
  phoneTypeLabels,
  prospectStatusLabels,
  runPlaceDecisionLabels,
  runReviewLabels,
  runStatusLabels,
  type PhoneType,
  type ProspectStatus,
} from "@leadbase/shared";
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, UserPlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { formatDateTime, formatPhone } from "@/lib/format";
import { sourcingApi, useRun, useSourcingAgents, type RunPlace } from "@/lib/sourcing-api";
import { useIdParam } from "@/lib/url-state";

// One run's results (owner decision, 4 Dec 2026): every place Apify returned and what the import
// did with it, the real charge, and for a "Run now" the review: release to the pool, assign to
// one person, or discard. Nothing goes to agents before the review.

const usd = (n: number) => `$${n.toFixed(2)}`;
const FINISHED = ["succeeded", "aborted", "failed", "timed_out"];

function Count({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded-card border border-border bg-surface p-3">
      <dt className="text-13 text-text-muted">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-text">{value}</dd>
    </div>
  );
}

function why(p: RunPlace): string {
  if (p.decision === "duplicate" || p.decision === "existing_contact") {
    const on = p.matchedOn ? (matchedOnLabels[p.matchedOn] ?? p.matchedOn) : "";
    const who = p.existing
      ? ` · ${prospectStatusLabels[p.existing.status as ProspectStatus] ?? p.existing.status}${p.existing.owner ? `, ${p.existing.owner.name}` : ""}`
      : "";
    return `${on}${who}`;
  }
  return "";
}

export function RunView() {
  const id = useIdParam();
  const q = useRun(id);
  const qc = useQueryClient();
  const agents = useSourcingAgents();
  const [busy, setBusy] = useState(false);

  async function review(
    body: { action: "release" } | { action: "discard" } | { action: "assign"; ownerId: string },
    done: string,
  ) {
    if (
      body.action === "discard" &&
      !window.confirm(
        "Discard these places? Apify has charged for them already. They are kept as discarded, so they are never imported again.",
      )
    )
      return;
    setBusy(true);
    try {
      const res = await sourcingApi.reviewRun(id, body);
      await qc.invalidateQueries({ queryKey: ["sourcing"] });
      if (res.owner && res.pooled)
        toast.success(
          `Assigned ${String(res.assigned ?? 0)}. ${String(res.pooled)} went to the pool: ${res.owner.name} holds ${String(res.owner.limit)}.`,
        );
      else toast.success(`${done}: ${String(res.prospects)} places`);
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  }

  if (q.isPending) return <ListSkeleton label="Loading the results" rows={5} />;
  if (q.isError) return <ListError error={q.error} onRetry={() => void q.refetch()} />;
  const { run, search, review: state, places } = q.data;
  const finished = FINISHED.includes(run.status);
  const byDecision = (d: RunPlace["decision"]) => places.filter((p) => p.decision === d);

  return (
    <>
      <Link
        href="/sourcing/searches/"
        className="mb-3 inline-flex items-center gap-1 text-13 text-primary hover:underline"
      >
        <ArrowLeft aria-hidden className="size-4" />
        Searches
      </Link>
      <PageHeader
        title={`Results: ${search.name}`}
        description={`${run.area} · started ${formatDateTime(run.createdAt)}`}
      />
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge>{runStatusLabels[run.status] ?? run.status}</Badge>
          {state ? (
            <Badge tone={state === "pending" ? "warning" : "neutral"}>
              {runReviewLabels[state] ?? state}
            </Badge>
          ) : (
            <Badge>Automatic refill: released to the pool</Badge>
          )}
          {run.error ? <span className="text-13 text-danger">{run.error}</span> : null}
        </div>

        {!finished ? (
          <InlineAlert tone="info">
            Apify is still searching. This page refreshes on its own; results usually take a few
            minutes.
          </InlineAlert>
        ) : null}

        <section aria-labelledby="run-counts">
          <h2 id="run-counts" className="mb-2 text-base font-semibold text-text">
            What the run found
          </h2>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Count label="Places found" value={run.placesFound} />
            <Count label="New prospects" value={run.created} />
            <Count label="Skipped: no phone" value={run.noPhone} />
            <Count label="Duplicates" value={run.duplicates} />
            <Count label="Existing contacts" value={run.existingContact} />
            <Count label="Closed places" value={run.closedDropped} />
            <Count label="Failed the website filter" value={run.websiteDropped} />
            <Count label="On the do-not-call list" value={run.suppressed} />
          </dl>
        </section>

        <section aria-labelledby="run-cost">
          <h2 id="run-cost" className="mb-2 text-base font-semibold text-text">
            Cost
          </h2>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Count label="Estimated" value={usd(run.estimateUsd)} />
            <Count label="Charge cap" value={usd(run.capUsd)} />
            <Count
              label={run.chargeFinal ? "Charged by Apify" : "Charged (Apify may still adjust)"}
              value={run.chargedUsd === null ? "—" : usd(run.chargedUsd)}
            />
          </dl>
        </section>

        {state === "pending" && finished ? (
          <section
            aria-labelledby="run-review"
            className="flex flex-col gap-3 rounded-card border border-primary bg-surface p-5"
          >
            <h2 id="run-review" className="text-base font-semibold text-text">
              Review
            </h2>
            <p className="text-13 text-text-muted">
              {run.created} new places are waiting. Apify has charged for them already, so
              discarding saves nothing; discarded places are never imported again.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                disabled={busy}
                onClick={() => void review({ action: "release" }, "Released to the pool")}
              >
                {busy ? <Loader2 aria-hidden className="animate-spin" /> : null}
                Release to the pool
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="secondary" disabled={busy || !agents.data?.agents.length}>
                    <UserPlus aria-hidden />
                    Assign to one person
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {agents.data?.agents
                    .filter((a) => a.effectiveLineIds.includes(search.businessLineId))
                    .map((a) => (
                      <DropdownMenuItem
                        key={a.id}
                        onSelect={() =>
                          void review({ action: "assign", ownerId: a.id }, `Assigned to ${a.name}`)
                        }
                      >
                        {a.name}
                      </DropdownMenuItem>
                    ))}
                </DropdownMenuContent>
              </DropdownMenu>
              <Button
                variant="danger"
                disabled={busy}
                onClick={() => void review({ action: "discard" }, "Discarded")}
              >
                Discard
              </Button>
            </div>
          </section>
        ) : null}

        {(
          [
            "created",
            "duplicate",
            "existing_contact",
            "website_filter",
            "no_phone",
            "closed",
          ] as const
        ).map((d) => {
          const list = byDecision(d);
          if (!list.length) return null;
          return (
            <section key={d} aria-labelledby={`run-${d}`}>
              <h2 id={`run-${d}`} className="mb-2 text-base font-semibold text-text">
                {runPlaceDecisionLabels[d]} ({list.length})
              </h2>
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead pin="lead">Place</TableHead>
                    <TableHead>Phone</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Website</TableHead>
                    {d === "duplicate" || d === "existing_contact" ? (
                      <TableHead>Matched on</TableHead>
                    ) : null}
                    {d === "created" ? <TableHead>Phone type</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {list.map((p) => {
                    const created =
                      d === "created"
                        ? // Google's place ID is unique per line; name and phone only without one.
                          q.data.prospects.find((x) =>
                            p.placeId
                              ? x.placeId === p.placeId
                              : x.name === p.name && x.e164 === p.e164,
                          )
                        : null;
                    return (
                      <TableRow key={p.id}>
                        <TableCell pin="lead" className="font-medium">
                          {created ? (
                            <Link
                              href={`/sourcing/prospects/detail/?id=${created.id}`}
                              className="hover:text-primary hover:underline"
                            >
                              {p.name}
                            </Link>
                          ) : p.existing ? (
                            <Link
                              href={`/sourcing/prospects/detail/?id=${p.existing.id}`}
                              className="hover:text-primary hover:underline"
                            >
                              {p.name}
                            </Link>
                          ) : (
                            p.name
                          )}
                        </TableCell>
                        <TableCell className="font-mono">{formatPhone(p.e164)}</TableCell>
                        <TableCell>{p.category ?? "—"}</TableCell>
                        <TableCell className="max-w-48 truncate">{p.website ?? "—"}</TableCell>
                        {d === "duplicate" || d === "existing_contact" ? (
                          <TableCell>{why(p)}</TableCell>
                        ) : null}
                        {d === "created" ? (
                          <TableCell>
                            {created?.phoneType
                              ? (phoneTypeLabels[created.phoneType as PhoneType] ??
                                created.phoneType)
                              : "—"}
                          </TableCell>
                        ) : null}
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </section>
          );
        })}
      </div>
    </>
  );
}
