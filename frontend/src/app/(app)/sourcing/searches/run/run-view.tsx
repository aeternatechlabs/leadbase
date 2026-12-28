"use client";
import { Candidates, Reconcile } from "../../b2b";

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
  EmptyState,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  toast,
} from "@leadbase/ui";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, History, Loader2, UserPlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PageHeader } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { ListError, ListSkeleton } from "@/components/list-states";
import { toastError } from "@/lib/admin-api";
import { formatDateTime, formatPhone } from "@/lib/format";
import { sourcingApi, useRun, useSourcingAgents, type RunPlace } from "@/lib/sourcing-api";
import { useIdParam } from "@/lib/url-state";
import { useMediaQuery } from "@/lib/use-media";
import { CompanyResults } from "../company-search";

// One run's results (owner decision, 4 Dec 2026): every place Apify returned and what the import
// did with it, the real charge, and for a "Run now" the review: release to the pool, assign to
// one person, or discard. Nothing goes to agents before the review.

const usd = (n: number) => `$${n.toFixed(2)}`;
const FINISHED = ["succeeded", "aborted", "failed", "timed_out", "uncertain"];

/** One figure in a summary band; the band draws the hairline dividers between cells. */
function Count({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 bg-surface px-4 py-3 min-[360px]:block">
      <dt className="text-13 font-medium text-text-muted">{label}</dt>
      <dd className="text-[22px] font-semibold leading-7 tabular-nums text-text min-[360px]:mt-1 sm:text-[26px] sm:leading-8">
        {value}
      </dd>
    </div>
  );
}

/** What each import decision means, so a skipped place is never just a count. */
const decisionMeaning: Record<string, string> = {
  created: "Places turned into new prospects for this line.",
  duplicate: "Places already found by an earlier search; the existing record is kept.",
  existing_contact: "Places whose phone already belongs to a contact or prospect.",
  website_filter: "Places skipped because the search asked for a specific website rule.",
  no_phone: "Places skipped because no callable phone number was found.",
  closed: "Places skipped because they look permanently closed.",
};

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
  const wideList = useMediaQuery("(min-width: 640px)");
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

  if (!id) {
    return (
      <EmptyState
        icon={History}
        title="No run selected"
        description="Open a run from the history to see its results."
        action={
          <Button asChild variant="secondary">
            <Link href="/sourcing/searches/?tab=runs">View run history</Link>
          </Button>
        }
      />
    );
  }
  if (q.isPending) return <ListSkeleton label="Loading the results" rows={5} />;
  if (q.isError) return <ListError error={q.error} onRetry={() => void q.refetch()} />;
  // Company search v2 results share this route and have their own company view.
  if (!("run" in q.data)) return <CompanyResults id={id} />;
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
          {q.data.provider ? (
            <Badge>Strict B2B</Badge>
          ) : state ? (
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

        {q.data.provider && (
          <>
            <Reconcile detail={q.data} />
            <Candidates detail={q.data} />
          </>
        )}
        {!q.data.provider && (
          <section aria-labelledby="run-counts">
            <h2 id="run-counts" className="mb-2 text-base font-semibold text-text">
              What the run found
            </h2>
            <div className="overflow-hidden rounded-card border border-border">
              <dl className="grid grid-cols-1 gap-px bg-border min-[360px]:grid-cols-2 lg:grid-cols-4">
                <Count label="Places found" value={run.placesFound} />
                <Count label="New prospects" value={run.created} />
                <Count label="Skipped: no phone" value={run.noPhone} />
                <Count label="Duplicates" value={run.duplicates} />
                <Count label="Existing contacts" value={run.existingContact} />
                <Count label="Closed places" value={run.closedDropped} />
                <Count label="Failed the website filter" value={run.websiteDropped} />
                <Count label="On the do-not-call list" value={run.suppressed} />
              </dl>
            </div>
          </section>
        )}

        <section aria-labelledby="run-cost">
          <h2 id="run-cost" className="mb-2 text-base font-semibold text-text">
            Cost
          </h2>
          <div className="overflow-hidden rounded-card border border-border">
            <dl className="grid grid-cols-1 gap-px bg-border min-[360px]:grid-cols-3">
              <Count label="Estimated" value={usd(run.estimateUsd)} />
              <Count label="Charge cap" value={usd(run.capUsd)} />
              <Count
                label={run.chargeFinal ? "Charged by Apify" : "Charged (Apify may still adjust)"}
                value={run.chargedUsd === null ? "Unavailable" : usd(run.chargedUsd)}
              />
            </dl>
          </div>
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
              <h2 id={`run-${d}`} className="mb-1 text-base font-semibold text-text">
                {runPlaceDecisionLabels[d]} ({list.length})
              </h2>
              {decisionMeaning[d] ? (
                <p className="mb-3 text-13 text-text-muted">{decisionMeaning[d]}</p>
              ) : null}
              {wideList ? (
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
              ) : (
                <ul
                  aria-label={runPlaceDecisionLabels[d]}
                  className="divide-y divide-border rounded-card border border-border bg-surface"
                >
                  {list.map((p) => {
                    const created =
                      d === "created"
                        ? q.data.prospects.find((x) =>
                            p.placeId
                              ? x.placeId === p.placeId
                              : x.name === p.name && x.e164 === p.e164,
                          )
                        : null;
                    const name = created ? (
                      <Link
                        href={`/sourcing/prospects/detail/?id=${created.id}`}
                        className="break-words text-sm font-semibold text-text hover:text-primary hover:underline"
                      >
                        {p.name}
                      </Link>
                    ) : p.existing ? (
                      <Link
                        href={`/sourcing/prospects/detail/?id=${p.existing.id}`}
                        className="break-words text-sm font-semibold text-text hover:text-primary hover:underline"
                      >
                        {p.name}
                      </Link>
                    ) : (
                      <span className="break-words text-sm font-semibold text-text">{p.name}</span>
                    );
                    return (
                      <li key={p.id} className="px-4 py-3">
                        {name}
                        <p className="mt-0.5 font-mono text-13 text-text">{formatPhone(p.e164)}</p>
                        <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-13 text-text-muted">
                          {p.category ? <span>{p.category}</span> : null}
                          {p.website ? <span className="break-all">{p.website}</span> : null}
                          {d === "duplicate" || d === "existing_contact" ? (
                            why(p) ? (
                              <span>{why(p)}</span>
                            ) : null
                          ) : null}
                          {d === "created" ? (
                            <span>
                              {created?.phoneType
                                ? (phoneTypeLabels[created.phoneType as PhoneType] ??
                                  created.phoneType)
                                : "Phone type not known"}
                            </span>
                          ) : null}
                        </p>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </>
  );
}
